import { observer } from 'mobx-react-lite';
import React, { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { RemoteMarkdownTooltip, TooltipLayer } from 'widgets/popovers';

import { Toaster } from './components/Toaster';
import DockLayer from './components/DockLayer';
import { useStore } from './contexts/StoreContext';
import { applyLayerTokens } from './layout/layers';

interface OverlayProps {
  /** Document owned by this window; all listeners and portals use it. */
  document?: Document;
  /**
   * Optional element inside that document to portal the overlay root into.
   * Omitted renders in place; `null` renders nothing until a surface exists
   * (used while a dialog document has no open native dialog in the top layer).
   */
  container?: HTMLElement | null;
  /** Preview windows do not show app toasts; only the main window hosts them. */
  showToaster?: boolean;
}

/**
 * Per-window overlay root: tooltips (and, in the main window only, toasts) for
 * one document, each in its own deterministic `DockLayer`. The main window,
 * every float, every dialog and every popup window render this into their own
 * document; no overlay is ever served from the main document into a child.
 * Toasts live exclusively in the main window.
 */
const Overlay = observer(
  ({ document = window.document, container, showToaster = true }: OverlayProps) => {
    const { uiStore } = useStore();
    const hostToaster = showToaster && document === window.document;

    // Apply the stacking tokens to the document root before children measure or
    // paint; cloned child documents start without the main root's inline vars.
    useLayoutEffect(() => {
      applyLayerTokens(document);
    }, [document]);

    const themeClass = `${uiStore.theme} scrollbar-classic`;
    const content = (
      <>
        <DockLayer layer="tooltip" className={`overlay-layer overlay-layer--tooltip ${themeClass}`}>
          <TooltipLayer document={document} />
          {document === window.document && <RemoteMarkdownTooltip />}
        </DockLayer>
        {hostToaster && (
          <DockLayer layer="toast" className={`overlay-layer overlay-layer--toast ${themeClass}`}>
            <Toaster />
          </DockLayer>
        )}
      </>
    );

    if (container === null) {
      return null;
    }
    if (container !== undefined) {
      return createPortal(content, container);
    }
    return content;
  },
);

export default Overlay;
