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

/** Minimum that can actually be honored by a split with `count` panes. */
function feasibleMinRatio(count: number, minRatio: number): number {
  if (count <= 0) {
    return 0;
  }
  const safeMin = Number.isFinite(minRatio) && minRatio > 0 ? minRatio : 0;
  return Math.min(safeMin, 1 / count);
}

/**
 * Distributes `total` among panes in proportion to `weights`, raising panes
 * that would fall below `minRatio` and letting the remaining panes absorb the
 * difference.
 */
function allocateGroupSizes(total: number, weights: readonly number[], minRatio: number): number[] {
  const count = weights.length;
  if (count === 0) {
    return [];
  }
  const result = new Array<number>(count).fill(0);
  if (!Number.isFinite(total) || total <= 0) {
    return result;
  }
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (total < count * minRatio - 1e-12) {
    const divisor = weightSum > 0 ? weightSum : count;
    return weights.map((weight) => (total * (weightSum > 0 ? weight : 1)) / divisor);
  }
  const pending = new Set<number>(weights.map((_, index) => index));
  let remainingTotal = total;
  while (pending.size > 0) {
    let pendingWeight = 0;
    for (const index of pending) {
      pendingWeight += weights[index];
    }
    const useEqual = pendingWeight <= 0;
    const divisor = useEqual ? pending.size : pendingWeight;
    const below: number[] = [];
    for (const index of pending) {
      const weight = useEqual ? 1 : weights[index];
      if ((remainingTotal * weight) / divisor < minRatio - 1e-12) {
        below.push(index);
      }
    }
    if (below.length > 0) {
      for (const index of below) {
        result[index] = minRatio;
        remainingTotal -= minRatio;
        pending.delete(index);
      }
      continue;
    }
    for (const index of pending) {
      const weight = useEqual ? 1 : weights[index];
      result[index] = (remainingTotal * weight) / divisor;
    }
    pending.clear();
  }
  return result;
}

/**
 * Resizes a split at the handle between `splitIndex` and `splitIndex + 1`.
 *
 * The handle takes space from the group of panes on the side it moves toward:
 * that group's total shrinks by the drag delta and is reallocated
 * proportionally from its drag-start sizes, with every pane clamped to
 * `MIN_SPLIT_RATIO`. On the opposite side only the pane adjacent to the handle
 * receives the freed space; its siblings keep their anchored sizes. Pointer
 * drags pass the sizes captured at drag start so dragging back restores the
 * original proportions exactly.
 */
export function resizeSplitSizes(
  sizes: readonly number[],
  splitIndex: number,
  deltaRatio: number,
  minRatio: number = MIN_SPLIT_RATIO,
): number[] {
  const count = sizes.length;
  if (count < 2 || splitIndex < 0 || splitIndex >= count - 1) {
    return sizes.slice();
  }
  const base = normalizeSizes([...sizes]);
  const delta = Number.isFinite(deltaRatio) ? deltaRatio : 0;
  if (delta === 0) {
    return base;
  }
  const min = feasibleMinRatio(count, minRatio);
  const leftCount = splitIndex + 1;
  const rightCount = count - leftCount;
  if (delta > 0) {
    const rightBase = base.slice(leftCount);
    const rightTotal = rightBase.reduce((sum, size) => sum + size, 0);
    const targetRight = Math.max(min * rightCount, rightTotal - delta);
    const right = allocateGroupSizes(targetRight, rightBase, min);
    const left = base.slice(0, leftCount);
    left[splitIndex] += rightTotal - targetRight;
    return [...left, ...right];
  }
  const leftBase = base.slice(0, leftCount);
  const leftTotal = leftBase.reduce((sum, size) => sum + size, 0);
  const targetLeft = Math.max(min * leftCount, leftTotal + delta);
  const left = allocateGroupSizes(targetLeft, leftBase, min);
  const right = base.slice(leftCount);
  right[0] += leftTotal - targetLeft;
  return [...left, ...right];
}

/** Allocation details for inserting one pane next to another split pane. */
export interface PaneInsertionPlan {
  /** Parent sizes with the anchor slot resized to hold both panes. */
  parentSizes: number[];
  /** Inserted pane share inside the pair split (0..1). */
  insertedRatio: number;
  /** Anchor pane share inside the pair split (0..1). */
  anchorRatio: number;
  /** Inserted pane size as a share of the parent split. */
  insertedSize: number;
  /** Anchor pane size as a share of the parent split. */
  anchorSize: number;
  /** Combined size reserved for both panes in the parent split. */
  pairSize: number;
}

/**
 * Plans splitting `anchorIndex`'s slot in two around a new pane.
 *
 * A slot large enough to honor the requested share keeps its current total;
 * the inserted and anchor panes are clamped to `MIN_SPLIT_RATIO` within it.
 * When the slot is too small, the pair grows to twice the minimum and other
 * siblings in the split cede the difference proportionally.
 */
export function planPaneInsertion(
  parentSizes: readonly number[],
  anchorIndex: number,
  share: number,
  minRatio: number = MIN_SPLIT_RATIO,
): PaneInsertionPlan | null {
  const count = parentSizes.length;
  if (count === 0 || anchorIndex < 0 || anchorIndex >= count) {
    return null;
  }
  const sizes = normalizeSizes([...parentSizes]);
  const min = feasibleMinRatio(count + 1, minRatio);
  const ratio = clamp(Number.isFinite(share) ? share : 0.5, 0, 1);
  const anchorOldSize = sizes[anchorIndex];
  const pairMin = 2 * min;
  let pairSize = anchorOldSize;
  let insertedSize: number;
  let anchorSize: number;

  if (pairSize >= pairMin - 1e-12) {
    insertedSize = clamp(pairSize * ratio, min, pairSize - min);
    anchorSize = pairSize - insertedSize;
  } else {
    pairSize = pairMin;
    insertedSize = min;
    anchorSize = min;
  }

  const extraNeeded = Math.max(0, pairSize - anchorOldSize);
  const otherIndices = sizes.map((_, index) => index).filter((index) => index !== anchorIndex);
  const nextParentSizes = sizes.slice();
  let actualExtra = 0;
  if (extraNeeded > 0 && otherIndices.length > 0) {
    const otherWeights = otherIndices.map((index) => sizes[index]);
    const otherTotal = otherWeights.reduce((sum, size) => sum + size, 0);
    const capacity = otherIndices.reduce((sum, index) => sum + Math.max(0, sizes[index] - min), 0);
    actualExtra = Math.min(extraNeeded, capacity);
    const allocated = allocateGroupSizes(otherTotal - actualExtra, otherWeights, min);
    otherIndices.forEach((index, position) => {
      nextParentSizes[index] = allocated[position];
    });
  }

  const effectivePairSize = anchorOldSize + actualExtra;
  if (Math.abs(effectivePairSize - pairSize) > 1e-12) {
    pairSize = effectivePairSize;
    if (pairSize >= pairMin - 1e-12) {
      insertedSize = clamp(pairSize * ratio, min, pairSize - min);
      anchorSize = pairSize - insertedSize;
    } else if (pairSize > 0) {
      insertedSize = pairSize * ratio;
      anchorSize = pairSize - insertedSize;
    } else {
      insertedSize = 0;
      anchorSize = 0;
    }
  }
  nextParentSizes[anchorIndex] = pairSize;

  return {
    parentSizes: nextParentSizes,
    insertedRatio: pairSize > 0 ? insertedSize / pairSize : 0.5,
    anchorRatio: pairSize > 0 ? anchorSize / pairSize : 0.5,
    insertedSize,
    anchorSize,
    pairSize,
  };
}

/**
 * Inserts a pane into an existing split at `insertIndex` with an absolute
 * `share`. The donor cedes as much as it can without dropping below
 * `MIN_SPLIT_RATIO`; any remainder comes proportionally from the other
 * siblings. The inserted pane never shrinks below the minimum.
 */
export function insertPaneSizes(
  sizes: readonly number[],
  insertIndex: number,
  share: number,
  donorIndex?: number,
  minRatio: number = MIN_SPLIT_RATIO,
): number[] {
  const count = sizes.length;
  const at = Math.max(0, Math.min(Math.round(insertIndex), count));
  const base = normalizeSizes([...sizes]);
  const min = feasibleMinRatio(count + 1, minRatio);
  const maxInserted = Math.max(min, 1 - count * min);
  const desired = Number.isFinite(share) && share > 0 ? share : 1 / (count + 1);
  const plannedInserted = Math.min(Math.max(desired, min), maxInserted);
  const remaining = base.slice();

  let ceded = 0;
  let need = plannedInserted;
  const validDonor = donorIndex !== undefined && donorIndex >= 0 && donorIndex < count;
  if (validDonor) {
    const available = Math.max(0, remaining[donorIndex] - min);
    const take = Math.min(need, available);
    remaining[donorIndex] -= take;
    need -= take;
    ceded += take;
  }

  if (need > 1e-12) {
    const reduceIndices = remaining
      .map((_, index) => index)
      .filter((index) => !validDonor || index !== donorIndex);
    const weights = reduceIndices.map((index) => remaining[index]);
    const groupTotal = weights.reduce((sum, size) => sum + size, 0);
    const allocated = allocateGroupSizes(Math.max(0, groupTotal - need), weights, min);
    reduceIndices.forEach((index, position) => {
      remaining[index] = allocated[position];
    });
    ceded += groupTotal - allocated.reduce((sum, size) => sum + size, 0);
  }

  const insertedSize = ceded;
  remaining.splice(at, 0, insertedSize);
  return remaining;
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

/** Normalizes size: integers, never below the effective minimum. Position is untouched. */
function normalizeFloatSize(
  bounds: FloatingPanelBounds,
  minWidth: number = MIN_FLOAT_WIDTH,
  minHeight: number = MIN_FLOAT_HEIGHT,
): FloatingPanelBounds {
  return {
    x: bounds.x,
    y: bounds.y,
    width: clamp(Math.round(bounds.width), minWidth, Number.MAX_SAFE_INTEGER),
    height: clamp(Math.round(bounds.height), minHeight, Number.MAX_SAFE_INTEGER),
  };
}

/** True when a native cursor sample is finite and close to the pointer position. */
export function cursorSampleMatchesPointer(
  point: { x: number; y: number },
  pointerX: number,
  pointerY: number,
  tolerance: number = 32,
): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    Math.hypot(point.x - pointerX, point.y - pointerY) <= tolerance
  );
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
 *
 * When `workAreas` are supplied, the moving edge also stops at the work-area
 * border of the display the resize started on. The opposite edge is still
 * anchored, like a native window: clamping must never translate the whole
 * float or let the anchored side drift, which is what calling
 * `clampFloatingBounds` on the result would do.
 */
export function resizeFloatingBounds(
  bounds: FloatingPanelBounds,
  edge: FloatingResizeEdge,
  deltaX: number,
  deltaY: number,
  workAreas: readonly FloatArea[] = [],
  minHeight: number = MIN_FLOAT_HEIGHT,
): FloatingPanelBounds {
  // Pick the work area from the starting bounds, not from the resized result:
  // otherwise dragging the north/west edge across a display seam could switch
  // the reference area mid-gesture and make the window jump.
  const area = nearestWorkArea(bounds, workAreas);
  const minWidth = area
    ? Math.min(MIN_FLOAT_WIDTH, Math.max(1, Math.floor(area.width)))
    : MIN_FLOAT_WIDTH;
  const effectiveMinHeight = area
    ? Math.min(minHeight, Math.max(1, Math.floor(area.height)))
    : minHeight;
  const base = normalizeFloatSize(bounds, minWidth, effectiveMinHeight);

  let left = base.x;
  let right = base.x + base.width;
  let top = base.y;
  let bottom = base.y + base.height;

  if (edge.includes('e')) {
    const nextRight = Math.round(right + deltaX);
    const maxRight = area ? area.x + area.width : Number.POSITIVE_INFINITY;
    right = Math.min(Math.max(nextRight, left + minWidth), Math.max(left + minWidth, maxRight));
  }
  if (edge.includes('w')) {
    const nextLeft = Math.round(left + deltaX);
    const minLeft = area ? area.x : Number.NEGATIVE_INFINITY;
    const maxLeft = right - minWidth;
    left = Math.max(Math.min(nextLeft, maxLeft), Math.min(minLeft, maxLeft));
  }
  if (edge.includes('s')) {
    const nextBottom = Math.round(bottom + deltaY);
    const maxBottom = area ? area.y + area.height : Number.POSITIVE_INFINITY;
    bottom = Math.min(
      Math.max(nextBottom, top + effectiveMinHeight),
      Math.max(top + effectiveMinHeight, maxBottom),
    );
  }
  if (edge.includes('n')) {
    const nextTop = Math.round(top + deltaY);
    const minTop = area ? area.y : Number.NEGATIVE_INFINITY;
    const maxTop = bottom - effectiveMinHeight;
    top = Math.max(Math.min(nextTop, maxTop), Math.min(minTop, maxTop));
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(1, Math.round(right - left)),
    height: Math.max(1, Math.round(bottom - top)),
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
