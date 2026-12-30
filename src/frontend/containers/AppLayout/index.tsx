import { observer } from 'mobx-react-lite';
import React, { useEffect, useMemo } from 'react';

import { DockDragLayer, DockRoot, type DockPanelRenderProps } from 'widgets/dock';
import {
  getCollapseHandles as getCollapseHandlesGeneric,
  type DockCollapsePolicy,
} from 'widgets/dock/collapseHandles';
import { getSplitCornerSlots } from 'widgets/dock/splitSlots';

import { PanelIdContext } from '../../contexts/PanelIdContext';
import { useStore } from '../../contexts/StoreContext';
import { useComputed } from '../../hooks/mobx';
import { getFloatDragCoordinator, type FloatDragCoordinator } from '../../layout/floatDrag';
import { DockFloatWindows } from '../../windows/DockFloatWindows';
import { createDockController, DOCK_PANEL_CAPABILITIES } from './DockController';
import { renderDockNode } from './DockNodeView';
import { isBasePanel, type PanelId } from './panelIds';
import { PANEL_REGISTRY } from './panelRegistry';
import type { DockCollapseHandle, DockNode } from './types';

const COLLAPSE_POLICY: DockCollapsePolicy<PanelId> = { isBase: isBasePanel };

/**
 * Drag overlay driven by the float coordinator. It is its own observer so the
 * preview position updates re-render only this leaf, not the whole layout (the
 * pointer moves once per animation frame).
 */
const FloatDragLayer = observer(({ coordinator }: { coordinator: FloatDragCoordinator }) => {
  const { hoveredAnchor, dragPosition, dragLabel } = coordinator.preview;
  if (dragLabel === null || dragPosition === null) {
    return null;
  }
  return <DockDragLayer anchor={hoveredAnchor} dragPos={dragPosition} label={dragLabel} />;
});

/** App panel policy specialization of the widget's generic collapse pass. */
function getCollapseHandles(root: DockNode): Map<string, DockCollapseHandle> {
  return getCollapseHandlesGeneric(root, COLLAPSE_POLICY);
}

/**
 * Mounts every registered panel exactly once through the dock tree. Presence
 * comes from `LayoutStore`; panels that are closed are not part of the tree.
 *
 * The reactive entity tree is passed down as-is; node rendering happens in the
 * app-side `DockNodeView` observer, and the derived collapse handles/slots are
 * app-side computeds.
 */
const renderPanel = ({ panelId }: DockPanelRenderProps) => {
  const Panel = PANEL_REGISTRY[panelId as PanelId];
  return (
    <PanelIdContext.Provider value={panelId}>
      <Panel />
    </PanelIdContext.Provider>
  );
};

/*
 * The main application layout component that integrates the dock system.
 * It observes the layout store and renders all the panels of the application.
 *
 * To continue to navigate from here to the app's panels or content,
 * go to the `PANEL_REGISTRY` in `panelRegistry.tsx` where each panel component
 * is registered and mapped to its corresponding `PanelId`.
 */
const AppLayout = observer(() => {
  const { layoutStore } = useStore();
  const controller = useMemo(() => createDockController(layoutStore), [layoutStore]);
  const collapseHandles = useComputed(() => getCollapseHandles(layoutStore.root));
  const splitSlots = useComputed(() =>
    getSplitCornerSlots(layoutStore.root, collapseHandles.get()),
  );
  const slots = splitSlots.get();
  const coordinator = useMemo(() => getFloatDragCoordinator(layoutStore), [layoutStore]);

  // Screen geometry is cached in the coordinator; refresh it at mount and when
  // the main window is resized. Every gesture also refreshes it in case the
  // window moved since the last start.
  useEffect(() => {
    coordinator.refreshEnvironment();
    const handleResize = () => coordinator.refreshEnvironment();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [coordinator]);

  return (
    <>
      <DockRoot
        root={layoutStore.root}
        controller={controller}
        capabilities={DOCK_PANEL_CAPABILITIES}
        activeDragSession={layoutStore.activeDragSession}
        collapseHandles={collapseHandles.get()}
        splitSlotsByLeaf={slots.slotsByLeaf}
        splitSlotByNode={slots.slotBySplit}
        renderNode={renderDockNode}
        renderPanel={renderPanel}
        anchorBridge={coordinator.anchorBridge}
        provisionalBridge={coordinator.provisionalBridge}
      />
      <DockFloatWindows renderPanel={renderPanel} coordinator={coordinator} />
      <FloatDragLayer coordinator={coordinator} />
    </>
  );
});

export default AppLayout;
