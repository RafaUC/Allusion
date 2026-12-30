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

/** Panels that share the collapsible right-side section in the default layouts. */
const RIGHT_PANEL_IDS: readonly PanelId[] = [
  'inspector',
  'tag-summary',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
];

/**
 * Snapshot used by the all-closed mode: only the base content panel stays open,
 * wrapped in the stable main split so it keeps its tree position and stays
 * mounted across mode switches. Closed panels keep no placement, so reopening
 * them falls back to splitting beside the content panel.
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

function createDefaultPanelState(openPanelIds: readonly PanelId[]): Record<PanelId, PanelState> {
  const open = new Set<PanelId>([BASE_PANEL_ID, ...openPanelIds]);
  const panelState = {} as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    panelState[id] = { open: open.has(id) };
  }
  return panelState;
}

/**
 * The right-side panel family starts together in one collapsible section, like
 * the pre-dock Inspector sidebar, and starts collapsed so the content area keeps
 * the room until the user opens it.
 */
function createRightPanelsSplit(): DockSplitNode {
  return {
    kind: 'split',
    id: 'split-inspector',
    axis: 'vertical',
    children: RIGHT_PANEL_IDS.map(leafNode),
    sizes: [0.3, 0.2, 0.15, 0.15, 0.2],
    hidden: true,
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

  const root: DockSplitNode = {
    kind: 'split',
    id: MAIN_SPLIT_ID,
    axis: 'horizontal',
    children: [leftPanels, leafNode(BASE_PANEL_ID), leafNode('groups'), createRightPanelsSplit()],
    sizes: [0.2, 0.45, 0.15, 0.2],
  };

  return {
    root,
    floatingPanels: [],
    panelState: createDefaultPanelState([
      'locations',
      'tags',
      'saved-searches',
      'groups',
      ...RIGHT_PANEL_IDS,
    ]),
    focusedPanelId: BASE_PANEL_ID,
  };
}

/** Slide mode keeps the collapsed right-side section but starts without the left panels. */
export function createSlideDefaultLayout(): LayoutDTO {
  const root: DockSplitNode = {
    kind: 'split',
    id: MAIN_SPLIT_ID,
    axis: 'horizontal',
    children: [leafNode(BASE_PANEL_ID), createRightPanelsSplit()],
    sizes: [0.8, 0.2],
  };

  return {
    root,
    floatingPanels: [],
    panelState: createDefaultPanelState(RIGHT_PANEL_IDS),
    focusedPanelId: BASE_PANEL_ID,
  };
}
