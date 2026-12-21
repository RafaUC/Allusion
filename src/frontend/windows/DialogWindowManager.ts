/**
 * Owns the OS window handle of app dialogs.
 *
 * Dialogs are always hosted by the main window: one borderless, transparent
 * modal child covers the owner window viewport and hosts all dialogs. Opening a
 * dialog therefore reuses a live document, styles and OS window; closing it
 * only asks the main process to hide the window (see `setupDialogWindow` in
 * `src/main.ts`, which owns modality, overlay bounds and OS-level focus).
 */
import { observable, runInAction } from 'mobx';

import { DIALOG_WINDOW_FRAME_NAME, type DialogKey } from 'common/dialogWindow';
import { RendererMessenger } from '../../ipc/renderer';
import { applyLayerTokens } from '../layout/layers';
import { createStyleSync } from './styleBridge';

/** One open dialog: its catalog key and store cleanup. */
export interface DialogWindowDescriptor {
  key: DialogKey;
  /** Clears the `UiStore` payload when the OS closes the window directly. */
  onClose: () => void;
}

/** Everything the portal needs to render into the dialog document. */
export interface DialogWindowHandle {
  document: Document;
  root: HTMLElement;
}

export class DialogWindowManager {
  private handle: DialogWindowHandle | null = null;
  /** Child window, kept alive while the platform reuses it. */
  private childWindow: Window | null = null;
  /** Style bridge for the dialog document, reused while that document lives. */
  private styleSync: { document: Document; dispose: () => void } | null = null;
  private opener: HTMLElement | null = null;
  private opening = false;
  /** A window close was requested but not yet acknowledged. */
  private closing = false;
  private lastDescriptors: readonly DialogWindowDescriptor[] = [];
  private readonly version = observable.box(0, { deep: false });
  private ipcBound = false;

  constructor() {
    this.bindIpc();
  }

  /** Snapshot of the open dialog window, for portal rendering. */
  get dialogHandle(): DialogWindowHandle | null {
    this.version.get();
    return this.handle;
  }

  /**
   * Reconciles the active dialog descriptors with the dialog window. Idempotent;
   * called from an effect with a plain snapshot of the `UiStore` state.
   */
  sync(descriptors: readonly DialogWindowDescriptor[]): void {
    this.lastDescriptors = descriptors;
    if (descriptors.length > 0) {
      if (this.handle === null && !this.opening && !this.closing) {
        this.openDialog();
      }
    } else if (this.handle !== null) {
      this.closeDialog();
    }
  }

  private openDialog(): void {
    this.opening = true;
    let child: Window | null = null;
    try {
      // The opener may live in a float window's document, whose element
      // classes are not the main window's, so duck-type instead of `instanceof`.
      const active = window.document.activeElement as HTMLElement | null;
      const opener = active !== null && typeof active.focus === 'function' ? active : null;
      try {
        child = window.open('', DIALOG_WINDOW_FRAME_NAME, 'popup=1,width=720,height=520');
      } catch (error) {
        console.warn('[DialogWindowManager] Could not open a dialog window', error);
        child = null;
      }
      if (child === null) {
        // The dialog state lives in the store, so a window the browser refused
        // to open must clear it instead of leaving an invisible open dialog.
        console.warn('[DialogWindowManager] Could not open a dialog window');
        this.failPendingDialogs();
        return;
      }
      const doc = child.document;
      doc.title = 'Allusion';
      doc.body.className = 'dock-dialog-doc';
      // The style bridge mirrors the theme class onto this document's <html>,
      // which paints `--background-color`; `mirrorTheme` only removes classes
      // it mirrored, so this stable class survives syncs and lets CSS keep the
      // overlay document transparent.
      doc.documentElement.classList.add('dock-dialog-html');
      applyLayerTokens(doc);
      // A reused frame keeps its document: drop the previous dialog host, but
      // keep the cloned styles, which are the expensive part of opening it.
      doc.body.replaceChildren();
      const root = doc.createElement('div');
      root.id = 'dock-dialog-root';
      doc.body.appendChild(root);
      this.syncStyles(doc);
      this.childWindow = child;
      this.handle = { document: doc, root };
      this.opener = opener;
      // Plain field: bump the version so the portal observer mounts the dialog.
      this.notify();
    } catch (error) {
      console.warn('[DialogWindowManager] Could not initialise a dialog window', error);
      this.handle = null;
      this.disposeStyleSync();
      if (child !== null) {
        try {
          child.close();
        } catch {
          // The browser may already have discarded the window.
        }
      }
      this.failPendingDialogs();
    } finally {
      this.opening = false;
    }
  }

  /** Clears the dialogs that expected a window this manager could not create. */
  private failPendingDialogs(): void {
    for (const descriptor of this.lastDescriptors) {
      descriptor.onClose();
    }
  }

  private closeDialog(): void {
    if (this.handle === null || this.closing) {
      return;
    }
    this.closing = true;
    this.handle = null;
    // Unmount the portal before the window is hidden. Send the close request
    // right away instead of deferring to an animation frame: the full-owner
    // overlay occludes the main window, which suspends its animation frames and
    // would leave the overlay blocking input.
    this.notify();
    RendererMessenger.dialogWindowClose();
  }

  private bindIpc(): void {
    if (this.ipcBound) {
      return;
    }
    this.ipcBound = true;

    RendererMessenger.onDialogWindowClosed(() => {
      const opener = this.opener;
      const expected = this.closing;
      this.closing = false;
      if (expected) {
        if (this.childWindow?.closed !== false) {
          // The platform does not reuse dialog windows: this was a real close.
          this.disposeStyleSync();
        }
      } else {
        // The window was closed outside the React tree (OS close): unmount the
        // portal and clear its store payloads exactly once.
        if (this.handle !== null) {
          this.handle = null;
          this.notify();
        }
        this.disposeStyleSync();
        for (const descriptor of this.lastDescriptors) {
          descriptor.onClose();
        }
      }
      this.opener = null;
      if (expected) {
        // The close was requested while the dialog state was still open (the
        // user reopened it before the window finished closing): retry now that
        // the frame name is free, instead of targeting the dying window.
        this.sync(this.lastDescriptors);
      }
      if (this.handle === null && opener !== null && opener.isConnected) {
        opener.focus();
      }
    });
  }

  /**
   * Clones the app styles into the dialog document the first time its window
   * opens. A reused window keeps them, so reopening a dialog skips that work; a
   * replacement window gets a fresh bridge.
   */
  private syncStyles(doc: Document): void {
    if (this.styleSync !== null && this.styleSync.document === doc && doc.defaultView !== null) {
      return;
    }
    this.styleSync?.dispose();
    this.styleSync = {
      document: doc,
      dispose: createStyleSync(window.document, doc),
    };
  }

  private disposeStyleSync(): void {
    this.styleSync?.dispose();
    this.styleSync = null;
    this.childWindow = null;
  }

  /** Signals observers that the handle changed. */
  private notify(): void {
    runInAction(() => {
      this.version.set(this.version.get() + 1);
    });
  }
}

const manager = new DialogWindowManager();

/** Process-wide manager; the main window is the only caller. */
export function getDialogWindowManager(): DialogWindowManager {
  return manager;
}
