import { observer } from 'mobx-react-lite';
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { MarkdownDetailDialog } from '../components/MarkdownDetailDialog';
import {
  ExtraPropertyOverwrite,
  ExtraPropertyRemoval,
  ExtraPropertyUnAssign,
  FileRemoval,
  GroupFileRemoval,
  LocationRemoval,
  MoveFilesToTrashBin,
  SavedSearchRemoval,
  SubLocationExclusion,
  TagRemoval,
} from '../components/RemovalAlert';
import { ManyOpenExternal } from '../components/WarningAlert';
import { useStore } from '../contexts/StoreContext';
import type UiStore from '../stores/UiStore';
import { getDialogWindowManager } from '../windows/DialogWindowManager';
import { DialogWindowHost, type HostedDialog } from '../windows/DialogWindowHost';
import AdvancedSearchDialog from './AdvancedSearch';
import SearchItemDialog from './AdvancedSearch/SearchItemDialog';
import LocationCreationDialog from './Panels/LocationsPanel/LocationCreationDialog';
import { LocationPropertiesEditor } from './Panels/LocationsPanel/LocationPropertiesEditor';
import LocationRecoveryDialog from './Panels/LocationsPanel/LocationRecoveryDialog';
import { TagMerge } from './Panels/TagsPanel/TagMerge';
import TagPaletteEditor from './Panels/TagsPanel/TagPaletteEditor';
import { TagPropertiesEditor } from './Panels/TagsPanel/TagPropertiesEditor';
import { TagsMoveTo } from './Panels/TagsPanel/TagsMoveTo';

/**
 * Every dialog, editor and alert of the app, hosted in the main window's
 * borderless dialog child window regardless of which panel opened it.
 *
 * The components stay declared in the main React tree: they are portalled into
 * the dialog document, so they keep sharing the stores and context while the
 * window sits above every float. Panels and toolbars only open them through
 * `UiStore` actions. The window stays alive, so later dialogs reuse it instead
 * of building another one.
 */
const MainWindowDialogs = observer(() => {
  const { uiStore } = useStore();
  const descriptors = buildDialogDescriptors(uiStore);
  const manager = getDialogWindowManager();
  const descriptorKey = descriptors.map((descriptor) => descriptor.key).join('\u0001');
  const descriptorsRef = useRef(descriptors);
  descriptorsRef.current = descriptors;
  useEffect(() => {
    manager.sync(descriptorsRef.current);
  }, [manager, descriptorKey]);

  const handle = manager.dialogHandle;
  if (handle === null || descriptors.length === 0) {
    return null;
  }
  return createPortal(<DialogWindowHost descriptors={descriptors} handle={handle} />, handle.root);
});

/** Enumerates the dialogs that should currently have a window open. */
function buildDialogDescriptors(uiStore: UiStore): HostedDialog[] {
  const dialogs: HostedDialog[] = [];

  // Search
  if (uiStore.isAdvancedSearchOpen) {
    dialogs.push({
      key: 'advanced-search',
      onClose: uiStore.closeAdvancedSearch,
      element: <AdvancedSearchDialog />,
    });
  }
  if (uiStore.savedSearchToEdit) {
    dialogs.push({
      key: 'saved-search-editor',
      onClose: uiStore.closeSavedSearchEditor,
      element: (
        <SearchItemDialog
          key={uiStore.savedSearchToEdit.id}
          searchItem={uiStore.savedSearchToEdit}
          onClose={uiStore.closeSavedSearchEditor}
        />
      ),
    });
  }
  if (uiStore.savedSearchToDelete) {
    dialogs.push({
      key: 'saved-search-removal',
      onClose: uiStore.closeSavedSearchRemoval,
      element: (
        <SavedSearchRemoval
          object={uiStore.savedSearchToDelete}
          onClose={uiStore.closeSavedSearchRemoval}
        />
      ),
    });
  }

  // Tags
  if (uiStore.tagToEdit) {
    dialogs.push({
      key: 'tag-properties-editor',
      onClose: uiStore.closeTagPropertiesEditor,
      element: <TagPropertiesEditor />,
    });
  }
  if (uiStore.tagToMerge) {
    dialogs.push({
      key: 'tag-merge',
      onClose: uiStore.closeTagMergePanel,
      element: <TagMerge />,
    });
  }
  if (uiStore.tagToMove) {
    dialogs.push({
      key: 'tags-move-to',
      onClose: uiStore.closeTagMovePanel,
      element: <TagsMoveTo />,
    });
  }
  if (uiStore.isTagPaletteEditorOpen) {
    dialogs.push({
      key: 'tag-palette-editor',
      onClose: uiStore.closeTagPaletteEditor,
      element: <TagPaletteEditor />,
    });
  }
  if (uiStore.tagToDelete) {
    dialogs.push({
      key: 'tag-removal',
      onClose: uiStore.closeTagRemoval,
      element: <TagRemoval object={uiStore.tagToDelete} onClose={uiStore.closeTagRemoval} />,
    });
  }

  // Locations
  if (uiStore.isLocationRecoveryOpen !== null) {
    dialogs.push({
      key: 'location-recovery',
      onClose: uiStore.closeLocationRecovery,
      element: <LocationRecoveryDialog />,
    });
  }
  if (uiStore.locationToCreate) {
    dialogs.push({
      key: 'location-creation',
      onClose: uiStore.closeLocationCreation,
      element: (
        <LocationCreationDialog
          location={uiStore.locationToCreate}
          onClose={uiStore.closeLocationCreation}
        />
      ),
    });
  }
  if (uiStore.locationToDelete) {
    dialogs.push({
      key: 'location-removal',
      onClose: uiStore.closeLocationRemoval,
      element: (
        <LocationRemoval object={uiStore.locationToDelete} onClose={uiStore.closeLocationRemoval} />
      ),
    });
  }
  if (uiStore.subLocationToExclude) {
    dialogs.push({
      key: 'sub-location-exclusion',
      onClose: uiStore.closeSubLocationExclusion,
      element: (
        <SubLocationExclusion
          object={uiStore.subLocationToExclude}
          onClose={uiStore.closeSubLocationExclusion}
        />
      ),
    });
  }
  if (uiStore.locationToEdit) {
    dialogs.push({
      key: 'location-properties-editor',
      onClose: uiStore.closeLocationPropertiesEditor,
      element: (
        <LocationPropertiesEditor
          locationToEdit={uiStore.locationToEdit}
          onClose={uiStore.closeLocationPropertiesEditor}
        />
      ),
    });
  }

  // Extra properties
  if (uiStore.extraPropertyToDelete) {
    dialogs.push({
      key: 'extra-property-removal',
      onClose: uiStore.closeExtraPropertyRemoval,
      element: (
        <ExtraPropertyRemoval
          object={uiStore.extraPropertyToDelete}
          onClose={uiStore.closeExtraPropertyRemoval}
        />
      ),
    });
  }
  if (uiStore.extraPropertyToUnassign) {
    dialogs.push({
      key: 'extra-property-unassign',
      onClose: uiStore.closeExtraPropertyUnassign,
      element: (
        <ExtraPropertyUnAssign
          object={uiStore.extraPropertyToUnassign}
          onClose={uiStore.closeExtraPropertyUnassign}
        />
      ),
    });
  }
  if (uiStore.extraPropertyToOverwrite) {
    dialogs.push({
      key: 'extra-property-overwrite',
      onClose: uiStore.closeExtraPropertyOverwrite,
      element: (
        <ExtraPropertyOverwrite
          object={uiStore.extraPropertyToOverwrite}
          onClose={uiStore.closeExtraPropertyOverwrite}
        />
      ),
    });
  }

  // Groups
  if (uiStore.groupFilesToRemove) {
    dialogs.push({
      key: 'group-file-removal',
      onClose: uiStore.closeGroupFileRemoval,
      element: (
        <GroupFileRemoval
          object={uiStore.groupFilesToRemove}
          onClose={uiStore.closeGroupFileRemoval}
        />
      ),
    });
  }

  // Files
  if (uiStore.isToolbarFileRemoverOpen) {
    dialogs.push({
      key: 'file-removal',
      onClose: uiStore.closeToolbarFileRemover,
      element: <FileRemoval />,
    });
  }
  if (uiStore.isMoveFilesToTrashOpen) {
    dialogs.push({
      key: 'move-files-to-trash',
      onClose: uiStore.closeMoveFilesToTrash,
      element: <MoveFilesToTrashBin />,
    });
  }
  if (uiStore.isManyExternalFilesOpen) {
    dialogs.push({
      key: 'many-open-external',
      onClose: uiStore.closeManyExternalFiles,
      element: <ManyOpenExternal />,
    });
  }

  // Promoted markdown detail (tooltip "Open full view")
  if (uiStore.markdownDetail) {
    dialogs.push({
      key: 'markdown-detail',
      onClose: uiStore.closeMarkdownDetail,
      element: <MarkdownDetailDialog />,
    });
  }

  // Newest dialog last (store order of open actions): when dialogs are nested,
  // the last one is the top dialog to measure and close.
  const openOrder = new Map(Array.from(uiStore.openDialogs).map((key, index) => [key, index]));
  dialogs.sort((a, b) => (openOrder.get(a.key) ?? 0) - (openOrder.get(b.key) ?? 0));
  return dialogs;
}

MainWindowDialogs.displayName = 'MainWindowDialogs';

export default MainWindowDialogs;
