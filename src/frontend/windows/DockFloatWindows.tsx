import { observer } from 'mobx-react-lite';
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { DockFloatWindow, type DockPanelRenderProps } from 'widgets/dock';

import { PANEL_CAPABILITIES, isPanelId, PANEL_METADATA } from '../containers/AppLayout/panelIds';
import { useStore } from '../contexts/StoreContext';
import { getDockWindowManager } from './DockWindowManager';

interface DockFloatWindowsProps {
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
}

/**
 * Renders the floating panels into their OS child-window documents.
 *
 * The portals are declared inside the main React tree, so every float panel
 * shares the same stores, context providers and callbacks; the manager owns
 * the window handles and this component only maps store records to portals.
 * Closing is explicit: the header close button removes the float, the OS close
 * and quit go through the store, and docking a float removes its record and
 * closes the window through the same reconciliation.
 */
export const DockFloatWindows = observer(({ renderPanel }: DockFloatWindowsProps) => {
  const { layoutStore } = useStore();
  const manager = getDockWindowManager(layoutStore);

  // Reconcile after every render of this observer: records gained/lost or
  // handles closed externally. Idempotent and cheap.
  useEffect(() => {
    manager.sync();
  });

  return manager.floatHandles.map((handle) => {
    const float = layoutStore.floatingPanels.find((record) => record.id === handle.floatId);
    if (!float) {
      return null;
    }
    return createPortal(
      <DockFloatWindow
        float={{
          id: float.id,
          panelIds: float.panelIds.slice(),
          activePanelId: float.activePanelId,
        }}
        panelLabels={Object.fromEntries(
          float.panelIds
            .filter(isPanelId)
            .map((panelId) => [panelId, PANEL_METADATA[panelId].title]),
        )}
        capabilities={{
          canClose: (panelId) =>
            isPanelId(panelId) ? PANEL_CAPABILITIES[panelId].canClose : false,
        }}
        renderPanel={renderPanel}
        controller={{
          activateTab: (panelId) => {
            if (isPanelId(panelId)) {
              layoutStore.activateFloatingTab(float.id, panelId);
            }
          },
          closeTab: (panelId) => {
            if (isPanelId(panelId)) {
              layoutStore.closeFloatingTab(float.id, panelId);
            }
          },
          closeFloat: () => layoutStore.removeFloatingPanel(float.id),
        }}
      />,
      handle.root,
      handle.floatId,
    );
  });
});

DockFloatWindows.displayName = 'DockFloatWindows';
