import React, { useCallback } from 'react';
import type { DockNode } from '../../src/frontend/layout/types';
import { getFirstLeaf } from '../../src/frontend/layout/tree';
import { useDockRenderContext } from './DockRoot';
import { DockTabGroup } from './DockTabGroup';
import { DockSplit } from './DockSplit';
import { DockHeaderActions } from './DockHeaderActions';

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
  const { collapseHandles, renderContainerFooter } = useDockRenderContext();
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
          <DockHeaderActions
            className="dock-split__header"
            handle={handle}
            buttonClassName="dock-split__collapse"
          />
          {/* The leaf's own expand control is suppressed; the split owns it. */}
          <DockTabGroup node={leaf} collapsed hideCollapse />
        </div>
      );
    }
    const split = <DockSplit node={node} renderNode={renderNode} />;
    const footer = renderContainerFooter?.(node);
    if (!footer) {
      return split;
    }
    // Container chrome (e.g. the outliner action bar) sits below the split but
    // stays outside the panel tree, so moving or floating panels cannot detach
    // or cover it.
    return (
      <div className="dock-split-with-footer" data-dock-container-id={node.id}>
        {split}
        {footer}
      </div>
    );
  }
  return <DockTabGroup node={node} />;
};

export const DockContainer = React.memo(DockContainerBase);

DockContainer.displayName = 'DockContainer';
