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
import type {
  DockAnchorTarget,
  DockCollapseHandle,
  DockDropMode,
  DockNode,
  FloatingPanelState,
} from '../../src/frontend/layout/types';
import { getCollapseHandles } from '../../src/frontend/layout/tree';
import type LayoutStore from '../../src/frontend/stores/LayoutStore';
import {
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
  type AnchorHit,
} from '../../src/frontend/layout/anchors';
import { DEFAULT_FLOAT_SIZE } from '../../src/frontend/layout/geometry';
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

interface DockRootContextValue {
  layoutStore: LayoutStore;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  /** Collapse handles keyed by node (`split:<id>`/`panel:<id>`/`group:<id>`). */
  collapseHandles: Map<string, DockCollapseHandle>;
  /**
   * Number of split collapse controls that overlap a leaf's top-right header,
   * keyed by leaf (`panel:<id>`/`group:<id>`). The leaf reserves that many
   * slots so its own actions sit left of the split controls.
   */
  splitSlotsByLeaf: Map<string, number>;
  /** Header slot of each split's collapse control (0 = rightmost). */
  splitSlotByNode: Map<string, DockSplitSlot>;
  registerCandidate: (key: string, candidate: AnchorCandidate | null) => void;
  startPanelDrag: (panelId: PanelId, event: React.PointerEvent<HTMLElement>) => void;
  startGroupDrag: (
    groupId: string,
    panelIds: PanelId[],
    activePanelId: PanelId,
    event: React.PointerEvent<HTMLElement>,
  ) => void;
}

/**
 * Transient drag visuals. Kept separate from the stable render context so a
 * pointer move only re-renders the drag layer and the tab strip that shows the
 * insertion slot, not the whole dock tree.
 */
interface DockDragContextValue {
  activeDragPanelId: PanelId | null;
  hoveredAnchor: AnchorHit | null;
}

interface ActivePanelDragState {
  panelId: PanelId;
  pointerId: number;
  /** Set when the drag moves a whole tab group. */
  groupId?: string;
  groupPanelIds?: PanelId[];
  /** Element holding pointer capture for this gesture, if any. */
  captureTarget: HTMLElement | null;
}

interface PendingPanelDragState extends ActivePanelDragState {
  startX: number;
  startY: number;
}

const DockRootContext = createContext<DockRootContextValue | null>(null);
const DockDragContext = createContext<DockDragContextValue>({
  activeDragPanelId: null,
  hoveredAnchor: null,
});

/** Floating bounds centered on the drop point, clamped to the window. */
function getFloatingBounds(event: PointerEvent): FloatingPanelState['bounds'] {
  const { width, height } = DEFAULT_FLOAT_SIZE;
  const x = Math.max(0, Math.min(window.innerWidth - width, Math.round(event.clientX - width / 2)));
  const y = Math.max(
    0,
    Math.min(window.innerHeight - height, Math.round(event.clientY - height / 2)),
  );
  return { x, y, width, height };
}

/** Accessor for the stable dock render context (store, pane renderer, drag start). */
export function useDockRenderContext(): DockRootContextValue {
  const context = useContext(DockRootContext);
  if (!context) {
    throw new Error('useDockRenderContext must be used within DockRoot');
  }
  return context;
}

/** Accessor for transient drag visuals (hovered anchor, active drag id). */
export function useDockDragContext(): DockDragContextValue {
  return useContext(DockDragContext);
}

/** Header slot assigned to a split's collapse control. */
export interface DockSplitSlot {
  /** Slot index at the leaf's top-right corner (0 = rightmost). */
  slot: number;
  /** The top-right leaf is collapsed to a rail/bar, so controls shift left. */
  leafCollapsed: boolean;
}

/** Key of the leaf whose header sits at a node's top-right corner. */
function getTopRightLeafKey(node: DockNode): string {
  let current = node;
  while (current.kind === 'split') {
    current =
      current.axis === 'horizontal'
        ? current.children[current.children.length - 1]
        : current.children[0];
  }
  return current.kind === 'panel' ? `panel:${current.panelId}` : `group:${current.id}`;
}

/** The leaf at `node`'s top-right corner. */
function getTopRightLeaf(node: DockNode): DockNode {
  let current = node;
  while (current.kind === 'split') {
    current =
      current.axis === 'horizontal'
        ? current.children[current.children.length - 1]
        : current.children[0];
  }
  return current;
}

/**
 * Assigns each split collapse overlay a header slot at the top-right corner of
 * the split. Overlays that share one corner stack from the right edge; the leaf
 * under them reserves one slot per overlay so its own close/collapse controls
 * stay to the left. Slot 0 is the rightmost (shallowest split).
 */
function getSplitCornerSlots(
  root: DockNode,
  collapseHandles: Map<string, DockCollapseHandle>,
): { slotBySplit: Map<string, DockSplitSlot>; slotsByLeaf: Map<string, number> } {
  const byLeaf = new Map<string, Array<{ id: string; depth: number; leafCollapsed: boolean }>>();
  const visit = (node: DockNode) => {
    if (node.kind !== 'split') {
      return;
    }
    const handle = collapseHandles.get(`split:${node.id}`);
    if (handle) {
      const leaf = getTopRightLeaf(node);
      const key = getTopRightLeafKey(node);
      const list = byLeaf.get(key) ?? [];
      list.push({ id: node.id, depth: handle.depth, leafCollapsed: !!leaf.collapsed });
      byLeaf.set(key, list);
    }
    node.children.forEach(visit);
  };
  visit(root);

  const slotBySplit = new Map<string, DockSplitSlot>();
  const slotsByLeaf = new Map<string, number>();
  byLeaf.forEach((list, leafKey) => {
    const ordered = [...list].sort((a, b) => a.depth - b.depth);
    ordered.forEach((entry, index) =>
      slotBySplit.set(entry.id, { slot: index, leafCollapsed: entry.leafCollapsed }),
    );
    slotsByLeaf.set(leafKey, ordered.length);
  });
  return { slotBySplit, slotsByLeaf };
}

/**
 * Root renderer for a dock layout tree.
 * It owns pointer-drag orchestration and shares render/drag callbacks through context.
 */
export const DockRoot = observer(({ root, layoutStore, renderPanel, className }: DockRootProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const candidatesRef = useRef<Map<string, AnchorCandidate>>(new Map());
  const dragRef = useRef<ActivePanelDragState | null>(null);
  const pendingDragRef = useRef<PendingPanelDragState | null>(null);
  const anchorKeyRef = useRef('');
  const [hoveredAnchor, setHoveredAnchor] = useState<AnchorHit | null>(null);
  const [dragPosition, setDragPosition] = useState<{ x: number; y: number } | null>(null);

  const registerCandidate = useCallback((key: string, candidate: AnchorCandidate | null) => {
    if (candidate === null) {
      candidatesRef.current.delete(key);
    } else {
      candidatesRef.current.set(key, candidate);
    }
  }, []);

  // Register the dock root as the layout-edge anchor target. Only the outer
  // band of this rect is active (see resolveDropAnchor).
  useEffect(() => {
    const element = rootRef.current;
    if (!element) {
      return;
    }
    const syncLayoutCandidate = () => {
      const rect = element.getBoundingClientRect();
      registerCandidate('layout:root', {
        containerId: LAYOUT_ROOT_CONTAINER_ID,
        kind: 'layout',
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        canTab: false,
      });
    };
    syncLayoutCandidate();
    const resizeObserver = new ResizeObserver(syncLayoutCandidate);
    resizeObserver.observe(element);
    window.addEventListener('resize', syncLayoutCandidate);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', syncLayoutCandidate);
      registerCandidate('layout:root', null);
    };
  }, [registerCandidate]);

  const resolveCurrentAnchor = useCallback(
    (clientX: number, clientY: number, panelId: PanelId): AnchorHit | null => {
      return resolveDropAnchor(
        clientX,
        clientY,
        Array.from(candidatesRef.current.values()),
        panelId,
      );
    },
    [],
  );

  const releasePointerCapture = useCallback((target: HTMLElement | null, pointerId: number) => {
    if (!target) {
      return;
    }
    try {
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
    } catch {
      // The element may have been detached; the browser releases capture then.
    }
  }, []);

  const clearDragState = useCallback(() => {
    const gesture = dragRef.current ?? pendingDragRef.current;
    if (gesture) {
      releasePointerCapture(gesture.captureTarget, gesture.pointerId);
    }
    dragRef.current = null;
    pendingDragRef.current = null;
    anchorKeyRef.current = '';
    setDragPosition(null);
    setHoveredAnchor(null);
    layoutStore.clearDragSession();
  }, [layoutStore, releasePointerCapture]);

  const startPanelDrag = useCallback((panelId: PanelId, event: React.PointerEvent<HTMLElement>) => {
    if (isBasePanel(panelId) || event.button !== 0) {
      return;
    }

    // Defer the actual drag session until the pointer moves past a small
    // threshold so tab clicks can still activate without starting a dock drag.
    event.currentTarget.setPointerCapture(event.pointerId);
    pendingDragRef.current = {
      panelId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      captureTarget: event.currentTarget as HTMLElement,
    };
  }, []);

  const startGroupDrag = useCallback(
    (
      groupId: string,
      panelIds: PanelId[],
      activePanelId: PanelId,
      event: React.PointerEvent<HTMLElement>,
    ) => {
      if (isBasePanel(activePanelId) || event.button !== 0) {
        return;
      }

      // Dragging the tab strip background moves the whole group. Defer the
      // session until the pointer passes the threshold, same as tab drags.
      event.currentTarget.setPointerCapture(event.pointerId);
      pendingDragRef.current = {
        panelId: activePanelId,
        pointerId: event.pointerId,
        groupId,
        groupPanelIds: panelIds.slice(),
        startX: event.clientX,
        startY: event.clientY,
        captureTarget: event.currentTarget as HTMLElement,
      };
    },
    [],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const gesture = dragRef.current ?? pendingDragRef.current;
      // Recover from a missed pointerup (release outside the window, focus
      // loss, ...). Hovering moves report no buttons, so the gesture is over.
      if (gesture && event.pointerId === gesture.pointerId && event.buttons === 0) {
        clearDragState();
        return;
      }

      const pending = pendingDragRef.current;
      if (pending && event.pointerId === pending.pointerId && !dragRef.current) {
        const deltaX = event.clientX - pending.startX;
        const deltaY = event.clientY - pending.startY;
        if (Math.hypot(deltaX, deltaY) < 4) {
          return;
        }
        dragRef.current = {
          panelId: pending.panelId,
          pointerId: pending.pointerId,
          groupId: pending.groupId,
          groupPanelIds: pending.groupPanelIds,
          captureTarget: pending.captureTarget,
        };
        layoutStore.startDragSession({
          panelId: pending.panelId,
          source: 'dock',
          pointerId: pending.pointerId,
          groupId: pending.groupId,
          groupPanelIds: pending.groupPanelIds,
        });
        pendingDragRef.current = null;
      }

      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) {
        return;
      }

      setDragPosition({ x: event.clientX, y: event.clientY });
      const hit = resolveCurrentAnchor(event.clientX, event.clientY, drag.panelId);
      const anchorKey = hit
        ? `${hit.containerId}|${hit.mode}|${hit.panelId ?? ''}|${hit.groupId ?? ''}|${
            hit.tabIndex ?? ''
          }`
        : '';
      // Only publish a new anchor when the resolved target changes. Moving the
      // pointer inside the same anchor must not re-render the tab strips or the
      // rest of the dock tree.
      if (anchorKey !== anchorKeyRef.current) {
        anchorKeyRef.current = anchorKey;
        setHoveredAnchor(hit);

        const anchor: DockAnchorTarget | null = hit
          ? {
              containerId: hit.containerId,
              mode: hit.mode as DockDropMode,
              targetPanelId: hit.panelId,
              groupId: hit.groupId,
              tabIndex: hit.tabIndex,
            }
          : null;
        layoutStore.setHoveredAnchor(anchor);
      }
    },
    [clearDragState, layoutStore, resolveCurrentAnchor],
  );

  const finishDrag = useCallback(
    (event: PointerEvent, shouldCommit: boolean) => {
      const pending = pendingDragRef.current;
      if (pending && event.pointerId === pending.pointerId && !dragRef.current) {
        pendingDragRef.current = null;
        releasePointerCapture(pending.captureTarget, pending.pointerId);
        return;
      }

      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) {
        return;
      }

      try {
        const hit = resolveCurrentAnchor(event.clientX, event.clientY, drag.panelId);
        if (shouldCommit) {
          const draggedPanels = drag.groupPanelIds ?? [drag.panelId];
          if (!hit) {
            // Dropping exactly on a splitter is not a float gesture.
            const element = document.elementFromPoint(event.clientX, event.clientY);
            if (!element?.closest('[data-dock-resize-handle]')) {
              // No anchor/target under the cursor: float the dragged panel/group.
              const bounds = getFloatingBounds(event);
              if (drag.groupId) {
                layoutStore.undockTabGroup(drag.groupId, bounds);
              } else {
                layoutStore.undockPanel(drag.panelId, bounds);
              }
            }
          } else if (hit.containerId === LAYOUT_ROOT_CONTAINER_ID) {
            // Outer layout edge: wrap the whole layout to span the full side.
            if (drag.groupId) {
              layoutStore.dockTabGroupToLayoutEdge(drag.groupId, hit.mode as DockDropMode);
            } else {
              layoutStore.dockPanelToLayoutEdge(drag.panelId, hit.mode as DockDropMode);
            }
          } else if (drag.groupId) {
            const sourceGroupId = drag.groupId;
            if (hit.mode === 'tab' && hit.groupId && hit.groupId !== sourceGroupId) {
              // Drop a whole group on/in another group: merge its tabs.
              layoutStore.mergeTabGroups(sourceGroupId, hit.groupId, hit.tabIndex);
            } else if (hit.mode === 'tab' && hit.panelId && !draggedPanels.includes(hit.panelId)) {
              // Drop a whole group on a plain panel: absorb that panel as a tab.
              layoutStore.movePanelToTabGroup(hit.panelId, sourceGroupId, draggedPanels.length);
            } else if (hit.mode !== 'tab' && hit.panelId && !draggedPanels.includes(hit.panelId)) {
              // Drop a whole group on a split anchor: move the group as one node.
              layoutStore.moveTabGroup(sourceGroupId, hit.panelId, hit.mode as DockDropMode);
            }
          } else if (hit.mode === 'tab' && hit.groupId && hit.tabIndex !== undefined) {
            // Granular tab-strip drop: insert at the resolved slot.
            layoutStore.movePanelToTabGroup(drag.panelId, hit.groupId, hit.tabIndex);
          } else if (hit.panelId) {
            // A tab can resolve to its own panel while dropping on a split
            // anchor inside its group; the store detaches it and splits the
            // remaining group instead of ignoring the gesture.
            layoutStore.movePanel(drag.panelId, hit.panelId, hit.mode as DockDropMode);
          }
        }
      } finally {
        // Always tear the gesture down, even if a layout operation throws, so
        // the cursor/drag session can never get stuck after a drop.
        clearDragState();
      }
    },
    [clearDragState, layoutStore, releasePointerCapture, resolveCurrentAnchor],
  );

  const handlePointerUp = useCallback(
    (event: PointerEvent) => {
      finishDrag(event, true);
    },
    [finishDrag],
  );

  const handlePointerCancel = useCallback(
    (event: PointerEvent) => {
      finishDrag(event, false);
    },
    [finishDrag],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (dragRef.current || pendingDragRef.current)) {
        clearDragState();
      }
    },
    [clearDragState],
  );

  const handleWindowBlur = useCallback(() => {
    // Losing window focus means pointerup may never arrive. Cancel instead of
    // leaving a captured pointer / drag session behind.
    if (dragRef.current || pendingDragRef.current) {
      clearDragState();
    }
  }, [clearDragState]);

  const handleLostPointerCapture = useCallback(
    (event: PointerEvent) => {
      const gesture = dragRef.current ?? pendingDragRef.current;
      if (gesture && event.pointerId === gesture.pointerId) {
        clearDragState();
      }
    },
    [clearDragState],
  );

  useEffect(() => {
    return () => {
      // Never leave a drag session behind if the dock unmounts mid-gesture
      // (e.g., closing the dialog or switching layouts).
      dragRef.current = null;
      pendingDragRef.current = null;
      layoutStore.clearDragSession();
    };
  }, [layoutStore]);

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('lostpointercapture', handleLostPointerCapture);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('lostpointercapture', handleLostPointerCapture);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [
    handleKeyDown,
    handleLostPointerCapture,
    handlePointerCancel,
    handlePointerMove,
    handlePointerUp,
    handleWindowBlur,
  ]);

  const collapseHandles = useMemo(() => getCollapseHandles(root), [root]);
  const splitSlots = useMemo(
    () => getSplitCornerSlots(root, collapseHandles),
    [root, collapseHandles],
  );

  const rootContextValue = useMemo<DockRootContextValue>(
    () => ({
      layoutStore,
      renderPanel,
      collapseHandles,
      splitSlotsByLeaf: splitSlots.slotsByLeaf,
      splitSlotByNode: splitSlots.slotBySplit,
      registerCandidate,
      startPanelDrag,
      startGroupDrag,
    }),
    [
      layoutStore,
      renderPanel,
      collapseHandles,
      splitSlots,
      registerCandidate,
      startPanelDrag,
      startGroupDrag,
    ],
  );

  const activeSession = layoutStore.activeDragSession;
  const activeDragPanelId = activeSession?.panelId ?? null;
  const dragContextValue = useMemo<DockDragContextValue>(
    () => ({ activeDragPanelId, hoveredAnchor }),
    [activeDragPanelId, hoveredAnchor],
  );

  const rootClassName = ['dock-root', className].filter(Boolean).join(' ');
  const dragLabel = activeSession
    ? activeSession.groupId
      ? `${activeSession.groupPanelIds?.length ?? 0} tabs`
      : activeSession.panelId
    : null;

  return (
    <DockRootContext.Provider value={rootContextValue}>
      <DockDragContext.Provider value={dragContextValue}>
        <div ref={rootRef} className={rootClassName} data-dock-root>
          <DockContainer node={root} />
          <DockDragLayer anchor={hoveredAnchor} dragPos={dragPosition} label={dragLabel} />
        </div>
      </DockDragContext.Provider>
    </DockRootContext.Provider>
  );
});

DockRoot.displayName = 'DockRoot';
