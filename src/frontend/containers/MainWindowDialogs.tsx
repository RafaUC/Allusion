import { observer } from 'mobx-react-lite';
import React from 'react';

import {
  ExtraPropertyOverwrite,
  ExtraPropertyRemoval,
  ExtraPropertyUnAssign,
  FileRemoval,
  LocationRemoval,
  MoveFilesToTrashBin,
  SavedSearchRemoval,
  SubLocationExclusion,
  TagRemoval,
} from '../components/RemovalAlert';
import { ManyOpenExternal } from '../components/WarningAlert';
import { useStore } from '../contexts/StoreContext';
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
 * Every dialog, editor and alert of the app, mounted once in the main window
 * document, outside the dock layout tree. Panels and toolbars only open these
 * through `UiStore` actions, so none of them are portalled into a floating
 * panel's child document.
 *
 * The sections below group dialogs by domain; add new dialogs to the matching
 * section (or a new section with its own store payload/actions in `UiStore`).
 */
const MainWindowDialogs = observer(() => {
  return (
    <>
      <SearchDialogs />
      <TagDialogs />
      <LocationDialogs />
      <ExtraPropertyDialogs />
      <FileDialogs />
    </>
  );
});

/** Advanced search and saved-search editors/removal. */
const SearchDialogs = observer(() => {
  const { uiStore } = useStore();
  return (
    <>
      <AdvancedSearchDialog />
      {uiStore.savedSearchToEdit && (
        <SearchItemDialog
          key={uiStore.savedSearchToEdit.id}
          searchItem={uiStore.savedSearchToEdit}
          onClose={uiStore.closeSavedSearchEditor}
        />
      )}
      {uiStore.savedSearchToDelete && (
        <SavedSearchRemoval
          object={uiStore.savedSearchToDelete}
          onClose={uiStore.closeSavedSearchRemoval}
        />
      )}
    </>
  );
});

/** Tag properties, merge, move, palette manager and deletion confirmation. */
const TagDialogs = observer(() => {
  const { uiStore } = useStore();
  return (
    <>
      <TagPropertiesEditor />
      {uiStore.tagToMerge && <TagMerge />}
      {uiStore.tagToMove && <TagsMoveTo />}
      <TagPaletteEditor />
      {uiStore.tagToDelete && (
        <TagRemoval object={uiStore.tagToDelete} onClose={uiStore.closeTagRemoval} />
      )}
    </>
  );
});

/** Location creation, properties, recovery, removal and sub-location exclusion. */
const LocationDialogs = observer(() => {
  const { uiStore } = useStore();
  return (
    <>
      <LocationRecoveryDialog />
      {uiStore.locationToCreate && (
        <LocationCreationDialog
          location={uiStore.locationToCreate}
          onClose={uiStore.closeLocationCreation}
        />
      )}
      {uiStore.locationToDelete && (
        <LocationRemoval object={uiStore.locationToDelete} onClose={uiStore.closeLocationRemoval} />
      )}
      {uiStore.subLocationToExclude && (
        <SubLocationExclusion
          object={uiStore.subLocationToExclude}
          onClose={uiStore.closeSubLocationExclusion}
        />
      )}
      {uiStore.locationToEdit && (
        <LocationPropertiesEditor
          locationToEdit={uiStore.locationToEdit}
          onClose={uiStore.closeLocationPropertiesEditor}
        />
      )}
    </>
  );
});

/** Extra-property removal, unassign and overwrite confirmations. */
const ExtraPropertyDialogs = observer(() => {
  const { uiStore } = useStore();
  return (
    <>
      {uiStore.extraPropertyToDelete && (
        <ExtraPropertyRemoval
          object={uiStore.extraPropertyToDelete}
          onClose={uiStore.closeExtraPropertyRemoval}
        />
      )}
      {uiStore.extraPropertyToUnassign && (
        <ExtraPropertyUnAssign
          object={uiStore.extraPropertyToUnassign}
          onClose={uiStore.closeExtraPropertyUnassign}
        />
      )}
      {uiStore.extraPropertyToOverwrite && (
        <ExtraPropertyOverwrite
          object={uiStore.extraPropertyToOverwrite}
          onClose={uiStore.closeExtraPropertyOverwrite}
        />
      )}
    </>
  );
});

/** File removal, move-to-trash and external-open warnings. */
const FileDialogs = observer(() => {
  return (
    <>
      <FileRemoval />
      <MoveFilesToTrashBin />
      <ManyOpenExternal />
    </>
  );
});

MainWindowDialogs.displayName = 'MainWindowDialogs';

export default MainWindowDialogs;
