import { observer } from 'mobx-react-lite';
import React from 'react';

import { IconSet } from 'widgets';
import { ToolbarButton } from 'widgets/toolbar';
import { useDialogOwner } from '../../contexts/DialogOwnerContext';
import { useStore } from '../../contexts/StoreContext';
import { PanelToggleButton } from './ToolbarButtons';
import { PANEL_TOGGLE_TOOLBAR_ITEMS, type PanelToggleToolbarItemId } from './toolbarLayout';

/** Panels that stay reachable from the compact slide-mode toolbar. */
const SLIDE_MODE_PANEL_ITEMS: readonly PanelToggleToolbarItemId[] = [
  'panel-locations',
  'panel-tags',
  'panel-saved-searches',
  'panel-file-tags',
  'panel-extra-properties',
  'panel-file-info',
  'panel-inspector',
];

export const FileSelectionCommand = observer(() => {
  const { uiStore, fileStore } = useStore();
  const fileLoadedCount = fileStore.numLoadedFiles;
  const fileCount = fileStore.showsMissingContent ? fileLoadedCount : fileStore.numFilteredFiles;
  const allFilesSelected = uiStore.isAllFilesSelected;
  const selectionCount = allFilesSelected ? fileCount : uiStore.fileSelection.size;

  // If everything is selected, deselect all. Else, select all
  const handleToggleSelect = () => {
    allFilesSelected ? uiStore.clearFileSelection() : uiStore.selectAllFiles();
  };

  return (
    <ToolbarButton
      isCollapsible={false}
      icon={allFilesSelected ? IconSet.SELECT_ALL_CHECKED : IconSet.SELECT_ALL}
      onClick={handleToggleSelect}
      pressed={allFilesSelected}
      text={fileCount == 0 ? '0' : selectionCount + ' / ' + fileCount}
      tooltip={`Selects or deselects all images, (${fileLoadedCount} loaded files)`}
      disabled={fileCount === 0}
    />
  );
});

export const RemoveFilesPopover = observer(() => {
  const { uiStore, fileStore } = useStore();
  const ownerToken = useDialogOwner();
  if (!fileStore.showsMissingContent) {
    return null;
  }
  return (
    <ToolbarButton
      icon={IconSet.DELETE}
      disabled={uiStore.fileSelection.size === 0}
      onClick={() => uiStore.openToolbarFileRemover(ownerToken)}
      text="Delete"
      tooltip="Delete selected missing images from library"
    />
  );
});

export const SlideModeCommand = observer(() => {
  const { uiStore, layoutStore } = useStore();
  return (
    <>
      <ToolbarButton
        isCollapsible={false}
        icon={IconSet.ARROW_LEFT}
        onClick={uiStore.disableSlideMode}
        text="Back"
        tooltip="Back to content panel"
      />

      <div className="spacer" />

      {SLIDE_MODE_PANEL_ITEMS.map((itemId) =>
        layoutStore.isToolbarItemVisible(itemId) ? (
          <PanelToggleButton key={itemId} panelId={PANEL_TOGGLE_TOOLBAR_ITEMS[itemId]} />
        ) : null,
      )}
    </>
  );
});
