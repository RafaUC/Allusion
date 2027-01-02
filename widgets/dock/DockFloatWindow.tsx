import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { IconSet } from 'widgets/icons';
import { cx } from 'widgets/utility';
import type { DockPanelRenderProps } from './DockRoot';
import { DockTabsScrollButtons } from './DockTabs';
import { getElementRect, type FloatingResizeEdge } from './geometry';
import { useObservedSync } from './hooks/useObservedSync';
import { useTabStripScroll } from './hooks/useTabStripScroll';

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
  /** Collapses the float vertically into its horizontal header bar, or expands it. */
  toggleCollapsed(): void;
}

export interface DockFloatWindowProps {
  float: {
    id: string;
    panelIds: readonly string[];
    activePanelId: string;
    /** Collapsed into a horizontal header bar. */
    collapsed?: boolean;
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
  /** Show the dev-only button that toggles this float's own DevTools. */
  showDevTools?: boolean;
  /** Toggles DevTools for this float window. */
  onToggleDevTools?: () => void;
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
  showDevTools,
  onToggleDevTools,
}: DockFloatWindowProps) => {
  const activePanelId = float.panelIds.includes(float.activePanelId)
    ? float.activePanelId
    : float.panelIds[0];
  const collapsed = !!float.collapsed;
  const viewportRef = useRef<HTMLDivElement>(null);
  const {
    isOverflowing,
    canScrollLeft,
    canScrollRight,
    scrollLeft,
    scrollRight,
    sync: syncScrollState,
  } = useTabStripScroll(viewportRef);
  const tabsKey = float.panelIds.join('\u0000');

  // Re-measure overflow when the tab set changes and whenever the viewport or
  // its tabs resize; scrolling updates the left/right button state.
  useObservedSync(
    useCallback(() => {
      syncScrollState();
    }, [syncScrollState]),
    () => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return [];
      }
      return [
        viewport,
        ...Array.from(viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]')),
      ];
    },
    { scroll: true },
  );

  React.useEffect(() => {
    syncScrollState();
  }, [syncScrollState, tabsKey]);

  // Activating a tab scrolls the strip just enough to keep it visible.
  const scrollSelectedTabIntoView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const selected = Array.from(viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]')).find(
      (element) => element.dataset.dockTabId === activePanelId,
    );
    if (!selected) {
      return;
    }
    const viewportRect = getElementRect(viewport);
    const tabRect = getElementRect(selected);
    const viewportRight = viewportRect.left + viewportRect.width;
    const tabRight = tabRect.left + tabRect.width;
    if (tabRect.left < viewportRect.left) {
      viewport.scrollLeft -= viewportRect.left - tabRect.left;
    } else if (tabRight > viewportRight) {
      viewport.scrollLeft += tabRight - viewportRight;
    }
  }, [activePanelId]);

  React.useEffect(scrollSelectedTabIntoView, [scrollSelectedTabIntoView, tabsKey]);

  // The trailing grab area changes the scroll range once it mounts.
  useLayoutEffect(() => {
    if (isOverflowing) {
      syncScrollState();
    }
  }, [isOverflowing, syncScrollState]);

  const handleActivate = useCallback(
    (panelId: string) => controller.activateTab(panelId),
    [controller],
  );
  const handleCloseTab = useCallback(
    (panelId: string) => controller.closeTab(panelId),
    [controller],
  );
  const handleCloseFloat = useCallback(() => controller.closeFloat(), [controller]);
  const handleToggleCollapsed = useCallback(() => controller.toggleCollapsed(), [controller]);

  const handleHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      // Close/collapse controls, scroll buttons and the action rail own their
      // pointer downs.
      if (target.closest('.dock-tab__close, .dock-tabs__scroll, .dock-float-window__actions')) {
        return;
      }
      // In a multi-tab float, a tab starts a tab transfer and the empty strip
      // background moves the window. A single-tab float has no tab to transfer
      // independently: its whole tab strip is the window's title bar, so
      // dragging the tab itself must move/reposition the window too.
      if (float.panelIds.length > 1 && target.closest('.dock-tab')) {
        return;
      }
      onHeaderDragStart?.(event);
    },
    [float.panelIds.length, onHeaderDragStart],
  );

  const handleTabPointerDown = useCallback(
    (panelId: string, event: React.PointerEvent<HTMLButtonElement>) => {
      // Let a single-tab float's pointerdown bubble to the header drag handler;
      // starting a tab transfer there would be a no-op and make the window
      // feel impossible to move by its tab bar.
      if (float.panelIds.length === 1) {
        return;
      }
      event.stopPropagation();
      onTabDragStart?.(panelId, event);
    },
    [float.panelIds.length, onTabDragStart],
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
    collapsed && 'dock-float-window--collapsed',
    collapsed && 'dock-tab-group--collapsed',
    isDropTarget && 'dock-float-window--drop-target',
  );
  const collapseLabel = collapsed ? 'Expand floating panel' : 'Collapse floating panel';

  return (
    <div
      className={windowClassName}
      data-dock-float={float.id}
      data-dock-collapsed={collapsed ? 'true' : undefined}
    >
      <div
        className={cx(
          'dock-float-window__header',
          'dock-tabs',
          float.panelIds.length === 1 && 'dock-tabs--single',
        )}
        role="tablist"
        aria-label="Floating panels"
        data-dock-float-header
        onPointerDown={handleHeaderPointerDown}
      >
        <div ref={viewportRef} className="dock-tabs__viewport">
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
        {isOverflowing && (
          <DockTabsScrollButtons
            canLeft={canScrollLeft}
            canRight={canScrollRight}
            onLeft={scrollLeft}
            onRight={scrollRight}
          />
        )}
        <div
          className="dock-float-window__actions"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {showDevTools && onToggleDevTools && (
            <button
              type="button"
              className="dock-tab__close dock-float-window__devtools"
              aria-label="Toggle DevTools for this panel"
              title="Toggle DevTools for this panel"
              onClick={onToggleDevTools}
            >
              {IconSet.CHROME_DEVTOOLS}
            </button>
          )}
          <button
            type="button"
            className="dock-float-window__collapse"
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            title={collapseLabel}
            onClick={handleToggleCollapsed}
          >
            <span
              className="dock-collapse__icon"
              style={{
                transform: `rotate(${collapsed ? 270 : 90}deg) translateX(-5.4%)`,
              }}
              aria-hidden="true"
            >
              {IconSet.SMALL_ARROW_RIGHT}
            </span>
          </button>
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
      {!collapsed &&
        RESIZE_EDGES.map((edge) => (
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
