/**
 * App-side adapter for the dock widget's controller seam.
 *
 * `widgets/dock` works with opaque string ids; this module binds them to
 * `LayoutStore` (whose public action names match the controller 1:1) and to the
 * static panel capability record, so the widget never imports the app.
 */
import type { DockController, DockPanelCapabilities } from 'widgets/dock';
import type LayoutStore from '../../stores/LayoutStore';
import { PANEL_CAPABILITIES, type PanelId } from './panelIds';
import type { DockAnchorTarget, DockDragSession } from './types';

/** Widget ids come from the layout itself; they are app panel ids at runtime. */
const asPanelId = (panelId: string): PanelId => panelId as PanelId;

/** Capability record injected into the widget boundary. */
export const DOCK_PANEL_CAPABILITIES: DockPanelCapabilities = {
  isBase: (panelId) => PANEL_CAPABILITIES[asPanelId(panelId)].isBase,
  canTab: (panelId) => PANEL_CAPABILITIES[asPanelId(panelId)].canTab,
  canClose: (panelId) => PANEL_CAPABILITIES[asPanelId(panelId)].canClose,
};

/** Binds the dock widget controller to the layout store. */
export function createDockController(layoutStore: LayoutStore): DockController {
  return {
    startDragSession: (session) => layoutStore.startDragSession(session as DockDragSession),
    setHoveredAnchor: (anchor) => layoutStore.setHoveredAnchor(anchor as DockAnchorTarget | null),
    clearDragSession: () => layoutStore.clearDragSession(),
    focusPanel: (panelId) => layoutStore.focusPanel(asPanelId(panelId)),
    activateTab: (groupId, panelId) => layoutStore.activateTab(groupId, asPanelId(panelId)),
    closeTab: (panelId) => layoutStore.closeTab(asPanelId(panelId)),
    resizeSplit: (splitId, sizes) => layoutStore.resizeSplit(splitId, sizes),
    setCollapsed: (target, collapsed) => layoutStore.setCollapsed(target, collapsed),
    movePanel: (panelId, targetPanelId, mode) =>
      layoutStore.movePanel(asPanelId(panelId), asPanelId(targetPanelId), mode),
    movePanelToTabGroup: (panelId, targetGroupId, index) =>
      layoutStore.movePanelToTabGroup(asPanelId(panelId), targetGroupId, index),
    mergeTabGroups: (sourceGroupId, targetGroupId, index) =>
      layoutStore.mergeTabGroups(sourceGroupId, targetGroupId, index),
    moveTabGroup: (groupId, targetPanelId, mode) =>
      layoutStore.moveTabGroup(groupId, asPanelId(targetPanelId), mode),
    dockPanelToLayoutEdge: (panelId, mode) =>
      layoutStore.dockPanelToLayoutEdge(asPanelId(panelId), mode),
    dockTabGroupToLayoutEdge: (groupId, mode) =>
      layoutStore.dockTabGroupToLayoutEdge(groupId, mode),
    undockPanel: (panelId, bounds) => layoutStore.undockPanel(asPanelId(panelId), bounds),
    undockTabGroup: (groupId, bounds) => layoutStore.undockTabGroup(groupId, bounds),
  };
}
