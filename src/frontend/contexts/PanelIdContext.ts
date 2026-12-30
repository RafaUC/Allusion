import { createContext, useContext } from 'react';

/**
 * Stable identifier of the panel currently being rendered by the dock.
 * Non-panel trees (for example the preview window) leave it undefined.
 */
export const PanelIdContext = createContext<string | undefined>(undefined);

export function usePanelId(): string | undefined {
  return useContext(PanelIdContext);
}
