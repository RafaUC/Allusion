import { createContext, useContext } from 'react';

import { DIALOG_MAIN_OWNER } from 'common/dialogWindow';

/**
 * Owner token of the window that renders the current subtree.
 *
 * Panels portalled into a float provide the float id, so dialog actions called
 * from that panel open their window parented to the float. Everything else
 * defaults to the main window.
 */
export const DialogOwnerContext = createContext<string>(DIALOG_MAIN_OWNER);

export function useDialogOwner(): string {
  return useContext(DialogOwnerContext);
}
