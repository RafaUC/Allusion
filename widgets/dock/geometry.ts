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

/** Floating bounds centered on the drop point, clamped to the viewport. */
export function getFloatingBounds(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
): FloatingPanelBounds {
  const { width, height } = DEFAULT_FLOAT_SIZE;
  const x = Math.max(0, Math.min(viewportWidth - width, Math.round(clientX - width / 2)));
  const y = Math.max(0, Math.min(viewportHeight - height, Math.round(clientY - height / 2)));
  return { x, y, width, height };
}
