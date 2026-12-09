import { reaction, runInAction, type IReactionDisposer } from 'mobx';

import type LayoutStore from './LayoutStore';
import type UiStore from './UiStore';

/**
 * Runtime bridge between the legacy `UiStore` visibility flags and the dock
 * layout presence (Task 1.5). The layout is the single source of truth for
 * which panels are mounted; these adapters keep the older toolbar buttons,
 * hotkeys and preview-only fields consistent with it without adding a second
 * storage key.
 *
 * The bridge is bidirectional but guarded: a change coming from one side is
 * applied to the other inside `runInAction`, and reactions triggered by that
 * write are ignored while the guard is set. This keeps tab-close (layout ->
 * flags) and toolbar/hotkey toggles (flags -> layout) in sync without loops.
 */
interface LayoutUiAdapterStores {
  layoutStore: LayoutStore;
  uiStore: UiStore;
}

export function attachLayoutUiAdapters({
  layoutStore,
  uiStore,
}: LayoutUiAdapterStores): () => void {
  let syncing = false;

  const sync = (fn: () => void) => {
    if (syncing) {
      return;
    }
    syncing = true;
    try {
      runInAction(fn);
    } finally {
      syncing = false;
    }
  };

  const disposers: IReactionDisposer[] = [];

  // Layout -> legacy flags. Attached first (and eagerly) so a recovered layout
  // wins over stale UiStore preferences, matching the defaults-only decision.
  disposers.push(
    reaction(
      () => ({
        outliner: layoutStore.isOutlinerOpen(),
        inspector: layoutStore.isPanelOpen('inspector'),
        tags: layoutStore.isPanelOpen('file-tags-editor'),
        extraProperties: layoutStore.isPanelOpen('file-extra-properties-editor'),
        fileInfo: layoutStore.isPanelOpen('file-info'),
      }),
      ({ outliner, inspector, tags, extraProperties, fileInfo }) => {
        sync(() => {
          uiStore.isOutlinerOpen = outliner;
          // The inspector panel is shared by overview and slide mode; only the
          // active mode flag mirrors it so switching modes keeps its own state.
          if (uiStore.isSlideMode) {
            uiStore.isSlideInspectorOpen = inspector;
          } else {
            uiStore.isOverviewInspectorOpen = inspector;
          }
          uiStore.isFileTagsEditorOpen = tags;
          uiStore.isFileExtraPropertiesEditorOpen = extraProperties;
          uiStore.isFileExifEditorOpen = fileInfo;
        });
      },
      { fireImmediately: true },
    ),
  );

  // Legacy flags -> layout. Toolbar buttons and global hotkeys still mutate
  // these fields, so mirror them back into presence.
  disposers.push(
    reaction(
      () => ({
        outliner: uiStore.isOutlinerOpen,
        isSlideMode: uiStore.isSlideMode,
        inspector: uiStore.isSlideMode
          ? uiStore.isSlideInspectorOpen
          : uiStore.isOverviewInspectorOpen,
        tags: uiStore.isFileTagsEditorOpen,
        extraProperties: uiStore.isFileExtraPropertiesEditorOpen,
        fileInfo: uiStore.isFileExifEditorOpen,
      }),
      ({ outliner, inspector, tags, extraProperties, fileInfo }) => {
        sync(() => {
          layoutStore.setOutlinerOpen(outliner);
          layoutStore.setPanelOpen('inspector', inspector);
          layoutStore.setPanelOpen('file-tags-editor', tags);
          layoutStore.setPanelOpen('file-extra-properties-editor', extraProperties);
          layoutStore.setPanelOpen('file-info', fileInfo);
        });
      },
    ),
  );

  return () => {
    for (const dispose of disposers) {
      dispose();
    }
  };
}
