/**
 * Presentation-generic drop-anchor resolution for the dock widget.
 *
 * The widget decides where a pointer lands; the consumer supplies which panels
 * are base content and which panels may join tab strips. No React, no MobX, no
 * DOM.
 */
import { pointInRect, type Rect } from './geometry';
import type { DockDropMode } from './types';

export type AnchorKind = DockDropMode;

/**
 * Reserved container id for the whole dock root. A hit with this id means
 * "dock the dragged node to an outer edge of the layout" (wrapping the root).
 */
export const LAYOUT_ROOT_CONTAINER_ID = '__layout_root__';

/** Only the outer strip of the dock root activates the layout-edge anchors. */
const LAYOUT_EDGE_BAND_PX = 14;

/** Inside a tab strip, only this outermost strip of the root edge wins over tab slots. */
const LAYOUT_EDGE_OVER_TABS_BAND_PX = 5;

/**
 * The base/root panel cannot host tabs and its center is the "float" zone.
 * Only drops close to its edges resolve to a split anchor.
 */
const ROOT_PANEL_EDGE_BAND_PX = 48;

/** Bounds of a single tab inside a tab strip, used for insertion slots. */
export interface TabAnchorRect<P = string> {
  panelId: P;
  rect: Rect;
}

export interface AnchorHit<P = string> {
  containerId: string;
  panelId?: P;
  mode: AnchorKind;
  rect: Rect;
  /** Owning tab group when the hit is inside a tab group. */
  groupId?: string;
  /** Insertion slot within the group's tab strip (0..tab count). */
  tabIndex?: number;
  /** Screen x of the insertion line when `tabIndex` is set. */
  insertionX?: number;
}

export interface AnchorCandidate<P = string> {
  containerId: string;
  panelId?: P;
  rect: Rect;
  /** When false, tab anchor is not allowed. */
  canTab?: boolean;
  /** Owning tab group for panels rendered inside a tab group. */
  groupId?: string;
  /** `layout` candidates are the dock-root edge anchors. */
  kind?: 'layout';
  /**
   * Ordered tab bounds for a tab strip candidate. Candidates with `tabRects`
   * take precedence over regular anchors while the pointer is over the strip,
   * producing a granular insertion slot instead of a whole-group tab target.
   */
  tabRects?: TabAnchorRect<P>[];
}

/** Panel policy the widget needs to resolve anchors. */
export interface DockDropPolicy<P = string> {
  /** Base content panels cannot be dragged and only offer edge splits. */
  isBase(panelId: P): boolean;
  /** Whether a panel may join a tab strip. */
  canTab(panelId: P): boolean;
}

function innerRect(rect: Rect, insetRatio = 0.25): Rect {
  const insetX = rect.width * insetRatio;
  const insetY = rect.height * insetRatio;
  return {
    left: rect.left + insetX,
    top: rect.top + insetY,
    width: rect.width - insetX * 2,
    height: rect.height - insetY * 2,
  };
}

/** Nearest edge mode for a point inside `rect`, plus its distance in px. */
function nearestEdge(x: number, y: number, rect: Rect): { mode: DockDropMode; distance: number } {
  const dxLeft = x - rect.left;
  const dxRight = rect.left + rect.width - x;
  const dyTop = y - rect.top;
  const dyBottom = rect.top + rect.height - y;
  const min = Math.min(dxLeft, dxRight, dyTop, dyBottom);
  let mode: DockDropMode = 'split-left';
  if (min === dxRight) {
    mode = 'split-right';
  } else if (min === dyTop) {
    mode = 'split-top';
  } else if (min === dyBottom) {
    mode = 'split-bottom';
  }
  return { mode, distance: min };
}

/**
 * Resolves the tab insertion slot for a pointer position inside a tab strip.
 * The slot is decided by which half of a tab the pointer is over; positions
 * past the last tab resolve to the end of the strip.
 */
function resolveTabInsertion<P extends string = string>(
  tabRects: TabAnchorRect<P>[],
  x: number,
): { index: number; insertionX: number } | null {
  if (tabRects.length === 0) {
    return null;
  }
  for (let i = 0; i < tabRects.length; i++) {
    const rect = tabRects[i].rect;
    if (x < rect.left + rect.width / 2) {
      // Insert before this tab; draw the line at its leading edge.
      return { index: i, insertionX: rect.left };
    }
  }
  const last = tabRects[tabRects.length - 1].rect;
  return { index: tabRects.length, insertionX: last.left + last.width };
}

export function resolveDropAnchor<P extends string = string>(
  x: number,
  y: number,
  candidates: AnchorCandidate<P>[],
  draggingPanelId: P,
  policy: DockDropPolicy<P>,
): AnchorHit<P> | null {
  if (policy.isBase(draggingPanelId)) {
    return null;
  }

  // Layout-edge anchors: only the outer band of the dock root, so a drop there
  // wraps the whole layout (full-width/full-height side panel). They win over
  // panels, but over a tab strip only in the very outermost pixels so tab
  // insertion near the edges stays usable.
  const overTabStrip = candidates.some((t) => t.tabRects && pointInRect(x, y, t.rect));
  const edgeBand = overTabStrip ? LAYOUT_EDGE_OVER_TABS_BAND_PX : LAYOUT_EDGE_BAND_PX;
  for (const c of candidates) {
    if (c.kind !== 'layout' || !pointInRect(x, y, c.rect)) {
      continue;
    }
    const edge = nearestEdge(x, y, c.rect);
    if (edge.distance <= edgeBand) {
      return { containerId: LAYOUT_ROOT_CONTAINER_ID, mode: edge.mode, rect: c.rect };
    }
  }

  // Tab strips win over the surrounding panel/group anchors so dropping a tab
  // between two tabs resolves to an insertion slot instead of "center of group".
  for (const c of candidates) {
    if (!c.tabRects || !pointInRect(x, y, c.rect)) {
      continue;
    }
    const insertion = resolveTabInsertion(c.tabRects, x);
    if (!insertion) {
      continue;
    }
    return {
      containerId: c.containerId,
      groupId: c.groupId ?? c.containerId,
      mode: 'tab',
      tabIndex: insertion.index,
      insertionX: insertion.insertionX,
      rect: c.rect,
    };
  }

  for (const c of candidates) {
    if (c.kind === 'layout' || !pointInRect(x, y, c.rect)) {
      continue;
    }

    // The base/root panel has no tab/center anchor. Near its edges it offers a
    // split; its center resolves to no anchor, which floats the dragged panel.
    if (c.panelId !== undefined && policy.isBase(c.panelId)) {
      const edge = nearestEdge(x, y, c.rect);
      if (edge.distance > ROOT_PANEL_EDGE_BAND_PX) {
        continue;
      }
      return {
        containerId: c.containerId,
        panelId: c.panelId,
        groupId: c.groupId,
        mode: edge.mode,
        rect: c.rect,
      };
    }

    const inner = innerRect(c.rect, 0.28);
    const inInner = pointInRect(x, y, inner);
    const canTabTarget = c.canTab ?? (c.panelId !== undefined ? policy.canTab(c.panelId) : false);
    if (inInner && canTabTarget) {
      return {
        containerId: c.containerId,
        panelId: c.panelId,
        groupId: c.groupId,
        mode: 'tab',
        rect: c.rect,
      };
    }
    const edge = nearestEdge(x, y, c.rect);
    // Splitting around content is allowed (to place another panel beside it).
    return {
      containerId: c.containerId,
      panelId: c.panelId,
      groupId: c.groupId,
      mode: edge.mode,
      rect: c.rect,
    };
  }
  return null;
}
