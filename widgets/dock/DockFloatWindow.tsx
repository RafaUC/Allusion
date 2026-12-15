import React, { useCallback } from 'react';
import { IconSet } from 'widgets/icons';
import { cx } from 'widgets/utility';
import type { DockPanelRenderProps } from './DockRoot';
import type { FloatingResizeEdge } from './geometry';

/**
 * Panel chrome of a floating panel.
 *
 * A float is a borderless OS window owned by the main renderer;
 * this component is portalled into its document and renders the same tab
 * strip, close affordance and mounted tab panels a docked leaf uses, so the
 * float looks and behaves like a dock panel.
 *
 * The header is the drag handle that moves and re-docks the window, each tab
 * its own transfer handle and the eight grips the resize handles. The
 * gesture itself lives in the app's float drag coordinator; this component only
 * reports pointer downs, so no drag state is stored per float.
 */
export interface DockFloatWindowController {
  /** Activates one tab of the float. */
  activateTab(panelId: string): void;
  /** Closes one tab; the last tab closes the float. */
  closeTab(panelId: string): void;
  /** Closes the whole float (header close button). */
  closeFloat(): void;
}

export interface DockFloatWindowProps {
  float: {
    id: string;
    panelIds: readonly string[];
    activePanelId: string;
  };
  /** Display labels keyed by panel id; falls back to the raw id. */
  panelLabels?: Readonly<Record<string, string>>;
  capabilities: {
    canClose(panelId: string): boolean;
  };
  /** Renders one panel's body; same renderer the dock tree uses. */
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  controller: DockFloatWindowController;
  /** Pointer down on the header background starts moving the window. */
  onHeaderDragStart?: (event: React.PointerEvent<HTMLElement>) => void;
  /** Pointer down on a tab starts a tab transfer. */
  onTabDragStart?: (panelId: string, event: React.PointerEvent<HTMLElement>) => void;
  /** Pointer down on a grip starts a resize from that edge/corner. */
  onResizeDragStart?: (edge: FloatingResizeEdge, event: React.PointerEvent<HTMLElement>) => void;
  /** Another float's dragged header/tab is over this header (merge target). */
  isDropTarget?: boolean;
}

/** All eight resize grips, in visual order. */
const RESIZE_EDGES: readonly FloatingResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export const DockFloatWindow = ({
  float,
  panelLabels,
  capabilities,
  renderPanel,
  controller,
  onHeaderDragStart,
  onTabDragStart,
  onResizeDragStart,
  isDropTarget,
}: DockFloatWindowProps) => {
  const activePanelId = float.panelIds.includes(float.activePanelId)
    ? float.activePanelId
    : float.panelIds[0];

  const handleActivate = useCallback(
    (panelId: string) => controller.activateTab(panelId),
    [controller],
  );
  const handleCloseTab = useCallback(
    (panelId: string) => controller.closeTab(panelId),
    [controller],
  );
  const handleCloseFloat = useCallback(() => controller.closeFloat(), [controller]);

  const handleHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // Tabs, close controls and the action rail own their pointer downs.
      if (
        (event.target as HTMLElement).closest(
          '.dock-tab, .dock-tab__close, .dock-float-window__actions',
        )
      ) {
        return;
      }
      onHeaderDragStart?.(event);
    },
    [onHeaderDragStart],
  );

  const handleTabPointerDown = useCallback(
    (panelId: string, event: React.PointerEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onTabDragStart?.(panelId, event);
    },
    [onTabDragStart],
  );

  const handleResizePointerDown = useCallback(
    (edge: FloatingResizeEdge, event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      onResizeDragStart?.(edge, event);
    },
    [onResizeDragStart],
  );

  const windowClassName = cx(
    'dock-float-window',
    'dock-tab-group',
    isDropTarget && 'dock-float-window--drop-target',
  );

  return (
    <div className={windowClassName} data-dock-float={float.id}>
      <div
        className={cx('dock-float-window__header', 'dock-tabs')}
        role="tablist"
        aria-label="Floating panels"
        data-dock-float-header
        onPointerDown={handleHeaderPointerDown}
      >
        <div className="dock-tabs__viewport">
          {float.panelIds.map((panelId) => {
            const label = panelLabels?.[panelId] ?? panelId;
            const isActive = panelId === activePanelId;
            return (
              <div
                key={panelId}
                className={cx('dock-tab', isActive && 'dock-tab--active')}
                role="presentation"
                data-dock-tab-id={panelId}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  className="dock-tab__button"
                  title={label}
                  onClick={() => handleActivate(panelId)}
                  onPointerDown={(event) => handleTabPointerDown(panelId, event)}
                >
                  <span className="dock-tab__label">{label}</span>
                </button>
                {capabilities.canClose(panelId) && (
                  <button
                    type="button"
                    className="dock-tab__close"
                    aria-label={`Close ${label} tab`}
                    title={`Close ${label}`}
                    onClick={() => handleCloseTab(panelId)}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    {IconSet.CLOSE}
                  </button>
                )}
              </div>
            );
          })}
          <div className="dock-tabs__grace" data-dock-tab-grace aria-hidden="true" />
        </div>
        <div
          className="dock-float-window__actions"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="dock-tab__close"
            aria-label="Close floating panel"
            title="Close floating panel"
            onClick={handleCloseFloat}
          >
            {IconSet.CLOSE}
          </button>
        </div>
      </div>
      <div className="dock-tab-group__content dock-float-window__body">
        {float.panelIds.map((panelId) => (
          <div
            key={panelId}
            className={cx('dock-tab-panel', panelId === activePanelId && 'dock-tab-panel--active')}
          >
            {renderPanel({ panelId, isActive: panelId === activePanelId })}
          </div>
        ))}
      </div>
      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          className={cx('dock-float-window__resize', `dock-float-window__resize--${edge}`)}
          data-dock-resize-edge={edge}
          aria-hidden="true"
          onPointerDown={(event) => handleResizePointerDown(edge, event)}
        />
      ))}
    </div>
  );
};

DockFloatWindow.displayName = 'DockFloatWindow';
