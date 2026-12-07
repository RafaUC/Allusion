import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import type { DockNode, DockSplitNode, DockTabGroupNode } from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockPanel } from './DockPanel';
import { DockTabs } from './DockTabs';
import { DockResizeHandle } from './DockResizeHandle';
import { MIN_SPLIT_RATIO, normalizeSizes } from '../../src/frontend/layout/geometry';

export const DockContainer = observer(({ node }: { node: DockNode }) => {
  if (node.kind === 'split') {
    return <DockSplit node={node} />;
  }
  if (node.kind === 'tab-group') {
    return <DockTabGroup node={node} />;
  }
  return <DockPanel panelId={node.panelId} isActive />;
});

const DockTabGroup = observer(({ node }: { node: DockTabGroupNode }) => {
  const { layoutStore, renderPanel, registerCandidate, activeDragPanelId } = useDockRenderContext();
  const ref = useRef<HTMLDivElement>(null);
  const activePanelId = node.tabs.includes(node.activeTabId) ? node.activeTabId : node.tabs[0];
  const key = `group:${node.id}`;

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const sync = () => {
      const r = el.getBoundingClientRect();
      registerCandidate(key, {
        containerId: node.id,
        panelId: activePanelId,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        canTab: true,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      registerCandidate(key, null);
    };
  }, [activePanelId, key, node.id, registerCandidate]);

  return (
    <div
      ref={ref}
      className={['dock-tab-group', activeDragPanelId ? 'dock-tab-group--dragging' : '']
        .filter(Boolean)
        .join(' ')}
      data-dock-container-id={node.id}
      data-dock-kind="tab-group"
    >
      {node.tabs.length > 1 && (
        <DockTabs
          tabs={node.tabs}
          activeTabId={activePanelId}
          onActivate={(panelId) => layoutStore.activateTab(node.id, panelId)}
          onClose={(panelId) => layoutStore.closeTab(panelId)}
          onReorder={(panelId, targetIndex) =>
            layoutStore.reorderTab(node.id, panelId, targetIndex)
          }
        />
      )}
      <div className="dock-tab-group__content">
        {node.tabs.map((tabId) => {
          const isActive = tabId === activePanelId;
          return (
            <div key={tabId} className="dock-tab-panel" hidden={!isActive}>
              <DockPanel
                panelId={tabId}
                isActive={isActive}
                renderContent={() => renderPanel({ panelId: tabId, isActive })}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
});

const DockSplit = observer(({ node }: { node: DockSplitNode }) => {
  const { layoutStore } = useDockRenderContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const [rectSize, setRectSize] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const update = () => {
      const r = el.getBoundingClientRect();
      setRectSize(node.axis === 'horizontal' ? r.width : r.height);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [node.axis]);

  const sizes = useMemo(
    () =>
      normalizeSizes(
        node.sizes.length === node.children.length
          ? node.sizes
          : node.children.map(() => 1 / node.children.length),
      ),
    [node.children, node.sizes],
  );

  const handleResize = useCallback(
    (index: number, deltaPx: number) => {
      if (rectSize <= 0) {
        return;
      }
      const delta = deltaPx / rectSize;
      const next = sizes.slice();
      const min = MIN_SPLIT_RATIO;
      const totalPair = next[index] + next[index + 1];
      const clampedLeft = Math.min(totalPair - min, Math.max(min, next[index] + delta));
      next[index] = clampedLeft;
      next[index + 1] = totalPair - clampedLeft;
      layoutStore.resizeSplit(node.id, next);
    },
    [layoutStore, node.id, rectSize, sizes],
  );

  return (
    <div
      ref={containerRef}
      className={['dock-split', `dock-split--${node.axis}`].join(' ')}
      data-dock-container-id={node.id}
      data-dock-kind="split"
      style={{ flexDirection: node.axis === 'horizontal' ? 'row' : 'column' }}
    >
      {node.children.map((child, index) => {
        const size = sizes[index] ?? 1 / node.children.length;
        const style =
          node.axis === 'horizontal' ? { width: `${size * 100}%` } : { height: `${size * 100}%` };
        const key = child.kind === 'panel' ? child.panelId : (child as { id: string }).id;
        return (
          <React.Fragment key={key}>
            <div className="dock-split__pane" style={style}>
              <DockContainer node={child} />
            </div>
            {index < node.children.length - 1 ? (
              <DockResizeHandle axis={node.axis} onResize={(delta) => handleResize(index, delta)} />
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
});
