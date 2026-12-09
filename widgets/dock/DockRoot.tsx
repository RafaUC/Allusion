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
} from '../../src/frontend/layout/types';
import { getCollapseHandles } from '../../src/frontend/layout/tree';
import type LayoutStore from '../../src/frontend/stores/LayoutStore';
import {
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
  type AnchorHit,
} from '../../src/frontend/layout/anchors';
import { getFloatingBounds } from '../../src/frontend/layout/geometry';
import { DockContainer } from './DockContainer';
import { DockDragLayer } from './DockDragLayer';
import { useDockAnchorCandidate } from './useObservedSync';
import { usePointerGesture, type PointerGestureState } from './usePointerGesture';
import { getSplitCornerSlots, type DockSplitSlot } from './splitSlots';
import { cx } from 'widgets/utility';

export interface DockPanelRenderProps {
  panelId: PanelId;
  isActive: boolean;
}

export interface DockRootProps {
  root: DockNode;
  layoutStore: LayoutStore;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  /**
   * Optional chrome rendered below a container, outside the panel tree. Used by
   * the app shell to anchor the outliner action bar under the outliner split
   * without turning it into a dockable panel.
   */
  renderContainerFooter?: (node: DockNode) => React.ReactNode;
  className?: string;
}

interface DockRootContextValue {
  layoutStore: LayoutStore;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  renderContainerFooter?: (node: DockNode) => React.ReactNode;
  /** Collapse handles keyed by node (`split:<id>`/`group:<id>`). */
  collapseHandles: Map<string, DockCollapseHandle>;
  /**
   * Number of split collapse controls that overlap a leaf's top-right header,
   * keyed by leaf (`group:<id>`). The leaf reserves that many slots so its own
   * actions sit left of the split controls.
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

/** State of a dock drag gesture: a single panel or a whole tab group. */
interface DockDragGestureState extends PointerGestureState {
  panelId: PanelId;
  /** Set when the drag moves a whole tab group. */
  groupId?: string;
  /** Panels moved together when `groupId` is set. */
  groupPanelIds?: PanelId[];
}

const DockRootContext = createContext<DockRootContextValue | null>(null);
const DockDragContext = createContext<DockDragContextValue>({
  activeDragPanelId: null,
  hoveredAnchor: null,
});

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

/**
 * Root renderer for a dock layout tree.
 * It owns pointer-drag orchestration and shares render/drag callbacks through context.
 */
export const DockRoot = observer((props: DockRootProps) => {
  const { root, layoutStore, renderPanel, className } = props;
  const renderContainerFooter = props.renderContainerFooter;
  const rootRef = useRef<HTMLDivElement>(null);
  const candidatesRef = useRef<Map<string, AnchorCandidate>>(new Map());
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
  const syncLayoutCandidate = useCallback(() => {
    const element = rootRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    registerCandidate('layout:root', {
      containerId: LAYOUT_ROOT_CONTAINER_ID,
      kind: 'layout',
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      canTab: false,
    });
  }, [registerCandidate]);

  useDockAnchorCandidate(
    'layout:root',
    syncLayoutCandidate,
    () => [rootRef.current],
    registerCandidate,
  );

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

  /** Teardown shared by every gesture end (commit, cancel, lost capture). */
  const clearTransientDragState = useCallback(() => {
    anchorKeyRef.current = '';
    setDragPosition(null);
    setHoveredAnchor(null);
    layoutStore.clearDragSession();
  }, [layoutStore]);

  const {
    start: startGesture,
    cancel: cancelGesture,
    hasGesture,
  } = usePointerGesture<DockDragGestureState>({
    // Defer activation until the pointer moves past a small threshold so tab
    // clicks can still activate without starting a dock drag.
    threshold: 4,
    onActivate: useCallback(
      (state: DockDragGestureState) => {
        layoutStore.startDragSession({
          panelId: state.panelId,
          source: 'dock',
          pointerId: state.pointerId,
          groupId: state.groupId,
          groupPanelIds: state.groupPanelIds,
        });
      },
      [layoutStore],
    ),
    onMove: useCallback(
      (state: DockDragGestureState, event: PointerEvent) => {
        setDragPosition({ x: event.clientX, y: event.clientY });
        const hit = resolveCurrentAnchor(event.clientX, event.clientY, state.panelId);
        const anchorKey = hit
          ? `${hit.containerId}|${hit.mode}|${hit.panelId ?? ''}|${hit.groupId ?? ''}|${
              hit.tabIndex ?? ''
            }`
          : '';
        // Only publish a new anchor when the resolved target changes. Moving the
        // pointer inside the same anchor must not re-render the tab strips or the
        // rest of the dock tree.
        if (anchorKey === anchorKeyRef.current) {
          return;
        }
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
      },
      [layoutStore, resolveCurrentAnchor],
    ),
    onEnd: useCallback(
      (state: DockDragGestureState, event: PointerEvent | null, committed: boolean) => {
        try {
          if (committed && event) {
            const hit = resolveCurrentAnchor(event.clientX, event.clientY, state.panelId);
            if (!hit) {
              // Dropping exactly on a splitter is not a float gesture.
              const element = document.elementFromPoint(event.clientX, event.clientY);
              if (!element?.closest('[data-dock-resize-handle]')) {
                // No anchor/target under the cursor: float the dragged panel/group.
                const bounds = getFloatingBounds(
                  event.clientX,
                  event.clientY,
                  window.innerWidth,
                  window.innerHeight,
                );
                if (state.groupId) {
                  layoutStore.undockTabGroup(state.groupId, bounds);
                } else {
                  layoutStore.undockPanel(state.panelId, bounds);
                }
              }
            } else if (hit.containerId === LAYOUT_ROOT_CONTAINER_ID) {
              // Outer layout edge: wrap the whole layout to span the full side.
              if (state.groupId) {
                layoutStore.dockTabGroupToLayoutEdge(state.groupId, hit.mode as DockDropMode);
              } else {
                layoutStore.dockPanelToLayoutEdge(state.panelId, hit.mode as DockDropMode);
              }
            } else if (state.groupId) {
              const sourceGroupId = state.groupId;
              const draggedPanels = state.groupPanelIds ?? [state.panelId];
              if (hit.mode === 'tab' && hit.groupId && hit.groupId !== sourceGroupId) {
                // Drop a whole group on/in another group: merge its tabs.
                layoutStore.mergeTabGroups(sourceGroupId, hit.groupId, hit.tabIndex);
              } else if (
                hit.mode === 'tab' &&
                hit.panelId &&
                !draggedPanels.includes(hit.panelId)
              ) {
                // Drop a whole group on a plain panel: absorb that panel as a tab.
                layoutStore.movePanelToTabGroup(hit.panelId, sourceGroupId, draggedPanels.length);
              } else if (
                hit.mode !== 'tab' &&
                hit.panelId &&
                !draggedPanels.includes(hit.panelId)
              ) {
                // Drop a whole group on a split anchor: move the group as one node.
                layoutStore.moveTabGroup(sourceGroupId, hit.panelId, hit.mode as DockDropMode);
              }
            } else if (hit.mode === 'tab' && hit.groupId && hit.tabIndex !== undefined) {
              // Granular tab-strip drop: insert at the resolved slot.
              layoutStore.movePanelToTabGroup(state.panelId, hit.groupId, hit.tabIndex);
            } else if (hit.panelId) {
              // A tab can resolve to its own panel while dropping on a split
              // anchor inside its group; the store detaches it and splits the
              // remaining group instead of ignoring the gesture.
              layoutStore.movePanel(state.panelId, hit.panelId, hit.mode as DockDropMode);
            }
          }
        } finally {
          // Always tear the gesture down, even if a layout operation throws, so
          // the cursor/drag session can never get stuck after a drop.
          clearTransientDragState();
        }
      },
      [clearTransientDragState, layoutStore, resolveCurrentAnchor],
    ),
  });

  const startPanelDrag = useCallback(
    (panelId: PanelId, event: React.PointerEvent<HTMLElement>) => {
      if (isBasePanel(panelId) || event.button !== 0) {
        return;
      }
      startGesture(event, { pointerId: event.pointerId, panelId });
    },
    [startGesture],
  );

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
      // Dragging the tab strip background moves the whole group, same as tab drags.
      startGesture(event, {
        pointerId: event.pointerId,
        panelId: activePanelId,
        groupId,
        groupPanelIds: panelIds.slice(),
      });
    },
    [startGesture],
  );

  // The Escape key cancels an in-flight drag gesture.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && hasGesture()) {
        cancelGesture();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [cancelGesture, hasGesture]);

  // Never leave a drag session behind if the dock unmounts mid-gesture
  // (e.g., closing the dialog or switching layouts). The gesture hook
  // releases the pointer capture itself.
  useEffect(() => {
    return () => {
      layoutStore.clearDragSession();
    };
  }, [layoutStore]);

  const collapseHandles = useMemo(() => getCollapseHandles(root), [root]);
  const splitSlots = useMemo(
    () => getSplitCornerSlots(root, collapseHandles),
    [root, collapseHandles],
  );

  const rootContextValue = useMemo<DockRootContextValue>(
    () => ({
      layoutStore,
      renderPanel,
      renderContainerFooter,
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
      renderContainerFooter,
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

  const rootClassName = cx('dock-root', className);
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
