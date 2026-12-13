/**
 * Default dock layout DTO and the stable ids of its containers.
 *
 * This is the arrangement used as the reconciliation baseline for persisted
 * payloads. Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, PanelIds, type PanelId } from './panelIds';
import type { DockSplitNode, DockTabGroupNode, LayoutDTO, PanelState } from './types';

export const LEFT_PANELS_SPLIT_ID = 'split-left-panels';

/**
 * Deterministic leaf id. `LayoutStore`'s private `_createLeaf` relies on this
 * exact string to reuse an already registered leaf; changing it would duplicate
 * leaves.
 */
export function getLeafNodeId(panelId: PanelId): string {
  return `leaf-${panelId}`;
}

/**
 * Presence fallback for a panel missing from a persisted payload: everything is
 * closed except the base content panel. The default layout below opens every
 * panel instead; it is the reconciliation baseline, not the missing-entry
 * fallback.
 */
export function defaultPanelState(panelId: PanelId): PanelState {
  return { open: panelId === BASE_PANEL_ID };
}

function leafNode(panelId: PanelId): DockTabGroupNode {
  return {
    kind: 'tab-group',
    id: getLeafNodeId(panelId),
    tabs: [panelId],
    activeTabId: panelId,
  };
}

export function createDefaultLayout(): LayoutDTO {
  const leftPanels: DockSplitNode = {
    kind: 'split',
    id: LEFT_PANELS_SPLIT_ID,
    axis: 'vertical',
    children: [leafNode('locations'), leafNode('tags'), leafNode('saved-searches')],
    sizes: [1 / 3, 1 / 3, 1 / 3],
  };

  const rightInspector: DockSplitNode = {
    kind: 'split',
    id: 'split-inspector',
    axis: 'vertical',
    children: [
      leafNode('inspector'),
      leafNode('file-tags-editor'),
      leafNode('file-extra-properties-editor'),
      leafNode('file-info'),
    ],
    sizes: [0.4, 0.2, 0.2, 0.2],
  };

  const root: DockSplitNode = {
    kind: 'split',
    id: 'split-main',
    axis: 'horizontal',
    children: [leftPanels, leafNode(BASE_PANEL_ID), rightInspector],
    sizes: [0.2, 0.6, 0.2],
  };

  const panelState = {} as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    panelState[id] = { open: true };
  }

  return {
    root,
    floatingPanels: [],
    panelState,
    focusedPanelId: BASE_PANEL_ID,
  };
}
