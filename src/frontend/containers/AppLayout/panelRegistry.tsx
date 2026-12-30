import { observer } from 'mobx-react-lite';
import React, { useId } from 'react';
import { Toolbar } from 'widgets/toolbar';

import ExifViewer from '../../components/ExifViewer';
import {
  FileExtraPropertiesEditor,
  PortalButtonWrapper,
} from '../../components/FileExtraPropertiesEditor';
import { FileTagsEditor } from '../../components/FileTagsEditor';
import FileTags from '../../components/FileTag';
import { TagSelectorToolbarActions } from '../../components/TagSelectorSettingsButton';
import ContentView from '../ContentView';
import Inspector from '../Inspector';
import GroupsPanel from '../Panels/GroupsPanel';
import LocationsPanel from '../Panels/LocationsPanel';
import SavedSearchesPanel from '../Panels/SavedSearchesPanel';
import TagsPanel from '../Panels/TagsPanel';
import { usePanelId } from '../../contexts/PanelIdContext';
import { useStore } from '../../contexts/StoreContext';
import type { PanelId } from './panelIds';

/** Keep the hierarchy preference when a tree panel moves. */
const DockTreePanel = observer(({ children }: { children: React.ReactNode }) => {
  const { uiStore } = useStore();
  return (
    <div
      className={`dock-tree-panel ${
        uiStore.showTreeConnectorLines ? 'show-hierarchy-connector' : ''
      }`}
    >
      {children}
    </div>
  );
});

/** Tree panels keep their controls while the dock tab owns the title. */
function dockTreePanel(
  Panel: React.ComponentType<{ dockMode?: boolean }>,
  displayName: string,
): React.ComponentType {
  const View = () => (
    <DockTreePanel>
      <Panel dockMode />
    </DockTreePanel>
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
  const panelId = usePanelId();
  return (
    <div className="dock-panel-fill">
      <Toolbar
        id={headerId}
        persistKey={panelId}
        className="dock-panel-toolbar"
        label="Panel controls"
      />
      {children(headerId)}
    </div>
  );
};

const DockFileTagsEditor = () => (
  <DockEditorHeaderSlot>
    {(headerId) => <FileTagsEditor headerContainerId={headerId} fillPanel />}
  </DockEditorHeaderSlot>
);

const DockFileExtraPropertiesEditor = () => (
  <DockEditorHeaderSlot>
    {(headerId) => (
      <FileExtraPropertiesEditor
        id="extra-properties-editor-panel"
        addButtonContainerID={headerId}
        menuPlacement="right-start"
        fillPanel
      />
    )}
  </DockEditorHeaderSlot>
);

const DockFileInfo = observer(() => {
  const { uiStore } = useStore();
  const file = uiStore.focusedFile;
  return file ? <ExifViewer file={file} /> : null;
});

const DockTagSummary = observer(() => {
  const { uiStore } = useStore();
  const file = uiStore.focusedFile;
  const tagCount = file?.tagCount ?? 0;
  return (
    <DockEditorHeaderSlot>
      {(headerId) => (
        <>
          <PortalButtonWrapper containerId={headerId}>
            <TagSelectorToolbarActions tagCount={tagCount} />
          </PortalButtonWrapper>
          <div className="tag-summary-panel config-scrollbar">
            {file ? (
              <FileTags file={file} />
            ) : (
              <span className="tag-summary-empty">No file selected</span>
            )}
          </div>
        </>
      )}
    </DockEditorHeaderSlot>
  );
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
  locations: dockTreePanel(LocationsPanel, 'DockLocationsPanel'),
  tags: dockTreePanel(TagsPanel, 'DockTagsPanel'),
  'saved-searches': dockTreePanel(SavedSearchesPanel, 'DockSavedSearchesPanel'),
  groups: GroupsPanel,
  inspector: () => <Inspector dockMode />,
  'file-tags-editor': DockFileTagsEditor,
  'file-extra-properties-editor': DockFileExtraPropertiesEditor,
  'file-info': DockFileInfo,
  'tag-summary': DockTagSummary,
};
