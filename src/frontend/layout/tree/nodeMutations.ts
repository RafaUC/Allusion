/**
 * Node-level mutations for the dock layout tree: removing, inserting and
 * replacing nodes inside a (cloned) layout draft.
 *
 * Pure module: no React, no MobX, no DOM. Functions return new node trees;
 * the `detachPanel` helper mutates the draft layout it is given by contract.
 */
import { BASE_PANEL_ID, canPanelTab, type PanelId } from '../panelIds';
import type { DockDropMode, DockNode, DockTabGroupNode, LayoutModel } from '../types';
import { splitSpecForMode } from '../geometry';
import { isSplit, isTabGroup, leafNode, makeId } from './nodes';
import { normalizeSplit } from './nodeNormalize';
import { containsPanel, mapTree } from './traversal';

/** Replaces the node with `id` by `replacement`, keeping the rest of the tree. */
export function replaceNodeById(node: DockNode, id: string, replacement: DockNode): DockNode {
  return mapTree(node, (walked) => (walked.id === id ? replacement : walked)) ?? node;
}

// ---------------------------------------------------------------------------
// Node-level mutations
// ---------------------------------------------------------------------------

export function insertPanelIntoTabGroup(
  node: DockTabGroupNode,
  panelId: PanelId,
  index?: number,
): DockTabGroupNode {
  if (node.tabs.includes(panelId)) {
    return { ...node, activeTabId: panelId };
  }
  const tabs = node.tabs.slice();
  const insertAt = index === undefined ? tabs.length : Math.max(0, Math.min(index, tabs.length));
  tabs.splice(insertAt, 0, panelId);
  return { ...node, tabs, activeTabId: panelId };
}

export function removePanelFromNode(node: DockNode, panelId: PanelId): DockNode | null {
  return mapTree(node, (walked) => {
    if (!isTabGroup(walked) || !walked.tabs.includes(panelId)) {
      return walked;
    }
    const tabs = walked.tabs.filter((tab) => tab !== panelId);
    if (tabs.length === 0) {
      return null;
    }
    const activeTabId = walked.activeTabId === panelId ? tabs[0] : walked.activeTabId;
    return { ...walked, tabs, activeTabId };
  });
}

/** Removes a split/tab-group subtree by id, collapsing emptied containers. */
export function removeNodeById(node: DockNode, id: string): DockNode | null {
  return mapTree(node, (walked) =>
    (isSplit(walked) || isTabGroup(walked)) && walked.id === id ? null : walked,
  );
}

/**
 * Removes a panel and hands the space freed by its leaf to a sibling instead of
 * letting normalization spread it across every remaining sibling.
 *
 * Opening a panel splits the space of a donor pane; closing it must give that
 * space back to the same donor, otherwise repeated open/close cycles make one
 * panel grow while the other shrinks. `donorPanelId` is that donor when it is
 * still a sibling; otherwise the nearest sibling (previous, then next) receives
 * the freed share. Removing a tab from a group with other tabs frees no space.
 */
export function removePanelWithDonor(
  node: DockNode,
  panelId: PanelId,
  donorPanelId?: PanelId,
): DockNode | null {
  if (isTabGroup(node)) {
    if (!node.tabs.includes(panelId)) {
      return node;
    }
    const tabs = node.tabs.filter((tab) => tab !== panelId);
    if (tabs.length === 0) {
      return null;
    }
    return {
      ...node,
      tabs,
      activeTabId: node.activeTabId === panelId ? tabs[0] : node.activeTabId,
    };
  }

  const index = node.children.findIndex((child) => containsPanel(child, panelId));
  if (index < 0) {
    return node;
  }
  const removed = removePanelWithDonor(node.children[index], panelId, donorPanelId);
  if (removed) {
    const children = node.children.slice();
    children[index] = removed;
    return normalizeSplit({ ...node, children, sizes: node.sizes });
  }

  // The panel's leaf disappeared: return its share to a sibling.
  const children = node.children.filter((_, i) => i !== index);
  if (children.length === 0) {
    return null;
  }
  const sizes = node.sizes.filter((_, i) => i !== index);
  const donorIndex = donorPanelId
    ? children.findIndex((child) => containsPanel(child, donorPanelId))
    : -1;
  const receiverIndex = donorIndex >= 0 ? donorIndex : index > 0 ? index - 1 : 0;
  sizes[receiverIndex] = (sizes[receiverIndex] ?? 0) + (node.sizes[index] ?? 0);
  return normalizeSplit({ ...node, children, sizes });
}

export function insertPanelIntoGroupById(
  node: DockNode,
  groupId: string,
  panelId: PanelId,
  index?: number,
): DockNode {
  return (
    mapTree(node, (walked) =>
      isTabGroup(walked) && walked.id === groupId
        ? insertPanelIntoTabGroup(walked, panelId, index)
        : walked,
    ) ?? node
  );
}

export function setTabGroupActiveById(node: DockNode, groupId: string, panelId: PanelId): DockNode {
  return (
    mapTree(node, (walked) =>
      isTabGroup(walked) && walked.id === groupId && walked.tabs.includes(panelId)
        ? walked.activeTabId === panelId
          ? walked
          : { ...walked, activeTabId: panelId }
        : walked,
    ) ?? node
  );
}

/**
 * Removes a panel from the dock tree and from every floating record, keeping
 * each float's `activePanelId` valid. `next` must be a cloned draft layout.
 */
export function detachPanel(next: LayoutModel, panelId: PanelId, donorPanelId?: PanelId): void {
  next.root = removePanelWithDonor(next.root, panelId, donorPanelId) ?? next.root;
  next.floatingPanels = next.floatingPanels
    .map((float) => {
      if (!float.panelIds.includes(panelId)) {
        return float;
      }
      const panelIds = float.panelIds.filter((id) => id !== panelId);
      return {
        ...float,
        panelIds,
        activePanelId:
          float.activePanelId === panelId
            ? panelIds[0] ?? float.activePanelId
            : float.activePanelId,
      };
    })
    .filter((float) => float.panelIds.length > 0);
}

/**
 * Places an arbitrary node (used for whole tab groups) beside
 * `targetPanelId` according to a split mode. Tab mode is handled elsewhere
 * (group merge) and is a no-op here.
 */
export function insertNodeAtTarget(
  node: DockNode,
  targetPanelId: PanelId,
  inserted: DockNode,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  const spec = splitSpecForMode(mode);
  if (!spec) {
    return node;
  }
  if (isTabGroup(node)) {
    if (!node.tabs.includes(targetPanelId)) {
      return node;
    }
    const first = spec.before ? inserted : node;
    const second = spec.before ? node : inserted;
    return {
      kind: 'split',
      id: makeId('split', idSeed),
      axis: spec.axis,
      children: [first, second],
      sizes: [0.5, 0.5],
    };
  }
  if (!isSplit(node)) {
    return node;
  }
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (!containsPanel(child, targetPanelId)) {
      continue;
    }
    const next = insertNodeAtTarget(child, targetPanelId, inserted, mode, idSeed);
    if (!next || next === child) {
      return node;
    }
    const children = node.children.slice();
    children[i] = next;
    return { ...node, children };
  }
  return node;
}

/**
 * Inserts a panel beside `targetPanelId` (split modes) or into its tab group
 * (tab mode), descending into the first branch that holds the target.
 */
export function insertAtTarget(
  node: DockNode,
  targetPanelId: PanelId,
  panelId: PanelId,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  const spec = splitSpecForMode(mode);
  if (isTabGroup(node)) {
    if (!node.tabs.includes(targetPanelId)) {
      return node;
    }
    if (mode === 'tab') {
      if (node.tabs.includes(BASE_PANEL_ID) || panelId === BASE_PANEL_ID || !canPanelTab(panelId)) {
        return node;
      }
      const targetIndex = node.tabs.indexOf(targetPanelId);
      return insertPanelIntoTabGroup(node, panelId, targetIndex + 1);
    }
    if (!spec) {
      return node;
    }
    const newLeaf = leafNode(panelId);
    const first = spec.before ? newLeaf : node;
    const second = spec.before ? node : newLeaf;
    return {
      kind: 'split',
      id: makeId('split', idSeed),
      axis: spec.axis,
      children: [first, second],
      sizes: [0.5, 0.5],
    };
  }

  if (isSplit(node)) {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (!containsPanel(child, targetPanelId)) {
        continue;
      }
      const next = insertAtTarget(child, targetPanelId, panelId, mode, idSeed);
      if (next === child) {
        return node;
      }
      const children = node.children.slice();
      children[i] = next as DockNode;
      return { ...node, children };
    }
  }
  return node;
}
