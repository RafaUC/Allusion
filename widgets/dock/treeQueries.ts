/**
 * Presentation-generic tree queries for the dock widget. No React, no MobX,
 * no DOM.
 */
import type { DockNode, DockTabGroupNode } from './types';

/** First leaf of a subtree, matching the collapse handle key. */
export function getFirstLeaf<P extends string = string>(
  node: DockNode<P>,
): DockTabGroupNode<P> | null {
  if (node.kind === 'tab-group') {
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

/** Active tab of a group, falling back to the first tab when it is stale. */
export function getActiveTabId<P extends string = string>(
  tabs: readonly P[],
  activeTabId: P,
): P | undefined {
  return tabs.includes(activeTabId) ? activeTabId : tabs[0];
}

/** Display label for a collapsed node: the first leaf's active tab. */
export function getFirstLeafLabel<P extends string = string>(node: DockNode<P>): string {
  const leaf = getFirstLeaf(node);
  if (!leaf) {
    return '';
  }
  return getActiveTabId(leaf.tabs, leaf.activeTabId) ?? '';
}
