import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  anchorKey,
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
  type AnchorHit,
} from './anchors';
import type { DockController, DockPanelCapabilities } from './DockController';
import { resolveDropAction, type DockDragSubject } from './dropActions';
import { getElementRect, getFloatingBoundsAt } from './geometry';
import type { DockAnchorTarget, DockCollapseHandle, DockDragSession, DockNode } from './types';
import { DockDragLayer } from './DockDragLayer';
import { useDockAnchorCandidate } from './hooks/useObservedSync';
import { usePointerGesture, type PointerGestureState } from './hooks/usePointerGesture';
import type { DockSplitSlot } from './splitSlots';
import { cx } from 'widgets/utility';

export interface DockPanelRenderProps {
  panelId: string;
  isActive: boolean;
}

/**
 * Anchor registry shared with another drag source (the app's float drag
 * coordinator). Dock tabs and the layout root register their rects
 * through it, and float-origin drags resolve the same anchors, so no second
 * hit-testing implementation exists.
 */
export interface DockAnchorBridge {
  registerCandidate(key: string, candidate: AnchorCandidate | null): void;
  resolveAnchor(clientX: number, clientY: number, panelId: string): AnchorHit | null;
  /**
   * Float-origin drags publish the anchor they resolved so the dock renders
   * the same insertion cue an in-window drag would.
   */
  subscribeHoveredAnchor(listener: (anchor: AnchorHit | null) => void): () => void;
}

/**
 * Optional cross-window undock behavior. Whenever a dock drag has no dock
 * anchor under the pointer, the drop will float: the consumer opens a
 * provisional float window that follows the pointer (both outside the main
 * window and over anchor-less areas inside it). Releasing it on a float target
 * keeps the float; releasing over an anchor or pressing Escape discards it.
 */
export interface DockProvisionalDragBridge {
  beginProvisionalFloat(
    subject: DockDragSubject,
    activePanelId: string,
    screenX: number,
    screenY: number,
  ): string | null;
  moveProvisionalFloat(floatId: string, screenX: number, screenY: number): void;
  /** Hides or reshows the provisional float while the pointer crosses anchors. */
  setProvisionalFloatVisible(floatId: string, visible: boolean): void;
  commitProvisionalFloat(
    floatId: string,
    subject: DockDragSubject,
    screenX: number,
    screenY: number,
  ): void;
  cancelProvisionalFloat(floatId: string): void;
  /**
   * Float window whose whole rect contains the desktop point, or null. Also
   * highlights that float as the drop target while a dock-origin drag is over
   * it. Floats sit above the main window, so this wins over dock anchors.
   */
  resolveProvisionalFloatTarget(screenX: number, screenY: number): string | null;
  /** Clears any highlighted float target from a dock-origin drag. */
  clearProvisionalFloatTarget(): void;
  /** Drops a panel/group dragged out of the dock into an existing float. */
  commitProvisionalFloatOnFloat(subject: DockDragSubject, targetFloatId: string): void;
}

export interface DockRootProps {
  /** Reactive layout tree supplied by the consumer (nodes may be domain entities). */
  root: DockNode;
  controller: DockController;
  capabilities: DockPanelCapabilities;
  /** Transient drag session supplied by the consumer's reactive view. */
  activeDragSession: DockDragSession | null;
  /** Collapse handles derived from `root` by the consumer. */
  collapseHandles: Map<string, DockCollapseHandle>;
  /** Split collapse overlays sharing a leaf's header, keyed by `group:<id>`. */
  splitSlotsByLeaf: Map<string, number>;
  /** Header slot of each split's collapse control, keyed by split id. */
  splitSlotByNode: Map<string, DockSplitSlot>;
  /**
   * Renders a layout node; the consumer owns node rendering (and reactivity).
   * The renderer must be referentially stable (a module-level function or a
   * `useCallback`): the dock memoizes the rendered tree on `[renderNode, root]`
   * so drag updates do not re-render it.
   */
  renderNode: (node: DockNode) => React.ReactNode;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  className?: string;
  /** Shared anchor registry; a local registry is used when absent. */
  anchorBridge?: DockAnchorBridge;
  /** Cross-window undock support; inside-only drags when absent. */
  provisionalBridge?: DockProvisionalDragBridge;
}

interface DockRootContextValue {
  controller: DockController;
  capabilities: DockPanelCapabilities;
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  registerCandidate: (key: string, candidate: AnchorCandidate | null) => void;
  startPanelDrag: (panelId: string, event: React.PointerEvent<HTMLElement>) => void;
  startGroupDrag: (
    groupId: string,
    panelIds: string[],
    activePanelId: string,
    event: React.PointerEvent<HTMLElement>,
  ) => void;
}

/**
 * Derived layout chrome consumed only by components that render collapse
 * controls or header slot reservations. Kept separate from the stable render
 * context so tree edits do not re-render leaves that never read these maps.
 */
interface DockChromeContextValue {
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
}

/**
 * Transient drag visuals. Kept separate from the stable render context so a
 * pointer move only re-renders the drag layer and the tab strip that shows the
 * insertion slot, not the whole dock tree.
 */
interface DockDragContextValue {
  activeDragPanelId: string | null;
  hoveredAnchor: AnchorHit | null;
}

/** State of a dock drag gesture: a single panel or a whole tab group. */
interface DockDragGestureState extends PointerGestureState {
  panelId: string;
  /** Set when the drag moves a whole tab group. */
  groupId?: string;
  /** Panels moved together when `groupId` is set. */
  groupPanelIds?: string[];
  /** Provisional float opened after the drag left the main window. */
  provisionalId?: string;
  /** Bounds how long the owned float's opening blur may be ignored. */
  provisionalFocusLossUntil?: number;
  /** Whether that provisional window is currently shown (hidden over anchors). */
  provisionalVisible?: boolean;
  /** The OS refused the provisional window; do not retry every move. */
  provisionalFailed?: boolean;
}

/** How long a provisional float's opening blur is treated as owned by the drag. */
const PROVISIONAL_FOCUS_LOSS_GRACE_MS = 1000;

const DockRootContext = createContext<DockRootContextValue | null>(null);
const DockChromeContext = createContext<DockChromeContextValue | null>(null);
const DockDragContext = createContext<DockDragContextValue>({
  activeDragPanelId: null,
  hoveredAnchor: null,
});

/** True when the client point sits on a splitter grip; that is never a float drop. */
function isOverResizeHandle(clientX: number, clientY: number): boolean {
  const element = document.elementFromPoint(clientX, clientY);
  return element?.closest('[data-dock-resize-handle]') != null;
}

/** Accessor for the stable dock render context (controller, pane renderer, drag start). */
export function useDockRenderContext(): DockRootContextValue {
  const context = useContext(DockRootContext);
  if (!context) {
    throw new Error('useDockRenderContext must be used within DockRoot');
  }
  return context;
}

/** Accessor for derived collapse handles and header slots. */
export function useDockChromeContext(): DockChromeContextValue {
  const context = useContext(DockChromeContext);
  if (!context) {
    throw new Error('useDockChromeContext must be used within DockRoot');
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
 * It is a plain props-driven component: node rendering and reactivity belong to
 * the consumer, which wraps its node components in an observer.
 */
export const DockRoot = (props: DockRootProps) => {
  const {
    root,
    controller,
    capabilities,
    activeDragSession,
    collapseHandles,
    splitSlotsByLeaf,
    splitSlotByNode,
    renderNode,
    renderPanel,
    className,
    anchorBridge,
    provisionalBridge,
  } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const candidatesRef = useRef<Map<string, AnchorCandidate>>(new Map());
  const anchorKeyRef = useRef('');
  const [hoveredAnchor, setHoveredAnchor] = useState<AnchorHit | null>(null);
  const [dragPosition, setDragPosition] = useState<{ x: number; y: number } | null>(null);

  const registerCandidate = useCallback(
    (key: string, candidate: AnchorCandidate | null) => {
      if (anchorBridge) {
        // Shared registry: float-origin drags resolve the same candidates.
        anchorBridge.registerCandidate(key, candidate);
        return;
      }
      if (candidate === null) {
        candidatesRef.current.delete(key);
      } else {
        candidatesRef.current.set(key, candidate);
      }
    },
    [anchorBridge],
  );

  // Register the dock root as the layout-edge anchor target. Only the outer
  // band of this rect is active (see resolveDropAnchor).
  const syncLayoutCandidate = useCallback(() => {
    const element = rootRef.current;
    if (!element) {
      return;
    }
    registerCandidate('layout:root', {
      containerId: LAYOUT_ROOT_CONTAINER_ID,
      kind: 'layout',
      rect: getElementRect(element),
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
    (clientX: number, clientY: number, panelId: string): AnchorHit | null => {
      if (anchorBridge) {
        return anchorBridge.resolveAnchor(clientX, clientY, panelId);
      }
      return resolveDropAnchor(
        clientX,
        clientY,
        Array.from(candidatesRef.current.values()),
        panelId,
        capabilities,
      );
    },
    [anchorBridge, capabilities],
  );

  const provisionalSubject = useCallback(
    (state: DockDragGestureState): DockDragSubject =>
      state.groupId
        ? {
            kind: 'group',
            groupId: state.groupId,
            panelIds: state.groupPanelIds ?? [state.panelId],
          }
        : { kind: 'panel', panelId: state.panelId },
    [],
  );

  // A drag that starts in a float window resolves anchors through this same
  // registry and publishes them here, so tab strips and the layout edge show
  // the same cue as an in-window drag. Only anchor changes re-render, exactly
  // like the dock gesture below.
  useEffect(() => {
    if (!anchorBridge) {
      return undefined;
    }
    return anchorBridge.subscribeHoveredAnchor((anchor) => {
      const key = anchorKey(anchor);
      if (key === anchorKeyRef.current) {
        return;
      }
      anchorKeyRef.current = key;
      setHoveredAnchor(anchor);
    });
  }, [anchorBridge]);

  /** Teardown shared by every gesture end (commit, cancel, lost capture). */
  const clearTransientDragState = useCallback(() => {
    anchorKeyRef.current = '';
    setDragPosition(null);
    setHoveredAnchor(null);
    controller.clearDragSession();
  }, [controller]);

  // Opening the provisional float can blur the main window on Wayland (and
  // some Linux window managers) even though the window is shown inactive. The
  // ghost window belongs to this drag, so that blur must not cancel it; the
  // pointerup/pointercancel still ends the gesture normally. Only the short
  // window around opening is ignored so a later app switch still cancels.
  const shouldIgnoreFocusLoss = useCallback((state: DockDragGestureState) => {
    const until = state.provisionalFocusLossUntil;
    return until !== undefined && performance.now() <= until;
  }, []);

  const {
    start: startGesture,
    cancel: cancelGesture,
    hasGesture,
  } = usePointerGesture<DockDragGestureState>({
    // Defer activation until the pointer moves past a small threshold so tab
    // clicks can still activate without starting a dock drag.
    threshold: 4,
    shouldIgnoreFocusLoss,
    onActivate: useCallback(
      (state: DockDragGestureState) => {
        controller.startDragSession({
          panelId: state.panelId,
          source: 'dock',
          pointerId: state.pointerId,
          groupId: state.groupId,
          groupPanelIds: state.groupPanelIds,
        });
      },
      [controller],
    ),
    onMove: useCallback(
      (state: DockDragGestureState, event: PointerEvent) => {
        // A float window sits above the main window (owned child), so the whole
        // float rect wins over any dock anchor or provisional target under the
        // pointer.
        const floatTargetId =
          provisionalBridge?.resolveProvisionalFloatTarget(event.screenX, event.screenY) ?? null;
        const hit =
          floatTargetId === null
            ? resolveCurrentAnchor(event.clientX, event.clientY, state.panelId)
            : null;
        // No anchor or float under the pointer means the drop would create a
        // new float, so the provisional window follows the pointer both outside
        // the main window and over anchor-less areas inside it (for example
        // the content canvas). Over a dock anchor, splitter or existing float
        // the window is hidden, not closed: reopening a child window on every
        // crossing was slow and exposed the renderer to Electron's child-window
        // teardown race.
        if (provisionalBridge) {
          const overResizeHandle =
            floatTargetId === null &&
            hit === null &&
            isOverResizeHandle(event.clientX, event.clientY);
          const floatTarget = floatTargetId === null && hit === null && !overResizeHandle;
          if (floatTarget && state.provisionalId === undefined && !state.provisionalFailed) {
            const id = provisionalBridge.beginProvisionalFloat(
              provisionalSubject(state),
              state.panelId,
              event.screenX,
              event.screenY,
            );
            if (id !== null) {
              state.provisionalId = id;
              state.provisionalVisible = true;
              state.provisionalFocusLossUntil = performance.now() + PROVISIONAL_FOCUS_LOSS_GRACE_MS;
            } else {
              state.provisionalFailed = true;
            }
          }
          if (state.provisionalId !== undefined) {
            if (!floatTarget) {
              if (state.provisionalVisible !== false) {
                provisionalBridge.setProvisionalFloatVisible(state.provisionalId, false);
                state.provisionalVisible = false;
              }
            } else {
              if (state.provisionalVisible === false) {
                provisionalBridge.setProvisionalFloatVisible(state.provisionalId, true);
                state.provisionalVisible = true;
              }
              provisionalBridge.moveProvisionalFloat(
                state.provisionalId,
                event.screenX,
                event.screenY,
              );
            }
          }
        }

        setDragPosition({ x: event.clientX, y: event.clientY });
        const key = anchorKey(hit);
        // Only publish a new anchor when the resolved target changes. Moving the
        // pointer inside the same anchor must not re-render the tab strips or the
        // rest of the dock tree.
        if (key === anchorKeyRef.current) {
          return;
        }
        anchorKeyRef.current = key;
        setHoveredAnchor(hit);

        const anchor: DockAnchorTarget | null = hit
          ? {
              containerId: hit.containerId,
              mode: hit.mode,
              targetPanelId: hit.panelId,
              groupId: hit.groupId,
              tabIndex: hit.tabIndex,
            }
          : null;
        controller.setHoveredAnchor(anchor);
      },
      [controller, provisionalBridge, provisionalSubject, resolveCurrentAnchor],
    ),
    onEnd: useCallback(
      (state: DockDragGestureState, event: PointerEvent | null, committed: boolean) => {
        try {
          if (!committed || !event) {
            // Escape / cancel: discard a provisional float without touching the
            // layout, because the panels were never detached.
            if (state.provisionalId !== undefined) {
              provisionalBridge?.cancelProvisionalFloat(state.provisionalId);
            }
            return;
          }
          const floatTargetId =
            provisionalBridge?.resolveProvisionalFloatTarget(event.screenX, event.screenY) ?? null;
          if (floatTargetId !== null) {
            // Drop into an existing float: discard the provisional window (the
            // panels were never detached from the dock) and add them to the
            // target float's tabs.
            if (state.provisionalId !== undefined) {
              provisionalBridge?.cancelProvisionalFloat(state.provisionalId);
            }
            provisionalBridge?.commitProvisionalFloatOnFloat(
              provisionalSubject(state),
              floatTargetId,
            );
            return;
          }
          const hit = resolveCurrentAnchor(event.clientX, event.clientY, state.panelId);
          if (state.provisionalId !== undefined) {
            if (hit === null && !isOverResizeHandle(event.clientX, event.clientY)) {
              // Released on a float target: the provisional window becomes the
              // float. If it was hidden over an anchor, reshown and moved to the
              // release point first so it does not adopt at the old bounds.
              if (state.provisionalVisible === false) {
                provisionalBridge?.setProvisionalFloatVisible(state.provisionalId, true);
                provisionalBridge?.moveProvisionalFloat(
                  state.provisionalId,
                  event.screenX,
                  event.screenY,
                );
              }
              provisionalBridge?.commitProvisionalFloat(
                state.provisionalId,
                provisionalSubject(state),
                event.screenX,
                event.screenY,
              );
              return;
            }
            // Dropped back on a dock anchor (or on a splitter): the provisional
            // window never was a record, so discard it and discard the float
            // action below if the pointer ends on a splitter.
            provisionalBridge?.cancelProvisionalFloat(state.provisionalId);
          }
          const action = resolveDropAction(hit, state);
          switch (action.type) {
            case 'float': {
              // Dropping exactly on a splitter is not a float gesture.
              if (isOverResizeHandle(event.clientX, event.clientY)) {
                return;
              }
              // No anchor/target under the cursor: float the dragged panel/group.
              // Pointer screen coordinates are DIP, so the drop point works on
              // any display; work-area clamping happens when the float window
              // is opened, so no display knowledge is needed here.
              const bounds = getFloatingBoundsAt(event.screenX, event.screenY, []);
              if (action.subject.kind === 'group') {
                controller.undockTabGroup(action.subject.groupId, bounds);
              } else {
                controller.undockPanel(action.subject.panelId, bounds);
              }
              break;
            }
            case 'dockToLayoutEdge': {
              const { subject, mode } = action;
              if (subject.kind === 'group') {
                controller.dockTabGroupToLayoutEdge(subject.groupId, mode);
              } else {
                controller.dockPanelToLayoutEdge(subject.panelId, mode);
              }
              break;
            }
            case 'mergeGroups':
              controller.mergeTabGroups(action.sourceGroupId, action.targetGroupId, action.index);
              break;
            case 'absorbPanelIntoGroup':
              controller.movePanelToTabGroup(action.panelId, action.groupId, action.index);
              break;
            case 'moveGroupToPanel':
              controller.moveTabGroup(action.groupId, action.panelId, action.mode);
              break;
            case 'insertPanelIntoTabs':
              controller.movePanelToTabGroup(action.panelId, action.groupId, action.index);
              break;
            case 'movePanel':
              controller.movePanel(action.panelId, action.targetPanelId, action.mode);
              break;
            case 'none':
              break;
          }
        } finally {
          // Always tear the gesture down, even if a layout operation throws, so
          // the cursor/drag session can never get stuck after a drop.
          provisionalBridge?.clearProvisionalFloatTarget();
          clearTransientDragState();
        }
      },
      [
        clearTransientDragState,
        controller,
        provisionalBridge,
        provisionalSubject,
        resolveCurrentAnchor,
      ],
    ),
  });

  const startPanelDrag = useCallback(
    (panelId: string, event: React.PointerEvent<HTMLElement>) => {
      if (capabilities.isBase(panelId) || event.button !== 0) {
        return;
      }
      startGesture(event, { pointerId: event.pointerId, panelId });
    },
    [capabilities, startGesture],
  );

  const startGroupDrag = useCallback(
    (
      groupId: string,
      panelIds: string[],
      activePanelId: string,
      event: React.PointerEvent<HTMLElement>,
    ) => {
      if (capabilities.isBase(activePanelId) || event.button !== 0) {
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
    [capabilities, startGesture],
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
      controller.clearDragSession();
    };
  }, [controller]);

  const rootContextValue = useMemo<DockRootContextValue>(
    () => ({
      controller,
      capabilities,
      renderPanel,
      registerCandidate,
      startPanelDrag,
      startGroupDrag,
    }),
    [controller, capabilities, renderPanel, registerCandidate, startPanelDrag, startGroupDrag],
  );

  const chromeContextValue = useMemo<DockChromeContextValue>(
    () => ({
      collapseHandles,
      splitSlotsByLeaf,
      splitSlotByNode,
    }),
    [collapseHandles, splitSlotsByLeaf, splitSlotByNode],
  );

  const activeDragPanelId = activeDragSession?.panelId ?? null;
  const dragContextValue = useMemo<DockDragContextValue>(
    () => ({ activeDragPanelId, hoveredAnchor }),
    [activeDragPanelId, hoveredAnchor],
  );

  // Memoized so a pointer move (drag position state) or a chrome metadata
  // update does not rebuild the tree element and re-render every node.
  // Reactivity still flows through the consumer's observers and the contexts
  // below; `renderNode` must be referentially stable (see
  // `DockRootProps.renderNode`).
  const tree = useMemo(() => renderNode(root), [renderNode, root]);

  const rootClassName = cx('dock-root', className);
  const dragLabel = activeDragSession
    ? activeDragSession.groupId
      ? `${activeDragSession.groupPanelIds?.length ?? 0} tabs`
      : activeDragSession.panelId
    : null;

  return (
    <DockRootContext.Provider value={rootContextValue}>
      <DockChromeContext.Provider value={chromeContextValue}>
        <DockDragContext.Provider value={dragContextValue}>
          <div ref={rootRef} className={rootClassName} data-dock-root>
            {tree}
            <DockDragLayer anchor={hoveredAnchor} dragPos={dragPosition} label={dragLabel} />
          </div>
        </DockDragContext.Provider>
      </DockChromeContext.Provider>
    </DockRootContext.Provider>
  );
};

DockRoot.displayName = 'DockRoot';
