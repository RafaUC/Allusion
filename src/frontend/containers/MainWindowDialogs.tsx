import { observer } from 'mobx-react-lite';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ContextMenuLayer } from 'widgets/menus';

import { type DialogKey } from 'common/dialogWindow';
import { MarkdownDetailDialog } from '../components/MarkdownDetailDialog';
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
import { DialogOwnerContext } from '../contexts/DialogOwnerContext';
import { PanelDocumentContext } from '../contexts/PanelDocumentContext';
import { useStore } from '../contexts/StoreContext';
import type UiStore from '../stores/UiStore';
import { getDialogWindowManager } from '../windows/DialogWindowManager';
import type { DialogWindowDescriptor, DialogWindowHandle } from '../windows/DialogWindowManager';
import { RendererMessenger } from '../../ipc/renderer';
import type { DialogWindowOwnerLayoutMessage } from '../../ipc/messages';
import Overlay from '../Overlay';
import AdvancedSearchDialog from './AdvancedSearch';
import SearchItemDialog from './AdvancedSearch/SearchItemDialog';
import LocationCreationDialog from './Panels/LocationsPanel/LocationCreationDialog';
import { LocationPropertiesEditor } from './Panels/LocationsPanel/LocationPropertiesEditor';
import LocationRecoveryDialog from './Panels/LocationsPanel/LocationRecoveryDialog';
import { TagMerge } from './Panels/TagsPanel/TagMerge';
import TagPaletteEditor from './Panels/TagsPanel/TagPaletteEditor';
import { TagPropertiesEditor } from './Panels/TagsPanel/TagPropertiesEditor';
import { TagsMoveTo } from './Panels/TagsPanel/TagsMoveTo';

interface HostedDialog extends DialogWindowDescriptor {
  element: React.ReactElement;
}

/**
 * Every dialog, editor and alert of the app, hosted in the borderless child
 * window of the owner that opened it (the main window or a float).
 *
 * The components stay declared in the main React tree: they are portalled into
 * their owner's dialog document, so they keep sharing the stores and context
 * while the window sits above every float. Panels and toolbars only open them
 * through `UiStore` actions, passing their owner token. Each owner keeps one
 * window alive, so later dialogs reuse it instead of building another one.
 */
const MainWindowDialogs = observer(() => {
  const { uiStore, layoutStore } = useStore();
  const descriptors = buildDialogDescriptors(uiStore);
  const manager = getDialogWindowManager(layoutStore);
  const descriptorKey = descriptors
    .map((descriptor) => `${descriptor.key}\u0000${descriptor.ownerToken}`)
    .join('\u0001');
  const descriptorsRef = useRef(descriptors);
  descriptorsRef.current = descriptors;
  useEffect(() => {
    manager.sync(descriptorsRef.current);
  }, [manager, descriptorKey]);

  return (
    <>
      {manager.dialogHandles.map((handle) => {
        const owned = descriptors.filter(
          (descriptor) => descriptor.ownerToken === handle.ownerToken,
        );
        if (owned.length === 0) {
          return null;
        }
        return createPortal(
          <DialogWindowHost descriptors={owned} handle={handle} />,
          handle.root,
          handle.ownerToken,
        );
      })}
    </>
  );
});

/** Enumerates the dialogs that should currently have a window open. */
function buildDialogDescriptors(uiStore: UiStore): HostedDialog[] {
  const dialogs: HostedDialog[] = [];
  const owner = (key: DialogKey) => uiStore.dialogOwner(key);

  // Search
  if (uiStore.isAdvancedSearchOpen) {
    dialogs.push({
      key: 'advanced-search',
      ownerToken: owner('advanced-search'),
      onClose: uiStore.closeAdvancedSearch,
      element: <AdvancedSearchDialog />,
    });
  }
  if (uiStore.savedSearchToEdit) {
    dialogs.push({
      key: 'saved-search-editor',
      ownerToken: owner('saved-search-editor'),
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
      ownerToken: owner('saved-search-removal'),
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
      ownerToken: owner('tag-properties-editor'),
      onClose: uiStore.closeTagPropertiesEditor,
      element: <TagPropertiesEditor />,
    });
  }
  if (uiStore.tagToMerge) {
    dialogs.push({
      key: 'tag-merge',
      ownerToken: owner('tag-merge'),
      onClose: uiStore.closeTagMergePanel,
      element: <TagMerge />,
    });
  }
  if (uiStore.tagToMove) {
    dialogs.push({
      key: 'tags-move-to',
      ownerToken: owner('tags-move-to'),
      onClose: uiStore.closeTagMovePanel,
      element: <TagsMoveTo />,
    });
  }
  if (uiStore.isTagPaletteEditorOpen) {
    dialogs.push({
      key: 'tag-palette-editor',
      ownerToken: owner('tag-palette-editor'),
      onClose: uiStore.closeTagPaletteEditor,
      element: <TagPaletteEditor />,
    });
  }
  if (uiStore.tagToDelete) {
    dialogs.push({
      key: 'tag-removal',
      ownerToken: owner('tag-removal'),
      onClose: uiStore.closeTagRemoval,
      element: <TagRemoval object={uiStore.tagToDelete} onClose={uiStore.closeTagRemoval} />,
    });
  }

  // Locations
  if (uiStore.isLocationRecoveryOpen !== null) {
    dialogs.push({
      key: 'location-recovery',
      ownerToken: owner('location-recovery'),
      onClose: uiStore.closeLocationRecovery,
      element: <LocationRecoveryDialog />,
    });
  }
  if (uiStore.locationToCreate) {
    dialogs.push({
      key: 'location-creation',
      ownerToken: owner('location-creation'),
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
      ownerToken: owner('location-removal'),
      onClose: uiStore.closeLocationRemoval,
      element: (
        <LocationRemoval object={uiStore.locationToDelete} onClose={uiStore.closeLocationRemoval} />
      ),
    });
  }
  if (uiStore.subLocationToExclude) {
    dialogs.push({
      key: 'sub-location-exclusion',
      ownerToken: owner('sub-location-exclusion'),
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
      ownerToken: owner('location-properties-editor'),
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
      ownerToken: owner('extra-property-removal'),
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
      ownerToken: owner('extra-property-unassign'),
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
      ownerToken: owner('extra-property-overwrite'),
      onClose: uiStore.closeExtraPropertyOverwrite,
      element: (
        <ExtraPropertyOverwrite
          object={uiStore.extraPropertyToOverwrite}
          onClose={uiStore.closeExtraPropertyOverwrite}
        />
      ),
    });
  }

  // Files
  if (uiStore.isToolbarFileRemoverOpen) {
    dialogs.push({
      key: 'file-removal',
      ownerToken: owner('file-removal'),
      onClose: uiStore.closeToolbarFileRemover,
      element: <FileRemoval />,
    });
  }
  if (uiStore.isMoveFilesToTrashOpen) {
    dialogs.push({
      key: 'move-files-to-trash',
      ownerToken: owner('move-files-to-trash'),
      onClose: uiStore.closeMoveFilesToTrash,
      element: <MoveFilesToTrashBin />,
    });
  }
  if (uiStore.isManyExternalFilesOpen) {
    dialogs.push({
      key: 'many-open-external',
      ownerToken: owner('many-open-external'),
      onClose: uiStore.closeManyExternalFiles,
      element: <ManyOpenExternal />,
    });
  }

  // Promoted markdown detail (tooltip "Open full view")
  if (uiStore.markdownDetail) {
    dialogs.push({
      key: 'markdown-detail',
      ownerToken: owner('markdown-detail'),
      onClose: uiStore.closeMarkdownDetail,
      element: <MarkdownDetailDialog />,
    });
  }

  // Newest dialog last (store order of open actions): when an owner hosts
  // nested dialogs, the last one is the top dialog to measure and close.
  const openOrder = new Map(
    Array.from(uiStore.dialogOwners.keys()).map((key, index) => [key, index]),
  );
  dialogs.sort((a, b) => (openOrder.get(a.key) ?? 0) - (openOrder.get(b.key) ?? 0));
  return dialogs;
}

interface DialogWindowHostProps {
  descriptors: HostedDialog[];
  handle: DialogWindowHandle;
}

/**
 * Mounts an owner's dialogs into its window document, sizes the window to the
 * measured native dialog and renders the tooltip overlay in the same document.
 *
 * Deliberately not an observer: everything it shows comes from its props and
 * the window handle, so the parent observer already drives its updates.
 */
const DialogWindowHost = ({ descriptors, handle }: DialogWindowHostProps) => {
  const [layout, setLayout] = useState<DialogWindowOwnerLayoutMessage>();
  // A dialog window's native <dialog> lives in the top layer, so body-level
  // overlays paint behind it. Portal the tooltip/context-menu/toast roots into
  // the topmost open dialog element instead; the observer keeps tracking dialog
  // open/close and nested dialog stacking.
  const [dialogSurface, setDialogSurface] = useState<HTMLElement | null>(null);
  // Dialogs are modal, so one is open at a time; if a second one appears it is
  // mounted after the first and the window is sized to it.
  const topDescriptor = descriptors[descriptors.length - 1];
  const onCloseRef = useRef(topDescriptor.onClose);
  onCloseRef.current = topDescriptor.onClose;
  const signature = descriptors.map((descriptor) => descriptor.key).join('|');

  useEffect(() => {
    let cancelled = false;
    RendererMessenger.getDialogWindowOwnerLayout({ ownerToken: handle.ownerToken })
      .then((ownerLayout) => {
        if (!cancelled) {
          setLayout(ownerLayout);
        }
      })
      .catch((error) => {
        console.warn('[DialogWindowHost] Could not resolve the owner layout', error);
        if (!cancelled) {
          // Never leave the dialog mounted in a hidden window: fall back to the
          // main window size so the app stays usable.
          setLayout({
            ownerBounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
            workArea: {
              x: 0,
              y: 0,
              width: window.screen.availWidth,
              height: window.screen.availHeight,
            },
            zoom: 1,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handle.ownerToken]);

  useEffect(() => {
    const root = handle.root;
    const findSurface = (): HTMLElement | null => {
      const dialogs = root.querySelectorAll('dialog[open]');
      if (dialogs.length === 0) {
        return null;
      }
      return dialogs[dialogs.length - 1] as HTMLElement;
    };
    const update = () => {
      const next = findSurface();
      setDialogSurface((previous) => (previous === next ? previous : next));
    };
    update();
    const ownerWindow = handle.document.defaultView ?? window;
    const observer = new ownerWindow.MutationObserver(update);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => observer.disconnect();
  }, [handle.root, handle.document]);

  // Bound the dialog before the first measurement so the window never has to
  // shrink from the initial popup size. CSS variables keep viewport units out
  // of the dialog content, which would otherwise feed the window size back into
  // its own layout.
  useLayoutEffect(() => {
    if (layout === undefined) {
      return;
    }
    const zoom = layout.zoom || 1;
    const margin = 16;
    const maxWidth =
      Math.max(1, Math.min(layout.ownerBounds.width, layout.workArea.width) - margin * 2) / zoom;
    const maxHeight =
      Math.max(1, Math.min(layout.ownerBounds.height, layout.workArea.height) - margin * 2) / zoom;
    handle.root.style.setProperty('--dialog-max-width', `${maxWidth}px`);
    handle.root.style.setProperty('--dialog-max-height', `${maxHeight}px`);
  }, [layout, handle.root]);

  useEffect(() => {
    if (layout === undefined) {
      return;
    }
    const root = handle.root;
    let ready = false;
    let lastWidth = 0;
    let lastHeight = 0;
    let animationFrame = 0;

    const measure = () => {
      const dialogs = root.querySelectorAll('dialog[open]');
      if (dialogs.length === 0) {
        return;
      }
      const dialog = dialogs[dialogs.length - 1];
      const rect = dialog.getBoundingClientRect();
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      if (width <= 0 || height <= 0) {
        return;
      }
      const message = {
        ownerToken: handle.ownerToken,
        width,
        height,
      };
      if (!ready) {
        ready = true;
        lastWidth = width;
        lastHeight = height;
        RendererMessenger.dialogWindowReady(message);
      } else if (width !== lastWidth || height !== lastHeight) {
        lastWidth = width;
        lastHeight = height;
        RendererMessenger.dialogWindowResize(message);
      }
    };

    const scheduleMeasure = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(root);
    for (const dialog of Array.from(root.querySelectorAll('dialog'))) {
      observer.observe(dialog);
    }
    // Resize notifications for an element in another document are not reliably
    // delivered by this window's observer, so poll the measured box as well.
    // `measure` only sends when the box actually changed.
    const poll = window.setInterval(measure, 250);
    // The native dialog opens in its own effect; measure after that commit.
    animationFrame = requestAnimationFrame(() => {
      animationFrame = requestAnimationFrame(measure);
    });

    return () => {
      observer.disconnect();
      window.clearInterval(poll);
      cancelAnimationFrame(animationFrame);
    };
  }, [layout, handle, signature]);

  // Escape closes the dialog through the native `cancel` path, so each dialog
  // keeps its own cancel logic (discarding a new location, for example). Alerts
  // prevent that event to force an explicit choice, so they are closed here
  // instead: for them the Cancel button and the store close are the same action.
  useEffect(() => {
    const root = handle.root;
    const handleCancel = (event: Event) => {
      // The dialog lives in the child document's realm, so `instanceof` is not
      // reliable across documents.
      const target = event.target as { tagName?: string } | null;
      if (target?.tagName !== 'DIALOG') {
        return;
      }
      // The component's own cancel listener runs during this dispatch.
      window.setTimeout(() => {
        if (event.defaultPrevented) {
          onCloseRef.current();
        }
      }, 0);
    };
    root.addEventListener('cancel', handleCancel, true);
    return () => root.removeEventListener('cancel', handleCancel, true);
  }, [handle.root]);

  return (
    <PanelDocumentContext.Provider value={handle.document}>
      <DialogOwnerContext.Provider value={handle.ownerToken}>
        <ContextMenuLayer portalContainer={dialogSurface}>
          {descriptors.map((descriptor) => (
            <div className="dock-dialog-host" key={descriptor.key}>
              {descriptor.element}
            </div>
          ))}
        </ContextMenuLayer>
        <Overlay document={handle.document} container={dialogSurface} />
      </DialogOwnerContext.Provider>
    </PanelDocumentContext.Provider>
  );
};

MainWindowDialogs.displayName = 'MainWindowDialogs';

export default MainWindowDialogs;
