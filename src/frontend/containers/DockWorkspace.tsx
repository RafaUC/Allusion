import { observer } from 'mobx-react-lite';
import React, { useCallback } from 'react';

import { DockRoot, type DockPanelRenderProps } from 'widgets/dock';

import { useStore } from '../contexts/StoreContext';
import { OUTLINER_SPLIT_ID } from '../layout/tree';
import type { DockNode } from '../layout/types';
import { PANEL_REGISTRY } from '../layout/panelRegistry';
import { OutlinerActionBar } from './Outliner/TagsPanel';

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

  // The outliner action bar stays below the outliner split but outside the
  // panel tree, so reordering or floating its panels cannot detach it.
  const renderContainerFooter = useCallback(
    (node: DockNode) => (node.id === OUTLINER_SPLIT_ID ? <OutlinerActionBar /> : null),
    [],
  );

  return (
    <DockRoot
      root={layoutStore.layout.root}
      layoutStore={layoutStore}
      renderPanel={renderPanel}
      renderContainerFooter={renderContainerFooter}
      className="app-dock-root"
    />
  );
});

export default DockWorkspace;
