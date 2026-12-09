import { observer } from 'mobx-react-lite';
import React from 'react';
import { useStore } from 'src/frontend/contexts/StoreContext';
import { INTERACTION_PATH_ATTRIBUTE_NAME } from 'src/frontend/hooks/useScopeInteraction';
import type { PanelId } from 'src/frontend/layout/panelIds';
import { PANEL_METADATA } from 'src/frontend/layout/panelMetadata';
import { IconSet } from 'widgets/icons';
import { ToolbarButton } from 'widgets/toolbar';

export const FileTagEditorButton = observer(() => {
  const { layoutStore } = useStore();
  return (
    <div {...{ [INTERACTION_PATH_ATTRIBUTE_NAME]: 'floating-panel/file-tags-editor-button' }}>
      <ToolbarButton
        id="file-tags-editor-button"
        icon={IconSet.TAG_LINE}
        onClick={layoutStore.toggleFileTagsEditor}
        text="Tag selected files"
        tooltip="Add or remove tags from selected images"
      />
    </div>
  );
});

export const FileExtraPropertiesEditorButton = observer(() => {
  const { layoutStore } = useStore();
  return (
    <div {...{ [INTERACTION_PATH_ATTRIBUTE_NAME]: 'floating-panel/file-tags-editor-button' }}>
      <ToolbarButton
        id="file-extra-properties-editor-button"
        icon={IconSet.OUTLINER4}
        onClick={layoutStore.toggleFileExtraPropertiesEditor}
        text="File extra properties"
        tooltip="Add or remove extra properties from selected images"
        {...{ [INTERACTION_PATH_ATTRIBUTE_NAME]: 'floating-panel/file-tags-editor-button' }}
      />
    </div>
  );
});

export const FileExifEditorButton = observer(() => {
  const { layoutStore } = useStore();
  return (
    <div {...{ [INTERACTION_PATH_ATTRIBUTE_NAME]: 'floating-panel/file-tags-editor-button' }}>
      <ToolbarButton
        id="file-exif-editor-button"
        icon={IconSet.META_INFO_2}
        onClick={layoutStore.toggleFileExifEditor}
        text="File info"
        tooltip="View or edit the info from the selected image"
        {...{ [INTERACTION_PATH_ATTRIBUTE_NAME]: 'floating-panel/file-tags-editor-button' }}
      />
    </div>
  );
});

export const InspectorButton = observer(() => {
  const { layoutStore } = useStore();
  return (
    <ToolbarButton
      icon={IconSet.INFO}
      onClick={layoutStore.toggleInspector}
      checked={layoutStore.isPanelOpen('inspector')}
      text="Toggle the inspector panel"
      tooltip="Toggle the inspector panel"
    />
  );
});

/**
 * Presence toggle for a registry panel. Layout presence is the only source of
 * truth, so the button stays valid after the panel is moved, tabbed or floated.
 */
export const OutlinerPanelButton = observer(({ panelId }: { panelId: PanelId }) => {
  const { layoutStore } = useStore();
  const { title, icon } = PANEL_METADATA[panelId];
  return (
    <ToolbarButton
      id={`${panelId}-toggle`}
      icon={IconSet[icon]}
      onClick={() => layoutStore.togglePanel(panelId)}
      checked={layoutStore.isPanelOpen(panelId)}
      text={`Toggle ${title}`}
      tooltip={`Toggle the ${title} panel`}
    />
  );
});
