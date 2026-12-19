/**
 * Presentation-generic geometry for the dock widget: split ratios, pane grow
 * factors, hit testing and floating bounds. No React, no MobX; the only DOM
 * access is `getElementRect`, which reads one element's bounding box.
 */
import type { DockAxis, DockDropMode, FloatingPanelBounds } from './types';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How a split drop mode divides a container: split axis and side. */
export interface SplitSpec {
  axis: DockAxis;
  /** True when the inserted node is placed before the existing content. */
  before: boolean;
}

/** Maps a split drop mode to its axis/side. `tab` and unknown modes yield null. */
export function splitSpecForMode(mode: DockDropMode): SplitSpec | null {
  switch (mode) {
    case 'split-left':
      return { axis: 'horizontal', before: true };
    case 'split-right':
      return { axis: 'horizontal', before: false };
    case 'split-top':
      return { axis: 'vertical', before: true };
    case 'split-bottom':
      return { axis: 'vertical', before: false };
    default:
      return null;
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeSizes(sizes: number[], minSizes?: number[]): number[] {
  if (sizes.length === 0) {
    return sizes;
  }
  const mins = sizes.map((_, i) => Math.max(0, minSizes?.[i] ?? 0));
  const minTotal = mins.reduce((a, b) => a + b, 0);
  if (minTotal >= 1) {
    const total = minTotal || 1;
    return mins.map((m) => m / total);
  }
  const next = sizes.map((s, i) => Math.max(mins[i], Number.isFinite(s) ? s : 0));
  let total = next.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    total = sizes.length;
    return sizes.map(() => 1 / total);
  }
  // scale to 1 while respecting mins (simple two-pass)
  const scaled = next.map((s) => s / total);
  for (let pass = 0; pass < 3; pass++) {
    let deficit = 0;
    let free = 0;
    for (let i = 0; i < scaled.length; i++) {
      if (scaled[i] < mins[i]) {
        deficit += mins[i] - scaled[i];
        scaled[i] = mins[i];
      } else {
        free += scaled[i] - mins[i];
      }
    }
    if (deficit <= 0.0001 || free <= 0.0001) {
      break;
    }
    for (let i = 0; i < scaled.length; i++) {
      if (scaled[i] > mins[i]) {
        const avail = scaled[i] - mins[i];
        scaled[i] -= deficit * (avail / free);
      }
    }
  }
  const sum = scaled.reduce((a, b) => a + b, 0);
  return sum > 0 ? scaled.map((s) => s / sum) : scaled;
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height
  );
}

/** Screen rect of an element, in the widget's plain `Rect` shape. */
export function getElementRect(element: Element): Rect {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

export const MIN_SPLIT_RATIO = 0.1;

/**
 * Grow factors for split panes after some of them are collapsed.
 *
 * Flexbox only distributes a fraction of the free space equal to the sum of the
 * grow factors, so once a sibling is collapsed the remaining factors must be
 * renormalized to 1 or the freed space is left empty. Collapsed panes get 0
 * because CSS sizes them to a fixed rail/bar.
 */
export function normalizePaneGrow(collapsed: boolean[], sizes: number[]): number[] {
  const total = sizes.reduce((sum, size, index) => (collapsed[index] ? sum : sum + size), 0);
  return sizes.map((size, index) => (collapsed[index] ? 0 : total > 0 ? size / total : 0));
}

export const DEFAULT_FLOAT_SIZE = { width: 360, height: 480 };

/** Smallest usable float; work areas smaller than this win and shrink the float. */
export const MIN_FLOAT_WIDTH = 220;
export const MIN_FLOAT_HEIGHT = 160;

/**
 * Height of a collapsed float: the header bar alone, matching the dock tab
 * strip height (`1.5rem` at the app's fixed 16px root font size).
 */
export const FLOAT_COLLAPSED_HEIGHT = 24;

/** Side/corner a resize gesture drags. */
export type FloatingResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Display work area in the same x/y space as float bounds (DIP screen
 * coordinates). Deliberately not `Rect`: dock hit-testing works in client
 * space with left/top, floats live on the desktop with x/y.
 */
export interface FloatArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Normalizes size: integers, never below the minimum. Position is untouched. */
function normalizeFloatSize(bounds: FloatingPanelBounds): FloatingPanelBounds {
  return {
    x: bounds.x,
    y: bounds.y,
    width: clamp(Math.round(bounds.width), MIN_FLOAT_WIDTH, Number.MAX_SAFE_INTEGER),
    height: clamp(Math.round(bounds.height), MIN_FLOAT_HEIGHT, Number.MAX_SAFE_INTEGER),
  };
}

function containsPoint(area: FloatArea, x: number, y: number): boolean {
  return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
}

/** The work area that contains the float center, or the closest one. */
export function nearestWorkArea(
  bounds: FloatingPanelBounds,
  workAreas: readonly FloatArea[],
): FloatArea | undefined {
  if (workAreas.length === 0) {
    return undefined;
  }
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  let best: FloatArea | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const area of workAreas) {
    if (containsPoint(area, centerX, centerY)) {
      return area;
    }
    const dx = Math.max(area.x - centerX, 0, centerX - (area.x + area.width));
    const dy = Math.max(area.y - centerY, 0, centerY - (area.y + area.height));
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = area;
    }
  }
  return best;
}

/**
 * Floating bounds centered on a desktop point, clamped into the containing
 * work area. Screen coordinates are DIP; an empty work-area list leaves the
 * position untouched so callers can normalize again once displays are known.
 */
export function getFloatingBoundsAt(
  screenX: number,
  screenY: number,
  workAreas: readonly FloatArea[],
  size: { width: number; height: number } = DEFAULT_FLOAT_SIZE,
): FloatingPanelBounds {
  const width = clamp(Math.round(size.width), MIN_FLOAT_WIDTH, Number.MAX_SAFE_INTEGER);
  const height = clamp(Math.round(size.height), MIN_FLOAT_HEIGHT, Number.MAX_SAFE_INTEGER);
  return clampFloatingBounds(
    { x: Math.round(screenX - width / 2), y: Math.round(screenY - height / 2), width, height },
    workAreas,
  );
}

/**
 * Clamps a float into one display work area, keeping its whole rect visible.
 * The saved display disappearing moves the float to the nearest work area
 * without changing its size; with no work areas only the size is normalized.
 */
export function clampFloatingBounds(
  bounds: FloatingPanelBounds,
  workAreas: readonly FloatArea[],
  minHeight: number = MIN_FLOAT_HEIGHT,
): FloatingPanelBounds {
  const area = nearestWorkArea(bounds, workAreas);
  const maxWidth = area ? Math.max(1, Math.floor(area.width)) : Number.MAX_SAFE_INTEGER;
  const maxHeight = area ? Math.max(1, Math.floor(area.height)) : Number.MAX_SAFE_INTEGER;
  const width = clamp(Math.round(bounds.width), Math.min(MIN_FLOAT_WIDTH, maxWidth), maxWidth);
  const height = clamp(Math.round(bounds.height), Math.min(minHeight, maxHeight), maxHeight);
  if (!area) {
    return { x: Math.round(bounds.x), y: Math.round(bounds.y), width, height };
  }
  const x = clamp(Math.round(bounds.x), area.x, Math.max(area.x, area.x + area.width - width));
  const y = clamp(Math.round(bounds.y), area.y, Math.max(area.y, area.y + area.height - height));
  return { x, y, width, height };
}

/** Collapses a float vertically into its horizontal header bar at the same position. */
export function collapseFloatingBounds(
  bounds: FloatingPanelBounds,
  workAreas: readonly FloatArea[],
): FloatingPanelBounds {
  return clampFloatingBounds(
    { ...bounds, height: FLOAT_COLLAPSED_HEIGHT },
    workAreas,
    FLOAT_COLLAPSED_HEIGHT,
  );
}

/** Restores a collapsed float's expanded height, clamped into the work area. */
export function expandFloatingBounds(
  bounds: FloatingPanelBounds,
  expandedHeight: number | undefined,
  workAreas: readonly FloatArea[],
): FloatingPanelBounds {
  return clampFloatingBounds(
    {
      ...bounds,
      height:
        expandedHeight !== undefined && Number.isFinite(expandedHeight)
          ? expandedHeight
          : DEFAULT_FLOAT_SIZE.height,
    },
    workAreas,
  );
}

/** Moves a float by a pointer delta without changing its size. */
export function translateFloatingBounds(
  bounds: FloatingPanelBounds,
  deltaX: number,
  deltaY: number,
): FloatingPanelBounds {
  return {
    x: Math.round(bounds.x + deltaX),
    y: Math.round(bounds.y + deltaY),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
}

/**
 * Resizes a float from one edge/corner. The opposite edge stays anchored and
 * the float never shrinks below `MIN_FLOAT_*`; when dragging past the minimum,
 * the moving edge stops while the anchored edge stays put.
 */
export function resizeFloatingBounds(
  bounds: FloatingPanelBounds,
  edge: FloatingResizeEdge,
  deltaX: number,
  deltaY: number,
): FloatingPanelBounds {
  const base = normalizeFloatSize(bounds);
  let { x, y, width, height } = base;
  if (edge.includes('e')) {
    width = base.width + deltaX;
  }
  if (edge.includes('s')) {
    height = base.height + deltaY;
  }
  if (edge.includes('w')) {
    x = base.x + deltaX;
    width = base.width - deltaX;
  }
  if (edge.includes('n')) {
    y = base.y + deltaY;
    height = base.height - deltaY;
  }
  if (width < MIN_FLOAT_WIDTH) {
    if (edge.includes('w')) {
      x -= MIN_FLOAT_WIDTH - width;
    }
    width = MIN_FLOAT_WIDTH;
  }
  if (height < MIN_FLOAT_HEIGHT) {
    if (edge.includes('n')) {
      y -= MIN_FLOAT_HEIGHT - height;
    }
    height = MIN_FLOAT_HEIGHT;
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Integer equality for float bounds. */
export function floatingBoundsEqual(
  first: FloatingPanelBounds,
  second: FloatingPanelBounds,
): boolean {
  return (
    first.x === second.x &&
    first.y === second.y &&
    first.width === second.width &&
    first.height === second.height
  );
}
