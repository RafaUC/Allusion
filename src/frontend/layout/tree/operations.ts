/**
 * Drag/dock operations: docking, moving, merging, floating and resizing of
 * panels and tab groups.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, canPanelFloat, isPanelId, type PanelId } from '../panelIds';
import type {
  DockDropMode,
  DockNode,
  DockTabGroupNode,
  FloatingPanelState,
  LayoutModel,
} from '../types';
import { splitSpecForMode } from '../geometry';
import { setPanelOpenState } from './panelState';
import { normalizeLayoutInPlace } from './normalize';
import { closePanelInLayout } from './presence';
import { cloneLayout, isSplit, isTabGroup, leafNode, makeId } from './nodes';
import {
  detachPanel,
  insertAtTarget,
  insertNodeAtTarget,
  insertPanelIntoGroupById,
  removeNodeById,
  setTabGroupActiveById,
} from './nodeMutations';
import {
  containsPanel,
  findOwningTabGroup,
  findTabGroupById,
  getFallbackTargetPanelId,
  mapTree,
} from './traversal';
import { normalizeNode, normalizeSplitSizes } from './nodeNormalize';

/** Copy of a tab-group node, cut free from its parent's size bookkeeping. */
function copyTabGroupNode(group: DockTabGroupNode): DockTabGroupNode {
  return {
    kind: 'tab-group',
    id: group.id,
    tabs: group.tabs.slice(),
    activeTabId: group.activeTabId,
  };
}

export function dockPanel(
  layout: LayoutModel,
  panelId: PanelId,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  detachPanel(next, panelId);
  const target = containsPanel(next.root, targetPanelId)
    ? targetPanelId
    : getFallbackTargetPanelId(next.root);
  next.root =
    (insertAtTarget(next.root, target, panelId, mode, idSeed) as DockNode | null) ?? next.root;
  if (!containsPanel(next.root, panelId)) {
    next.root =
      (insertAtTarget(
        next.root,
        getFallbackTargetPanelId(next.root),
        panelId,
        'split-right',
        idSeed,
      ) as DockNode | null) ?? next.root;
  }
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayoutInPlace(next).layout;
}

export function undockPanel(
  layout: LayoutModel,
  panelId: PanelId,
  bounds: FloatingPanelState['bounds'],
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID || !canPanelFloat(panelId)) {
    return layout;
  }
  const next = cloneLayout(layout);
  detachPanel(next, panelId);
  next.floatingPanels.push({
    id: makeId('float', idSeed),
    panelIds: [panelId],
    activePanelId: panelId,
    bounds,
    zIndex: 1,
  });
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayoutInPlace(next).layout;
}

export function movePanel(
  layout: LayoutModel,
  panelId: PanelId,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  if (panelId === targetPanelId) {
    // A panel dropped on its own split anchor cannot be duplicated. When that
    // panel is a tab, detach it from its group and split it against the rest of
    // the group instead of ignoring the drop.
    const owner = findOwningTabGroup(layout.root, panelId);
    if (!owner || mode === 'tab') {
      return layout;
    }
    const sibling = owner.group.tabs.find((id) => id !== panelId);
    if (!sibling) {
      return layout;
    }
    return dockPanel(layout, panelId, sibling, mode, idSeed);
  }
  return dockPanel(layout, panelId, targetPanelId, mode, idSeed);
}

/**
 * Moves a single panel into a tab group at a specific tab index.
 * Handles both cross-group moves and reordering inside the same group.
 */
export function movePanelToTabGroup(
  layout: LayoutModel,
  panelId: PanelId,
  targetGroupId: string,
  index: number,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  if (!findTabGroupById(layout.root, targetGroupId)) {
    return layout;
  }
  const owner = findOwningTabGroup(layout.root, panelId);
  if (owner && owner.group.id === targetGroupId) {
    // Reorder inside the same group: the insertion slot was measured against
    // the current tab order, so compensate when removing the tab.
    let insertAt = Math.max(0, Math.min(index, owner.group.tabs.length));
    if (owner.index < insertAt) {
      insertAt -= 1;
    }
    return reorderTab(layout, targetGroupId, panelId, insertAt);
  }
  const next = cloneLayout(layout);
  detachPanel(next, panelId);
  const updated = insertPanelIntoGroupById(next.root, targetGroupId, panelId, index);
  next.root = updated;
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayoutInPlace(next).layout;
}

/**
 * Merges every tab of `sourceGroupId` into `targetGroupId` (optionally at a
 * tab index) and removes the now-empty source group from the tree.
 */
export function mergeTabGroups(
  layout: LayoutModel,
  sourceGroupId: string,
  targetGroupId: string,
  index?: number,
): LayoutModel {
  if (sourceGroupId === targetGroupId) {
    return layout;
  }
  const source = findTabGroupById(layout.root, sourceGroupId);
  const target = findTabGroupById(layout.root, targetGroupId);
  if (!source || !target) {
    return layout;
  }
  const movingTabs = source.tabs.filter((id) => id !== BASE_PANEL_ID);
  if (movingTabs.length === 0) {
    return layout;
  }
  const next = cloneLayout(layout);
  const withoutSource = removeNodeById(next.root, sourceGroupId);
  if (!withoutSource || !findTabGroupById(withoutSource, targetGroupId)) {
    return layout;
  }
  let insertAt =
    index === undefined ? target.tabs.length : Math.max(0, Math.min(index, target.tabs.length));
  let root = withoutSource;
  for (const tabId of movingTabs) {
    root = insertPanelIntoGroupById(root, targetGroupId, tabId, insertAt);
    insertAt += 1;
  }
  next.root = setTabGroupActiveById(root, targetGroupId, movingTabs[0]);
  for (const tabId of movingTabs) {
    next.panelState = setPanelOpenState(next.panelState, tabId, true);
  }
  next.focusedPanelId = movingTabs[0];
  return normalizeLayoutInPlace(next).layout;
}

/**
 * Moves a whole tab group (all its tabs) beside a target panel, keeping the
 * group as a single node. Used when a group is dropped on a split anchor.
 */
export function moveTabGroup(
  layout: LayoutModel,
  groupId: string,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (mode === 'tab') {
    return layout;
  }
  const group = findTabGroupById(layout.root, groupId);
  if (!group || group.tabs.includes(targetPanelId) || !containsPanel(layout.root, targetPanelId)) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup || !containsPanel(withoutGroup, targetPanelId)) {
    return layout;
  }
  const nextRoot = insertNodeAtTarget(
    withoutGroup,
    targetPanelId,
    copyTabGroupNode(group),
    mode,
    idSeed,
  );
  // insertNodeAtTarget returns the input unchanged when no insertion happened.
  if (!nextRoot || nextRoot === withoutGroup) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = nextRoot;
  next.focusedPanelId = group.activeTabId;
  return normalizeLayoutInPlace(next).layout;
}

/** Default ratio used when docking a panel/group to an outer layout edge. */
const LAYOUT_EDGE_SIZE = 0.25;

/** Wraps the whole layout root in an extra split with `inserted` on one side. */
function wrapRootAtEdge(
  root: DockNode,
  inserted: DockNode,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  const spec = splitSpecForMode(mode);
  if (!spec) {
    return null;
  }
  const children = spec.before ? [inserted, root] : [root, inserted];
  const sizes = spec.before
    ? [LAYOUT_EDGE_SIZE, 1 - LAYOUT_EDGE_SIZE]
    : [1 - LAYOUT_EDGE_SIZE, LAYOUT_EDGE_SIZE];
  return normalizeNode({
    kind: 'split',
    id: makeId('split', idSeed),
    axis: spec.axis,
    children,
    sizes,
  });
}

/**
 * Docks a single panel to an outer edge of the layout, spanning the full
 * height (left/right) or full width (top/bottom).
 */
export function dockPanelToLayoutEdge(
  layout: LayoutModel,
  panelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID || mode === 'tab') {
    return layout;
  }
  const next = cloneLayout(layout);
  // Prunes the panel from the tree and cleans stale float records in one step.
  detachPanel(next, panelId);
  const wrapped = wrapRootAtEdge(next.root, leafNode(panelId), mode, idSeed);
  if (!wrapped) {
    return layout;
  }
  next.root = wrapped;
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayoutInPlace(next).layout;
}

/** Docks a whole tab group to an outer edge of the layout. */
export function dockTabGroupToLayoutEdge(
  layout: LayoutModel,
  groupId: string,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (mode === 'tab') {
    return layout;
  }
  const group = findTabGroupById(layout.root, groupId);
  if (!group) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup) {
    return layout;
  }
  const wrapped = wrapRootAtEdge(withoutGroup, copyTabGroupNode(group), mode, idSeed);
  if (!wrapped) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = wrapped;
  next.focusedPanelId = group.activeTabId;
  return normalizeLayoutInPlace(next).layout;
}

/**
 * Undocks every tab of a group into a single floating panel. Used when a group
 * is dropped without a valid anchor.
 */
export function undockTabGroup(
  layout: LayoutModel,
  groupId: string,
  bounds: FloatingPanelState['bounds'],
  idSeed = 1,
): LayoutModel {
  const group = findTabGroupById(layout.root, groupId);
  if (!group) {
    return layout;
  }
  const panelIds = group.tabs.filter((id) => id !== BASE_PANEL_ID && canPanelFloat(id));
  if (panelIds.length === 0) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup) {
    return layout;
  }
  const activePanelId = panelIds.includes(group.activeTabId) ? group.activeTabId : panelIds[0];
  const next = cloneLayout(layout);
  next.root = withoutGroup;
  for (const id of panelIds) {
    // Also clears stale float records holding the panel. In a consistent
    // layout the moving panels only live in the tree, so this is defensive.
    detachPanel(next, id);
  }
  next.floatingPanels.push({
    id: makeId('float', idSeed),
    panelIds,
    activePanelId,
    bounds,
    zIndex: 1,
  });
  for (const id of panelIds) {
    next.panelState = setPanelOpenState(next.panelState, id, true);
  }
  next.focusedPanelId = activePanelId;
  return normalizeLayoutInPlace(next).layout;
}

export function resizeSplit(layout: LayoutModel, splitId: string, sizes: number[]): LayoutModel {
  const next = cloneLayout(layout);
  next.root =
    mapTree(next.root, (node) => {
      if (isSplit(node) && node.id === splitId && sizes.length === node.children.length) {
        return { ...node, sizes: normalizeSplitSizes(sizes, sizes.length) };
      }
      return node;
    }) ?? next.root;
  return next;
}

export function activateTab(layout: LayoutModel, groupId: string, panelId: PanelId): LayoutModel {
  const next = cloneLayout(layout);
  next.root =
    mapTree(next.root, (node) =>
      isTabGroup(node) && node.id === groupId && node.tabs.includes(panelId)
        ? { ...node, activeTabId: panelId }
        : node,
    ) ?? next.root;
  next.focusedPanelId = panelId;
  return next;
}

export function closeTab(layout: LayoutModel, panelId: PanelId): LayoutModel {
  return closePanelInLayout(layout, panelId);
}

export function focusPanel(layout: LayoutModel, panelId: PanelId): LayoutModel {
  if (!isPanelId(panelId)) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.focusedPanelId = panelId;
  return next;
}

export function reorderTab(
  layout: LayoutModel,
  groupId: string,
  panelId: PanelId,
  targetIndex: number,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  let changed = false;
  next.root =
    mapTree(next.root, (node) => {
      if (isTabGroup(node) && node.id === groupId && node.tabs.includes(panelId)) {
        const tabs = node.tabs.filter((id) => id !== panelId);
        const index = Math.max(0, Math.min(tabs.length, Math.round(targetIndex)));
        tabs.splice(index, 0, panelId);
        if (tabs.join('|') !== node.tabs.join('|')) {
          changed = true;
        }
        return { ...node, tabs };
      }
      return node;
    }) ?? next.root;
  return changed ? normalizeLayoutInPlace(next).layout : layout;
}
