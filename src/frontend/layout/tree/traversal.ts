/**
 * Tree traversal and query helpers for the dock layout tree: pre-order walking,
 * bottom-up rebuilding, and read-only lookups by node id or panel id.
 *
 * Pure module: no React, no MobX, no DOM. All functions return new objects;
 * inputs are not mutated.
 */
import { BASE_PANEL_ID, type PanelId } from '../panelIds';
import type { DockNode, DockTabGroupNode } from '../types';
import { isSplit, isTabGroup } from './nodes';
import { normalizeSplit } from './nodeNormalize';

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
