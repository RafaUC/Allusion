import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconSet } from 'widgets/icons';
import { cx } from 'widgets/utility';
import type { TabAnchorRect } from './anchors';
import { useDockChromeContext, useDockDragContext, useDockRenderContext } from './DockRoot';
import { getElementRect } from './geometry';
import { DockHeaderActions } from './DockHeaderActions';
import { useDockAnchorCandidate } from './hooks/useObservedSync';
import { useTabStripScroll } from './hooks/useTabStripScroll';

interface DockTabsProps {
  groupId: string;
  tabs: string[];
  activeTabId: string;
  /** Display labels keyed by panel id; falls back to the raw id when missing. */
  tabLabels?: Readonly<Record<string, string>>;
  onActivate: (panelId: string) => void;
  onClose: (panelId: string) => void;
  /** Suppress the group's own collapse control (used inside a collapsed split). */
  hideCollapse?: boolean;
}

interface DockTabItemProps {
  panelId: string;
  label: string;
  isActive: boolean;
  canClose: boolean;
  onActivate: (panelId: string) => void;
  onClose: (panelId: string) => void;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>, panelId: string) => void;
}

const DockTabItem = React.memo(
  ({ panelId, label, isActive, canClose, onActivate, onClose, onDragStart }: DockTabItemProps) => {
    const className = cx('dock-tab', isActive && 'dock-tab--active');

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
          title={label}
          onClick={handleActivateClick}
          onPointerDown={handlePointerDown}
        >
          <span className="dock-tab__label">{label}</span>
        </button>
        {canClose && (
          <button
            type="button"
            className="dock-tab__close"
            aria-label={`Close ${label} tab`}
            title={`Close ${label}`}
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

interface DockTabsScrollButtonsProps {
  canLeft: boolean;
  canRight: boolean;
  onLeft: () => void;
  onRight: () => void;
}

/** Narrow overflow buttons that replace the hidden strip scrollbar. */
export const DockTabsScrollButtons = React.memo(
  ({ canLeft, canRight, onLeft, onRight }: DockTabsScrollButtonsProps) => (
    <div className="dock-tabs__scroll">
      <button
        type="button"
        className="dock-tabs__scroll-button"
        aria-label="Scroll tabs left"
        title="Scroll tabs left"
        disabled={!canLeft}
        onClick={onLeft}
      >
        {IconSet.ARROW_LEFT}
      </button>
      <button
        type="button"
        className="dock-tabs__scroll-button"
        aria-label="Scroll tabs right"
        title="Scroll tabs right"
        disabled={!canRight}
        onClick={onRight}
      >
        {IconSet.ARROW_RIGHT}
      </button>
    </div>
  ),
);

DockTabsScrollButtons.displayName = 'DockTabsScrollButtons';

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
  ({ groupId, tabs, activeTabId, tabLabels, onActivate, onClose, hideCollapse }: DockTabsProps) => {
    const { startPanelDrag, startGroupDrag, registerCandidate, capabilities } =
      useDockRenderContext();
    const { collapseHandles, splitSlotsByLeaf } = useDockChromeContext();
    const { hoveredAnchor, activeDragPanelId } = useDockDragContext();
    const viewportRef = useRef<HTMLDivElement>(null);
    const [insertionLeft, setInsertionLeft] = useState<number | null>(null);
    const candidateKey = `tabstrip:${groupId}`;
    const collapseHandle = hideCollapse ? undefined : collapseHandles.get(`group:${groupId}`);
    const splitSlots = splitSlotsByLeaf.get(`group:${groupId}`) ?? 0;

    const {
      isOverflowing,
      canScrollLeft,
      canScrollRight,
      scrollLeft,
      scrollRight,
      sync: syncScrollState,
    } = useTabStripScroll(viewportRef);

    const handleDragStart = useCallback(
      (event: React.PointerEvent<HTMLButtonElement>, panelId: string) => {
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
      // A single-tab leaf has no insertion slots: the group anchor owns drops.
      if (tabs.length === 1) {
        registerCandidate(candidateKey, null);
        return;
      }
      const viewportRect = getElementRect(viewport);
      const tabRects: TabAnchorRect[] = [];
      viewport.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
        const panelId = element.dataset.dockTabId;
        if (!panelId) {
          return;
        }
        tabRects.push({
          panelId,
          rect: getElementRect(element),
        });
      });
      registerCandidate(candidateKey, {
        containerId: groupId,
        groupId,
        rect: viewportRect,
        canTab: true,
        tabRects,
      });
    }, [candidateKey, groupId, registerCandidate, tabs.length]);

    // One subscription covers both the strip candidate and the overflow state:
    // they observe the same elements and react to the same events.
    const syncStrip = useCallback(() => {
      syncStripCandidate();
      syncScrollState();
    }, [syncScrollState, syncStripCandidate]);

    useDockAnchorCandidate(
      candidateKey,
      syncStrip,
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
      registerCandidate,
      { scroll: true },
    );

    // Keep the selected tab fully visible: activating a tab (or opening a new
    // one) scrolls the strip just enough to reveal it. User scrolling is left
    // alone because this only runs when the selection changes.
    const scrollSelectedTabIntoView = useCallback(() => {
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
      const viewportRect = getElementRect(viewport);
      const tabRect = getElementRect(selected);
      const viewportRight = viewportRect.left + viewportRect.width;
      const tabRight = tabRect.left + tabRect.width;
      if (tabRect.left < viewportRect.left) {
        viewport.scrollLeft -= viewportRect.left - tabRect.left;
      } else if (tabRight > viewportRight) {
        viewport.scrollLeft += tabRight - viewportRight;
      }
    }, [activeTabId]);

    React.useEffect(scrollSelectedTabIntoView, [scrollSelectedTabIntoView, tabs]);

    // The trailing grab area changes the scroll range once it mounts; re-read
    // the overflow/scroll-button state after it appears.
    React.useLayoutEffect(() => {
      if (isOverflowing) {
        syncScrollState();
      }
    }, [isOverflowing, syncScrollState]);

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
      return tabs.map((panelId) => ({
        panelId,
        label: tabLabels?.[panelId] ?? panelId,
        isActive: panelId === activeTabId,
        canClose: capabilities.canClose(panelId),
      }));
    }, [activeTabId, capabilities, tabLabels, tabs]);

    const stripClassName = cx(
      'dock-tabs',
      tabs.length === 1 && 'dock-tabs--single',
      activeDragPanelId && 'dock-tabs--dragging',
      isDropTarget && 'dock-tabs--drop-target',
    );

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
              label={tab.label}
              isActive={tab.isActive}
              canClose={tab.canClose}
              onActivate={onActivate}
              onClose={onClose}
              onDragStart={handleDragStart}
            />
          ))}
          {isOverflowing && (
            <div className="dock-tabs__grace" data-dock-tab-grace aria-hidden="true" />
          )}
          {insertionLeft !== null && (
            <div
              className="dock-tabs__insertion"
              style={{ left: insertionLeft }}
              aria-hidden="true"
            />
          )}
        </div>
        {isOverflowing && (
          <DockTabsScrollButtons
            canLeft={canScrollLeft}
            canRight={canScrollRight}
            onLeft={scrollLeft}
            onRight={scrollRight}
          />
        )}
        <DockHeaderActions
          className="dock-tabs__actions"
          handle={collapseHandle}
          buttonClassName="dock-tabs__collapse"
          splitSlots={splitSlots}
        />
      </div>
    );
  },
);

DockTabs.displayName = 'DockTabs';
