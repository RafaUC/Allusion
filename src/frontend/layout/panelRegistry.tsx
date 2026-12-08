import React, { useId } from 'react';
import { observer } from 'mobx-react-lite';

import ExifViewer from '../components/ExifViewer';
import { FileExtraPropertiesEditor } from '../components/FileExtraPropertiesEditor';
import { FileTagsEditor } from '../components/FileTagsEditor';
import ContentView from '../containers/ContentView';
import Inspector from '../containers/Inspector';
import LocationsPanel from '../containers/Outliner/LocationsPanel';
import SavedSearchesPanel from '../containers/Outliner/SavedSearchesPanel';
import TagsPanel from '../containers/Outliner/TagsPanel';
import { useStore } from '../contexts/StoreContext';
import { PANEL_METADATA } from './panelMetadata';
import type { PanelId } from './panelIds';

/** Each editor owns its portal target so concurrently mounted tabs cannot share a header. */
const DockFileTagsEditor = () => {
  const headerId = useId();
  return (
    <div>
      <div id={headerId} />
      <FileTagsEditor headerContainerId={headerId} />
    </div>
  );
};

const DockFileExtraPropertiesEditor = () => {
  const headerId = useId();
  return (
    <div>
      <div id={headerId} />
      <FileExtraPropertiesEditor
        id="outliner-extra-porperties"
        addButtonContainerID={headerId}
        menuPlacement="right-start"
      />
    </div>
  );
};

const DockFileInfo = observer(() => {
  const { uiStore } = useStore();
  const file = uiStore.firstFileInView
    ? uiStore.firstSelectedFile ?? uiStore.firstFileInView
    : undefined;
  return file ? <ExifViewer file={file} /> : null;
});

/** Components are registered once; the layout determines which instances are mounted. */
export const PANEL_REGISTRY: Record<PanelId, React.ComponentType> = {
  content: ContentView,
  locations: LocationsPanel,
  tags: TagsPanel,
  'saved-searches': SavedSearchesPanel,
  inspector: Inspector,
  'file-tags-editor': DockFileTagsEditor,
  'file-extra-properties-editor': DockFileExtraPropertiesEditor,
  'file-info': DockFileInfo,
};

export { PANEL_METADATA };
