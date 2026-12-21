import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getDialogOverlayBounds } from 'common/dialogWindow';
import { ContextMenuLayer } from 'widgets/menus';

import { PanelDocumentContext } from '../contexts/PanelDocumentContext';
import { RendererMessenger } from '../../ipc/renderer';
import type { DialogWindowOwnerLayoutMessage } from '../../ipc/messages';
import Overlay from '../Overlay';
import type { DialogWindowDescriptor, DialogWindowHandle } from './DialogWindowManager';

export interface HostedDialog extends DialogWindowDescriptor {
  element: React.ReactElement;
}

interface DialogWindowHostProps {
  descriptors: HostedDialog[];
  handle: DialogWindowHandle;
}

/**
 * Mounts the dialogs into the full-owner transparent dialog document, reports
 * the host ready once after the open dialog is laid out, and renders the
 * tooltip overlay in the same document.
 *
 * Deliberately not an observer: everything it shows comes from its props and
 * the window handle, so the parent observer already drives its updates.
 */
export const DialogWindowHost = ({ descriptors, handle }: DialogWindowHostProps) => {
  const [layout, setLayout] = useState<DialogWindowOwnerLayoutMessage>();
  // A dialog window's native <dialog> lives in the top layer, so body-level
  // overlays paint behind it. Portal the tooltip/context-menu/toast roots into
  // the topmost open dialog element instead; the observer keeps tracking dialog
  // open/close and nested dialog stacking.
  const [dialogSurface, setDialogSurface] = useState<HTMLElement | null>(null);
  // Dialogs are modal, so one is open at a time; if a second one appears it is
  // mounted after the first and the later one is the topmost dialog.
  const topDescriptor = descriptors[descriptors.length - 1];
  const onCloseRef = useRef(topDescriptor.onClose);
  onCloseRef.current = topDescriptor.onClose;
  const readyReportedFor = useRef<DialogWindowHandle | null>(null);

  useEffect(() => {
    let cancelled = false;
    RendererMessenger.getDialogWindowOwnerLayout()
      .then((ownerLayout) => {
        if (!cancelled) {
          setLayout(ownerLayout);
        }
      })
      .catch((error) => {
        console.warn('[DialogWindowHost] Could not resolve the owner layout', error);
        if (!cancelled) {
          // Never leave the dialog mounted in a hidden window: fall back to the
          // main window size so the app stays usable.
          setLayout({
            ownerBounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
            workArea: {
              x: 0,
              y: 0,
              width: window.screen.availWidth,
              height: window.screen.availHeight,
            },
            zoom: 1,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle]);

  useEffect(() => {
    const root = handle.root;
    const findSurface = (): HTMLElement | null => {
      const dialogs = root.querySelectorAll('dialog[open]');
      if (dialogs.length === 0) {
        return null;
      }
      return dialogs[dialogs.length - 1] as HTMLElement;
    };
    const update = () => {
      const next = findSurface();
      setDialogSurface((previous) => (previous === next ? previous : next));
    };
    update();
    const ownerWindow = handle.document.defaultView ?? window;
    const observer = new ownerWindow.MutationObserver(update);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => observer.disconnect();
  }, [handle.root, handle.document]);

  // Bound dialogs and their popovers to the visible owner area. The main
  // process sizes the transparent overlay window to these same bounds.
  useLayoutEffect(() => {
    if (layout === undefined) {
      return;
    }
    const zoom = layout.zoom || 1;
    const margin = 16;
    const overlay =
      getDialogOverlayBounds(layout.ownerBounds, layout.workArea) ?? layout.ownerBounds;
    const maxWidth = Math.max(1, overlay.width - margin * 2) / zoom;
    const maxHeight = Math.max(1, overlay.height - margin * 2) / zoom;
    handle.root.style.setProperty('--dialog-max-width', `${maxWidth}px`);
    handle.root.style.setProperty('--dialog-max-height', `${maxHeight}px`);
  }, [layout, handle.root]);

  // Report readiness once per opened dialog window, after the dialog's own open
  // effect and paint, so the main process can show the overlay.
  useEffect(() => {
    if (layout === undefined || readyReportedFor.current === handle) {
      return;
    }
    const ownerWindow = handle.document.defaultView ?? window;
    let cancelled = false;
    let frame = ownerWindow.requestAnimationFrame(() => {
      frame = ownerWindow.requestAnimationFrame(() => {
        if (cancelled || readyReportedFor.current === handle) {
          return;
        }
        readyReportedFor.current = handle;
        RendererMessenger.dialogWindowReady();
      });
    });
    return () => {
      cancelled = true;
      ownerWindow.cancelAnimationFrame(frame);
    };
  }, [layout, handle]);

  // Escape closes the dialog through the native `cancel` path, so each dialog
  // keeps its own cancel logic (discarding a new location, for example). Alerts
  // prevent that event to force an explicit choice, so they are closed here
  // instead: for them the Cancel button and the store close are the same action.
  useEffect(() => {
    const root = handle.root;
    const handleCancel = (event: Event) => {
      // The dialog lives in the child document's realm, so `instanceof` is not
      // reliable across documents.
      const target = event.target as { tagName?: string } | null;
      if (target?.tagName !== 'DIALOG') {
        return;
      }
      // The component's own cancel listener runs during this dispatch.
      window.setTimeout(() => {
        if (event.defaultPrevented) {
          onCloseRef.current();
        }
      }, 0);
    };
    root.addEventListener('cancel', handleCancel, true);
    return () => root.removeEventListener('cancel', handleCancel, true);
  }, [handle.root]);

  return (
    <PanelDocumentContext.Provider value={handle.document}>
      <ContextMenuLayer portalContainer={dialogSurface}>
        {descriptors.map((descriptor) => (
          <div className="dock-dialog-host" key={descriptor.key}>
            {descriptor.element}
          </div>
        ))}
      </ContextMenuLayer>
      <Overlay document={handle.document} container={dialogSurface} />
    </PanelDocumentContext.Provider>
  );
};
