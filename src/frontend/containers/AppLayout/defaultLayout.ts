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
 * Stable root split id. Every layout mode keeps the base content leaf inside a
 * split with this id so a mode switch reuses the same content pane instead of
 * remounting the gallery (and its slide-mode transitions).
 */
export const MAIN_SPLIT_ID = 'split-main';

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

/**
 * Snapshot used by the slide and all-closed modes: only the base content panel
 * stays open, wrapped in the stable main split so both modes render the content
 * leaf at the same tree position as the normal layout. That keeps the content
 * panel mounted across mode switches. Closed panels keep no placement, so
 * reopening them falls back to splitting beside the content panel.
 */
export function createContentOnlyLayout(): LayoutDTO {
  const panelState = {} as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    panelState[id] = { open: id === BASE_PANEL_ID };
  }
  return {
    root: {
      kind: 'split',
      id: MAIN_SPLIT_ID,
      axis: 'horizontal',
      children: [leafNode(BASE_PANEL_ID)],
      sizes: [1],
    },
    floatingPanels: [],
    panelState,
    focusedPanelId: BASE_PANEL_ID,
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
    id: MAIN_SPLIT_ID,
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
