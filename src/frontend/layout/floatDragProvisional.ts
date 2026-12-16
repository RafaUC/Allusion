/**
 * Provisional-float lifecycle for dock-origin drags.
 *
 * A dock tab/group dragged without a dock anchor opens a borderless child
 * window that follows the pointer. The drag coordinator owns pointer sessions
 * and preview state; this controller owns the temporary window bounds, the
 * hidden reusable pool and drop targets over existing floats, and commits the
 * gesture to the layout store only on release.
 */
import type { FloatingPanelState } from '../../api/layout';
import type { DockDragSubject } from '../../../widgets/dock/dropActions';
import {
  clampFloatingBounds,
  floatingBoundsEqual,
  getFloatingBoundsAt,
  type FloatArea,
} from '../../../widgets/dock/geometry';
import type { FloatingPanelBounds } from '../../../widgets/dock/types';
import { canPanelFloat, isPanelId, type PanelId } from '../containers/AppLayout/panelIds';
import type LayoutStore from '../stores/LayoutStore';
import { getDockWindowManager } from '../windows/DockWindowManager';
import { findFloatAtScreenPoint } from './floating';

interface ProvisionalFloatOptions {
  /** Work areas used for clamping; falls back to main-window bounds. */
  getWorkAreas: () => readonly FloatArea[];
  /** Plain snapshot of the float records (never read MobX inside pointer handlers). */
  getFloats: () => readonly FloatingPanelState[];
  /** True while the coordinator owns a float-origin drag session. */
  isFloatSessionActive: () => boolean;
  /** Mirrors a dock-origin hover target into the shared drag preview. */
  setPreviewTargetFloat: (targetFloatId: string | null) => void;
}

export class ProvisionalFloatController {
  private readonly provisionalBounds = new Map<string, FloatingPanelBounds>();
  /** Hidden provisional window kept for reuse by the next dock-origin drag. */
  private poolId: string | null = null;
  /** Float highlighted as the drop target of a dock-origin drag. */
  private targetFloatId: string | null = null;

  constructor(
    private readonly layoutStore: LayoutStore,
    private readonly options: ProvisionalFloatOptions,
  ) {}

  private get windows() {
    return getDockWindowManager(this.layoutStore);
  }

  begin(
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
    const workAreas = this.options.getWorkAreas();
    const bounds = clampFloatingBounds(getFloatingBoundsAt(screenX, screenY, workAreas), workAreas);
    if (
      this.poolId !== null &&
      this.windows.reuseProvisional(this.poolId, panelIds, activePanel, bounds)
    ) {
      const floatId = this.poolId;
      this.provisionalBounds.set(floatId, bounds);
      return floatId;
    }
    this.poolId = null;
    const floatId = this.windows.openProvisional(panelIds, activePanel, bounds);
    if (floatId !== null) {
      this.provisionalBounds.set(floatId, bounds);
    }
    return floatId;
  }

  move(floatId: string, screenX: number, screenY: number): void {
    const current = this.provisionalBounds.get(floatId);
    if (!current) {
      return;
    }
    const workAreas = this.options.getWorkAreas();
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

  setVisible(floatId: string, visible: boolean): void {
    this.windows.setProvisionalVisible(floatId, visible);
  }

  commit(floatId: string, subject: DockDragSubject, screenX: number, screenY: number): void {
    const workAreas = this.options.getWorkAreas();
    const bounds =
      this.provisionalBounds.get(floatId) ??
      clampFloatingBounds(getFloatingBoundsAt(screenX, screenY, workAreas), workAreas);
    this.provisionalBounds.delete(floatId);
    if (floatId === this.poolId) {
      this.poolId = null;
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

  cancel(floatId: string): void {
    this.provisionalBounds.delete(floatId);
    // Park the window hidden instead of destroying it; the next dock-origin
    // drag reuses it. Layout and records were never touched.
    this.windows.setProvisionalVisible(floatId, false);
    this.poolId = floatId;
  }

  resolveTarget(screenX: number, screenY: number): string | null {
    const target = findFloatAtScreenPoint(this.options.getFloats(), screenX, screenY);
    if (target !== this.targetFloatId) {
      this.targetFloatId = target;
      // A float-origin session owns the preview target while it runs; only a
      // dock-origin drag (no session) mirrors its target here.
      if (!this.options.isFloatSessionActive()) {
        this.options.setPreviewTargetFloat(target);
      }
    }
    return target;
  }

  clearTarget(): void {
    if (this.targetFloatId === null) {
      return;
    }
    this.targetFloatId = null;
    if (!this.options.isFloatSessionActive()) {
      this.options.setPreviewTargetFloat(null);
    }
  }

  /**
   * Adds a dock tab/group that was dragged over an existing float to that
   * float's tabs. The source panels stay docked until this runs, so cancelling
   * the gesture never touches the layout.
   */
  commitOnFloat(subject: DockDragSubject, targetFloatId: string): void {
    this.clearTarget();
    if (!this.options.getFloats().some((record) => record.id === targetFloatId)) {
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
}

function asPanelId(panelId: string): PanelId {
  return panelId as PanelId;
}
