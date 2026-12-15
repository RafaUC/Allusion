/**
 * Owns the OS window handles of app dialogs.
 *
 * Every owner (the main window or a float) has at most one borderless
 * `window.open` child that hosts all of that owner's dialogs. Opening a dialog
 * therefore reuses a live document, styles and OS window; closing it only asks
 * the main process to hide the window (see `setupDialogWindow` in `src/main.ts`,
 * which owns modality, sizing and OS-level focus).
 */
import { observable, runInAction } from 'mobx';

import { DIALOG_MAIN_OWNER, encodeDialogFrameName, type DialogKey } from 'common/dialogWindow';
import { RendererMessenger } from '../../ipc/renderer';
import type LayoutStore from '../stores/LayoutStore';
import { applyLayerTokens } from '../layout/layers';
import { getDockWindowManager } from './DockWindowManager';
import { createStyleSync } from './styleBridge';

/** One open dialog: the window owner it belongs to. */
export interface DialogWindowDescriptor {
  key: DialogKey;
  /** `main` or the id of the float whose panel opened the dialog. */
  ownerToken: string;
  /** Clears the `UiStore` payload when the OS closes the window directly. */
  onClose: () => void;
}

/** Everything the portal needs to render into one owner's dialog document. */
export interface DialogWindowHandle {
  ownerToken: string;
  document: Document;
  root: HTMLElement;
}

export class DialogWindowManager {
  /** One handle per owner with an open dialog window. */
  private readonly handles = new Map<string, DialogWindowHandle>();
  /** Child window per owner, kept alive while the platform reuses it. */
  private readonly childWindows = new Map<string, Window>();
  /** Style bridge per owner document, reused while that document lives. */
  private readonly styleSyncs = new Map<string, { document: Document; dispose: () => void }>();
  private readonly openers = new Map<string, HTMLElement | null>();
  private readonly opening = new Set<string>();
  /** Owners whose window close was requested but not yet acknowledged. */
  private readonly closing = new Set<string>();
  private lastDescriptors: readonly DialogWindowDescriptor[] = [];
  private readonly version = observable.box(0, { deep: false });
  private ipcBound = false;

  constructor(private readonly layoutStore: LayoutStore) {
    this.bindIpc();
  }

  /** Snapshot of the open dialog windows, for portal rendering. */
  get dialogHandles(): DialogWindowHandle[] {
    this.version.get();
    return Array.from(this.handles.values());
  }

  /**
   * Reconciles the active dialog descriptors with the open windows. Idempotent;
   * called from an effect with a plain snapshot of the `UiStore` state.
   */
  sync(descriptors: readonly DialogWindowDescriptor[]): void {
    this.lastDescriptors = descriptors;
    const owners = new Set<string>();
    for (const descriptor of descriptors) {
      owners.add(descriptor.ownerToken);
    }
    for (const ownerToken of owners) {
      if (
        !this.handles.has(ownerToken) &&
        !this.opening.has(ownerToken) &&
        !this.closing.has(ownerToken)
      ) {
        void this.openDialog(ownerToken);
      }
    }
    for (const ownerToken of Array.from(this.handles.keys())) {
      if (!owners.has(ownerToken)) {
        this.closeDialog(ownerToken);
      }
    }
  }

  private openDialog(ownerToken: string): void {
    const frameName = encodeDialogFrameName(ownerToken);
    if (frameName === null) {
      console.warn(`[DialogWindowManager] Invalid owner for a dialog: ${ownerToken}`);
      this.failPendingDialogs(ownerToken);
      return;
    }
    this.opening.add(ownerToken);
    let child: Window | null = null;
    try {
      const ownerDocument = this.ownerDocument(ownerToken);
      // The opener may live in another window's document, whose element
      // classes are not the main window's, so duck-type instead of `instanceof`.
      const active = ownerDocument.activeElement as HTMLElement | null;
      const opener = active !== null && typeof active.focus === 'function' ? active : null;
      try {
        child = window.open('', frameName, 'popup=1,width=720,height=520');
      } catch (error) {
        console.warn(
          `[DialogWindowManager] Could not open a dialog window for ${ownerToken}`,
          error,
        );
        child = null;
      }
      if (child === null) {
        // The dialog state lives in the store, so a window the browser refused
        // to open must clear it instead of leaving an invisible open dialog.
        console.warn(`[DialogWindowManager] Could not open a dialog window for ${ownerToken}`);
        this.failPendingDialogs(ownerToken);
        return;
      }
      const doc = child.document;
      doc.title = 'Allusion';
      doc.body.className = 'dock-dialog-doc';
      applyLayerTokens(doc);
      // A reused frame keeps its document: drop the previous dialog host, but
      // keep the cloned styles, which are the expensive part of opening it.
      doc.body.replaceChildren();
      const root = doc.createElement('div');
      root.id = 'dock-dialog-root';
      doc.body.appendChild(root);
      this.syncStyles(ownerToken, doc);
      this.childWindows.set(ownerToken, child);
      this.handles.set(ownerToken, { ownerToken, document: doc, root });
      this.openers.set(ownerToken, opener);
      // Plain map: bump the version so the portal observer mounts the dialog.
      this.notify();
    } catch (error) {
      console.warn(
        `[DialogWindowManager] Could not initialise a dialog window for ${ownerToken}`,
        error,
      );
      this.disposeHandle(ownerToken);
      this.disposeStyleSync(ownerToken);
      if (child !== null) {
        try {
          child.close();
        } catch {
          // The browser may already have discarded the window.
        }
      }
      this.failPendingDialogs(ownerToken);
    } finally {
      this.opening.delete(ownerToken);
    }
  }

  /** Clears the dialogs that expected a window this manager could not create. */
  private failPendingDialogs(ownerToken: string): void {
    for (const descriptor of this.lastDescriptors.filter((d) => d.ownerToken === ownerToken)) {
      descriptor.onClose();
    }
  }

  private closeDialog(ownerToken: string): void {
    const handle = this.handles.get(ownerToken);
    if (handle === undefined || this.closing.has(ownerToken)) {
      return;
    }
    this.closing.add(ownerToken);
    this.disposeHandle(ownerToken);
    // Unmount the portal first: hiding the child window must not race a React
    // commit into its document. The next frame runs after this commit.
    this.notify();
    requestAnimationFrame(() => {
      RendererMessenger.dialogWindowClose({ ownerToken });
    });
  }

  private ownerDocument(ownerToken: string): Document {
    if (ownerToken === DIALOG_MAIN_OWNER) {
      return window.document;
    }
    return getDockWindowManager(this.layoutStore).getFloatDocument(ownerToken) ?? window.document;
  }

  private bindIpc(): void {
    if (this.ipcBound) {
      return;
    }
    this.ipcBound = true;

    RendererMessenger.onDialogWindowClosed(({ ownerToken }) => {
      const opener = this.openers.get(ownerToken) ?? null;
      const expected = this.closing.delete(ownerToken);
      if (expected) {
        if (this.childWindows.get(ownerToken)?.closed !== false) {
          // The platform does not reuse dialog windows: this was a real close.
          this.disposeStyleSync(ownerToken);
        }
      } else {
        // The window was closed outside the React tree (OS close): unmount the
        // portal and clear its store payloads exactly once.
        if (this.handles.has(ownerToken)) {
          this.disposeHandle(ownerToken);
          this.notify();
        }
        this.disposeStyleSync(ownerToken);
        for (const descriptor of this.lastDescriptors.filter(
          (entry) => entry.ownerToken === ownerToken,
        )) {
          descriptor.onClose();
        }
      }
      this.openers.delete(ownerToken);
      if (expected) {
        // The close was requested while the dialog state was still open (the
        // user reopened it before the window finished closing): retry now that
        // the frame name is free, instead of targeting the dying window.
        this.sync(this.lastDescriptors);
      }
      if (this.handles.size === 0 && opener !== null && opener.isConnected) {
        opener.focus();
      }
    });
  }

  /**
   * Clones the app styles into an owner's dialog document the first time its
   * window opens. A reused window keeps them, so reopening a dialog skips that
   * work; a replacement window gets a fresh bridge.
   */
  private syncStyles(ownerToken: string, doc: Document): void {
    const current = this.styleSyncs.get(ownerToken);
    if (current !== undefined && current.document === doc && doc.defaultView !== null) {
      return;
    }
    current?.dispose();
    this.styleSyncs.set(ownerToken, {
      document: doc,
      dispose: createStyleSync(window.document, doc),
    });
  }

  private disposeStyleSync(ownerToken: string): void {
    this.styleSyncs.get(ownerToken)?.dispose();
    this.styleSyncs.delete(ownerToken);
    this.childWindows.delete(ownerToken);
  }

  private disposeHandle(ownerToken: string): void {
    this.handles.delete(ownerToken);
  }

  /** Signals observers that the handle map changed. */
  private notify(): void {
    runInAction(() => {
      this.version.set(this.version.get() + 1);
    });
  }
}

const managers = new WeakMap<LayoutStore, DialogWindowManager>();

/** Process-wide manager; the main window is the only caller. */
export function getDialogWindowManager(layoutStore: LayoutStore): DialogWindowManager {
  let manager = managers.get(layoutStore);
  if (manager === undefined) {
    manager = new DialogWindowManager(layoutStore);
    managers.set(layoutStore, manager);
  }
  return manager;
}
