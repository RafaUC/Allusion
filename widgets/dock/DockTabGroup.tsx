import React, { useCallback, useRef } from 'react';
import { useDockRenderContext } from './DockRoot';
import { getElementRect } from './geometry';
import { useDockAnchorCandidate } from './hooks/useObservedSync';
import { getActiveTabId } from './treeQueries';
import { DockTabs } from './DockTabs';
import { cx } from 'widgets/utility';

/** Presentational view data of one tab group. */
export interface DockTabGroupView {
  /** Tab group node id. */
  nodeId: string;
  /** Tab panel ids in strip order. */
  tabs: string[];
  /** Display labels for the tabs, keyed by panel id. */
  tabLabels?: Readonly<Record<string, string>>;
  /** Active tab id (may be stale; the first tab is used then). */
  activeTabId: string;
  /** Whether the leaf is collapsed to its tab-bar thickness. */
  collapsed: boolean;
  /** Suppress the group's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

/**
 * Renders one dock leaf.
 *
 * Every leaf is a tab group. With several tabs the strip is a normal tab bar;
 * with a single tab the strip expands that tab across the bar so the leaf reads
 * as a plain panel. The base content leaf renders no strip at all.
 *
 * Node data is supplied by the consumer's observer view; this component only
 * renders the resolved view props.
 */
const DockTabGroupBase = ({
  nodeId,
  tabs,
  tabLabels,
  activeTabId,
  collapsed,
  hideCollapse,
}: DockTabGroupView) => {
  const { controller, capabilities, renderPanel, registerCandidate } = useDockRenderContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const activePanelId = getActiveTabId(tabs, activeTabId) ?? tabs[0];
  const isBase = capabilities.isBase(activePanelId);
  const candidateKey = `group:${nodeId}`;

  const syncAnchorCandidate = useCallback(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    registerCandidate(candidateKey, {
      containerId: nodeId,
      panelId: activePanelId,
      groupId: nodeId,
      rect: getElementRect(element),
      canTab: !isBase && capabilities.canTab(activePanelId),
    });
  }, [activePanelId, candidateKey, capabilities, isBase, nodeId, registerCandidate]);

  useDockAnchorCandidate(
    candidateKey,
    syncAnchorCandidate,
    () => [containerRef.current],
    registerCandidate,
  );

  const handleFocusCapture = useCallback(() => {
    controller.focusPanel(activePanelId);
  }, [controller, activePanelId]);

  const handleActivateTab = useCallback(
    (panelId: string) => {
      controller.activateTab(nodeId, panelId);
    },
    [controller, nodeId],
  );

  const handleCloseTab = useCallback(
    (panelId: string) => {
      controller.closeTab(panelId);
    },
    [controller],
  );

  const groupClassName = cx(
    'dock-tab-group',
    isBase && 'dock-tab-group--base',
    collapsed && 'dock-tab-group--collapsed',
  );

  return (
    <div
      ref={containerRef}
      className={groupClassName}
      data-dock-container-id={nodeId}
      data-dock-kind="tab-group"
      data-dock-collapsed={collapsed ? 'true' : undefined}
      tabIndex={-1}
      onFocusCapture={handleFocusCapture}
    >
      {!isBase && (
        <DockTabs
          groupId={nodeId}
          tabs={tabs}
          tabLabels={tabLabels}
          activeTabId={activePanelId}
          onActivate={handleActivateTab}
          onClose={handleCloseTab}
          hideCollapse={hideCollapse}
        />
      )}
      <div className="dock-tab-group__content">
        {tabs.map((tabId) => (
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
  panelId: string;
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
  return (
    <div
      className={cx('dock-tab-panel', isActive && 'dock-tab-panel--active')}
      data-dock-tab-panel={panelId}
    >
      {renderPanel({ panelId, isActive })}
    </div>
  );
});

DockTabPanelView.displayName = 'DockTabPanelView';
