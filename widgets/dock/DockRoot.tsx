import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { observer } from 'mobx-react-lite';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import { isBasePanel } from '../../src/frontend/layout/panelIds';
import type { DockAnchorTarget, DockDropMode, DockNode } from '../../src/frontend/layout/types';
import type LayoutStore from '../../src/frontend/stores/LayoutStore';
import {
  resolveDropAnchor,
  type AnchorCandidate,
  type AnchorHit,
} from '../../src/frontend/layout/anchors';
import { DockContainer } from './DockContainer';
import { DockDragLayer } from './DockDragLayer';

export interface DockPanelRenderProps {
  panelId: PanelId;
  isActive: boolean;
}

export interface DockRootProps {
  root: DockNode;
  layoutStore: LayoutStore;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  className?: string;
}

interface DockRenderContextValue {
  layoutStore: LayoutStore;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  registerCandidate: (key: string, candidate: AnchorCandidate | null) => void;
  startPanelDrag: (panelId: PanelId, event: React.PointerEvent<HTMLElement>) => void;
  activeDragPanelId: PanelId | null;
  hoveredAnchor: AnchorHit | null;
}

const DockRenderContext = createContext<DockRenderContextValue | null>(null);

export function useDockRenderContext(): DockRenderContextValue {
  const ctx = useContext(DockRenderContext);
  if (!ctx) {
    throw new Error('useDockRenderContext must be used within DockRoot');
  }
  return ctx;
}

export const DockRoot = observer(({ root, layoutStore, renderPanel, className }: DockRootProps) => {
  const candidatesRef = useRef<Map<string, AnchorCandidate>>(new Map());
  const [hovered, setHovered] = useState<AnchorHit | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ panelId: PanelId; pointerId: number } | null>(null);

  const registerCandidate = useCallback((key: string, candidate: AnchorCandidate | null) => {
    if (candidate === null) {
      candidatesRef.current.delete(key);
    } else {
      candidatesRef.current.set(key, candidate);
    }
  }, []);

  const startPanelDrag = useCallback(
    (panelId: PanelId, event: React.PointerEvent<HTMLElement>) => {
      if (isBasePanel(panelId)) {
        return;
      }
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      dragRef.current = { panelId, pointerId: event.pointerId };
      layoutStore.startDragSession({ panelId, source: 'dock', pointerId: event.pointerId });
      setDragPos({ x: event.clientX, y: event.clientY });
      setHovered(null);
    },
    [layoutStore],
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) {
        return;
      }
      setDragPos({ x: e.clientX, y: e.clientY });
      const hit = resolveDropAnchor(
        e.clientX,
        e.clientY,
        Array.from(candidatesRef.current.values()),
        drag.panelId,
      );
      setHovered(hit);
      const anchor: DockAnchorTarget | null = hit
        ? {
            containerId: hit.containerId,
            mode: hit.mode as DockDropMode,
            targetPanelId: hit.panelId,
          }
        : null;
      layoutStore.setHoveredAnchor(anchor);
    };

    const finish = (e: PointerEvent, commit: boolean) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) {
        return;
      }
      const hit = resolveDropAnchor(
        e.clientX,
        e.clientY,
        Array.from(candidatesRef.current.values()),
        drag.panelId,
      );
      if (commit && hit && hit.panelId && hit.panelId !== drag.panelId) {
        layoutStore.movePanel(drag.panelId, hit.panelId, hit.mode as DockDropMode);
      }
      dragRef.current = null;
      setDragPos(null);
      setHovered(null);
      layoutStore.clearDragSession();
    };

    const onUp = (e: PointerEvent) => finish(e, true);
    const onCancel = (e: PointerEvent) => finish(e, false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current) {
        dragRef.current = null;
        setDragPos(null);
        setHovered(null);
        layoutStore.clearDragSession();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
    };
  }, [layoutStore]);

  const ctx = useMemo<DockRenderContextValue>(
    () => ({
      layoutStore,
      renderPanel,
      registerCandidate,
      startPanelDrag,
      activeDragPanelId: layoutStore.activeDragSession?.panelId ?? null,
      hoveredAnchor: hovered,
    }),
    [hovered, layoutStore, registerCandidate, renderPanel, startPanelDrag],
  );

  return (
    <DockRenderContext.Provider value={ctx}>
      <div className={['dock-root', className].filter(Boolean).join(' ')} data-dock-root>
        <DockContainer node={root} />
        <DockDragLayer
          anchor={hovered}
          dragPos={dragPos}
          panelId={layoutStore.activeDragSession?.panelId ?? null}
        />
      </div>
    </DockRenderContext.Provider>
  );
});
