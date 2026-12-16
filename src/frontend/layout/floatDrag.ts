/**
 * Shared drag coordinator for floating dock panels.
 *
 * One gesture owns moving a float header, resizing from its eight grips and
 * transferring a float tab onto another float, the dock or the desktop. Dock
 * tabs dragged out of the main window share the same session through the
 * provisional-float bridge (`DockRoot`), so there is no second drag system.
 *
 * Coordinate spaces are explicit:
 * - Pointer events report `screenX/screenY` in DIP desktop coordinates; those
 *   drive window bounds and detector geometry.
 * - Dock anchors are measured in the main document's CSS pixels; float-origin
 *   drags convert the cursor into that space with the main window content
 *   bounds and zoom factor from the main process.
 *
 * Windows move through `DOCK_FLOAT_SET_BOUNDS` messages; the store is written
 * once on release (or on Escape to restore), never per move. Bounds are sent
 * from the pointer handler itself, because Chromium already aligns pointer
 * moves with the animation frame: buffering them in another rAF adds a frame
 * of visible lag. The coordinator reads a plain snapshot of the float records
 * (kept by an autorun) so pointer handlers never touch MobX observables.
 */
import { autorun, observable, runInAction } from 'mobx';
import type React from 'react';

import type { FloatingPanelState } from '../../api/layout';
import {
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
  type AnchorHit,
} from '../../../widgets/dock/anchors';
import type { DockAnchorBridge, DockProvisionalDragBridge } from '../../../widgets/dock/DockRoot';
import type { DockDragSubject } from '../../../widgets/dock/dropActions';
import {
  clampFloatingBounds,
  FLOAT_COLLAPSED_HEIGHT,
  floatingBoundsEqual,
  getFloatingBoundsAt,
  MIN_FLOAT_HEIGHT,
  resizeFloatingBounds,
  translateFloatingBounds,
  type FloatArea,
  type FloatingResizeEdge,
} from '../../../widgets/dock/geometry';
import type { FloatingPanelBounds } from '../../../widgets/dock/types';
import { RendererMessenger } from '../../ipc/renderer';
import type LayoutStore from '../stores/LayoutStore';
import { copyFloatingRecord, findFloatAtScreenPoint } from './floating';
import {
  BASE_PANEL_ID,
  canPanelFloat,
  isPanelId,
  PANEL_METADATA,
  type PanelId,
} from '../containers/AppLayout/panelIds';
import { DOCK_PANEL_CAPABILITIES } from '../containers/AppLayout/DockController';
import { getDockWindowManager } from '../windows/DockWindowManager';

/** Opacity of a dragged float while the dock preview is under the cursor. */
const DRAG_DIM_OPACITY = 0.45;
/** No DOM pointermove for this long means the document stopped reporting. */
const CURSOR_FALLBACK_STALE_MS = 120;
/**
 * Gives up a drag whose DOM pointer events stopped arriving for this long: the
 * cursor fallback only sees positions, not the button state, so an unreleased
 * session could otherwise follow the cursor until Escape.
 */
const CURSOR_FALLBACK_MAX_MS = 60_000;

interface MainBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

export interface FloatDragPreviewState {
  /** Dock anchor under the cursor, in main-document client coordinates. */
  hoveredAnchor: AnchorHit | null;
  /** Pointer label position in the main document; null outside the window. */
  dragPosition: { x: number; y: number } | null;
  dragLabel: string | null;
  /** Float dimmed through the OS while its drag previews a dock target. */
  dimmedFloatId: string | null;
  /** Other float whose header is under the dragged tab/header. */
  targetFloatId: string | null;
}

type DragKind = 'header' | 'tab' | 'resize';

interface DragSession {
  kind: DragKind;
  floatId: string;
  panelId?: string;
  edge?: FloatingResizeEdge;
  /** Collapsed floats stay a horizontal bar while dragged. */
  collapsed: boolean;
  element: HTMLElement;
  document: Document;
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  startBounds: FloatingPanelBounds;
  bounds: FloatingPanelBounds;
  lastScreenX: number;
  lastScreenY: number;
  lastMoveAt: number;
  /** Past the drag threshold; a plain click must not move/merge anything. */
  moved: boolean;
  dimmed: boolean;
  /** Last published preview state key, to skip redundant observable writes. */
  lastPreviewKey: string;
  fallbackRaf: number | null;
  handleMove: (event: PointerEvent) => void;
  handleUp: (event: PointerEvent) => void;
  handleCancel: (event: PointerEvent) => void;
  handleLost: (event: PointerEvent) => void;
  handleKey: (event: KeyboardEvent) => void;
}

export interface FloatDragCoordinator {
  readonly preview: FloatDragPreviewState;
  readonly anchorBridge: DockAnchorBridge;
  readonly provisionalBridge: DockProvisionalDragBridge;
  /** Starts moving a float from its header. */
  startHeaderDrag(floatId: string, event: React.PointerEvent<HTMLElement>): void;
  /** Starts transferring one float tab. */
  startTabDrag(floatId: string, panelId: string, event: React.PointerEvent<HTMLElement>): void;
  /** Starts resizing from one of the eight grips. */
  startResizeDrag(
    floatId: string,
    edge: FloatingResizeEdge,
    event: React.PointerEvent<HTMLElement>,
  ): void;
  /** Re-reads the main bounds/work areas (window moved or displays changed). */
  refreshEnvironment(): void;
}

class FloatDragCoordinatorImpl implements FloatDragCoordinator {
  /**
   * Shallow observables: the anchor/position objects cross into React and
   * React freezes `style` objects in development. Deep observables would turn
   * those objects into proxies, and freezing a proxy throws. Assignment still
   * triggers reactions, which is all the drag visuals need.
   */
  readonly preview: FloatDragPreviewState = observable(
    {
      hoveredAnchor: null,
      dragPosition: null,
      dragLabel: null,
      dimmedFloatId: null,
      targetFloatId: null,
    },
    {},
    { deep: false },
  );

  readonly anchorBridge: DockAnchorBridge = {
    registerCandidate: (key, candidate) => {
      if (candidate === null) {
        this.candidates.delete(key);
      } else {
        this.candidates.set(key, candidate);
      }
    },
    resolveAnchor: (clientX, clientY, panelId) => this.resolveAnchor(clientX, clientY, panelId),
    subscribeHoveredAnchor: (listener) => {
      this.hoverListeners.add(listener);
      return () => {
        this.hoverListeners.delete(listener);
      };
    },
  };

  readonly provisionalBridge: DockProvisionalDragBridge = {
    beginProvisionalFloat: (subject, activePanelId, screenX, screenY) =>
      this.beginProvisionalFloat(subject, activePanelId, screenX, screenY),
    moveProvisionalFloat: (floatId, screenX, screenY) =>
      this.moveProvisionalFloat(floatId, screenX, screenY),
    setProvisionalFloatVisible: (floatId, visible) =>
      this.windows.setProvisionalVisible(floatId, visible),
    commitProvisionalFloat: (floatId, subject, screenX, screenY) =>
      this.commitProvisionalFloat(floatId, subject, screenX, screenY),
    cancelProvisionalFloat: (floatId) => this.cancelProvisionalFloat(floatId),
    resolveProvisionalFloatTarget: (screenX, screenY) =>
      this.resolveProvisionalFloatTarget(screenX, screenY),
    clearProvisionalFloatTarget: () => this.clearProvisionalFloatTarget(),
    commitProvisionalFloatOnFloat: (subject, targetFloatId) =>
      this.commitProvisionalFloatOnFloat(subject, targetFloatId),
  };

  private readonly candidates = new Map<string, AnchorCandidate>();
  private readonly hoverListeners = new Set<(anchor: AnchorHit | null) => void>();
  private readonly provisionalBounds = new Map<string, FloatingPanelBounds>();
  /** Plain snapshot of the float records; see the class comment. */
  private floats: FloatingPanelState[] = [];
  /** Hidden provisional window kept for reuse by the next dock-origin drag. */
  private provisionalPoolId: string | null = null;
  /** Float highlighted as the drop target of a dock-origin drag. */
  private provisionalTargetFloatId: string | null = null;
  private session: DragSession | null = null;
  private mainBounds: MainBounds | null = null;
  private workAreas: FloatArea[] = [];
  private refreshToken = 0;

  constructor(private readonly layoutStore: LayoutStore) {
    // Gestures run from pointer handlers (outside any reactive context), so the
    // reactive records are copied into plain data whenever they change.
    autorun(() => {
      this.floats = layoutStore.floatingPanels.map(copyFloatingRecord);
    });
  }

  private get windows() {
    return getDockWindowManager(this.layoutStore);
  }

  refreshEnvironment(): void {
    const token = ++this.refreshToken;
    void Promise.allSettled([
      RendererMessenger.getDockFloatMainBounds(),
      RendererMessenger.getDisplayWorkAreas(),
    ])
      .then(([mainResult, areasResult]) => {
        if (token !== this.refreshToken) {
          return;
        }
        if (mainResult.status === 'fulfilled') {
          const main = mainResult.value;
          this.mainBounds = { ...main.bounds, zoom: main.zoom > 0 ? main.zoom : 1 };
        }
        if (areasResult.status === 'fulfilled') {
          this.workAreas = areasResult.value;
        }
      })
      .catch(() => {
        // The main process can be unavailable during teardown; keep the last
        // known geometry instead of blocking the gesture.
      });
  }

  /**
   * Work areas used for clamping. When the display IPC has not resolved or
   * failed, falling back to the main window bounds keeps a dragged or dropped
   * float visible instead of letting it land off-screen.
   */
  private effectiveWorkAreas(): readonly FloatArea[] {
    if (this.workAreas.length > 0) {
      return this.workAreas;
    }
    const bounds = this.mainScreenBounds();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return [];
    }
    return [{ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }];
  }

  startHeaderDrag(floatId: string, event: React.PointerEvent<HTMLElement>): void {
    this.beginGesture('header', floatId, event);
  }

  startTabDrag(floatId: string, panelId: string, event: React.PointerEvent<HTMLElement>): void {
    const float = this.findFloat(floatId);
    if (!float || !float.panelIds.some((id) => id === panelId)) {
      return;
    }
    this.beginGesture('tab', floatId, event, panelId);
  }

  startResizeDrag(
    floatId: string,
    edge: FloatingResizeEdge,
    event: React.PointerEvent<HTMLElement>,
  ): void {
    this.beginGesture('resize', floatId, event, undefined, edge);
  }

  // ---------------------------------------------------------------------------
  // Gesture lifecycle
  // ---------------------------------------------------------------------------

  private beginGesture(
    kind: DragKind,
    floatId: string,
    event: React.PointerEvent<HTMLElement>,
    panelId?: string,
    edge?: FloatingResizeEdge,
  ): void {
    if (event.button !== 0 || this.session !== null) {
      return;
    }
    const float = this.findFloat(floatId);
    if (!float) {
      return;
    }
    // A collapsed float is a header bar; it can be moved or merged, not resized.
    if (kind === 'resize' && float.collapsed) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const element = event.currentTarget;
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // Capture is best effort; moves still arrive while the window is under
      // the pointer.
    }

    const session: DragSession = {
      kind,
      floatId,
      panelId,
      edge,
      collapsed: !!float.collapsed,
      element,
      document: element.ownerDocument,
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      startBounds: { ...float.bounds },
      bounds: { ...float.bounds },
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      lastMoveAt: performance.now(),
      moved: false,
      dimmed: false,
      lastPreviewKey: '',
      fallbackRaf: null,
      handleMove: () => undefined,
      handleUp: () => undefined,
      handleCancel: () => undefined,
      handleLost: () => undefined,
      handleKey: () => undefined,
    };

    session.handleMove = (moveEvent) => {
      if (this.session !== session || moveEvent.pointerId !== session.pointerId) {
        return;
      }
      session.lastMoveAt = performance.now();
      if (moveEvent.buttons === 0) {
        // Missed pointerup (focus loss, release outside any document): commit
        // where the pointer last was instead of leaving a stuck window.
        this.finish(session, moveEvent, true);
        return;
      }
      this.advance(session, moveEvent.screenX, moveEvent.screenY);
    };
    session.handleUp = (upEvent) => {
      if (this.session !== session || upEvent.pointerId !== session.pointerId) {
        return;
      }
      this.finish(session, upEvent, true);
    };
    session.handleCancel = (cancelEvent) => {
      if (this.session !== session || cancelEvent.pointerId !== session.pointerId) {
        return;
      }
      this.finish(session, cancelEvent, false);
    };
    session.handleLost = (lostEvent) => {
      if (this.session === session && lostEvent.pointerId === session.pointerId) {
        this.finish(session, null, false);
      }
    };
    session.handleKey = (keyEvent) => {
      if (keyEvent.key === 'Escape' && this.session === session) {
        keyEvent.preventDefault();
        this.finish(session, null, false);
      }
    };

    const doc = session.document;
    doc.addEventListener('pointermove', session.handleMove);
    doc.addEventListener('pointerup', session.handleUp);
    doc.addEventListener('pointercancel', session.handleCancel);
    doc.addEventListener('lostpointercapture', session.handleLost);
    doc.addEventListener('keydown', session.handleKey);

    this.session = session;
    this.refreshEnvironment();
    this.startCursorFallback(session);
    runInAction(() => {
      this.preview.dragLabel = this.labelFor(session);
      this.preview.dragPosition = null;
      this.preview.hoveredAnchor = null;
      this.preview.targetFloatId = null;
      this.preview.dimmedFloatId = null;
    });
    this.publishHoveredAnchor(null);
  }

  private advance(session: DragSession, screenX: number, screenY: number): void {
    session.lastScreenX = screenX;
    session.lastScreenY = screenY;
    if (
      !session.moved &&
      Math.hypot(screenX - session.startScreenX, screenY - session.startScreenY) >= 4
    ) {
      session.moved = true;
    }
    if (!session.moved) {
      return;
    }

    const workAreas = this.effectiveWorkAreas();
    const minHeight = session.collapsed ? FLOAT_COLLAPSED_HEIGHT : MIN_FLOAT_HEIGHT;
    if (session.kind === 'resize' && session.edge) {
      const resized = resizeFloatingBounds(
        session.startBounds,
        session.edge,
        screenX - session.startScreenX,
        screenY - session.startScreenY,
      );
      session.bounds = clampFloatingBounds(resized, workAreas, minHeight);
      this.sendBounds(session.floatId, session.bounds);
      return;
    }

    if (session.kind === 'header') {
      const translated = translateFloatingBounds(
        session.startBounds,
        screenX - session.startScreenX,
        screenY - session.startScreenY,
      );
      session.bounds = clampFloatingBounds(translated, workAreas, minHeight);
      this.sendBounds(session.floatId, session.bounds);
    }

    const overMain = !this.isOutsideMainWindow(screenX, screenY);
    let anchor: AnchorHit | null = null;
    let targetFloatId: string | null = null;

    targetFloatId = this.hitFloat(screenX, screenY, session.floatId);
    if (targetFloatId === null && overMain) {
      const client = this.toClient(screenX, screenY);
      anchor = this.resolveAnchor(client.x, client.y, session.panelId ?? this.activePanel(session));
    }

    const anchorKey = anchor
      ? `${anchor.containerId}|${anchor.mode}|${anchor.panelId ?? ''}|${anchor.groupId ?? ''}|${
          anchor.tabIndex ?? ''
        }`
      : '';
    const client = overMain ? this.toClient(screenX, screenY) : null;
    const previewKey =
      `${anchorKey}|${targetFloatId ?? ''}|` +
      (client ? `${Math.round(client.x)},${Math.round(client.y)}` : 'out');

    if (previewKey !== session.lastPreviewKey) {
      session.lastPreviewKey = previewKey;
      runInAction(() => {
        this.preview.hoveredAnchor = anchor;
        this.preview.targetFloatId = targetFloatId;
        this.preview.dragPosition = client;
      });
      this.publishHoveredAnchor(anchor);
    }

    // Dim the dragged window only while a dock preview is actually showing:
    // the float can be over the main window but above it, and dimming there
    // would hide the window being moved.
    const shouldDim = overMain && targetFloatId === null;
    if (shouldDim !== session.dimmed) {
      session.dimmed = shouldDim;
      this.windows.setFloatOpacity(session.floatId, shouldDim ? DRAG_DIM_OPACITY : 1);
      runInAction(() => {
        this.preview.dimmedFloatId = shouldDim ? session.floatId : null;
      });
    }
  }

  private finish(session: DragSession, event: PointerEvent | null, committed: boolean): void {
    if (this.session !== session) {
      return;
    }
    this.session = null;

    if (session.fallbackRaf !== null) {
      cancelAnimationFrame(session.fallbackRaf);
      session.fallbackRaf = null;
    }
    const doc = session.document;
    doc.removeEventListener('pointermove', session.handleMove);
    doc.removeEventListener('pointerup', session.handleUp);
    doc.removeEventListener('pointercancel', session.handleCancel);
    doc.removeEventListener('lostpointercapture', session.handleLost);
    doc.removeEventListener('keydown', session.handleKey);
    try {
      if (session.element.hasPointerCapture(session.pointerId)) {
        session.element.releasePointerCapture(session.pointerId);
      }
    } catch {
      // The element may already be detached.
    }
    if (session.dimmed) {
      this.windows.setFloatOpacity(session.floatId, 1);
    }

    let anchor: AnchorHit | null = null;
    let targetFloatId: string | null = null;
    runInAction(() => {
      // Read inside the action: preview is reactive state and these handlers
      // run outside a reactive context.
      anchor = this.preview.hoveredAnchor;
      targetFloatId = this.preview.targetFloatId;
      this.preview.hoveredAnchor = null;
      this.preview.dragPosition = null;
      this.preview.dragLabel = null;
      this.preview.dimmedFloatId = null;
      this.preview.targetFloatId = null;
    });
    this.publishHoveredAnchor(null);

    // Re-resolve the target at the release point: the last pointermove may
    // predate the actual drop, and a float target must match the rect the
    // window really occupies when the button is released.
    if (committed && event !== null && session.moved && session.kind !== 'resize') {
      targetFloatId = this.hitFloat(event.screenX, event.screenY, session.floatId);
      anchor = null;
      if (targetFloatId === null && !this.isOutsideMainWindow(event.screenX, event.screenY)) {
        const client = this.toClient(event.screenX, event.screenY);
        anchor = this.resolveAnchor(
          client.x,
          client.y,
          session.panelId ?? this.activePanel(session),
        );
      }
    }

    if (!committed || !session.moved) {
      // Escape/cancel: a moved/resized window returns to its start bounds; the
      // store never saw the intermediate geometry. A plain click never applied
      // any bounds, so it just ends here and the click runs normally.
      if (!committed && (session.kind === 'header' || session.kind === 'resize')) {
        this.sendBounds(session.floatId, session.startBounds);
        this.layoutStore.moveFloatingPanel(session.floatId, session.startBounds);
      }
      return;
    }

    switch (session.kind) {
      case 'header':
        this.commitHeader(session, anchor, targetFloatId);
        break;
      case 'tab':
        this.commitTab(session, anchor, targetFloatId);
        break;
      case 'resize':
        this.sendBounds(session.floatId, session.bounds);
        this.layoutStore.resizeFloatingPanel(session.floatId, session.bounds);
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Commits
  // ---------------------------------------------------------------------------

  private commitHeader(
    session: DragSession,
    anchor: AnchorHit | null,
    targetFloatId: string | null,
  ): void {
    const float = this.findFloat(session.floatId);
    if (!float) {
      return;
    }
    if (targetFloatId !== null) {
      this.layoutStore.mergeFloatingPanels(session.floatId, targetFloatId);
      return;
    }
    if (anchor !== null) {
      this.dockFloatAtAnchor(session.floatId, anchor);
      return;
    }
    this.sendBounds(session.floatId, session.bounds);
    this.layoutStore.moveFloatingPanel(session.floatId, session.bounds);
  }

  private commitTab(
    session: DragSession,
    anchor: AnchorHit | null,
    targetFloatId: string | null,
  ): void {
    const float = this.findFloat(session.floatId);
    const panelId = session.panelId;
    if (!float || panelId === undefined) {
      return;
    }
    if (targetFloatId !== null) {
      this.layoutStore.transferFloatingTab(session.floatId, asPanelId(panelId), targetFloatId);
      return;
    }
    if (anchor !== null) {
      this.dockPanelAtAnchor(panelId, anchor);
      return;
    }
    // Desktop drop: split the tab into its own float. A single-tab float is
    // already there, so the store leaves it alone.
    const workAreas = this.effectiveWorkAreas();
    const bounds = clampFloatingBounds(
      getFloatingBoundsAt(session.lastScreenX, session.lastScreenY, workAreas),
      workAreas,
    );
    this.layoutStore.splitFloatingTab(session.floatId, asPanelId(panelId), bounds);
  }

  /** Docks a whole float through the existing panel/tab actions. */
  private dockFloatAtAnchor(floatId: string, anchor: AnchorHit): void {
    const float = this.findFloat(floatId);
    if (!float) {
      return;
    }
    if (anchor.containerId === LAYOUT_ROOT_CONTAINER_ID) {
      this.layoutStore.dockFloatingGroup(floatId, BASE_PANEL_ID, anchor.mode);
      return;
    }
    const tabIndex = anchor.tabIndex;
    const targetGroupId = anchor.groupId;
    if (tabIndex !== undefined && targetGroupId !== undefined) {
      // Tab strip: insert the float's tabs at the resolved slot. Each existing
      // action detaches its panel from the float, so the record disappears when
      // its last tab lands in the dock.
      float.panelIds.forEach((id, index) => {
        this.layoutStore.movePanelToTabGroup(asPanelId(id), targetGroupId, tabIndex + index);
      });
      return;
    }
    if (anchor.panelId !== undefined) {
      this.layoutStore.dockFloatingGroup(floatId, asPanelId(anchor.panelId), anchor.mode);
      return;
    }
    // A split/layout anchor without a concrete panel docks beside the base
    // panel at that edge, matching what an in-window group drop does.
    this.layoutStore.dockFloatingGroup(floatId, BASE_PANEL_ID, anchor.mode);
  }

  private dockPanelAtAnchor(panelId: string, anchor: AnchorHit): void {
    if (anchor.containerId === LAYOUT_ROOT_CONTAINER_ID) {
      this.layoutStore.dockPanelToLayoutEdge(asPanelId(panelId), anchor.mode);
      return;
    }
    if (anchor.tabIndex !== undefined && anchor.groupId !== undefined) {
      this.layoutStore.movePanelToTabGroup(asPanelId(panelId), anchor.groupId, anchor.tabIndex);
      return;
    }
    if (anchor.panelId !== undefined) {
      this.layoutStore.dockPanel(asPanelId(panelId), asPanelId(anchor.panelId), anchor.mode);
    }
  }

  // ---------------------------------------------------------------------------
  // Provisional floats (dock tab dragged outside the main window)
  // ---------------------------------------------------------------------------

  private beginProvisionalFloat(
    subject: DockDragSubject,
    activePanelId: string,
    screenX: number,
    screenY: number,
  ): string | null {
    const panelIds = (subject.kind === 'group' ? subject.panelIds : [subject.panelId]).filter(
      (panelId) => isPanelId(panelId) && canPanelFloat(panelId),
    );
    if (panelIds.length === 0) {
      return null;
    }
    const activePanel = panelIds.includes(activePanelId) ? activePanelId : panelIds[0];
    const workAreas = this.effectiveWorkAreas();
    const bounds = clampFloatingBounds(getFloatingBoundsAt(screenX, screenY, workAreas), workAreas);
    if (
      this.provisionalPoolId !== null &&
      this.windows.reuseProvisional(this.provisionalPoolId, panelIds, activePanel, bounds)
    ) {
      const floatId = this.provisionalPoolId;
      this.provisionalBounds.set(floatId, bounds);
      return floatId;
    }
    this.provisionalPoolId = null;
    const floatId = this.windows.openProvisional(panelIds, activePanel, bounds);
    if (floatId !== null) {
      this.provisionalBounds.set(floatId, bounds);
    }
    return floatId;
  }

  private moveProvisionalFloat(floatId: string, screenX: number, screenY: number): void {
    const current = this.provisionalBounds.get(floatId);
    if (!current) {
      return;
    }
    const workAreas = this.effectiveWorkAreas();
    const bounds = clampFloatingBounds(
      {
        x: screenX - current.width / 2,
        y: screenY - current.height / 2,
        width: current.width,
        height: current.height,
      },
      workAreas,
    );
    // Clamped against a work-area edge the bounds stop changing while the
    // cursor keeps moving; do not stream redundant window moves.
    if (floatingBoundsEqual(current, bounds)) {
      return;
    }
    this.provisionalBounds.set(floatId, bounds);
    // Pointer moves are already frame-aligned by Chromium, so the window is
    // moved immediately; an extra rAF here would add a frame of lag.
    this.windows.moveProvisional(floatId, bounds);
  }

  private commitProvisionalFloat(
    floatId: string,
    subject: DockDragSubject,
    screenX: number,
    screenY: number,
  ): void {
    const workAreas = this.effectiveWorkAreas();
    const bounds =
      this.provisionalBounds.get(floatId) ??
      clampFloatingBounds(getFloatingBoundsAt(screenX, screenY, workAreas), workAreas);
    this.provisionalBounds.delete(floatId);
    if (floatId === this.provisionalPoolId) {
      this.provisionalPoolId = null;
    }
    // Adopt before the record exists so `sync` reuses this window instead of
    // opening a second one for the same float id.
    this.windows.adoptProvisional(floatId);
    if (subject.kind === 'group') {
      this.layoutStore.undockTabGroup(subject.groupId, bounds, floatId);
    } else {
      this.layoutStore.undockPanel(asPanelId(subject.panelId), bounds, floatId);
    }
  }

  private cancelProvisionalFloat(floatId: string): void {
    this.provisionalBounds.delete(floatId);
    // Park the window hidden instead of destroying it; the next dock-origin
    // drag reuses it. Layout and records were never touched.
    this.windows.setProvisionalVisible(floatId, false);
    this.provisionalPoolId = floatId;
  }

  private resolveProvisionalFloatTarget(screenX: number, screenY: number): string | null {
    const target = findFloatAtScreenPoint(this.floats, screenX, screenY);
    if (target !== this.provisionalTargetFloatId) {
      this.provisionalTargetFloatId = target;
      // A float-origin session owns the preview target while it runs; only a
      // dock-origin drag (no session) mirrors its target here.
      if (this.session === null) {
        runInAction(() => {
          this.preview.targetFloatId = target;
        });
      }
    }
    return target;
  }

  private clearProvisionalFloatTarget(): void {
    if (this.provisionalTargetFloatId === null) {
      return;
    }
    this.provisionalTargetFloatId = null;
    if (this.session === null) {
      runInAction(() => {
        this.preview.targetFloatId = null;
      });
    }
  }

  /**
   * Adds a dock tab/group that was dragged over an existing float to that
   * float's tabs. The source panels stay docked until this runs, so cancelling
   * the gesture never touches the layout.
   */
  private commitProvisionalFloatOnFloat(subject: DockDragSubject, targetFloatId: string): void {
    this.clearProvisionalFloatTarget();
    if (!this.findFloat(targetFloatId)) {
      return;
    }
    if (subject.kind === 'group') {
      this.layoutStore.moveTabGroupToFloat(subject.groupId, targetFloatId);
      return;
    }
    if (isPanelId(subject.panelId) && canPanelFloat(subject.panelId)) {
      this.layoutStore.movePanelToFloat(subject.panelId, targetFloatId);
    }
  }

  // ---------------------------------------------------------------------------
  // Geometry helpers
  // ---------------------------------------------------------------------------

  private resolveAnchor(clientX: number, clientY: number, panelId: string): AnchorHit | null {
    if (this.candidates.size === 0) {
      return null;
    }
    // Same pure hit-testing the dock gesture uses; the registry holds the
    // candidates every dock tab strip and the layout root registered.
    return resolveDropAnchor(
      clientX,
      clientY,
      Array.from(this.candidates.values()),
      panelId,
      DOCK_PANEL_CAPABILITIES,
    );
  }

  /** Mirrors the hovered anchor into the dock so it shows its insertion cue. */
  private publishHoveredAnchor(anchor: AnchorHit | null): void {
    for (const listener of this.hoverListeners) {
      listener(anchor);
    }
  }

  private mainScreenBounds(): MainBounds {
    if (this.mainBounds !== null && this.mainBounds.width > 0) {
      return this.mainBounds;
    }
    // Frameless main window: the DOM origin is the content origin at zoom 1.
    return {
      x: window.screenX,
      y: window.screenY,
      width: window.innerWidth,
      height: window.innerHeight,
      zoom: 1,
    };
  }

  private isOutsideMainWindow(screenX: number, screenY: number): boolean {
    const bounds = this.mainScreenBounds();
    return (
      screenX < bounds.x ||
      screenY < bounds.y ||
      screenX >= bounds.x + bounds.width ||
      screenY >= bounds.y + bounds.height
    );
  }

  private toClient(screenX: number, screenY: number): { x: number; y: number } {
    const bounds = this.mainScreenBounds();
    return { x: (screenX - bounds.x) / bounds.zoom, y: (screenY - bounds.y) / bounds.zoom };
  }

  /**
   * Whole-window float target, in DIP screen coordinates. Using the full rect
   * (not just the header) matches the window the user actually sees and lets a
   * tab/group drop anywhere over it.
   */
  private hitFloat(screenX: number, screenY: number, excludeFloatId: string): string | null {
    return findFloatAtScreenPoint(this.floats, screenX, screenY, excludeFloatId);
  }

  private findFloat(floatId: string): FloatingPanelState | undefined {
    return this.floats.find((record) => record.id === floatId);
  }

  private activePanel(session: DragSession): string {
    const float = this.findFloat(session.floatId);
    if (!float) {
      return session.panelId ?? BASE_PANEL_ID;
    }
    const active = float.activePanelId;
    return isPanelId(active) ? active : BASE_PANEL_ID;
  }

  private labelFor(session: DragSession): string {
    if (session.kind === 'tab') {
      return panelLabel(session.panelId ?? '');
    }
    const float = this.findFloat(session.floatId);
    if (!float) {
      return '';
    }
    return float.panelIds.length > 1
      ? `${float.panelIds.length} tabs`
      : panelLabel(float.activePanelId);
  }

  /** Streams window bounds to the main process; pointer moves are frame-aligned. */
  private sendBounds(floatId: string, bounds: FloatingPanelBounds): void {
    RendererMessenger.dockFloatSetBounds({ floatId, bounds });
  }

  private startCursorFallback(session: DragSession): void {
    const tick = () => {
      if (this.session !== session) {
        return;
      }
      session.fallbackRaf = requestAnimationFrame(tick);
      const idleFor = performance.now() - session.lastMoveAt;
      if (idleFor > CURSOR_FALLBACK_MAX_MS) {
        // Pointer events never came back; cancel instead of tracking forever.
        this.finish(session, null, false);
        return;
      }
      if (idleFor < CURSOR_FALLBACK_STALE_MS) {
        return;
      }
      void RendererMessenger.getDockFloatCursor()
        .then((point) => {
          if (this.session === session) {
            this.advance(session, point.x, point.y);
          }
        })
        .catch(() => {
          // Keep waiting for real DOM moves.
        });
    };
    session.fallbackRaf = requestAnimationFrame(tick);
  }
}

function asPanelId(panelId: string): PanelId {
  return panelId as PanelId;
}

function panelLabel(panelId: string): string {
  return isPanelId(panelId) ? PANEL_METADATA[panelId].title : panelId;
}

const coordinators = new WeakMap<LayoutStore, FloatDragCoordinatorImpl>();

/** Process-wide coordinator per layout store (the main window is the only caller). */
export function getFloatDragCoordinator(layoutStore: LayoutStore): FloatDragCoordinator {
  let coordinator = coordinators.get(layoutStore);
  if (coordinator === undefined) {
    coordinator = new FloatDragCoordinatorImpl(layoutStore);
    coordinators.set(layoutStore, coordinator);
  }
  return coordinator;
}
