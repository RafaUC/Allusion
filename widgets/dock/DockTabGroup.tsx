import React, { useCallback, useEffect, useRef } from 'react';
import type { DockTabGroupNode } from '../../src/frontend/layout/types';
import { isBasePanel, PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';
import { useDockRenderContext } from './DockRoot';
import { DockTabs } from './DockTabs';

interface DockTabGroupProps {
  node: DockTabGroupNode;
  /** Render collapsed even when the node flag is not set (collapsed split bar). */
  collapsed?: boolean;
  /** Suppress the group's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

/**
 * Renders one dock leaf.
 *
 * Every leaf is a tab group. With several tabs the strip is a normal tab bar;
 * with a single tab the strip expands that tab across the bar so the leaf reads
 * as a plain panel. The base content leaf renders no strip at all.
 */
const DockTabGroupBase = ({ node, collapsed, hideCollapse }: DockTabGroupProps) => {
  const { layoutStore, renderPanel, registerCandidate } = useDockRenderContext();
  const isCollapsed = collapsed ?? !!node.collapsed;
  const containerRef = useRef<HTMLDivElement>(null);
  const activePanelId = node.tabs.includes(node.activeTabId) ? node.activeTabId : node.tabs[0];
  const isBase = isBasePanel(activePanelId);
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
      canTab: !isBase && PANEL_CAPABILITIES[activePanelId].canTab,
    });
  }, [activePanelId, candidateKey, isBase, node.id, registerCandidate]);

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

  const handleFocusCapture = useCallback(() => {
    layoutStore.focusPanel(activePanelId);
  }, [layoutStore, activePanelId]);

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

  const groupClassName = [
    'dock-tab-group',
    isBase ? 'dock-tab-group--base' : '',
    isCollapsed ? 'dock-tab-group--collapsed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={groupClassName}
      data-dock-container-id={node.id}
      data-dock-kind="tab-group"
      data-dock-collapsed={isCollapsed ? 'true' : undefined}
      tabIndex={-1}
      onFocusCapture={handleFocusCapture}
    >
      {!isBase && (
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
        {node.tabs.map((tabId) => (
          <DockTabPanelView
            key={tabId}
            panelId={tabId}
            isActive={tabId === activePanelId}
            renderPanel={renderPanel}
          />
        ))}
      </div>
    </div>
  );
};

export const DockTabGroup = React.memo(DockTabGroupBase);

DockTabGroup.displayName = 'DockTabGroup';

interface DockTabPanelViewProps {
  panelId: DockTabGroupNode['tabs'][number];
  isActive: boolean;
  renderPanel: ReturnType<typeof useDockRenderContext>['renderPanel'];
}

/**
 * Keeps every tab panel mounted so local panel state survives tab switches.
 * Visibility is driven by an explicit modifier class instead of the HTML
 * `hidden` attribute: the dock styles rely on flex layout, and author-level
 * `display` rules can otherwise override the UA rule for `[hidden]`.
 */
const DockTabPanelView = React.memo(({ panelId, isActive, renderPanel }: DockTabPanelViewProps) => {
  const className = ['dock-tab-panel', isActive ? 'dock-tab-panel--active' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={className} data-dock-tab-panel={panelId}>
      {renderPanel({ panelId, isActive })}
    </div>
  );
});

DockTabPanelView.displayName = 'DockTabPanelView';
