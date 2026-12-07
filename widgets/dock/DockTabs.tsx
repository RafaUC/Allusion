import React, { useCallback, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';

interface DockTabsProps {
  tabs: PanelId[];
  activeTabId: PanelId;
  onActivate: (panelId: PanelId) => void;
  onClose: (panelId: PanelId) => void;
  onReorder?: (panelId: PanelId, targetIndex: number) => void;
}

interface TabDragState {
  panelId: PanelId;
  pointerId: number;
  startX: number;
  moved: boolean;
}

export const DockTabs = observer(
  ({ tabs, activeTabId, onActivate, onClose, onReorder }: DockTabsProps) => {
    const dragRef = useRef<TabDragState | null>(null);
    const [overIndex, setOverIndex] = useState<number | null>(null);

    const findIndexAt = useCallback((x: number, y: number): number | null => {
      const el = document.elementFromPoint(x, y);
      const tab = el?.closest<HTMLElement>('[data-dock-tab-index]');
      if (!tab) {
        return null;
      }
      const parsed = Number(tab.dataset.dockTabIndex);
      return Number.isInteger(parsed) ? parsed : null;
    }, []);

    return (
      <div className="dock-tabs" role="tablist" aria-label="Docked panels">
        {tabs.map((panelId, index) => {
          const active = panelId === activeTabId;
          const caps = PANEL_CAPABILITIES[panelId];
          return (
            <div
              key={panelId}
              className={[
                'dock-tab',
                active ? 'dock-tab--active' : '',
                overIndex === index ? 'dock-tab--drop-target' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              role="presentation"
              data-dock-tab-index={index}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className="dock-tab__button"
                data-dock-tab-id={panelId}
                onClick={() => onActivate(panelId)}
                onPointerDown={(e) => {
                  if (e.button !== 0) {
                    return;
                  }
                  if ((e.target as HTMLElement).closest('.dock-tab__close')) {
                    return;
                  }
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  dragRef.current = {
                    panelId,
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    moved: false,
                  };
                }}
                onPointerMove={(e) => {
                  const drag = dragRef.current;
                  if (!drag || drag.pointerId !== e.pointerId) {
                    return;
                  }
                  if (!drag.moved && Math.abs(e.clientX - drag.startX) < 4) {
                    return;
                  }
                  drag.moved = true;
                  setOverIndex(findIndexAt(e.clientX, e.clientY));
                }}
                onPointerUp={(e) => {
                  const drag = dragRef.current;
                  if (!drag || drag.pointerId !== e.pointerId) {
                    return;
                  }
                  const target = findIndexAt(e.clientX, e.clientY);
                  dragRef.current = null;
                  setOverIndex(null);
                  if (drag.moved && target !== null && target !== index && onReorder) {
                    onReorder(drag.panelId, target);
                  }
                }}
                onPointerCancel={() => {
                  dragRef.current = null;
                  setOverIndex(null);
                }}
              >
                {panelId}
              </button>
              {caps.canClose && (
                <button
                  type="button"
                  className="dock-tab__close"
                  aria-label={`Close ${panelId} tab`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(panelId);
                  }}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  },
);
