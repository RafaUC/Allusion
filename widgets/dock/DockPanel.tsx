import React, { useEffect, useRef } from 'react';
import { observer } from 'mobx-react-lite';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { isBasePanel, PANEL_CAPABILITIES } from '../../src/frontend/layout/panelIds';
import { DEFAULT_FLOAT_SIZE } from '../../src/frontend/layout/geometry';
import { useDockRenderContext } from './DockRoot';

interface DockPanelProps {
  panelId: PanelId;
  isActive: boolean;
  renderContent?: () => React.ReactNode;
}

export const DockPanel = observer(({ panelId, isActive, renderContent }: DockPanelProps) => {
  const { renderPanel, startPanelDrag, layoutStore, registerCandidate } = useDockRenderContext();
  const caps = PANEL_CAPABILITIES[panelId];
  const content = renderContent ? renderContent() : renderPanel({ panelId, isActive });
  const isBase = isBasePanel(panelId);
  const ref = useRef<HTMLElement>(null);
  const key = `panel:${panelId}`;

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const sync = () => {
      const r = el.getBoundingClientRect();
      registerCandidate(key, {
        containerId: panelId,
        panelId,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        canTab: !isBase && caps.canTab,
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
  }, [caps.canTab, isBase, key, panelId, registerCandidate]);

  return (
    <section
      ref={ref}
      className={[
        'dock-panel',
        isActive ? 'dock-panel--active' : '',
        isBase ? 'dock-panel--base' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-dock-panel-id={panelId}
      data-dock-kind="panel"
      tabIndex={-1}
      onFocusCapture={() => layoutStore.focusPanel(panelId)}
    >
      {!isBase && (
        <header className="dock-panel__header" data-dock-panel-header>
          <button
            type="button"
            className="dock-panel__drag-handle"
            data-dock-drag-handle
            aria-label={`Move ${panelId} panel`}
            onPointerDown={(e) => startPanelDrag(panelId, e)}
          >
            <span className="dock-panel__title">{panelId}</span>
          </button>
          <div className="dock-panel__toolbar" data-dock-toolbar-slot />
          {caps.canFloat && (
            <button
              type="button"
              className="dock-panel__action"
              aria-label={`Float ${panelId} panel`}
              title="Float panel"
              onClick={() =>
                layoutStore.undockPanel(panelId, {
                  x: Math.round(window.innerWidth / 4),
                  y: 80,
                  width: DEFAULT_FLOAT_SIZE.width,
                  height: DEFAULT_FLOAT_SIZE.height,
                })
              }
            >
              ⧉
            </button>
          )}
          {caps.canClose && (
            <button
              type="button"
              className="dock-panel__close"
              aria-label={`Close ${panelId} panel`}
              onClick={() => layoutStore.closePanel(panelId)}
            >
              ×
            </button>
          )}
        </header>
      )}
      <div className="dock-panel__content" data-dock-panel-content>
        {content}
      </div>
    </section>
  );
});
