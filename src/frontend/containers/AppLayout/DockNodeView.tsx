import { observer } from 'mobx-react-lite';
import React, { useMemo, useRef } from 'react';

import {
  DockCollapsedSplit,
  DockSplit,
  DockTabGroup,
  useDockChromeContext,
  type DockNode,
  type DockSplitPaneView,
  type DockTabGroupView,
} from 'widgets/dock';
import { getFirstLeaf } from 'widgets/dock/treeQueries';
import { isPanelId, PANEL_METADATA } from './panelIds';

interface DockNodeViewProps {
  node: DockNode;
}

type DockTabGroupNode = Extract<DockNode, { kind: 'tab-group' }>;
type DockSplitNode = Extract<DockNode, { kind: 'split' }>;

function getTabLabel(panelId: string): string {
  return isPanelId(panelId) ? PANEL_METADATA[panelId].title : panelId;
}

function getTabLabels(tabs: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(tabs.map((panelId) => [panelId, getTabLabel(panelId)]));
}

/**
 * Keeps a plain copy of a reactive array while its elements are unchanged.
 *
 * MobX observable arrays keep the same identity when their contents change, so
 * `React.memo` cannot see the difference through the reference alone. This
 * compares the elements and returns the previous copy until they actually
 * differ, which lets memoized presentational children skip unrelated renders.
 */
function useStableArray<T>(source: readonly T[]): T[] {
  const previousRef = useRef<T[] | null>(null);
  const previous = previousRef.current;
  if (
    previous !== null &&
    previous.length === source.length &&
    previous.every((item, index) => item === source[index])
  ) {
    return previous;
  }
  const next = source.slice();
  previousRef.current = next;
  return next;
}

/** Resolves a reactive tab group into stable plain presentation props. */
function useTabGroupView(leaf: DockTabGroupNode, collapsed: boolean): DockTabGroupView {
  const tabs = useStableArray(leaf.tabs);
  const tabLabels = useMemo(() => getTabLabels(tabs), [tabs]);
  const activeTabId = leaf.activeTabId;
  return useMemo<DockTabGroupView>(
    () => ({ nodeId: leaf.id, tabs, tabLabels, activeTabId, collapsed }),
    [leaf.id, tabs, tabLabels, activeTabId, collapsed],
  );
}

/**
 * App-side reactive router for the dock tree.
 *
 * The widget is presentation-only: it renders the props it receives and does
 * not know about MobX. This observer reads the reactive dock entities
 * (hidden/collapsed flags, children, sizes) and delegates to per-kind observers
 * that resolve them into plain view props. Each node gets its own observer, so
 * a change only re-renders the affected node (for example a split resize does
 * not re-render its siblings or the whole tree).
 */
export const DockNodeView = observer(({ node }: DockNodeViewProps) => {
  if (node.hidden) {
    return null;
  }

  if (node.kind === 'tab-group') {
    return <DockTabGroupNodeView node={node} />;
  }

  if (node.collapsed) {
    return <DockCollapsedSplitNodeView node={node} />;
  }

  return <DockSplitNodeView node={node} />;
});

DockNodeView.displayName = 'DockNodeView';

/** Resolves a tab group's reactive fields into stable plain view props. */
const DockTabGroupNodeView = observer(({ node }: { node: DockTabGroupNode }) => {
  const view = useTabGroupView(node, !!node.collapsed);
  return <DockTabGroup {...view} />;
});

DockTabGroupNodeView.displayName = 'DockTabGroupNodeView';

/** Resolves split flags for every child into plain pane view data. */
const DockSplitNodeView = observer(({ node }: { node: DockSplitNode }) => {
  const sizes = node.sizes.slice();
  const panes: DockSplitPaneView[] = node.children.map((child) => ({
    node: child,
    collapsed: !!child.collapsed,
    hidden: !!child.hidden,
  }));
  return (
    <DockSplit
      id={node.id}
      axis={node.axis}
      sizes={sizes}
      panes={panes}
      renderNode={renderDockNode}
    />
  );
});

DockSplitNodeView.displayName = 'DockSplitNodeView';

/** Resolves a collapsed split's first leaf and its split collapse control. */
const DockCollapsedSplitNodeView = observer(({ node }: { node: DockSplitNode }) => {
  const leaf = getFirstLeaf(node);
  if (!leaf) {
    return null;
  }
  return <DockCollapsedSplitView node={node} leaf={leaf} />;
});

DockCollapsedSplitNodeView.displayName = 'DockCollapsedSplitNodeView';

/** Resolves the collapsed split's chrome and leaf view into plain props. */
const DockCollapsedSplitView = observer(
  ({ node, leaf }: { node: DockSplitNode; leaf: DockTabGroupNode }) => {
    const { collapseHandles } = useDockChromeContext();
    const leafView = useTabGroupView(leaf, true);
    return (
      <DockCollapsedSplit
        splitId={node.id}
        handle={collapseHandles.get(`split:${node.id}`)}
        leaf={leafView}
      />
    );
  },
);

DockCollapsedSplitView.displayName = 'DockCollapsedSplitView';

/** Stable node renderer for the widget's recursive split panes. */
export function renderDockNode(node: DockNode): React.ReactNode {
  return <DockNodeView node={node} />;
}
