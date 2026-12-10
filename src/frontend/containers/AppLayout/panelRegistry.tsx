import { observer } from 'mobx-react-lite';
import React, { useId } from 'react';

import ExifViewer from '../../components/ExifViewer';
import { FileExtraPropertiesEditor } from '../../components/FileExtraPropertiesEditor';
import { FileTagsEditor } from '../../components/FileTagsEditor';
import ContentView from '../ContentView';
import Inspector from '../Inspector';
import LocationsPanel from '../Outliner/LocationsPanel';
import SavedSearchesPanel from '../Outliner/SavedSearchesPanel';
import TagsPanel from '../Outliner/TagsPanel';
import { useStore } from '../../contexts/StoreContext';
import type { PanelId } from './panelIds';

/** Keep the hierarchy preference when an outliner panel moves outside the old outliner. */
const DockOutlinerPanel = observer(({ children }: { children: React.ReactNode }) => {
  const { uiStore } = useStore();
  return (
    <div
      className={`dock-outliner-panel ${
        uiStore.showTreeConnectorLines ? 'show-hierarchy-connector' : ''
      }`}
    >
      {children}
    </div>
  );
});

/** Outliner panels keep their controls while the dock tab owns the title. */
function dockOutliner(
  Panel: React.ComponentType<{ dockMode?: boolean }>,
  displayName: string,
): React.ComponentType {
  const View = () => (
    <DockOutlinerPanel>
      <Panel dockMode />
    </DockOutlinerPanel>
  );
  View.displayName = displayName;
  return View;
}

/** Each editor owns its portal target so concurrently mounted tabs cannot share a header. */
const DockEditorHeaderSlot = ({
  children,
}: {
  children: (headerId: string) => React.ReactNode;
}) => {
  const headerId = useId();
  return (
    <div>
      <div
        id={headerId}
        className="dock-panel-toolbar"
        role="toolbar"
        aria-label="Panel controls"
      />
      {children(headerId)}
    </div>
  );
};

const DockFileTagsEditor = () => (
  <DockEditorHeaderSlot>
    {(headerId) => <FileTagsEditor headerContainerId={headerId} />}
  </DockEditorHeaderSlot>
);

const DockFileExtraPropertiesEditor = () => (
  <DockEditorHeaderSlot>
    {(headerId) => (
      <FileExtraPropertiesEditor
        id="outliner-extra-porperties"
        addButtonContainerID={headerId}
        menuPlacement="right-start"
      />
    )}
  </DockEditorHeaderSlot>
);

const DockFileInfo = observer(() => {
  const { uiStore } = useStore();
  const file = uiStore.focusedFile;
  return file ? <ExifViewer file={file} /> : null;
});

// Main Gallery View
const DockContentView = () => (
  <main id="main">
    <ContentView dockMode />
  </main>
);

/** Components are registered once; the layout determines which instances are mounted. */
export const PANEL_REGISTRY: Record<PanelId, React.ComponentType> = {
  content: DockContentView,
  locations: dockOutliner(LocationsPanel, 'DockLocationsPanel'),
  tags: dockOutliner(TagsPanel, 'DockTagsPanel'),
  'saved-searches': dockOutliner(SavedSearchesPanel, 'DockSavedSearchesPanel'),
  inspector: () => <Inspector dockMode />,
  'file-tags-editor': DockFileTagsEditor,
  'file-extra-properties-editor': DockFileExtraPropertiesEditor,
  'file-info': DockFileInfo,
};
