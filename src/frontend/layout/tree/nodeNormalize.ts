/**
 * Normalization of individual dock layout nodes: repairs split sizes, drops
 * empty/duplicate tabs and flattens redundant same-axis splits.
 *
 * Pure module: no React, no MobX, no DOM. All functions return new objects;
 * inputs are not mutated.
 */
import { BASE_PANEL_ID, isPanelId, type PanelId } from '../panelIds';
import type { DockNode, DockSplitNode, DockTabGroupNode } from '../types';
import { normalizeSizes } from '../geometry';
import { isSplit, isTabGroup, leafNode } from './nodes';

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
