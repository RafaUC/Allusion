import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
 * Mounts the dialogs into the dialog window document, sizes the window to the
 * measured native dialog and renders the tooltip overlay in the same document.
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
  // mounted after the first and the window is sized to it.
  const topDescriptor = descriptors[descriptors.length - 1];
  const onCloseRef = useRef(topDescriptor.onClose);
  onCloseRef.current = topDescriptor.onClose;
  const signature = descriptors.map((descriptor) => descriptor.key).join('|');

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

  // Bound the dialog before the first measurement so the window never has to
  // shrink from the initial popup size. CSS variables keep viewport units out
  // of the dialog content, which would otherwise feed the window size back into
  // its own layout.
  useLayoutEffect(() => {
    if (layout === undefined) {
      return;
    }
    const zoom = layout.zoom || 1;
    const margin = 16;
    const maxWidth =
      Math.max(1, Math.min(layout.ownerBounds.width, layout.workArea.width) - margin * 2) / zoom;
    const maxHeight =
      Math.max(1, Math.min(layout.ownerBounds.height, layout.workArea.height) - margin * 2) / zoom;
    handle.root.style.setProperty('--dialog-max-width', `${maxWidth}px`);
    handle.root.style.setProperty('--dialog-max-height', `${maxHeight}px`);
  }, [layout, handle.root]);

  useEffect(() => {
    if (layout === undefined) {
      return;
    }
    const root = handle.root;
    let ready = false;
    let lastWidth = 0;
    let lastHeight = 0;
    let animationFrame = 0;

    const measure = () => {
      const dialogs = root.querySelectorAll('dialog[open]');
      if (dialogs.length === 0) {
        return;
      }
      const dialog = dialogs[dialogs.length - 1];
      const rect = dialog.getBoundingClientRect();
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      if (width <= 0 || height <= 0) {
        return;
      }
      const message = {
        width,
        height,
      };
      if (!ready) {
        ready = true;
        lastWidth = width;
        lastHeight = height;
        RendererMessenger.dialogWindowReady(message);
      } else if (width !== lastWidth || height !== lastHeight) {
        lastWidth = width;
        lastHeight = height;
        RendererMessenger.dialogWindowResize(message);
      }
    };

    const scheduleMeasure = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(root);
    for (const dialog of Array.from(root.querySelectorAll('dialog'))) {
      observer.observe(dialog);
    }
    // Resize notifications for an element in another document are not reliably
    // delivered by this window's observer, so poll the measured box as well.
    // `measure` only sends when the box actually changed.
    const poll = window.setInterval(measure, 250);
    // The native dialog opens in its own effect; measure after that commit.
    animationFrame = requestAnimationFrame(() => {
      animationFrame = requestAnimationFrame(measure);
    });

    return () => {
      observer.disconnect();
      window.clearInterval(poll);
      cancelAnimationFrame(animationFrame);
    };
  }, [layout, handle, signature]);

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
