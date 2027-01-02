/**
 * Owns the OS window handles of floating dock panels.
 *
 * Every float is a borderless `window.open` child in the same renderer process
 * (details Appendix A). This manager opens the child, bridges styles/theme
 * into its document through `styleBridge`, applies the persisted (clamped)
 * screen bounds through IPC, and reconciles the open windows with the
 * `LayoutStore` float records: a record without a window opens one, a window
 * whose record disappeared is closed. It never creates a second app bootstrap
 * or store; the panel chrome is rendered from the main React tree through a
 * portal (see `DockFloatWindows`).
 */
import { observable, runInAction } from 'mobx';

import type { FloatingPanelState } from '../../api/layout';
import { DOCK_FLOAT_FRAME_PREFIX } from '../../ipc/messages';
import { RendererMessenger } from '../../ipc/renderer';
import type LayoutStore from '../stores/LayoutStore';
import { applyLayerTokens } from '../layout/layers';
import { copyFloatingRecord, sanitizeFloatingRecords } from '../layout/floating';
import { floatingBoundsEqual } from '../../../widgets/dock/geometry';
import { registerPointerDocument } from '../../../widgets/dock/hooks/usePointerGesture';
import type { FloatingPanelBounds } from '../../../widgets/dock/types';
import { registerFloatDocument } from './documentBridge';
import { createStyleSync } from './styleBridge';

/** Everything the portal needs to render into one float document. */
export interface DockFloatHandle {
  floatId: string;
  /** The child document the float chrome is portalled into. */
  document: Document;
  /** Mount node inside the child document. */
  root: HTMLElement;
}

/**
 * A float window opened by the drag coordinator while a dock tab is dragged
 * outside the main window. It is not a layout record yet: the panels
 * stay docked until the drop commits, so Escape/return can discard it without
 * touching the layout. On a committed drop the coordinator calls
 * `adoptProvisional` and creates the record with this same id, so the window
 * (and its style sync) is reused instead of reopened.
 */
export interface DockProvisionalFloat extends DockFloatHandle {
  panelIds: readonly string[];
  activePanelId: string;
}

export class DockWindowManager {
  /**
   * Plain maps, not observables: they are read and written from effects, IPC
   * callbacks and pointer handlers. `version` is the only observable and is
   * bumped on every change so the portal renderer re-reads them.
   */
  private readonly handles = new Map<string, DockFloatHandle>();
  private readonly provisional = new Map<string, DockProvisionalFloat>();
  /**
   * Bounds last sent to the main process for each float. Store changes caused
   * outside a drag (collapse/expand, display clamping) are pushed once here,
   * while drag moves keep streaming through the coordinator without writing
   * the store per frame.
   */
  private readonly appliedBounds = new Map<string, FloatingPanelBounds>();
  private readonly version = observable.box(0, { deep: false });
  private readonly disposers = new Map<string, () => void>();
  private readonly opening = new Set<string>();
  private provisionalSeed = 0;
  private ipcBound = false;

  constructor(private readonly layoutStore: LayoutStore) {
    this.bindIpc();
  }

  /** Snapshot of the open float windows, for portal rendering. */
  get floatHandles(): DockFloatHandle[] {
    this.version.get();
    return Array.from(this.handles.values());
  }

  /** Owning document of an open float, for dialogs opened from its panels. */
  getFloatDocument(floatId: string): Document | undefined {
    return this.handles.get(floatId)?.document ?? this.provisional.get(floatId)?.document;
  }

  /** Windows opened mid-drag; rendered with placeholder chrome only. */
  get provisionalFloats(): DockProvisionalFloat[] {
    this.version.get();
    return Array.from(this.provisional.values());
  }

  /**
   * Reconciles the store's float records with the open windows. Idempotent and
   * cheap; called with a plain snapshot from the layout observer.
   */
  sync(records: readonly FloatingPanelState[]): void {
    for (const record of records) {
      if (!this.handles.has(record.id)) {
        if (!this.opening.has(record.id)) {
          void this.openFloat(record);
        }
        continue;
      }
      const applied = this.appliedBounds.get(record.id);
      if (applied === undefined || !floatingBoundsEqual(applied, record.bounds)) {
        const bounds = { ...record.bounds };
        this.appliedBounds.set(record.id, bounds);
        RendererMessenger.dockFloatSetBounds({ floatId: record.id, bounds });
      }
    }
    for (const floatId of Array.from(this.handles.keys())) {
      if (!records.some((record) => record.id === floatId)) {
        this.closeFloat(floatId);
      }
    }
  }

  /** Closes a float window; the store record is already gone or about to be. */
  closeFloat(floatId: string): void {
    if (this.handles.has(floatId) || this.opening.has(floatId)) {
      RendererMessenger.dockFloatClose({ floatId });
    }
  }

  /**
   * Opens the provisional window for a dock-origin drag that left the main
   * window. Returns its id, or null when the OS denied the popup.
   */
  openProvisional(
    panelIds: readonly string[],
    activePanelId: string,
    bounds: FloatingPanelBounds,
  ): string | null {
    if (panelIds.length === 0) {
      return null;
    }
    let floatId: string;
    do {
      this.provisionalSeed += 1;
      floatId = `drag-${this.provisionalSeed}`;
    } while (this.isFloatIdTaken(floatId));
    let child: Window | null = null;
    try {
      child = window.open(
        '',
        `${DOCK_FLOAT_FRAME_PREFIX}${floatId}`,
        `popup=1,width=${bounds.width},height=${bounds.height}`,
      );
    } catch (error) {
      console.warn('[DockWindowManager] Could not open a provisional float window', error);
      return null;
    }
    if (child === null) {
      return null;
    }
    try {
      const doc = child.document;
      doc.title = 'Allusion';
      doc.body.className = 'dock-float-doc';
      applyLayerTokens(doc);
      const root = doc.createElement('div');
      root.id = 'dock-float-root';
      doc.body.appendChild(root);
      this.attachDocument(floatId, doc);
      this.provisional.set(floatId, {
        floatId,
        document: doc,
        root,
        panelIds: panelIds.slice(),
        activePanelId,
      });
      this.notify();
      // Provisional floats never take focus: the pointer capture must stay in
      // the document that started the drag.
      this.appliedBounds.set(floatId, { ...bounds });
      RendererMessenger.dockFloatReady({ floatId, bounds, focus: false });
      return floatId;
    } catch (error) {
      console.warn(`[DockWindowManager] Could not initialise provisional float ${floatId}`, error);
      if (this.disposers.has(floatId)) {
        this.disposeHandle(floatId);
      }
      try {
        child.close();
      } catch {
        // The browser may already have discarded the refused window.
      }
      return null;
    }
  }

  /** True when a provisional drag id would collide with a live record or window. */
  private isFloatIdTaken(floatId: string): boolean {
    if (this.handles.has(floatId) || this.provisional.has(floatId)) {
      return true;
    }
    // Pointer handlers call this outside a reaction: read the observable list
    // inside an action so MobX does not warn about an untracked read.
    return runInAction(() =>
      this.layoutStore.floatingPanels.some((record) => record.id === floatId),
    );
  }

  /** Moves a provisional float; bounds are DIP screen coordinates. */
  moveProvisional(floatId: string, bounds: FloatingPanelBounds): void {
    if (!this.provisional.has(floatId)) {
      return;
    }
    this.appliedBounds.set(floatId, { ...bounds });
    RendererMessenger.dockFloatSetBounds({ floatId, bounds });
  }

  /** Hides or reshows a provisional float without closing its window. */
  setProvisionalVisible(floatId: string, visible: boolean): void {
    if (!this.provisional.has(floatId)) {
      return;
    }
    RendererMessenger.dockFloatSetVisible({ floatId, visible });
  }

  /**
   * Reuses a hidden provisional window for a new dock-origin drag. Closing and
   * reopening child windows on every drag is slow and hits Electron's
   * child-window teardown race (electron/electron#36858), so one window is kept
   * alive and only hidden between drags.
   */
  reuseProvisional(
    floatId: string,
    panelIds: readonly string[],
    activePanelId: string,
    bounds: FloatingPanelBounds,
  ): boolean {
    const state = this.provisional.get(floatId);
    if (!state) {
      return false;
    }
    this.provisional.set(floatId, {
      ...state,
      panelIds: panelIds.slice(),
      activePanelId,
    });
    this.notify();
    this.appliedBounds.set(floatId, { ...bounds });
    RendererMessenger.dockFloatSetBounds({ floatId, bounds });
    RendererMessenger.dockFloatSetVisible({ floatId, visible: true });
    return true;
  }

  /** Discards a provisional float that never became a layout record. */
  closeProvisional(floatId: string): void {
    if (!this.provisional.has(floatId)) {
      return;
    }
    this.provisional.delete(floatId);
    this.appliedBounds.delete(floatId);
    this.disposers.get(floatId)?.();
    this.disposers.delete(floatId);
    // Unmount the portal first: closing the child destroys its document, and
    // React must not commit into a destroyed document. The deferred close runs
    // after this render's commit.
    this.notify();
    setTimeout(() => {
      RendererMessenger.dockFloatClose({ floatId });
    }, 0);
  }

  /**
   * Turns a provisional window into the layout record's window. Must run before
   * the record becomes visible to `sync` so no second window is opened.
   */
  adoptProvisional(floatId: string): boolean {
    const state = this.provisional.get(floatId);
    if (!state) {
      return false;
    }
    // A provisional hidden while over a dock anchor must be visible once it is
    // adopted (the drop can resolve to a float target without another move).
    RendererMessenger.dockFloatSetVisible({ floatId, visible: true });
    this.provisional.delete(floatId);
    this.handles.set(floatId, {
      floatId,
      document: state.document,
      root: state.root,
    });
    this.notify();
    return true;
  }

  /** Best-effort dim/restore of a dragged float (no-op on Linux). */
  setFloatOpacity(floatId: string, opacity: number): void {
    if (this.handles.has(floatId) || this.provisional.has(floatId)) {
      RendererMessenger.dockFloatSetOpacity({ floatId, opacity });
    }
  }

  private async openFloat(record: FloatingPanelState): Promise<void> {
    const floatId = record.id;
    this.opening.add(floatId);
    let child: Window | null = null;
    try {
      const workAreas = await RendererMessenger.getDisplayWorkAreas();
      // The record may have changed or disappeared while displays resolved.
      // Read the live record inside an action and copy it out, so the rest of
      // this method works on plain data outside a reactive context.
      const current = runInAction(() => {
        const live = this.layoutStore.floatingPanels.find((f) => f.id === floatId);
        return live === undefined ? undefined : copyFloatingRecord(live);
      });
      if (!current || this.handles.has(floatId)) {
        return;
      }
      const [sanitized] = sanitizeFloatingRecords([current], workAreas);
      if (!floatingBoundsEqual(sanitized.bounds, current.bounds)) {
        this.layoutStore.moveFloatingPanel(floatId, sanitized.bounds);
      }
      if (sanitized.displayId !== current.displayId) {
        this.layoutStore.setFloatingPanelDisplay(floatId, sanitized.displayId);
      }

      child = window.open(
        '',
        `${DOCK_FLOAT_FRAME_PREFIX}${floatId}`,
        `popup=1,width=${sanitized.bounds.width},height=${sanitized.bounds.height}`,
      );
      if (child === null) {
        // Startup restore without a user gesture can be blocked; degrade to
        // docked panels instead of failing (details Appendix A.2 caveat 7).
        this.degradeToDocked(record);
        child = null;
        return;
      }

      const doc = child.document;
      doc.title = 'Allusion';
      doc.body.className = 'dock-float-doc';
      applyLayerTokens(doc);
      const root = doc.createElement('div');
      root.id = 'dock-float-root';
      doc.body.appendChild(root);
      this.attachDocument(floatId, doc);
      this.handles.set(floatId, { floatId, document: doc, root });
      // Plain map: bump the version so the portal observer mounts the chrome.
      this.notify();

      this.appliedBounds.set(floatId, { ...sanitized.bounds });
      RendererMessenger.dockFloatReady({ floatId, bounds: sanitized.bounds });
    } catch (error) {
      console.warn(
        `[DockWindowManager] Could not open the float window for ${floatId}; restoring the panels as docked.`,
        error,
      );
      if (this.handles.has(floatId) || this.disposers.has(floatId)) {
        this.disposeHandle(floatId);
      }
      if (child !== null) {
        try {
          child.close();
        } catch {
          // The child may already be gone; the docked fallback still applies.
        }
      }
      this.degradeToDocked(record);
    } finally {
      this.opening.delete(floatId);
    }
  }

  /** A float that could not open its window restores as docked panels. */
  private degradeToDocked(record: FloatingPanelState): void {
    console.warn(
      `[DockWindowManager] Could not open the float window for ${record.id}; restoring the panels as docked.`,
    );
    this.layoutStore.restoreFloatAsDocked(record.id);
  }

  private bindIpc(): void {
    if (this.ipcBound) {
      return;
    }
    this.ipcBound = true;

    RendererMessenger.onDockFloatClosed(({ floatId }) => {
      this.disposeHandle(floatId);
      // The window closed outside the store (header close already removed the
      // record; OS close/quit/reload did not): close the panels, keep their
      // last placement.
      this.layoutStore.removeFloatingPanel(floatId);
    });
    RendererMessenger.onDockFloatFocused(({ floatId, focused }) => {
      if (focused) {
        this.layoutStore.focusFloatingPanel(floatId);
      }
    });
    RendererMessenger.onDockFloatDisplaysChanged(() => {
      void RendererMessenger.getDisplayWorkAreas()
        .then((workAreas) => this.layoutStore.clampFloatingPanels(workAreas))
        .catch(() => {
          // Displays can change during teardown; keep the last known geometry.
        });
    });
    // Window `moved` events are not mirrored into the store: floats are
    // frameless, so the drag coordinator moves them exclusively through
    // `setBounds` during a drag and commits the final bounds once on release.
    // Writing the store from every intermediate `moved` event would re-render
    // the layout per frame and fight the drag geometry.
  }

  /** Bridges styles/theme and cross-window events for a newly opened float. */
  private attachDocument(floatId: string, doc: Document): void {
    const disposeStyle = createStyleSync(window.document, doc);
    const disposeBridge = registerFloatDocument(doc);
    const disposePointer = registerPointerDocument(doc);
    this.disposers.set(floatId, () => {
      disposeStyle();
      disposeBridge();
      disposePointer();
    });
  }

  private disposeHandle(floatId: string): void {
    this.disposers.get(floatId)?.();
    this.disposers.delete(floatId);
    this.handles.delete(floatId);
    this.provisional.delete(floatId);
    this.appliedBounds.delete(floatId);
    this.notify();
  }

  /** Signals observers that the handle/provisional maps changed. */
  private notify(): void {
    runInAction(() => {
      this.version.set(this.version.get() + 1);
    });
  }
}

const managers = new WeakMap<LayoutStore, DockWindowManager>();

/** Process-wide manager; the main window is the only caller. */
export function getDockWindowManager(layoutStore: LayoutStore): DockWindowManager {
  let manager = managers.get(layoutStore);
  if (manager === undefined) {
    manager = new DockWindowManager(layoutStore);
    managers.set(layoutStore, manager);
  }
  return manager;
}
