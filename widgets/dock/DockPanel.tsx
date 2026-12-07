import React, { useCallback, useEffect, useRef } from 'react';
import { IconSet } from 'widgets/icons';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { isBasePanel, PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';
import { useDockRenderContext } from './DockRoot';

interface DockPanelProps {
  panelId: PanelId;
  isActive: boolean;
  renderContent?: () => React.ReactNode;
  /** Owning tab group when this panel is rendered as a tab. */
  groupId?: string;
}

/**
 * Renders a dock panel leaf.
 * Base panels render only their content; non-base panels expose drag/float/close actions.
 */
const DockPanelBase = ({ panelId, isActive, renderContent, groupId }: DockPanelProps) => {
  const { renderPanel, startPanelDrag, layoutStore, registerCandidate } = useDockRenderContext();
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

  const className = [
    'dock-panel',
    isActive ? 'dock-panel--active' : '',
    isBase ? 'dock-panel--base' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={panelRef}
      className={className}
      data-dock-panel-id={panelId}
      data-dock-kind="panel"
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
