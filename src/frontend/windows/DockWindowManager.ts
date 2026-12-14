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
import { observable } from 'mobx';

import type { FloatingPanelState } from '../../api/layout';
import { DOCK_FLOAT_FRAME_PREFIX } from '../../ipc/messages';
import { RendererMessenger } from '../../ipc/renderer';
import type LayoutStore from '../stores/LayoutStore';
import { sanitizeFloatingRecords } from '../layout/floating';
import { createStyleSync } from './styleBridge';

/** Everything the portal needs to render into one float document. */
export interface DockFloatHandle {
  floatId: string;
  /** The child document the float chrome is portalled into. */
  document: Document;
  /** Mount node inside the child document. */
  root: HTMLElement;
}

export class DockWindowManager {
  private readonly handles = observable.map<string, DockFloatHandle>();
  private readonly disposers = new Map<string, () => void>();
  private readonly opening = new Set<string>();
  private ipcBound = false;

  constructor(private readonly layoutStore: LayoutStore) {
    this.bindIpc();
  }

  /** Snapshot of the open float windows, for portal rendering. */
  get floatHandles(): DockFloatHandle[] {
    return Array.from(this.handles.values());
  }

  /**
   * Reconciles the store's float records with the open windows. Idempotent and
   * cheap; called after every layout render.
   */
  sync(): void {
    const records = this.layoutStore.floatingPanels;
    for (const record of records) {
      if (!this.handles.has(record.id) && !this.opening.has(record.id)) {
        void this.openFloat(record);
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

  private async openFloat(record: FloatingPanelState): Promise<void> {
    const floatId = record.id;
    this.opening.add(floatId);
    try {
      const workAreas = await RendererMessenger.getDisplayWorkAreas();
      // The record may have changed or disappeared while displays resolved.
      const current = this.layoutStore.floatingPanels.find((f) => f.id === floatId);
      if (!current || this.handles.has(floatId)) {
        return;
      }
      const [sanitized] = sanitizeFloatingRecords([current], workAreas);
      if (
        sanitized.bounds.x !== current.bounds.x ||
        sanitized.bounds.y !== current.bounds.y ||
        sanitized.bounds.width !== current.bounds.width ||
        sanitized.bounds.height !== current.bounds.height
      ) {
        this.layoutStore.moveFloatingPanel(floatId, sanitized.bounds);
      }
      if (sanitized.displayId !== current.displayId) {
        this.layoutStore.setFloatingPanelDisplay(floatId, sanitized.displayId);
      }

      const child = window.open(
        '',
        `${DOCK_FLOAT_FRAME_PREFIX}${floatId}`,
        `popup=1,width=${sanitized.bounds.width},height=${sanitized.bounds.height}`,
      );
      if (child === null) {
        // Startup restore without a user gesture can be blocked; degrade to
        // docked panels instead of failing (details Appendix A.2 caveat 7).
        this.degradeToDocked(current);
        return;
      }

      const doc = child.document;
      doc.title = 'Allusion';
      doc.body.className = 'dock-float-doc';
      const root = doc.createElement('div');
      root.id = 'dock-float-root';
      doc.body.appendChild(root);
      this.disposers.set(floatId, createStyleSync(window.document, doc));
      this.handles.set(floatId, { floatId, document: doc, root });

      RendererMessenger.dockFloatReady({ floatId, bounds: sanitized.bounds });
    } finally {
      this.opening.delete(floatId);
    }
  }

  /** A float that could not open its window restores as docked panels. */
  private degradeToDocked(record: FloatingPanelState): void {
    console.warn(
      `[DockWindowManager] Could not open the float window for ${record.id}; restoring the panels as docked.`,
    );
    this.layoutStore.removeFloatingPanel(record.id);
    for (const panelId of record.panelIds) {
      this.layoutStore.openPanel(panelId);
    }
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
    RendererMessenger.onDockFloatMoved(({ floatId, bounds }) => {
      this.layoutStore.moveFloatingPanel(floatId, bounds);
    });
  }

  private disposeHandle(floatId: string): void {
    this.disposers.get(floatId)?.();
    this.disposers.delete(floatId);
    this.handles.delete(floatId);
  }
}

let manager: DockWindowManager | undefined;

/** Process-wide manager; the main window is the only caller. */
export function getDockWindowManager(layoutStore: LayoutStore): DockWindowManager {
  if (manager === undefined) {
    manager = new DockWindowManager(layoutStore);
  }
  return manager;
}
