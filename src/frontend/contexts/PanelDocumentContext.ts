import { createContext, useContext } from 'react';

/**
 * Document that owns the DOM of the current panel subtree.
 *
 * The main window renders directly into the main `document`. A floating panel
 * portals its chrome into the child window document, so panel components that
 * create their own portals (for example toolbar buttons) must resolve their
 * containers in that owning document instead of the global `document`.
 */
export const PanelDocumentContext = createContext<Document | null>(null);

/** Document owning the current panel DOM (main document outside floats). */
export function usePanelDocument(): Document {
  return useContext(PanelDocumentContext) ?? document;
}
