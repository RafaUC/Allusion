import { observer } from 'mobx-react-lite';
import React from 'react';

import {
  DockCollapsedSplit,
  DockSplit,
  DockTabGroup,
  useDockRenderContext,
  type DockNode,
  type DockTabGroupView,
} from 'widgets/dock';
import { getFirstLeaf } from 'widgets/dock/treeQueries';
import { isPanelId, PANEL_METADATA } from './panelIds';

interface DockNodeViewProps {
  node: DockNode;
}

type DockTabGroupNode = Extract<DockNode, { kind: 'tab-group' }>;

function getTabLabel(panelId: string): string {
  return isPanelId(panelId) ? PANEL_METADATA[panelId].title : panelId;
}

/** Shared view mapping for every leaf, collapsed or not. */
function toTabGroupView(leaf: DockTabGroupNode, collapsed: boolean): DockTabGroupView {
  return {
    nodeId: leaf.id,
    tabs: leaf.tabs.slice(),
    tabLabels: Object.fromEntries(leaf.tabs.map((panelId) => [panelId, getTabLabel(panelId)])),
    activeTabId: leaf.activeTabId,
    collapsed,
  };
}

/**
 * App-side reactive router for the dock tree.
 *
 * The widget is presentation-only: it renders the props it receives and does
 * not know about MobX. This observer component reads the reactive dock entities
 * (children, sizes, tabs, active tab, collapsed flags), resolves them into plain
 * view props and renders the matching widget component. Each node gets its own
 * observer, so a change only re-renders the affected node (for example a split
 * resize does not re-render its siblings or the whole tree).
 */
export const DockNodeView = observer(({ node }: DockNodeViewProps) => {
  const { collapseHandles } = useDockRenderContext();

  if (node.hidden) {
    return null;
  }

  if (node.kind === 'tab-group') {
    return <DockTabGroup {...toTabGroupView(node, !!node.collapsed)} />;
  }

  if (node.collapsed) {
    const leaf = getFirstLeaf(node);
    if (!leaf) {
      return null;
    }
    return (
      <DockCollapsedSplit
        splitId={node.id}
        handle={collapseHandles.get(`split:${node.id}`)}
        leaf={toTabGroupView(leaf, true)}
      />
    );
  }

  return (
    <DockSplit
      id={node.id}
      axis={node.axis}
      sizes={node.sizes.slice()}
      panes={node.children.map((child) => ({ node: child, collapsed: !!child.collapsed }))}
      renderNode={renderDockNode}
    />
  );
});

DockNodeView.displayName = 'DockNodeView';

/** Stable node renderer for the widget's recursive split panes. */
export function renderDockNode(node: DockNode): React.ReactNode {
  return <DockNodeView node={node} />;
}
