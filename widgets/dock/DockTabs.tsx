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

/**
 * Tab strip for a dock tab group.
 *
 * - Tabs act as drag handles for moving a single panel between dock targets.
 * - The strip background acts as a drag handle for the whole group (move or
 *   merge).
 * - The strip registers its tab bounds so drops resolve to a concrete
 *   insertion slot between tabs (including the end of the strip).
 */
export const DockTabs = React.memo(
  ({ groupId, tabs, activeTabId, onActivate, onClose, hideCollapse }: DockTabsProps) => {
    const { startPanelDrag, startGroupDrag, registerCandidate, collapseHandles, splitSlotsByLeaf } =
      useDockRenderContext();
    const { hoveredAnchor, activeDragPanelId } = useDockDragContext();
    const stripRef = useRef<HTMLDivElement>(null);
    const [insertionLeft, setInsertionLeft] = useState<number | null>(null);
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
        // collapse control must not start a group drag either.
        if ((event.target as HTMLElement).closest('.dock-tab, .dock-tabs__actions')) {
          return;
        }
        startGroupDrag(groupId, tabs, activeTabId, event);
      },
      [activeTabId, groupId, startGroupDrag, tabs],
    );

    const syncStripCandidate = useCallback(() => {
      const strip = stripRef.current;
      if (!strip) {
        return;
      }
      const stripRect = strip.getBoundingClientRect();
      const tabRects: TabAnchorRect[] = [];
      strip.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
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
          left: stripRect.left,
          top: stripRect.top,
          width: stripRect.width,
          height: stripRect.height,
        },
        canTab: true,
        tabRects,
      });
    }, [candidateKey, groupId, registerCandidate]);

    useEffect(() => {
      const strip = stripRef.current;
      if (!strip) {
        return;
      }

      syncStripCandidate();
      const resizeObserver = new ResizeObserver(syncStripCandidate);
      resizeObserver.observe(strip);
      strip.querySelectorAll<HTMLElement>('[data-dock-tab-id]').forEach((element) => {
        resizeObserver.observe(element);
      });
      window.addEventListener('resize', syncStripCandidate);
      // Horizontal scrolling changes the tab bounds without resizing the strip.
      strip.addEventListener('scroll', syncStripCandidate, { passive: true });

      return () => {
        resizeObserver.disconnect();
        window.removeEventListener('resize', syncStripCandidate);
        strip.removeEventListener('scroll', syncStripCandidate);
        registerCandidate(candidateKey, null);
      };
    }, [candidateKey, registerCandidate, syncStripCandidate, tabs]);

    const tabIndexInStrip = hoveredAnchor?.groupId === groupId ? hoveredAnchor.tabIndex : undefined;
    const isDropTarget = tabIndexInStrip !== undefined;

    useLayoutEffect(() => {
      const strip = stripRef.current;
      if (!strip || tabIndexInStrip === undefined) {
        setInsertionLeft(null);
        return;
      }
      const elements = Array.from(strip.querySelectorAll<HTMLElement>('[data-dock-tab-id]'));
      const stripLeft = strip.getBoundingClientRect().left - strip.scrollLeft;
      let x: number;
      if (elements.length === 0) {
        x = stripLeft;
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
      setInsertionLeft(x - stripLeft);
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
      activeDragPanelId ? 'dock-tabs--dragging' : '',
      isDropTarget ? 'dock-tabs--drop-target' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        ref={stripRef}
        className={stripClassName}
        role="tablist"
        aria-label="Docked panels"
        data-dock-group-id={groupId}
        onPointerDown={handleStripPointerDown}
      >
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
