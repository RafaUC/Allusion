import React, { useCallback } from 'react';
import type { DockNode, DockTabGroupNode } from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockTabGroup } from './DockTabGroup';
import { DockSplit } from './DockSplit';
import { DockSplitCollapseOverlay } from './DockSplitCollapseOverlay';

/**
 * Resolves a dock layout node to the matching container component.
 *
 * Every leaf is a tab group; splits only add layout. A collapsed split renders
 * as a single bar showing its first leaf, with the split's expand control in an
 * absolute overlay.
 *
 * Memoized so transient drag updates in DockRoot do not re-render the tree:
 * the node prop only changes when the layout itself changes.
 */
const DockContainerBase = ({ node }: { node: DockNode }) => {
  const { collapseHandles } = useDockRenderContext();
  // Stable across renders so memoized splits keep their identity.
  const renderNode = useCallback((child: DockNode) => <DockContainer node={child} />, []);

  if (node.kind === 'split') {
    if (node.collapsed) {
      const leaf = getFirstLeaf(node);
      if (!leaf) {
        return null;
      }
      const handle = collapseHandles.get(`split:${node.id}`);
      return (
        <div
          className="dock-collapsed-node"
          data-dock-container-id={node.id}
          data-dock-kind="split"
          data-dock-collapsed="true"
          data-dock-collapse-axis={handle?.axis}
        >
          <DockSplitCollapseOverlay handle={handle} />
          {/* The leaf's own expand control is suppressed; the split owns it. */}
          <DockTabGroup node={leaf} collapsed hideCollapse />
        </div>
      );
    }
    return <DockSplit node={node} renderNode={renderNode} />;
  }
  return <DockTabGroup node={node} />;
};

/** First leaf of a subtree, matching the collapse handle key. */
function getFirstLeaf(node: DockNode): DockTabGroupNode | null {
  if (node.kind !== 'split') {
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

export const DockContainer = React.memo(DockContainerBase);

DockContainer.displayName = 'DockContainer';
