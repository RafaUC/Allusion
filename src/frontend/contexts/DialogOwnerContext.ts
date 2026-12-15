import { createContext, useContext } from 'react';

import { DIALOG_MAIN_OWNER } from 'common/dialogWindow';

/**
 * Window token of the window that renders the current subtree.
 *
 * Panels portalled into a float provide the float id so window-scoped features
 * (per-window tooltip fallback and anchor mapping) know their owning window.
 * Dialogs, alerts and dialog forms are always hosted by the main window's
 * dialog host regardless of this token; the main window uses `main`.
 */
export const DialogOwnerContext = createContext<string>(DIALOG_MAIN_OWNER);

export function useDialogOwner(): string {
  return useContext(DialogOwnerContext);
}
