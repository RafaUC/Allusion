import { observer } from 'mobx-react-lite';
import React from 'react';

import { DockRoot, type DockPanelRenderProps } from 'widgets/dock';

import { useStore } from '../contexts/StoreContext';
import { PANEL_REGISTRY } from '../layout/panelRegistry';

/**
 * Mounts every registered panel exactly once through the dock tree. Presence
 * comes from `LayoutStore`; panels that are closed are not part of the tree.
 */
const renderPanel = ({ panelId }: DockPanelRenderProps) => {
  const Panel = PANEL_REGISTRY[panelId];
  return <Panel />;
};

const DockWorkspace = observer(() => {
  const { layoutStore } = useStore();

  return (
    <DockRoot
      root={layoutStore.layout.root}
      layoutStore={layoutStore}
      renderPanel={renderPanel}
      className="app-dock-root"
    />
  );
});

export default DockWorkspace;
