/**
 * Node construction, type guards and cloning for the dock layout tree.
 *
 * Pure module: no React, no MobX, no DOM. All functions return new objects;
 * inputs are not mutated.
 */
import type { PanelId } from '../panelIds';
import type { DockNode, DockSplitNode, DockTabGroupNode, LayoutModel } from '../types';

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
