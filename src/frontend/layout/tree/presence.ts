/**
 * Panel presence operations: the default layout factory and the open/close/
 * toggle of registered panels with last-placement bookkeeping.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, PanelIds, type PanelId } from '../panelIds';
import type { DockNode, DockSplitNode, LastPlacement, LayoutModel, PanelState } from '../types';
import { LAYOUT_SCHEMA_VERSION } from '../types';
import {
  cloneLayout,
  containsPanel,
  detachPanel,
  findOwningTabGroup,
  findPanelPath,
  getFallbackTargetPanelId,
  insertAtTarget,
  leafNode,
} from './primitives';
import { createDefaultPanelState, setPanelOpenState } from './panelState';
import { normalizeLayout } from './normalize';

export function createDefaultLayout(): LayoutModel {
  const content = leafNode(BASE_PANEL_ID);
  const locations = leafNode('locations');
  const tags = leafNode('tags');
  const savedSearches = leafNode('saved-searches');
  const inspector = leafNode('inspector');
  const fileTagsEditor = leafNode('file-tags-editor');
  const fileExtraPropertiesEditor = leafNode('file-extra-properties-editor');
  const fileInfo = leafNode('file-info');

  const leftOutliner: DockSplitNode = {
    kind: 'split',
    id: 'split-outliner',
    axis: 'vertical',
    children: [locations, tags, savedSearches],
    sizes: [1 / 3, 1 / 3, 1 / 3],
  };

  const rightInspector: DockSplitNode = {
    kind: 'split',
    id: 'split-inspector',
    axis: 'vertical',
    children: [inspector, fileTagsEditor, fileExtraPropertiesEditor, fileInfo],
    sizes: [0.4, 0.2, 0.2, 0.2],
  };

  const root: DockSplitNode = {
    kind: 'split',
    id: 'split-main',
    axis: 'horizontal',
    children: [leftOutliner, content, rightInspector],
    sizes: [0.2, 0.6, 0.2],
  };

  const panelState = {} as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    panelState[id] = createDefaultPanelState(true);
  }

  return {
    version: LAYOUT_SCHEMA_VERSION,
    root,
    floatingPanels: [],
    panelState,
    focusedPanelId: BASE_PANEL_ID,
  };
}

export function resetLayout(): LayoutModel {
  return createDefaultLayout();
}

export function openPanelInLayout(layout: LayoutModel, panelId: PanelId, idSeed = 1): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  const state = next.panelState[panelId] ?? createDefaultPanelState(false);
  if (
    state.open &&
    (containsPanel(next.root, panelId) ||
      next.floatingPanels.some((f) => f.panelIds.includes(panelId)))
  ) {
    return next;
  }
  const targetPanelId = getFallbackTargetPanelId(next.root);
  next.root =
    (insertAtTarget(next.root, targetPanelId, panelId, 'tab', idSeed) as DockNode | null) ??
    next.root;
  // If insertion as tab failed because target was base panel in a split leaf, fall back to split-right.
  if (!containsPanel(next.root, panelId)) {
    next.root =
      (insertAtTarget(
        next.root,
        targetPanelId,
        panelId,
        'split-right',
        idSeed,
      ) as DockNode | null) ?? next.root;
  }
  next.panelState = setPanelOpenState(next.panelState, panelId, true, state.lastPlacement);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
}

export function closePanelInLayout(layout: LayoutModel, panelId: PanelId): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  const wasOpen = next.panelState[panelId].open ?? containsPanel(next.root, panelId);
  if (!wasOpen && !containsPanel(next.root, panelId)) {
    return next;
  }
  const path = findPanelPath(next.root, panelId);
  const owning = findOwningTabGroup(next.root, panelId);
  const lastPlacement: LastPlacement | undefined = owning
    ? { containerId: owning.group.id, index: owning.index, mode: 'tab' }
    : path
    ? { containerId: 'root', index: path[path.length - 1] ?? 0, mode: 'replace' }
    : next.panelState[panelId].lastPlacement;
  detachPanel(next, panelId);
  next.panelState = setPanelOpenState(next.panelState, panelId, false, lastPlacement);
  if (next.focusedPanelId === panelId) {
    next.focusedPanelId = BASE_PANEL_ID;
  }
  return normalizeLayout(next).layout;
}

export function togglePanelInLayout(
  layout: LayoutModel,
  panelId: PanelId,
  idSeed = 1,
): LayoutModel {
  const isOpen = layout.panelState[panelId].open ?? containsPanel(layout.root, panelId);
  return isOpen ? closePanelInLayout(layout, panelId) : openPanelInLayout(layout, panelId, idSeed);
}
