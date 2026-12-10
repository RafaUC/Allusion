/**
 * Pure selectors for the layout model. No React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, PANEL_CAPABILITIES, PanelIds, type PanelId } from './panelIds';
import { containsPanel, getPanelIdsFromNode } from './tree';
import type { DockNode, LayoutModel } from './types';

export function isPanelPlaced(layout: LayoutModel, panelId: PanelId): boolean {
  return (
    containsPanel(layout.root, panelId) ||
    layout.floatingPanels.some((f) => f.panelIds.includes(panelId))
  );
}

export function isPanelOpen(layout: LayoutModel, panelId: PanelId): boolean {
  const state = layout.panelState[panelId] as { open: boolean } | undefined;
  return state ? state.open : isPanelPlaced(layout, panelId);
}

export function listHideablePanels(): PanelId[] {
  return PanelIds.filter((id) => PANEL_CAPABILITIES[id].canHide);
}

export function openPanelIds(layout: LayoutModel): PanelId[] {
  return PanelIds.filter((id) => isPanelOpen(layout, id));
}

export interface PanelVisibilityEntry {
  id: PanelId;
  open: boolean;
}

export function panelVisibilityEntries(layout: LayoutModel): PanelVisibilityEntry[] {
  return listHideablePanels().map((id) => ({ id, open: isPanelOpen(layout, id) }));
}

export function getActiveTab(node: DockNode): PanelId | undefined {
  if (node.kind === 'tab-group') {
    return node.activeTabId;
  }
  if (node.kind === 'split') {
    for (const child of node.children) {
      const found = getActiveTab(child);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

export function getPlacedPanelIds(layout: LayoutModel): PanelId[] {
  const ids = new Set<PanelId>(getPanelIdsFromNode(layout.root));
  for (const float of layout.floatingPanels) {
    for (const id of float.panelIds) {
      ids.add(id);
    }
  }
  // base is always considered placed conceptually
  ids.add(BASE_PANEL_ID);
  return PanelIds.filter((id) => ids.has(id));
}
