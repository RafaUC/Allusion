import { observer } from 'mobx-react-lite';
import React, { createContext, useContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { IS_DEV } from 'common/process';

import { DockFloatWindow, type DockPanelRenderProps } from 'widgets/dock';
import { ContextMenuLayer } from 'widgets/menus';

import { PANEL_CAPABILITIES, isPanelId, PANEL_METADATA } from '../containers/AppLayout/panelIds';
import { PanelDocumentContext } from '../contexts/PanelDocumentContext';
import { useStore } from '../contexts/StoreContext';
import type { FloatDragCoordinator } from '../layout/floatDrag';
import { copyFloatingRecord } from '../layout/floating';
import { RendererMessenger } from '../../ipc/renderer';
import Overlay from '../Overlay';
import { getDockWindowManager } from './DockWindowManager';
import { DIALOG_MAIN_OWNER } from 'common/dialogWindow';

/**
 * Window token of the window that renders the current subtree.
 *
 * Panels portalled into a float provide the float id so window-scoped features
 * (per-window tooltip fallback and anchor mapping) know their owning window.
 * The main window and dialog windows use `DIALOG_MAIN_OWNER`.
 */
export const PanelWindowContext = createContext<string>(DIALOG_MAIN_OWNER);

export function usePanelWindow(): string {
  return useContext(PanelWindowContext);
}

interface DockFloatWindowsProps {
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  /** Shared gesture that moves, resizes and re-docks floats. */
  coordinator: FloatDragCoordinator;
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
 *
 * Provisional windows opened while a dock tab is dragged outside get a
 * lightweight placeholder chrome: their panels are still docked until the drop
 * commits, so mounting the real panel here would duplicate it. The same portal
 * key is reused after adoption, so the real chrome mounts once.
 */
export const DockFloatWindows = observer(({ renderPanel, coordinator }: DockFloatWindowsProps) => {
  const { layoutStore } = useStore();
  const manager = getDockWindowManager(layoutStore);
  // Observing the records (not only the window handles) makes this component
  // re-render when a panel is undocked. Plain copies keep the reconcile effect
  // and the portals out of the reactive store.
  const records = layoutStore.floatingPanels.map(copyFloatingRecord);
  // Reconcile when the float set or any window geometry changes: bounds updates
  // from collapse/expand and display clamping must reach the OS window, while a
  // per-render sync would run on every drag preview update.
  const recordsKey = records
    .map(
      (record) =>
        `${record.id}:${record.bounds.x},${record.bounds.y},${record.bounds.width},${
          record.bounds.height
        }:${record.collapsed ? 1 : 0}`,
    )
    .join('\u0000');
  const recordsRef = useRef(records);
  recordsRef.current = records;
  useEffect(() => {
    manager.sync(recordsRef.current);
  }, [manager, recordsKey]);

  const targetFloatId = coordinator.preview.targetFloatId;

  const floatPortals = manager.floatHandles.map((handle) => {
    const float = records.find((record) => record.id === handle.floatId);
    if (!float) {
      return null;
    }
    const floatId = float.id;
    return createPortal(
      <PanelDocumentContext.Provider value={handle.document}>
        <PanelWindowContext.Provider value={floatId}>
          {/* The float owns its own context-menu host and overlay root, so a
              menu/popover/tooltip opened inside it renders in its document. */}
          <ContextMenuLayer>
            <DockFloatWindow
              float={{
                id: floatId,
                panelIds: float.panelIds.slice(),
                activePanelId: float.activePanelId,
                collapsed: !!float.collapsed,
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
                    layoutStore.activateFloatingTab(floatId, panelId);
                  }
                },
                closeTab: (panelId) => {
                  if (isPanelId(panelId)) {
                    layoutStore.closeFloatingTab(floatId, panelId);
                  }
                },
                closeFloat: () => layoutStore.removeFloatingPanel(floatId),
                toggleCollapsed: () => layoutStore.toggleFloatingPanelCollapsed(floatId),
              }}
              onHeaderDragStart={(event) => coordinator.startHeaderDrag(floatId, event)}
              onTabDragStart={(panelId, event) => coordinator.startTabDrag(floatId, panelId, event)}
              onResizeDragStart={(edge, event) => coordinator.startResizeDrag(floatId, edge, event)}
              isDropTarget={targetFloatId === floatId}
              showDevTools={IS_DEV}
              onToggleDevTools={() => RendererMessenger.dockFloatToggleDevTools({ floatId })}
            />
          </ContextMenuLayer>
          <Overlay document={handle.document} />
        </PanelWindowContext.Provider>
      </PanelDocumentContext.Provider>,
      handle.root,
      handle.floatId,
    );
  });

  const provisionalPortals = manager.provisionalFloats.map((provisional) =>
    createPortal(
      <div
        key={provisional.floatId}
        className="dock-float-window dock-float-window--provisional"
        data-dock-float={provisional.floatId}
      >
        <div className="dock-float-window__header dock-tabs">
          <div className="dock-tabs__viewport">
            {provisional.panelIds.map((panelId) => (
              <div
                key={panelId}
                className={
                  panelId === provisional.activePanelId ? 'dock-tab dock-tab--active' : 'dock-tab'
                }
                data-dock-tab-id={panelId}
              >
                <span className="dock-tab__button">
                  <span className="dock-tab__label">
                    {isPanelId(panelId) ? PANEL_METADATA[panelId].title : panelId}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>,
      provisional.root,
      provisional.floatId,
    ),
  );

  return (
    <>
      {floatPortals}
      {provisionalPortals}
    </>
  );
});

DockFloatWindows.displayName = 'DockFloatWindows';
