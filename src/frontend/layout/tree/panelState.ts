/**
 * Per-panel presence bookkeeping (`PanelState`) shared by normalization and
 * the open/close operations.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, PanelIds, type PanelId } from '../panelIds';
import type { LastPlacement, LayoutModel, PanelState } from '../types';
import { containsPanel } from './primitives';

export function createDefaultPanelState(open: boolean, lastPlacement?: LastPlacement): PanelState {
  return lastPlacement ? { open, lastPlacement } : { open };
}

export function setPanelOpenState(
  panelState: Record<PanelId, PanelState>,
  panelId: PanelId,
  open: boolean,
  lastPlacement?: LastPlacement,
): Record<PanelId, PanelState> {
  const next = { ...panelState };
  const prev = next[panelId] ?? createDefaultPanelState(open);
  next[panelId] = {
    open,
    lastPlacement: lastPlacement ?? prev.lastPlacement,
  };
  return next;
}

/** Fills in missing panel entries; the base content panel is always open. */
export function ensurePanelState(layout: LayoutModel): LayoutModel {
  const panelState = { ...layout.panelState } as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    if (!panelState[id]) {
      panelState[id] = createDefaultPanelState(containsPanel(layout.root, id));
    }
  }
  // content must always be open
  panelState[BASE_PANEL_ID] = {
    open: true,
    lastPlacement: panelState[BASE_PANEL_ID].lastPlacement,
  };
  return { ...layout, panelState };
}
