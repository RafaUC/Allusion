import React, { useCallback, useEffect, useRef } from 'react';
import { IconSet } from 'widgets/icons';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { isBasePanel, PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';
import { useDockRenderContext } from './DockRoot';
import { DockCollapseButton } from './DockCollapseButton';

interface DockPanelProps {
  panelId: PanelId;
  isActive: boolean;
  renderContent?: () => React.ReactNode;
  /** Owning tab group when this panel is rendered as a tab. */
  groupId?: string;
  /** Render the panel as just its header (collapsed bar). */
  collapsed?: boolean;
  /** Suppress the panel's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

/**
 * Renders a dock panel leaf.
 * Base panels render only their content; non-base panels expose drag/float/close actions.
 */
const DockPanelBase = ({
  panelId,
  isActive,
  renderContent,
  groupId,
  collapsed,
  hideCollapse,
}: DockPanelProps) => {
  const {
    renderPanel,
    startPanelDrag,
    layoutStore,
    registerCandidate,
    collapseHandles,
    splitSlotsByLeaf,
  } = useDockRenderContext();
  const caps = PANEL_CAPABILITIES[panelId];
  const content = renderContent ? renderContent() : renderPanel({ panelId, isActive });
  const isBase = isBasePanel(panelId);
  const panelRef = useRef<HTMLElement>(null);
  const candidateKey = `panel:${panelId}`;

  const syncAnchorCandidate = useCallback(() => {
    const element = panelRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    registerCandidate(candidateKey, {
      containerId: panelId,
      panelId,
      groupId,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      canTab: !isBase && caps.canTab,
    });
  }, [candidateKey, caps.canTab, groupId, isBase, panelId, registerCandidate]);

  useEffect(() => {
    const element = panelRef.current;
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
    layoutStore.focusPanel(panelId);
  }, [layoutStore, panelId]);

  const handleDragHandlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      startPanelDrag(panelId, event);
    },
    [panelId, startPanelDrag],
  );

  const handleCloseClick = useCallback(() => {
    layoutStore.closePanel(panelId);
  }, [layoutStore, panelId]);

  // A grouped panel renders its controls in the group tab bar, not here.
  const collapseHandle =
    groupId || hideCollapse ? undefined : collapseHandles.get(`panel:${panelId}`);
  // Split collapse overlays sit at the far right of the split header; reserve
  // one slot per overlay so this panel's close and collapse stay to their left.
  // Grouped panels use the group key: a single-tab group has no tab strip and
  // renders this header instead.
  const splitSlots = splitSlotsByLeaf.get(groupId ? `group:${groupId}` : `panel:${panelId}`) ?? 0;

  const className = [
    'dock-panel',
    isActive ? 'dock-panel--active' : '',
    isBase ? 'dock-panel--base' : '',
    collapsed ? 'dock-panel--collapsed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={panelRef}
      className={className}
      data-dock-panel-id={panelId}
      data-dock-kind="panel"
      data-dock-collapsed={collapsed ? 'true' : undefined}
      tabIndex={-1}
      onFocusCapture={handleFocusCapture}
    >
      {!isBase && (
        <header className="dock-panel__header" data-dock-panel-header>
          <button
            type="button"
            className="dock-panel__drag-handle"
            data-dock-drag-handle
            aria-label={`Move ${panelId} panel`}
            onPointerDown={handleDragHandlePointerDown}
          >
            <span className="dock-panel__title">{panelId}</span>
          </button>
          <div className="dock-panel__toolbar" data-dock-toolbar-slot />
          {(collapseHandle || caps.canClose) && (
            <div
              className="dock-panel__actions"
              style={
                splitSlots
                  ? ({ '--dock-header-split-slots': splitSlots } as React.CSSProperties)
                  : undefined
              }
            >
              {caps.canClose && (
                <button
                  type="button"
                  className="dock-panel__close"
                  aria-label={`Close ${panelId} panel`}
                  onClick={handleCloseClick}
                >
                  {IconSet.CLOSE}
                </button>
              )}
              {collapseHandle && (
                <DockCollapseButton handle={collapseHandle} className="dock-panel__collapse" />
              )}
            </div>
          )}
        </header>
      )}
      <div className="dock-panel__content" data-dock-panel-content>
        {content}
      </div>
    </section>
  );
};

export const DockPanel = React.memo(DockPanelBase);

DockPanel.displayName = 'DockPanel';
