import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DockNode, DockSplitNode, DockTabGroupNode } from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockPanel } from './DockPanel';
import { DockTabs } from './DockTabs';
import { DockResizeHandle } from './DockResizeHandle';
import { MIN_SPLIT_RATIO, normalizeSizes } from '../../src/frontend/layout/geometry';

interface DockSplitPaneProps {
  node: DockNode;
  axis: DockSplitNode['axis'];
  size: number;
  index: number;
  isLast: boolean;
  onResizePane: (index: number, deltaPx: number) => void;
  onResizePaneStart: (index: number) => void;
  onResizePaneEnd: (index: number) => void;
}

const DockSplitPane = React.memo(
  ({
    node,
    axis,
    size,
    index,
    isLast,
    onResizePane,
    onResizePaneStart,
    onResizePaneEnd,
  }: DockSplitPaneProps) => {
    const style =
      axis === 'horizontal' ? { width: `${size * 100}%` } : { height: `${size * 100}%` };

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
        <div className="dock-split__pane" style={style}>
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
  if (node.kind === 'split') {
    return <DockSplit node={node} />;
  }
  if (node.kind === 'tab-group') {
    return <DockTabGroup node={node} />;
  }
  return <DockPanel panelId={node.panelId} isActive />;
};

export const DockContainer = React.memo(DockContainerBase);

DockContainer.displayName = 'DockContainer';

/**
 * Renders a tab-group node and keeps dock anchor hit-testing in sync with its bounds.
 */
const DockTabGroup = React.memo(({ node }: { node: DockTabGroupNode }) => {
  const { layoutStore, renderPanel, registerCandidate } = useDockRenderContext();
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

  return (
    <div
      ref={containerRef}
      className="dock-tab-group"
      data-dock-container-id={node.id}
      data-dock-kind="tab-group"
    >
      {node.tabs.length > 1 && (
        <DockTabs
          groupId={node.id}
          tabs={node.tabs}
          activeTabId={activePanelId}
          onActivate={handleActivateTab}
          onClose={handleCloseTab}
          onReorder={handleReorderTab}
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
  const { layoutStore } = useDockRenderContext();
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

  return (
    <div
      ref={containerRef}
      className={['dock-split', `dock-split--${node.axis}`].join(' ')}
      data-dock-container-id={node.id}
      data-dock-kind="split"
      style={{ flexDirection: node.axis === 'horizontal' ? 'row' : 'column' }}
    >
      {node.children.map((child, index) => {
        const size = sizes[index] ?? 1 / node.children.length;
        const key = child.kind === 'panel' ? child.panelId : (child as { id: string }).id;
        return (
          <DockSplitPane
            key={key}
            node={child}
            axis={node.axis}
            size={size}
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
