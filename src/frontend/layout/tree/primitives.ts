/**
 * Structural primitives for the dock layout tree: construction, traversal,
 * normalization of individual nodes, and node-level mutations.
 *
 * Pure module: no React, no MobX, no DOM. All functions return new objects;
 * inputs are not mutated.
 */
import { BASE_PANEL_ID, canPanelTab, isPanelId, type PanelId } from '../panelIds';
import type {
  DockDropMode,
  DockNode,
  DockSplitNode,
  DockTabGroupNode,
  LayoutModel,
} from '../types';
import { normalizeSizes, splitSpecForMode } from '../geometry';

/** A leaf holding a single panel. Every leaf of the tree uses this shape. */
export function leafNode(panelId: PanelId, collapsed = false): DockTabGroupNode {
  return {
    kind: 'tab-group',
    id: `leaf-${panelId}`,
    tabs: [panelId],
    activeTabId: panelId,
    ...(collapsed ? { collapsed: true as const } : {}),
  };
}

export function makeId(prefix: string, seed: number): string {
  return `${prefix}-${seed}`;
}

export function cloneLayout(layout: LayoutModel): LayoutModel {
  // Layout is JSON-safe by contract; structured clone keeps this pure and simple.
  return JSON.parse(JSON.stringify(layout)) as LayoutModel;
}

export function isSplit(node: DockNode): node is DockSplitNode {
  return node.kind === 'split';
}

export function isTabGroup(node: DockNode): node is DockTabGroupNode {
  return node.kind === 'tab-group';
}

/** Depth-first, pre-order iteration over every node of the tree. */
export function* walkTree(node: DockNode): Generator<DockNode> {
  yield node;
  if (isSplit(node)) {
    for (const child of node.children) {
      yield* walkTree(child);
    }
  }
}

/**
 * Rebuilds a tree bottom-up. `visit` receives each node after its children
 * were rebuilt (splits re-run through `normalizeSplit`) and returns the
 * replacement node, or `null` to remove it; a parent split drops removed
 * children and collapses when emptied.
 *
 * Unchanged subtrees may come back as new but equal objects, so callers that
 * need a "did anything change" signal must compare by value, not reference.
 */
export function mapTree(
  node: DockNode,
  visit: (node: DockNode) => DockNode | null,
): DockNode | null {
  if (isSplit(node)) {
    const children: DockNode[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < node.children.length; i++) {
      const child = mapTree(node.children[i], visit);
      if (child) {
        children.push(child);
        sizes.push(node.sizes[i] ?? 1);
      }
    }
    if (children.length === 0) {
      return null;
    }
    const rebuilt = normalizeSplit({ ...node, children, sizes });
    return rebuilt ? visit(rebuilt) : null;
  }
  return visit(node);
}

// ---------------------------------------------------------------------------
// Normalization of individual nodes
// ---------------------------------------------------------------------------

/**
 * Normalizes split sizes, mapping missing/invalid/non-positive entries to a
 * fallback of 1 so a corrupt persisted ratio cannot zero out a pane.
 */
export function normalizeSplitSizes(sizes: number[], count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const safe = Array.from({ length: count }, (_, i) => {
    const value = sizes[i];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;
  });
  return normalizeSizes(safe);
}

export function normalizeSplit(node: DockSplitNode): DockNode | null {
  const children: DockNode[] = [];
  const sizes: number[] = [];
  for (let i = 0; i < node.children.length; i++) {
    const child = normalizeNode(node.children[i]);
    if (child) {
      children.push(child);
      sizes.push(node.sizes[i] ?? 1);
    }
  }
  if (children.length === 0) {
    return null;
  }
  if (children.length === 1) {
    return children[0];
  }
  // Flatten same-axis splits for a simpler tree.
  const flatChildren: DockNode[] = [];
  const flatSizes: number[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const size = sizes[i];
    // A collapsed same-axis child is kept as its own node so its collapse
    // state survives normalization; flattening it would lose the flag.
    if (isSplit(child) && child.axis === node.axis && !child.collapsed) {
      for (let j = 0; j < child.children.length; j++) {
        flatChildren.push(child.children[j]);
        flatSizes.push(size * (child.sizes[j] ?? 1 / child.children.length));
      }
    } else {
      flatChildren.push(child);
      flatSizes.push(size);
    }
  }
  return {
    kind: 'split',
    id: node.id,
    axis: node.axis,
    children: flatChildren,
    sizes: normalizeSplitSizes(flatSizes, flatChildren.length),
    ...(node.collapsed ? { collapsed: true as const } : {}),
  };
}

export function normalizeTabGroup(node: DockTabGroupNode): DockNode | null {
  const seen = new Set<PanelId>();
  const tabs: PanelId[] = [];
  for (const tab of node.tabs) {
    if (!isPanelId(tab) || seen.has(tab)) {
      continue;
    }
    seen.add(tab);
    tabs.push(tab);
  }
  if (tabs.length === 0) {
    return null;
  }
  // The base content panel is a leaf of its own; it never shares a tab strip.
  const contents = tabs.filter((tab) => tab !== BASE_PANEL_ID);
  if (contents.length === 0) {
    return leafNode(BASE_PANEL_ID, node.collapsed);
  }
  const activeTabId = contents.includes(node.activeTabId) ? node.activeTabId : contents[0];
  return {
    kind: 'tab-group',
    id: node.id,
    tabs: contents,
    activeTabId,
    ...(node.collapsed ? { collapsed: true as const } : {}),
  };
}

export function normalizeNode(node: DockNode): DockNode | null {
  if (isTabGroup(node)) {
    return normalizeTabGroup(node);
  }
  if (isSplit(node)) {
    return normalizeSplit(node);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Traversal queries
// ---------------------------------------------------------------------------

/** First leaf of a subtree, matching the collapse handle key. */
export function getFirstLeaf(node: DockNode): DockTabGroupNode | null {
  if (isTabGroup(node)) {
    return node;
  }
  for (const child of node.children) {
    const leaf = getFirstLeaf(child);
    if (leaf) {
      return leaf;
    }
  }
  return null;
}

export function getPanelIdsFromNode(node: DockNode): PanelId[] {
  return collectPanelIds(node);
}

export function collectPanelIds(node: DockNode, out: PanelId[] = []): PanelId[] {
  for (const walked of walkTree(node)) {
    if (isTabGroup(walked)) {
      out.push(...walked.tabs);
    }
  }
  return out;
}

export function containsPanel(node: DockNode, panelId: PanelId): boolean {
  // Direct walk (no intermediate arrays): this is queried per node by the
  // collapse-handle pass and by every dock operation guard.
  if (isTabGroup(node)) {
    return node.tabs.includes(panelId);
  }
  return node.children.some((child) => containsPanel(child, panelId));
}

export function collectDuplicatePanelIds(node: DockNode): PanelId[] {
  const seen = new Set<PanelId>();
  const dupes = new Set<PanelId>();
  for (const id of collectPanelIds(node)) {
    if (seen.has(id)) {
      dupes.add(id);
    } else {
      seen.add(id);
    }
  }
  return [...dupes];
}

export function findPanelPath(
  node: DockNode,
  panelId: PanelId,
  path: number[] = [],
): number[] | undefined {
  if (isTabGroup(node)) {
    return node.tabs.includes(panelId) ? path : undefined;
  }
  for (let i = 0; i < node.children.length; i++) {
    const found = findPanelPath(node.children[i], panelId, [...path, i]);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function findOwningTabGroup(
  node: DockNode,
  panelId: PanelId,
): { group: DockTabGroupNode; index: number } | undefined {
  for (const walked of walkTree(node)) {
    if (!isTabGroup(walked)) {
      continue;
    }
    const index = walked.tabs.indexOf(panelId);
    if (index >= 0) {
      return { group: walked, index };
    }
  }
  return undefined;
}

export function findTabGroupById(node: DockNode, groupId: string): DockTabGroupNode | undefined {
  for (const walked of walkTree(node)) {
    if (isTabGroup(walked) && walked.id === groupId) {
      return walked;
    }
  }
  return undefined;
}

/** Finds any split or tab group by its container id. */
export function findNodeById(node: DockNode, id: string): DockNode | undefined {
  for (const walked of walkTree(node)) {
    if (walked.id === id) {
      return walked;
    }
  }
  return undefined;
}

/** Walks a chain of split child indices; returns the node at the end. */
export function getNodeAtPath(node: DockNode, path: number[]): DockNode | undefined {
  let current: DockNode = node;
  for (const index of path) {
    if (!isSplit(current) || index < 0 || index >= current.children.length) {
      return undefined;
    }
    current = current.children[index];
  }
  return current;
}

/** Replaces the node with `id` by `replacement`, keeping the rest of the tree. */
export function replaceNodeById(node: DockNode, id: string, replacement: DockNode): DockNode {
  return mapTree(node, (walked) => (walked.id === id ? replacement : walked)) ?? node;
}

/** Display label for a collapsed node: the first leaf's active tab. */
export function getFirstLeafLabel(node: DockNode): string {
  const leaf = getFirstLeaf(node);
  if (!leaf) {
    return '';
  }
  return leaf.tabs.includes(leaf.activeTabId) ? leaf.activeTabId : leaf.tabs[0] ?? '';
}

/** Target for operations that cannot resolve a real target panel. */
export function getFallbackTargetPanelId(root: DockNode): PanelId {
  if (containsPanel(root, BASE_PANEL_ID)) {
    return BASE_PANEL_ID;
  }
  const ids = collectPanelIds(root);
  return ids[0] ?? BASE_PANEL_ID;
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
