import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconSet } from 'widgets/icons';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';
import type { TabAnchorRect } from '../../src/frontend/layout/anchors';
import { useDockDragContext, useDockRenderContext } from './DockRoot';
import { DockCollapseButton } from './DockCollapseButton';

interface DockTabsProps {
  groupId: string;
  tabs: PanelId[];
  activeTabId: PanelId;
  onActivate: (panelId: PanelId) => void;
  onClose: (panelId: PanelId) => void;
  onReorder?: (panelId: PanelId, targetIndex: number) => void;
  /** Suppress the group's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

interface DockTabItemProps {
  panelId: PanelId;
  index: number;
  isActive: boolean;
  canClose: boolean;
  onActivate: (panelId: PanelId) => void;
  onClose: (panelId: PanelId) => void;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>, panelId: PanelId) => void;
}

const DockTabItem = React.memo(
  ({ panelId, isActive, canClose, onActivate, onClose, onDragStart }: DockTabItemProps) => {
    const className = ['dock-tab', isActive ? 'dock-tab--active' : ''].filter(Boolean).join(' ');

    const handleActivateClick = useCallback(() => {
      onActivate(panelId);
    }, [onActivate, panelId]);

    const handleCloseClick = useCallback(
      (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        onClose(panelId);
      },
      [onClose, panelId],
    );

    const handlePointerDown = useCallback(
      (event: React.PointerEvent<HTMLButtonElement>) => {
        // Keep close actions from starting a dock drag.
        if ((event.target as HTMLElement).closest('.dock-tab__close')) {
          return;
        }
        onDragStart(event, panelId);
      },
      [onDragStart, panelId],
    );

    return (
      <div className={className} role="presentation" data-dock-tab-id={panelId}>
        <button
          type="button"
          role="tab"
          aria-selected={isActive}
          tabIndex={isActive ? 0 : -1}
          className="dock-tab__button dock-tab__drag-handle"
          data-dock-drag-handle="tab"
          title={panelId}
          onClick={handleActivateClick}
          onPointerDown={handlePointerDown}
        >
          <span className="dock-tab__label">{panelId}</span>
        </button>
        {canClose && (
          <button
            type="button"
            className="dock-tab__close"
            aria-label={`Close ${panelId} tab`}
            title={`Close ${panelId}`}
            onClick={handleCloseClick}
          >
            {IconSet.CLOSE}
          </button>
        )}
      </div>
    );
  },
);

DockTabItem.displayName = 'DockTabItem';

/** Scroll step for the overflow buttons, as a share of the visible strip. */
const SCROLL_STEP_RATIO = 0.6;
const MIN_SCROLL_STEP = 72;

/**
 * Tab strip for a dock leaf.
 *
 * - Tabs act as drag handles for moving a single panel between dock targets.
 * - In a multi-tab leaf the strip background moves the whole group (move or
 *   merge); in a single-tab leaf it moves the panel.
 * - Multi-tab strips register their tab bounds so drops resolve to a concrete
 *   insertion slot between tabs (including the end of the strip).
 * - When the tabs do not fit, a hidden scrollbar is replaced by narrow scroll
 *   buttons, and activating a tab scrolls it fully into view.
 */
export const DockTabs = React.memo(
  ({ groupId, tabs, activeTabId, onActivate, onClose, hideCollapse }: DockTabsProps) => {
    const { startPanelDrag, startGroupDrag, registerCandidate, collapseHandles, splitSlotsByLeaf } =
      useDockRenderContext();
    const { hoveredAnchor, activeDragPanelId } = useDockDragContext();
    const viewportRef = useRef<HTMLDivElement>(null);
    const [insertionLeft, setInsertionLeft] = useState<number | null>(null);
    const [isOverflowing, setIsOverflowing] = useState(false);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);
    const candidateKey = `tabstrip:${groupId}`;
    const collapseHandle = hideCollapse ? undefined : collapseHandles.get(`group:${groupId}`);
    const splitSlots = splitSlotsByLeaf.get(`group:${groupId}`) ?? 0;

    const handleDragStart = useCallback(
      (event: React.PointerEvent<HTMLButtonElement>, panelId: PanelId) => {
        startPanelDrag(panelId, event);
      },
      [startPanelDrag],
    );

    const handleStripPointerDown = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        // Tabs own their own drag; the strip is the group drag handle. The
        // collapse and scroll controls must not start a drag either. A
        // single-tab leaf has no group to move, so its background drags the
        // panel.
        if (
          (event.target as HTMLElement).closest(
            '.dock-tab, .dock-tabs__actions, .dock-tabs__scroll',
          )
        ) {
          return;
        }
        if (tabs.length === 1) {
          startPanelDrag(activeTabId, event);
          return;
        }
        startGroupDrag(groupId, tabs, activeTabId, event);
      },
      [activeTabId, groupId, startGroupDrag, startPanelDrag, tabs],
    );

    const syncStripCandidate = useCallback(() => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      const tabRects: TabAnchorRect[] = [];
      viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
        const panelId = element.dataset.dockTabId as PanelId | undefined;
        if (!panelId) {
          return;
        }
        const rect = element.getBoundingClientRect();
        tabRects.push({
          panelId,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        });
      });
      registerCandidate(candidateKey, {
        containerId: groupId,
        groupId,
        rect: {
          left: viewportRect.left,
          top: viewportRect.top,
          width: viewportRect.width,
          height: viewportRect.height,
        },
        canTab: true,
        tabRects,
      });
    }, [candidateKey, groupId, registerCandidate]);

    useEffect(() => {
      // A single-tab leaf has no insertion slots: the group anchor owns drops.
      if (tabs.length === 1) {
        return;
      }
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }

      syncStripCandidate();
      const resizeObserver = new ResizeObserver(syncStripCandidate);
      resizeObserver.observe(viewport);
      viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
        resizeObserver.observe(element);
      });
      window.addEventListener('resize', syncStripCandidate);
      // Horizontal scrolling changes the tab bounds without resizing the strip.
      viewport.addEventListener('scroll', syncStripCandidate, { passive: true });

      return () => {
        resizeObserver.disconnect();
        window.removeEventListener('resize', syncStripCandidate);
        viewport.removeEventListener('scroll', syncStripCandidate);
        registerCandidate(candidateKey, null);
      };
    }, [candidateKey, registerCandidate, syncStripCandidate, tabs]);

    /** Updates which overflow buttons are needed and whether each one can act. */
    const syncScrollState = useCallback(() => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      // Sub-pixel widths make exact comparisons unreliable at fractional scale.
      const overflowing = maxScrollLeft > 1;
      setIsOverflowing(overflowing);
      setCanScrollLeft(overflowing && viewport.scrollLeft > 1);
      setCanScrollRight(overflowing && viewport.scrollLeft < maxScrollLeft - 1);
    }, []);

    useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }

      syncScrollState();
      const resizeObserver = new ResizeObserver(syncScrollState);
      resizeObserver.observe(viewport);
      viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
        resizeObserver.observe(element);
      });
      window.addEventListener('resize', syncScrollState);
      viewport.addEventListener('scroll', syncScrollState, { passive: true });

      return () => {
        resizeObserver.disconnect();
        window.removeEventListener('resize', syncScrollState);
        viewport.removeEventListener('scroll', syncScrollState);
      };
    }, [syncScrollState, tabs]);

    /** Scrolls the strip by roughly one screenful of tabs. */
    const scrollTabs = useCallback((direction: -1 | 1) => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const step = Math.max(MIN_SCROLL_STEP, Math.round(viewport.clientWidth * SCROLL_STEP_RATIO));
      viewport.scrollBy({ left: direction * step, behavior: 'smooth' });
    }, []);

    const handleScrollLeft = useCallback(() => {
      scrollTabs(-1);
    }, [scrollTabs]);

    const handleScrollRight = useCallback(() => {
      scrollTabs(1);
    }, [scrollTabs]);

    // Keep the selected tab fully visible: activating a tab (or opening a new
    // one) scrolls the strip just enough to reveal it. User scrolling is left
    // alone because this only runs when the selection changes.
    useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const selected = Array.from(
        viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]'),
      ).find((element) => element.dataset.dockTabId === activeTabId);
      if (!selected) {
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      const tabRect = selected.getBoundingClientRect();
      if (tabRect.left < viewportRect.left) {
        viewport.scrollLeft -= viewportRect.left - tabRect.left;
      } else if (tabRect.right > viewportRect.right) {
        viewport.scrollLeft += tabRect.right - viewportRect.right;
      }
    }, [activeTabId, tabs]);

    const tabIndexInStrip = hoveredAnchor?.groupId === groupId ? hoveredAnchor.tabIndex : undefined;
    const isDropTarget = tabIndexInStrip !== undefined;

    useLayoutEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport || tabIndexInStrip === undefined) {
        setInsertionLeft(null);
        return;
      }
      const elements = Array.from(viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]'));
      const viewportLeft = viewport.getBoundingClientRect().left - viewport.scrollLeft;
      let x: number;
      if (elements.length === 0) {
        x = viewportLeft;
      } else if (tabIndexInStrip <= 0) {
        x = elements[0].getBoundingClientRect().left;
      } else if (tabIndexInStrip >= elements.length) {
        const last = elements[elements.length - 1].getBoundingClientRect();
        x = last.right;
      } else {
        const prev = elements[tabIndexInStrip - 1].getBoundingClientRect();
        const next = elements[tabIndexInStrip].getBoundingClientRect();
        x = (prev.right + next.left) / 2;
      }
      setInsertionLeft(x - viewportLeft);
    }, [tabIndexInStrip, tabs]);

    const tabItems = useMemo(() => {
      return tabs.map((panelId, index) => ({
        panelId,
        index,
        isActive: panelId === activeTabId,
        canClose: PANEL_CAPABILITIES[panelId].canClose,
      }));
    }, [activeTabId, tabs]);

    const stripClassName = [
      'dock-tabs',
      tabs.length === 1 ? 'dock-tabs--single' : '',
      activeDragPanelId ? 'dock-tabs--dragging' : '',
      isDropTarget ? 'dock-tabs--drop-target' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        className={stripClassName}
        role="tablist"
        aria-label="Docked panels"
        data-dock-group-id={groupId}
        onPointerDown={handleStripPointerDown}
      >
        <div ref={viewportRef} className="dock-tabs__viewport">
          {tabItems.map((tab) => (
            <DockTabItem
              key={tab.panelId}
              panelId={tab.panelId}
              index={tab.index}
              isActive={tab.isActive}
              canClose={tab.canClose}
              onActivate={onActivate}
              onClose={onClose}
              onDragStart={handleDragStart}
            />
          ))}
          {insertionLeft !== null && (
            <div
              className="dock-tabs__insertion"
              style={{ left: insertionLeft }}
              aria-hidden="true"
            />
          )}
        </div>
        {isOverflowing && (
          <div className="dock-tabs__scroll">
            <button
              type="button"
              className="dock-tabs__scroll-button"
              aria-label="Scroll tabs left"
              title="Scroll tabs left"
              disabled={!canScrollLeft}
              onClick={handleScrollLeft}
            >
              {IconSet.ARROW_LEFT}
            </button>
            <button
              type="button"
              className="dock-tabs__scroll-button"
              aria-label="Scroll tabs right"
              title="Scroll tabs right"
              disabled={!canScrollRight}
              onClick={handleScrollRight}
            >
              {IconSet.ARROW_RIGHT}
            </button>
          </div>
        )}
        {(collapseHandle || splitSlots > 0) && (
          <div
            className="dock-tabs__actions"
            style={
              splitSlots
                ? ({ '--dock-header-split-slots': splitSlots } as React.CSSProperties)
                : undefined
            }
          >
            {collapseHandle && (
              <DockCollapseButton handle={collapseHandle} className="dock-tabs__collapse" />
            )}
          </div>
        )}
      </div>
    );
  },
);

DockTabs.displayName = 'DockTabs';
