import type { PanelId } from './panelIds';
import { canPanelTab, isBasePanel } from './panelIds';
import type { DockDropMode } from './types';
import { pointInRect, type Rect } from './geometry';

export type AnchorKind = DockDropMode;

export interface AnchorHit {
  containerId: string;
  panelId?: PanelId;
  mode: AnchorKind;
  rect: Rect;
}

export interface AnchorCandidate {
  containerId: string;
  panelId?: PanelId;
  rect: Rect;
  /** When false, tab anchor is not allowed. */
  canTab?: boolean;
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

export function resolveDropAnchor(
  x: number,
  y: number,
  candidates: AnchorCandidate[],
  draggingPanelId: PanelId,
): AnchorHit | null {
  if (isBasePanel(draggingPanelId)) {
    return null;
  }
  for (const c of candidates) {
    if (!pointInRect(x, y, c.rect)) {
      continue;
    }
    const inner = innerRect(c.rect, 0.28);
    const inInner = pointInRect(x, y, inner);
    const canTabTarget = c.canTab ?? (c.panelId ? canPanelTab(c.panelId) : false);
    if (inInner && canTabTarget && !isBasePanel(c.panelId ?? draggingPanelId)) {
      return { containerId: c.containerId, panelId: c.panelId, mode: 'tab', rect: c.rect };
    }
    const dxLeft = x - c.rect.left;
    const dxRight = c.rect.left + c.rect.width - x;
    const dyTop = y - c.rect.top;
    const dyBottom = c.rect.top + c.rect.height - y;
    const min = Math.min(dxLeft, dxRight, dyTop, dyBottom);
    let mode: DockDropMode = 'split-left';
    if (min === dxRight) {
      mode = 'split-right';
    } else if (min === dyTop) {
      mode = 'split-top';
    } else if (min === dyBottom) {
      mode = 'split-bottom';
    }
    // Splitting around content is allowed (to place another panel beside it).
    return { containerId: c.containerId, panelId: c.panelId, mode, rect: c.rect };
  }
  return null;
}
