import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type {
  DockCollapseHandle,
  DockNode,
  DockSplitNode,
  DockTabGroupNode,
} from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockPanel } from './DockPanel';
import { DockTabs } from './DockTabs';
import { DockResizeHandle } from './DockResizeHandle';
import { DockCollapseButton } from './DockCollapseButton';
import {
  MIN_SPLIT_RATIO,
  normalizePaneGrow,
  normalizeSizes,
} from '../../src/frontend/layout/geometry';

// Matches the fixed action sizing in dock.scss: 1.5rem buttons, 0.125rem gaps
// and 0.25rem header padding. Split collapse overlays that share a corner stack
// leftwards in header slots so their controls stay beside the leaf's actions.
const HEADER_ACTION_SIZE = 1.5;
const HEADER_ACTION_GAP = 0.125;
const HEADER_PADDING = 0.25;
/** Thickness of a collapsed leaf rail; controls shift left to clear it. */
const COLLAPSED_LEAF_SIZE = 1.75;

/** Right offset of a split collapse overlay in its leaf's header slot. */
function getSplitCollapseRight(slot: number, leafCollapsed: boolean): string {
  const offset =
    HEADER_PADDING +
    (leafCollapsed ? COLLAPSED_LEAF_SIZE : 0) +
    slot * (HEADER_ACTION_SIZE + HEADER_ACTION_GAP);
  return `${offset}rem`;
}

interface DockSplitPaneProps {
  node: DockNode;
  axis: DockSplitNode['axis'];
  /**
   * Share of the space left after collapsed siblings, normalized to 1 across
   * the rendered panes (see `DockSplit`). Flexbox only distributes a fraction of
   * the free space when the grow factors sum to less than one, so this must add
   * up to 1 or the sibling of a collapsed pane leaves a gap.
   */
  grow: number;
  index: number;
  isLast: boolean;
  onResizePane: (index: number, deltaPx: number) => void;
  onResizePaneStart: (index: number) => void;
  onResizePaneEnd: (index: number) => void;
}

/**
 * Invisible overlay that hosts a split's collapse control at its top-right
 * corner. It consumes no layout space and lets pointer events through; only
 * the button itself is interactive.
 */
const DockSplitCollapseOverlay = React.memo(
  ({ handle, right }: { handle: DockCollapseHandle | undefined; right?: string }) => {
    if (!handle) {
      return null;
    }
    const headerStyle = {
      ...(right ? { '--dock-split-collapse-right': right } : {}),
    } as React.CSSProperties;
    return (
      <div className="dock-split__header" style={headerStyle}>
        <DockCollapseButton handle={handle} className="dock-split__collapse" />
      </div>
    );
  },
);

DockSplitCollapseOverlay.displayName = 'DockSplitCollapseOverlay';

const DockSplitPane = React.memo(
  ({
    node,
    axis,
    grow,
    index,
    isLast,
    onResizePane,
    onResizePaneStart,
    onResizePaneEnd,
  }: DockSplitPaneProps) => {
    // Collapsed panes are sized by CSS along the split axis; an inline ratio
    // would fight the fixed rail/bar thickness. Non-collapsed panes expose their
    // normalized ratio as a custom property; CSS turns it into a grow factor
    // over a zero basis so the space freed by a collapsed sibling is reclaimed.
    const isCollapsed = !!node.collapsed;
    const style = isCollapsed ? undefined : ({ '--dock-pane-grow': grow } as React.CSSProperties);

    const paneClassName = ['dock-split__pane', isCollapsed ? 'dock-split__pane--collapsed' : '']
      .filter(Boolean)
      .join(' ');

    const handleResize = useCallback(
      (deltaPx: number) => {
        onResizePane(index, deltaPx);
      },
      [index, onResizePane],
    );

    const handleResizeStart = useCallback(() => {
      onResizePaneStart(index);
    }, [index, onResizePaneStart]);

    const handleResizeEnd = useCallback(() => {
      onResizePaneEnd(index);
    }, [index, onResizePaneEnd]);

    return (
      <>
        <div className={paneClassName} style={style}>
          <DockContainer node={node} />
        </div>
        {!isLast ? (
          <DockResizeHandle
            axis={axis}
            onResize={handleResize}
            onResizeStart={handleResizeStart}
            onResizeEnd={handleResizeEnd}
          />
        ) : null}
      </>
    );
  },
);

DockSplitPane.displayName = 'DockSplitPane';

/**
 * Resolves a dock layout node to the matching container component.
 * Memoized so transient drag updates in DockRoot do not re-render the tree:
 * the node prop only changes when the layout itself changes.
 */
const DockContainerBase = ({ node }: { node: DockNode }) => {
  const { collapseHandles } = useDockRenderContext();
  if (node.kind === 'split') {
    if (node.collapsed) {
      // A collapsed split becomes one bar: render only its first leaf. The
      // split's own expand control stays in an absolute overlay so it survives
      // the collapse, while the leaf's own control is suppressed.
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
          {leaf.kind === 'tab-group' ? (
            <DockTabGroup node={leaf} collapsed hideCollapse />
          ) : (
            <DockPanel panelId={leaf.panelId} isActive collapsed hideCollapse />
          )}
        </div>
      );
    }
    return <DockSplit node={node} />;
  }
  if (node.kind === 'tab-group') {
    return <DockTabGroup node={node} />;
  }
  return <DockPanel panelId={node.panelId} isActive collapsed={node.collapsed} />;
};

type DockLeafNode = Exclude<DockNode, DockSplitNode>;

/** First panel/tab-group leaf of a subtree, matching the collapse handle key. */
function getFirstLeaf(node: DockNode): DockLeafNode | null {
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

/**
 * Renders a tab-group node and keeps dock anchor hit-testing in sync with its bounds.
 */
interface DockTabGroupProps {
  node: DockTabGroupNode;
  /** Render collapsed even when the node flag is not set (collapsed split bar). */
  collapsed?: boolean;
  /** Suppress the group's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

const DockTabGroup = React.memo(({ node, collapsed, hideCollapse }: DockTabGroupProps) => {
  const { layoutStore, renderPanel, registerCandidate } = useDockRenderContext();
  const isCollapsed = collapsed ?? !!node.collapsed;
  const containerRef = useRef<HTMLDivElement>(null);
  const activePanelId = node.tabs.includes(node.activeTabId) ? node.activeTabId : node.tabs[0];
  const candidateKey = `group:${node.id}`;

  const syncAnchorCandidate = useCallback(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    registerCandidate(candidateKey, {
      containerId: node.id,
      panelId: activePanelId,
      groupId: node.id,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      canTab: true,
    });
  }, [activePanelId, candidateKey, node.id, registerCandidate]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    syncAnchorCandidate();
    const resizeObserver = new ResizeObserver(syncAnchorCandidate);
    resizeObserver.observe(element);
    window.addEventListener('resize', syncAnchorCandidate);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', syncAnchorCandidate);
      registerCandidate(candidateKey, null);
    };
  }, [candidateKey, registerCandidate, syncAnchorCandidate]);

  const handleActivateTab = useCallback(
    (panelId: DockTabGroupNode['activeTabId']) => {
      layoutStore.activateTab(node.id, panelId);
    },
    [layoutStore, node.id],
  );

  const handleCloseTab = useCallback(
    (panelId: DockTabGroupNode['activeTabId']) => {
      layoutStore.closeTab(panelId);
    },
    [layoutStore],
  );

  const handleReorderTab = useCallback(
    (panelId: DockTabGroupNode['activeTabId'], targetIndex: number) => {
      layoutStore.reorderTab(node.id, panelId, targetIndex);
    },
    [layoutStore, node.id],
  );

  const groupClassName = ['dock-tab-group', isCollapsed ? 'dock-tab-group--collapsed' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={groupClassName}
      data-dock-container-id={node.id}
      data-dock-kind="tab-group"
      data-dock-collapsed={isCollapsed ? 'true' : undefined}
    >
      {node.tabs.length > 1 && (
        <DockTabs
          groupId={node.id}
          tabs={node.tabs}
          activeTabId={activePanelId}
          onActivate={handleActivateTab}
          onClose={handleCloseTab}
          onReorder={handleReorderTab}
          hideCollapse={hideCollapse}
        />
      )}
      <div className="dock-tab-group__content">
        {node.tabs.map((tabId) => {
          const isActive = tabId === activePanelId;
          return (
            <DockTabPanelView
              key={tabId}
              panelId={tabId}
              groupId={node.id}
              isActive={isActive}
              renderPanel={renderPanel}
            />
          );
        })}
      </div>
    </div>
  );
});

DockTabGroup.displayName = 'DockTabGroup';

interface DockTabPanelViewProps {
  panelId: DockTabGroupNode['tabs'][number];
  groupId: string;
  isActive: boolean;
  renderPanel: ReturnType<typeof useDockRenderContext>['renderPanel'];
}

/**
 * Keeps every tab panel mounted so local panel state survives tab switches.
 * Visibility is driven by an explicit modifier class instead of the HTML
 * `hidden` attribute: the dock styles rely on flex layout, and author-level
 * `display` rules can otherwise override the UA rule for `[hidden]`.
 */
const DockTabPanelView = React.memo(
  ({ panelId, groupId, isActive, renderPanel }: DockTabPanelViewProps) => {
    const renderContent = useCallback(() => {
      return renderPanel({ panelId, isActive });
    }, [isActive, panelId, renderPanel]);

    const className = ['dock-tab-panel', isActive ? 'dock-tab-panel--active' : '']
      .filter(Boolean)
      .join(' ');

    return (
      <div className={className} data-dock-tab-panel={panelId}>
        <DockPanel
          panelId={panelId}
          groupId={groupId}
          isActive={isActive}
          renderContent={renderContent}
        />
      </div>
    );
  },
);

DockTabPanelView.displayName = 'DockTabPanelView';

/**
 * Renders a split node and translates resize-handle deltas into normalized sizes.
 */
const DockSplit = React.memo(({ node }: { node: DockSplitNode }) => {
  const { layoutStore, collapseHandles, splitSlotByNode } = useDockRenderContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const rectSizeRef = useRef(0);
  // Pointer drags report a cumulative delta from drag start. We capture the
  // base sizes on start so the split tracks the cursor exactly (no incremental
  // drift/lag across renders). Keyboard resizes have no start/end and are
  // treated as incremental steps from the latest sizes.
  const dragBaseSizesRef = useRef<number[] | null>(null);
  const dragIndexRef = useRef<number | null>(null);

  const updateRectSize = useCallback(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    rectSizeRef.current = node.axis === 'horizontal' ? rect.width : rect.height;
  }, [node.axis]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    updateRectSize();
    const resizeObserver = new ResizeObserver(updateRectSize);
    resizeObserver.observe(element);

    return () => {
      resizeObserver.disconnect();
    };
  }, [updateRectSize]);

  const sizes = useMemo(
    () =>
      normalizeSizes(
        node.sizes.length === node.children.length
          ? node.sizes
          : node.children.map(() => 1 / node.children.length),
      ),
    [node.children, node.sizes],
  );
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;

  // Flexbox only distributes a fraction of the free space equal to the sum of
  // the grow factors. Normalize the remaining panes to 1 so a collapsed
  // sibling's space is fully reclaimed by the others instead of leaving a gap.
  const paneGrow = normalizePaneGrow(
    node.children.map((child) => !!child.collapsed),
    sizes,
  );

  const handleResizePaneStart = useCallback(
    (index: number) => {
      updateRectSize();
      dragIndexRef.current = index;
      dragBaseSizesRef.current = sizesRef.current.slice();
    },
    [updateRectSize],
  );

  const handleResizePaneEnd = useCallback((index: number) => {
    if (dragIndexRef.current === index) {
      dragIndexRef.current = null;
      dragBaseSizesRef.current = null;
    }
  }, []);

  const handleResizePane = useCallback(
    (index: number, deltaPx: number) => {
      const currentRectSize = rectSizeRef.current;
      if (currentRectSize <= 0) {
        return;
      }
      // Pointer drag => cumulative delta from captured base sizes.
      // Keyboard (no active drag) => incremental step from latest sizes.
      const dragBaseSizes = dragBaseSizesRef.current;
      const isPointerDrag = dragIndexRef.current === index && dragBaseSizes !== null;
      const baseSizes = isPointerDrag ? dragBaseSizes : sizesRef.current;
      const deltaRatio = deltaPx / currentRectSize;
      const nextSizes = baseSizes.slice();
      const minRatio = MIN_SPLIT_RATIO;
      const totalPair = nextSizes[index] + nextSizes[index + 1];
      if (totalPair <= 0) {
        return;
      }
      const clampedLeft = Math.min(
        totalPair - minRatio,
        Math.max(minRatio, nextSizes[index] + deltaRatio),
      );
      nextSizes[index] = clampedLeft;
      nextSizes[index + 1] = totalPair - clampedLeft;
      layoutStore.resizeSplit(node.id, nextSizes);
    },
    [layoutStore, node.id],
  );

  const collapseHandle = collapseHandles.get(`split:${node.id}`);
  const collapseSlot = splitSlotByNode.get(node.id);
  const collapseRight = collapseHandle
    ? getSplitCollapseRight(collapseSlot?.slot ?? 0, collapseSlot?.leafCollapsed ?? false)
    : undefined;

  return (
    <div
      ref={containerRef}
      className={['dock-split', `dock-split--${node.axis}`].join(' ')}
      data-dock-container-id={node.id}
      data-dock-kind="split"
      style={{ flexDirection: node.axis === 'horizontal' ? 'row' : 'column' }}
    >
      <DockSplitCollapseOverlay handle={collapseHandle} right={collapseRight} />
      {node.children.map((child, index) => {
        const grow = paneGrow[index] ?? 0;
        const key = child.kind === 'panel' ? child.panelId : (child as { id: string }).id;
        return (
          <DockSplitPane
            key={key}
            node={child}
            axis={node.axis}
            grow={grow}
            index={index}
            isLast={index === node.children.length - 1}
            onResizePane={handleResizePane}
            onResizePaneStart={handleResizePaneStart}
            onResizePaneEnd={handleResizePaneEnd}
          />
        );
      })}
    </div>
  );
});

DockSplit.displayName = 'DockSplit';
