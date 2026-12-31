import { clipboard, nativeImage, shell } from 'electron';
import fse from 'fs-extra';
import { action, computed, makeObservable, observable, reaction } from 'mobx';

import { maxNumberOfExternalFilesBeforeWarning } from 'common/config';
import { clamp } from 'common/core';
import { type DialogKey } from 'common/dialogWindow';
import { encodeFilePath, isNativeImageCompatible } from 'common/fs';
import { generateId, ID } from '../../api/id';
import { SearchCriteria } from '../../api/search-criteria';
import { RendererMessenger } from '../../ipc/renderer';
import { ClientFile } from '../entities/File';
import {
  ClientExtraPropertySearchCriteria,
  ClientFileSearchCriteria,
  ClientTagSearchCriteria,
} from '../entities/SearchCriteria';
import { ClientTag } from '../entities/Tag';
import { ClientLocation, ClientSubLocation } from '../entities/Location';
import { ClientExtraProperty } from '../entities/ExtraProperty';
import { ExtraPropertyValue } from '../../api/extraProperty';
import { comboMatches, getKeyCombo, parseKeyCombo } from '../hotkeyParser';
import RootStore from './RootStore';
import { IExpansionState } from '../containers/types';
import { ROOT_TAG_ID } from 'src/api/tag';
import { AppToaster } from '../components/Toaster';
import {
  ClientSearchGroup,
  ClientFileSearchItem,
  isClientSearchGroup,
} from '../entities/SearchItem';
import { SearchGroupDTO } from 'src/api/file-search';
import { Cursor, SearchConjunction } from 'src/api/data-storage-search';
import { FileDTO } from 'src/api/file';
import { findElementInActiveDocuments } from '../windows/documentBridge';

export const enum ViewMethod {
  List,
  Grid,
  MasonryVertical,
  MasonryHorizontal,
}
export const PREFERENCES_STORAGE_KEY = 'preferences';

const ThumbnailSizes = ['small', 'medium', 'large'] as const;
export type ThumbnailSize = (typeof ThumbnailSizes)[number] | number;

const ThumbnailShapes = ['square', 'letterbox'] as const;
type ThumbnailShape = (typeof ThumbnailShapes)[number];

const ThumbnailTagOverlayModes = ['all', 'selected', 'disabled'] as const;
type ThumbnailTagOverlayModeType = (typeof ThumbnailTagOverlayModes)[number];

const InheritedTagsVisibilityModes = ['all', 'visible-when-inherited', 'disabled'] as const;
export type InheritedTagsVisibilityModeType = (typeof InheritedTagsVisibilityModes)[number];

const UpscaleModes = ['smooth', 'pixelated'] as const;
export type UpscaleMode = (typeof UpscaleModes)[number];

const GalleryVideoPlaybackModes = ['auto', 'hover', 'disabled'] as const;
export type GalleryVideoPlaybackMode = (typeof GalleryVideoPlaybackModes)[number];

const Themes = ['light', 'dark'] as const;
export type Theme = (typeof Themes)[number];

const ScrollbarsStyles = ['classic', 'hover'] as const;
export type ScrollbarsStyle = (typeof ScrollbarsStyles)[number];

const GalleryScrollbarPositions = ['left', 'right'] as const;
export type GalleryScrollbarPosition = (typeof GalleryScrollbarPositions)[number];

export interface IHotkeyMap {
  // Panel actions
  toggleAllPanels: string;
  replaceQuery: string;

  // Inspector actions
  toggleInspector: string;
  toggleSettings: string;
  toggleHelpCenter: string;

  // Toolbar actions (these should only be active when the content area is focused)
  deleteSelection: string;
  selectAll: string;
  deselectAll: string;
  viewList: string;
  viewGrid: string;
  newRandomOrder: string;
  viewMasonryVertical: string;
  viewMasonryHorizontal: string;
  viewSlide: string;
  search: string;
  advancedSearch: string;
  refreshSearch: string;
  refreshLocationsAndDetectFileChanges: string;
  openFileTagsEditor: string;
  toggleExtraPropertiesEditor: string;
  toggleEditTagProperties: string;
  toggleLeftFileInfoViewer: string;
  toggleTagPalettesEditor: string;

  toggleIncludeSubtagsInTagSelectorSuggestionMatches: string;

  // Other
  openPreviewWindow: string;
  openExternal: string;
  toggleDevTools: string;
}

// https://blueprintjs.com/docs/#core/components/hotkeys.dialog
export const defaultHotkeyMap: IHotkeyMap = {
  toggleAllPanels: '1',
  toggleInspector: '2',
  openFileTagsEditor: '3',
  toggleEditTagProperties: '4',
  toggleExtraPropertiesEditor: '5',
  toggleLeftFileInfoViewer: '6',
  toggleTagPalettesEditor: '7',
  toggleIncludeSubtagsInTagSelectorSuggestionMatches: 'shift + 3',
  replaceQuery: 'q',
  toggleSettings: 's',
  toggleHelpCenter: 'h',
  deleteSelection: 'del',
  selectAll: 'mod + a',
  deselectAll: 'mod + d',
  viewSlide: 'enter', // TODO: backspace and escape are hardcoded hotkeys to exist slide mode
  viewList: 'alt + 1',
  viewGrid: 'alt + 2',
  newRandomOrder: 'shift + r',
  viewMasonryVertical: 'alt + 3',
  viewMasonryHorizontal: 'alt + 4',
  search: 'mod + f',
  advancedSearch: 'mod + shift + f',
  refreshSearch: 'r',
  refreshLocationsAndDetectFileChanges: 'l',
  openPreviewWindow: 'space',
  openExternal: 'mod + enter',
  toggleDevTools: 'f12',
};

/**
 * From: https://mobx.js.org/best/store.html
 * Things you will typically find in UI stores:
 * - Session information
 * - Information about how far your application has loaded
 * - Information that will not be stored in the backend
 * - Information that affects the UI globally:
 *  - Window dimensions
 *  - Accessibility information
 *  - Current language
 *  - Currently active theme
 * - User interface state as soon as it affects multiple, further unrelated components:
 *  - Current selection
 *  - Visibility of toolbars, etc.
 *  - State of a wizard
 *  - State of a global overlay
 */

/** These fields are stored and recovered when the application opens up */
type PersistentPreferenceFields =
  | 'zoomFactor'
  | 'markdownFieldZoomFactor'
  | 'markdownDialogZoomFactor'
  | 'markdownTooltipZoomFactor'
  | 'theme'
  | 'scrollbarsStyle'
  | 'galleryScrollbarPosition'
  | 'thumbnailDirectory'
  | 'taggingServiceURL'
  | 'taggingServiceParallelRequests'
  | 'taggingServiceExtraPropertyIds'
  | 'taggingServiceOverwriteExtraProperties'
  | 'importDirectory'
  | 'method'
  | 'thumbnailSize'
  | 'thumbnailRadius'
  | 'largeThumbFullResThreshold'
  | 'masonryItemPadding'
  | 'thumbnailShape'
  | 'upscaleMode'
  | 'galleryVideoPlaybackMode'
  | 'showTreeConnectorLines'
  | 'hotkeyMap'
  | 'thumbnailTagOverlayMode'
  | 'inheritedTagsVisibilityMode'
  | 'isThumbnailFilenameOverlayEnabled'
  | 'isThumbnailResolutionOverlayEnabled'
  | 'isThumbnailTagCountOverlayEnabled'
  | 'slideInspectorWidth'
  | 'overviewInspectorWidth'
  | 'recentlyUsedTagsMaxLength'
  | 'recentlyUsedTags'
  | 'isClearTagSelectorsOnSelectEnabled'
  | 'isIncludeSubtagsOnMatchEnabled'
  | 'autoDisableBulkTagNames'
  | 'bulkAutoRemoveStrings'
  // startup options
  | 'isRefreshLocationsStartupEnabled'
  | 'isRememberSearchEnabled'
  // the following are only restored when isRememberSearchEnabled is enabled
  | 'isSlideMode'
  | 'firstItem'
  | 'searchRootGroup';

class UiStore {
  static MIN_INSPECTOR_WIDTH = 288; // default of 18 rem
  static MAX_RECENTLY_USED_TAGS = 40;
  static MAX_TAGGING_SERVICE_PARALLEL_REQUESTS = 10;
  static MIN_THUMBNAIL_SIZE = 128;
  static MAX_THUMBNAIL_SIZE = 608;

  private readonly rootStore: RootStore;

  // Theme
  @observable theme: Theme = 'dark';
  @observable scrollbarsStyle: ScrollbarsStyle = 'hover';
  @observable galleryScrollbarPosition: GalleryScrollbarPosition = 'right';

  // UI
  @observable zoomFactor: number = 1;
  @observable markdownFieldZoomFactor: number = 1;
  @observable markdownDialogZoomFactor: number = 1;
  @observable markdownTooltipZoomFactor: number = 1;
  @observable isPreviewOpen: boolean = false;
  @observable method: ViewMethod = ViewMethod.Grid;
  @observable isSlideMode: boolean = false;
  @observable isFullScreen: boolean = false;
  @observable slideInspectorWidth: number = UiStore.MIN_INSPECTOR_WIDTH;
  @observable overviewInspectorWidth: number = UiStore.MIN_INSPECTOR_WIDTH;
  /** Whether to show the tags on images in the content view */
  @observable thumbnailTagOverlayMode: ThumbnailTagOverlayModeType = 'all';
  @observable inheritedTagsVisibilityMode: InheritedTagsVisibilityModeType =
    'visible-when-inherited';
  @observable isThumbnailFilenameOverlayEnabled: boolean = false;
  @observable isThumbnailResolutionOverlayEnabled: boolean = false;
  @observable isThumbnailTagCountOverlayEnabled: boolean = false;
  /** Refresh locations and detect file changes at startup  */
  @observable isRefreshLocationsStartupEnabled: boolean = false;
  /** Whether to restore the last search query on start-up */
  @observable isRememberSearchEnabled: boolean = true;
  /** Cursor that represents the first item in the viewport. Also acts as the current item shown in slide mode */
  @observable firstItem: Cursor | undefined;
  /** One-shot request for the active gallery view to scroll a file into the center. */
  @observable galleryScrollRequest: { fileId: ID; requestId: number } | undefined;
  private galleryScrollRequestId = 0;
  @observable thumbnailSize: ThumbnailSize | number = 'medium';
  @observable thumbnailRadius: number = 1;
  @observable largeThumbFullResThreshold: number = 3840;
  @observable masonryItemPadding: number = 8;
  @observable thumbnailShape: ThumbnailShape = 'square';
  @observable upscaleMode: UpscaleMode = 'smooth';
  @observable galleryVideoPlaybackMode: GalleryVideoPlaybackMode = 'hover';
  @observable showTreeConnectorLines: boolean = false;
  @observable isRefreshing: boolean = false;

  @observable focusTagEditor: boolean = false;

  // External write protocol
  /** False while an external process holds the write grant or the app is reconciling. */
  @observable isWritable: boolean = true;
  /** True while the workspace must not receive input during handover or reload. */
  @observable isWorkspaceInert: boolean = false;
  /** Optional lock-indicator text; empty string shows the default read-only message. */
  @observable protocolNotice: string = '';
  @observable isProtocolBannerVisible: boolean = false;

  // ---------------------------------------------------------------------------
  // Dialog / editor payloads
  // ---------------------------------------------------------------------------
  // Volatile open flags and "selected object to act on" payloads for every
  // dialog, editor and alert mounted by `MainWindowDialogs`. Panels only open
  // them through the actions below; the components themselves live in the
  // main window and never inside a panel subtree.

  // Settings / help / about / search
  @observable isSettingsOpen: boolean = false;
  @observable isHelpCenterOpen: boolean = false;
  @observable isAboutOpen: boolean = false;
  @observable isAdvancedSearchOpen: boolean = false;

  // File removal / external-open warnings
  /** Dialog for removing unlinked files from Allusion's database */
  @observable isToolbarFileRemoverOpen: boolean = false;
  /** Dialog for moving files to the system's trash bin, and removing from Allusion's database */
  @observable isMoveFilesToTrashOpen: boolean = false;
  /** Dialog to warn the user when he tries to open too many files externally */
  @observable isManyExternalFilesOpen: boolean = false;

  // Tags
  @observable tagToEdit: ClientTag | undefined = undefined;
  @observable tagToMerge: ClientTag | undefined = undefined;
  @observable tagToMove: ClientTag | undefined = undefined;
  @observable tagToDelete: ClientTag | undefined = undefined;
  @observable isTagPaletteEditorOpen: boolean = false;

  // Locations
  @observable isLocationRecoveryOpen: ID | null = null;
  @observable locationToCreate: ClientLocation | undefined = undefined;
  @observable locationToDelete: ClientLocation | undefined = undefined;
  @observable subLocationToExclude: ClientSubLocation | undefined = undefined;
  @observable locationToEdit: ClientLocation | ClientSubLocation | undefined = undefined;

  // Saved searches
  @observable savedSearchToEdit: ClientFileSearchItem | undefined = undefined;
  @observable savedSearchToDelete: ClientFileSearchItem | undefined = undefined;

  // Extra properties
  @observable extraPropertyToDelete: ClientExtraProperty | undefined = undefined;
  @observable extraPropertyToUnassign:
    | { files: ClientFile[]; extraProperty: ClientExtraProperty }
    | undefined = undefined;
  @observable extraPropertyToOverwrite:
    | { files: ClientFile[]; extraProperty: ClientExtraProperty; value: ExtraPropertyValue }
    | undefined = undefined;
  @observable groupFilesToRemove:
    | { files: ClientFile[]; group: ClientExtraProperty; isAllFilesSelected: boolean }
    | undefined = undefined;

  // Promoted markdown content (Tier 3 detail surface owned by the anchor window)
  @observable markdownDetail: { title: string; content: string } | undefined = undefined;

  //-------------------------------------------------------------------------------------
  //-------------------------------------------------------------------------------------

  // Usage preferences
  @observable isClearTagSelectorsOnSelectEnabled: boolean = false;
  @observable isIncludeSubtagsOnMatchEnabled: boolean = false;

  /** bulk tag names that will be automatically appear unchecked when pasting data into the filetags editor */
  readonly autoDisableBulkTagNames = observable<string>([
    'sample',
    '/^d+$/',
    '/:\\s*(\\[|\\{|false\\b|-?\\d+)|:$/i',
    '/https?:\\/\\/[^\\s]+|www\\.[^\\s]+/i',
    '/^[\\(\\)\\[\\]\\{\\}\\s]+$/',
  ]);
  /** strings that will be removed from any bulk tag name */
  readonly bulkAutoRemoveStrings = observable<string>(['"', '_']);

  //recently used tags feature
  @observable recentlyUsedTagsMaxLength: number = 10;
  readonly recentlyUsedTags = observable<ClientTag>([]);

  // Selections
  // Observable arrays recommended like this here https://github.com/mobxjs/mobx/issues/669#issuecomment-269119270.
  // However, sets are more suitable because they have quicker lookup performance.
  readonly fileSelection = observable(new Set<ClientFile>());
  @observable isAllFilesSelected = false;
  readonly tagSelection = observable(new Set<ClientTag>());

  @observable searchRootGroup: ClientSearchGroup = new ClientSearchGroup(
    generateId(),
    '',
    'and',
    [],
  ); // eslint-disable-line prettier/prettier

  //// tag clipboard feature ////
  // No need to be observable because it's only used internally
  private tagClipboard: ClientTag[][] = [];

  @observable thumbnailDirectory: string = '';
  @observable importDirectory: string = ''; // for browser extension. Must be a (sub-folder of a) Location

  @observable taggingServiceURL: string = '';
  @observable taggingServiceParallelRequests: number = 4;
  /** Extra property ids offered to the tagging service; persisted in localStorage with the UI preferences. */
  readonly taggingServiceExtraPropertyIds = observable<string>([]);
  /** When false, the tagging service only fills extra properties that are absent on a file. */
  @observable taggingServiceOverwriteExtraProperties: boolean = false;

  @observable readonly hotkeyMap: IHotkeyMap = observable(defaultHotkeyMap);

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this);
    this.initReactions();
  }

  /////////////////// UI Reactions /////////////////
  initReactions(): void {
    // Deselect isAllFilesSelected when file selection changes;
    reaction(
      () => ({
        listLength: this.rootStore.fileStore.fileList.length,
        selectionSize: this.fileSelection.size,
      }),
      (sizes) => {
        if (sizes.listLength !== sizes.selectionSize) {
          this.isAllFilesSelected = false;
        }
      },
    );
  }

  /////////////////// UI Actions ///////////////////
  @computed get isList(): boolean {
    return this.method === ViewMethod.List;
  }

  @computed get isGrid(): boolean {
    return this.method === ViewMethod.Grid;
  }

  @computed get isMasonryVertical(): boolean {
    return this.method === ViewMethod.MasonryVertical;
  }

  @computed get isMasonryHorizontal(): boolean {
    return this.method === ViewMethod.MasonryHorizontal;
  }

  @action.bound setThumbnailSize(
    value: ThumbnailSize | ((prev: ThumbnailSize) => ThumbnailSize),
  ): void {
    if (typeof value === 'string' && !ThumbnailSizes.includes(value)) {
      console.warn(value, '- Invalid thumbnailSize value, keeping previous value');
      return;
    }
    let nextValue: ThumbnailSize = typeof value === 'function' ? value(this.thumbnailSize) : value;
    if (typeof nextValue === 'number') {
      nextValue = clamp(nextValue, UiStore.MIN_THUMBNAIL_SIZE, UiStore.MAX_THUMBNAIL_SIZE);
    }
    this.thumbnailSize = nextValue;
    if (typeof nextValue === 'number') {
      const percentage = Math.round(
        ((nextValue - UiStore.MIN_THUMBNAIL_SIZE) /
          (UiStore.MAX_THUMBNAIL_SIZE - UiStore.MIN_THUMBNAIL_SIZE)) *
          100,
      );
      AppToaster.show(
        {
          message: `Thumbnail: ${percentage}%`,
          timeout: 600,
          compact: true,
        },
        'thumbnail-size',
      );
    }
  }

  @action.bound setThumbnailRadius(size: number): void {
    this.thumbnailRadius = clamp(size, 0, 50);
  }

  @action.bound setMasonryItemPadding(size: number): void {
    // constrain between 0 to 30
    this.masonryItemPadding = clamp(size, 0, 30);
  }

  @action.bound setThumbnailShape(shape: ThumbnailShape): void {
    if (!ThumbnailShapes.includes(shape)) {
      console.warn(shape, '- Invalid thumbnailShape value, keeping previous value');
      return;
    }
    this.thumbnailShape = shape;
  }

  @action.bound setUpscaleModeSmooth(): void {
    this.setUpscaleMode('smooth');
  }

  @action.bound setUpscaleModePixelated(): void {
    this.setUpscaleMode('pixelated');
  }

  @action.bound setUpscaleMode(mode: UpscaleMode): void {
    if (!UpscaleModes.includes(mode)) {
      console.warn(mode, '- Invalid upscaleMode value, keeping previous value');
      return;
    }
    this.upscaleMode = mode;
  }

  @action.bound setGalleryVideoPlaybackModeAuto(): void {
    this.setGalleryVideoPlaybackMode('auto');
  }

  @action.bound setGalleryVideoPlaybackModeHover(): void {
    this.setGalleryVideoPlaybackMode('hover');
  }

  @action.bound setGalleryVideoPlaybackModeDisabled(): void {
    this.setGalleryVideoPlaybackMode('disabled');
  }

  @action.bound setGalleryVideoPlaybackMode(mode: GalleryVideoPlaybackMode): void {
    if (!GalleryVideoPlaybackModes.includes(mode)) {
      console.warn(mode, '- Invalid galleryVideoPlaybackMode value, keeping previous value');
      return;
    }
    this.galleryVideoPlaybackMode = mode;
  }

  @action.bound toggleShowTreeConnectorLines(): void {
    this.showTreeConnectorLines = !this.showTreeConnectorLines;
  }

  @action private setIsRefreshing(val: boolean) {
    this.isRefreshing = val;
  }

  @action.bound async refresh(): Promise<void> {
    if (this.isRefreshing) {
      return;
    }
    this.setIsRefreshing(true);
    // await to make mobx reaction take effect.
    await new Promise((r) => setTimeout(r, 0));
    this.setIsRefreshing(false);
    await new Promise((r) => setTimeout(r, 0));
    this.rootStore.fileStore.refetch();
  }

  @action.bound async refreshLocations(): Promise<void> {
    await this.rootStore.locationStore.updateLocations();
  }

  @action.bound clearFirstItem(): void {
    this.firstItem = undefined;
  }

  @action.bound setFirstItem(
    item: number | ClientFile | FileDTO | undefined = 0,
    validate: boolean = true,
  ): void {
    if (item && (item instanceof ClientFile || typeof item === 'object')) {
      this.firstItem = this.rootStore.fileStore.toCursor(item);
      return;
    }
    if (!isFinite(item)) {
      return;
    }
    const maxIndex = validate
      ? Math.max(0, this.rootStore.fileStore.fileList.length - 1)
      : Infinity;
    const index = clamp(item, 0, maxIndex);
    const file = this.rootStore.fileStore.fileList[index];
    this.firstItem = file ? this.rootStore.fileStore.toCursor(file) : undefined;
  }

  @action.bound requestGalleryScrollToFile(fileId: ID): void {
    this.galleryScrollRequestId += 1;
    this.galleryScrollRequest = { fileId, requestId: this.galleryScrollRequestId };
  }

  @action.bound clearGalleryScrollRequest(requestId: number): void {
    if (this.galleryScrollRequest?.requestId === requestId) {
      this.galleryScrollRequest = undefined;
    }
  }

  @action setMethod(method: ViewMethod): void {
    this.method = method;
  }

  @action.bound setMethodList(): void {
    this.method = ViewMethod.List;
  }

  @action.bound setMethodGrid(): void {
    this.method = ViewMethod.Grid;
  }

  @action.bound newRandomOrder(): void {
    this.rootStore.fileStore.orderFilesBy('random');
  }

  @action.bound setMethodMasonryVertical(): void {
    this.method = ViewMethod.MasonryVertical;
  }

  @action.bound setMethodMasonryHorizontal(): void {
    this.method = ViewMethod.MasonryHorizontal;
  }

  @action.bound enableSlideMode(): void {
    this.isSlideMode = true;
    this.rootStore.layoutStore.setLayoutMode('slide');
  }

  @action.bound disableSlideMode(): void {
    this.isSlideMode = false;
    this.rootStore.layoutStore.setLayoutMode('normal');
  }

  @action.bound toggleSlideMode(): void {
    if (this.isSlideMode) {
      this.disableSlideMode();
      return;
    }
    this.enableSlideMode();
  }

  /** This does not actually set the window to full-screen, just for bookkeeping! Use RendererMessenger instead */
  @action.bound setFullScreen(val: boolean): void {
    this.isFullScreen = val;
  }

  /** This does not actually set the window zoomFactor, just for bookkeeping and restore the preference on load! Use RendererMessenger instead */
  @action.bound setZoomFactor(val: number): void {
    this.zoomFactor = val;
    RendererMessenger.setZoomFactor(this.zoomFactor);
  }

  @action.bound setMarkdownFieldZoomFactor(val: number): void {
    this.markdownFieldZoomFactor = val;
  }

  @action.bound setMarkdownDialogZoomFactor(val: number): void {
    this.markdownDialogZoomFactor = val;
  }

  @action.bound setMarkdownTooltipZoomFactor(val: number): void {
    this.markdownTooltipZoomFactor = val;
  }

  @action.bound setThumbnailTagOverlayMode(val: ThumbnailTagOverlayModeType): void {
    if (!ThumbnailTagOverlayModes.includes(val)) {
      console.warn(val, '- Invalid thumbnailTagOverlayMode value, keeping previous value');
      return;
    }
    this.thumbnailTagOverlayMode = val;
  }

  @action.bound setInheritedTagsVisibilityMode(val: InheritedTagsVisibilityModeType): void {
    if (!InheritedTagsVisibilityModes.includes(val)) {
      console.warn(val, '- Invalid inheritedTagsVisibilityMode value, keeping previous value');
      return;
    }
    this.inheritedTagsVisibilityMode = val;
  }

  @action.bound toggleThumbnailFilenameOverlay(): void {
    this.isThumbnailFilenameOverlayEnabled = !this.isThumbnailFilenameOverlayEnabled;
  }

  @action.bound toggleThumbnailResolutionOverlay(): void {
    this.isThumbnailResolutionOverlayEnabled = !this.isThumbnailResolutionOverlayEnabled;
  }

  @action.bound toggleThumbnailTagCountOverlay(): void {
    this.isThumbnailTagCountOverlayEnabled = !this.isThumbnailTagCountOverlayEnabled;
  }

  @action.bound setLargeThumbFullResThreshold(value: number): void {
    this.largeThumbFullResThreshold = value;
  }

  @action.bound toggleRefreshLocationStartup(): void {
    this.isRefreshLocationsStartupEnabled = !this.isRefreshLocationsStartupEnabled;
  }

  @action.bound toggleRememberSearchQuery(): void {
    this.isRememberSearchEnabled = !this.isRememberSearchEnabled;
  }

  @action.bound openPreviewWindow(): void {
    // Don't open when no files have been selected
    if (this.fileSelection.size === 0) {
      return;
    }

    // If only one image was selected, open all images, but focus on the selected image. Otherwise, open selected images
    // TODO: FIXME: Disabled for now: makes it a lot less "snappy", takes a while for the message to come through
    // this.fileSelection.size === 1
    //   ? this.rootStore.fileStore.fileList
    //   : Array.from(this.fileSelection);

    RendererMessenger.sendPreviewFiles({
      ids: Array.from(this.fileSelection, (file) => file.id),
      activeImgId: this.getFirstSelectedFileId(),
      thumbnailDirectory: this.thumbnailDirectory,
      viewMethod: this.method,
    });

    this.isPreviewOpen = true;

    // remove focus from element so closing preview with spacebar does not trigger any ui elements
    if (document.activeElement && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  @action.bound async copyImageToClipboard(): Promise<void> {
    if (this.fileSelection.size === 0) {
      return;
    }
    const file = Array.from(this.fileSelection)[0];
    if (file.isBroken) {
      return;
    }
    const copyToastKey = 'copy-toast';

    try {
      AppToaster.show({ message: 'Copying image to clipboard...', timeout: 60000 }, copyToastKey);
      const src = await this.rootStore.imageLoader.getImageSrc(file);
      if (src !== undefined) {
        let buffer: Buffer;
        if (isNativeImageCompatible(file.extension)) {
          // read image from file system
          buffer = await fse.readFile(src);
        } else if (src.startsWith('blob:')) {
          // use blob data
          const blob = await fetch(src).then((r) => r.blob());
          buffer = Buffer.from(await blob.arrayBuffer());
        } else {
          // try to convert into compatible type using canvas.
          const image = new Image();
          image.src = encodeFilePath(src);
          await new Promise<void>((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error('Failed to load image for canvas.'));
          });
          const canvas = new OffscreenCanvas(image.width, image.height);
          const ctx2D = canvas.getContext('2d');
          if (!ctx2D) {
            throw new Error('Context2D not available!');
          }
          ctx2D.drawImage(image, 0, 0);
          const blob = await canvas.convertToBlob({ type: 'image/png' });
          buffer = Buffer.from(await blob.arrayBuffer());
        }
        const natImage = nativeImage.createFromBuffer(buffer);
        if (natImage.isEmpty()) {
          throw new Error('Could not load nativeImage');
        }
        clipboard.writeImage(natImage);
        AppToaster.show(
          { type: 'success', message: 'Image copied to clipboard.', timeout: 2000 },
          copyToastKey,
        );
      } else {
        AppToaster.show(
          {
            type: 'error',
            message: 'Failed to copy image to clipboard. (Extension is not supported.)',
            timeout: 4000,
          },
          copyToastKey,
        );
        throw new Error('Failed to get image data. (Extension is not supported.)');
      }
    } catch (e) {
      AppToaster.show(
        { type: 'error', message: 'Failed to copy image to clipboard.', timeout: 4000 },
        copyToastKey,
      );
      console.error('Could not copy image to clipboard', e);
    }
  }

  @action.bound openExternal(warnIfTooManyFiles: boolean = true): void {
    // Don't open when no files have been selected
    if (this.fileSelection.size === 0) {
      return;
    }

    if (warnIfTooManyFiles && this.fileSelection.size > maxNumberOfExternalFilesBeforeWarning) {
      this.openDialogs.add('many-open-external');
      this.isManyExternalFilesOpen = true;
      return;
    }

    // Convert to array and guarantee Unicode normalization (NFC)
    const absolutePaths = Array.from(this.fileSelection, (file) =>
      file.absolutePath.normalize('NFC'),
    );

    // Open natively using the clean absolute path
    absolutePaths.forEach((path) => {
      shell.openPath(path).catch((error) => {
        console.error(`Failed to open external file at path: ${path}`, error);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Dialog / editor actions
  // ---------------------------------------------------------------------------
  // Open/close actions for the dialogs, editors and alerts mounted by
  // `MainWindowDialogs`. Grouped by domain to mirror the host sections.

  /**
   * Open dialog keys, in open order. Every dialog, alert and dialog form is
   * hosted by the main window's dialog window, even when requested from a
   * floating panel: floats are small and dialogs are designed to be spacious.
   */
  readonly openDialogs = observable.set<DialogKey>();

  /** Keeps open order for modal stacking; dialogs always use the main window host. */
  private registerOpenDialog(dialogKey: DialogKey): void {
    this.openDialogs.add(dialogKey);
  }

  // Settings / help / about / search
  @action.bound toggleSettings(): void {
    this.isSettingsOpen = !this.isSettingsOpen;
  }

  @action.bound closeSettings(): void {
    this.isSettingsOpen = false;
  }

  @action.bound toggleHelpCenter(): void {
    this.isHelpCenterOpen = !this.isHelpCenterOpen;
  }

  @action.bound closeHelpCenter(): void {
    this.isHelpCenterOpen = false;
  }

  @action.bound toggleAbout(): void {
    this.isAboutOpen = !this.isAboutOpen;
  }

  @action.bound closeAbout(): void {
    this.isAboutOpen = false;
  }

  @action.bound toggleAdvancedSearch(): void {
    if (this.isAdvancedSearchOpen) {
      this.closeAdvancedSearch();
    } else {
      this.registerOpenDialog('advanced-search');
      this.isAdvancedSearchOpen = true;
    }
  }

  @action.bound closeAdvancedSearch(): void {
    this.isAdvancedSearchOpen = false;
    this.openDialogs.delete('advanced-search');
  }

  // Files
  @action.bound openToolbarFileRemover(): void {
    if (!this.rootStore.fileStore.showsMissingContent) {
      this.rootStore.fileStore.fetchMissingFiles();
    }
    this.registerOpenDialog('file-removal');
    this.isToolbarFileRemoverOpen = true;
  }

  @action.bound closeToolbarFileRemover(): void {
    this.isToolbarFileRemoverOpen = false;
    this.openDialogs.delete('file-removal');
  }

  @action.bound openMoveFilesToTrash(): void {
    this.registerOpenDialog('move-files-to-trash');
    this.isMoveFilesToTrashOpen = true;
  }

  @action.bound closeMoveFilesToTrash(): void {
    this.isMoveFilesToTrashOpen = false;
    this.openDialogs.delete('move-files-to-trash');
  }

  @action.bound closeManyExternalFiles(): void {
    this.isManyExternalFilesOpen = false;
    this.openDialogs.delete('many-open-external');
  }

  // External write protocol
  @action.bound setWritable(writable: boolean): void {
    this.isWritable = writable;
  }

  @action.bound setWorkspaceInert(inert: boolean): void {
    this.isWorkspaceInert = inert;
  }

  @action.bound setProtocolBanner(visible: boolean, message: string = ''): void {
    this.isProtocolBannerVisible = visible;
    this.protocolNotice = message;
  }

  // Tags
  @action.bound openTagPropertiesEditor(tag: ClientTag): void {
    this.registerOpenDialog('tag-properties-editor');
    this.tagToEdit = tag;
  }

  @action.bound closeTagPropertiesEditor(): void {
    this.tagToEdit = undefined;
    this.openDialogs.delete('tag-properties-editor');
  }

  @action.bound toggleEditTagProperties(): void {
    if (this.tagToEdit === undefined) {
      const tag: ClientTag | undefined =
        this.tagSelection.size > 0
          ? this.tagSelection.values().next().value
          : this.recentlyUsedTags.at(0);
      if (tag !== undefined) {
        this.openTagPropertiesEditor(tag);
      }
    } else {
      this.closeTagPropertiesEditor();
    }
  }

  @action.bound openTagMergePanel(tag: ClientTag): void {
    this.registerOpenDialog('tag-merge');
    this.tagToMerge = tag;
  }

  @action.bound closeTagMergePanel(): void {
    this.tagToMerge = undefined;
    this.openDialogs.delete('tag-merge');
  }

  @action.bound openTagMovePanel(tag: ClientTag): void {
    this.registerOpenDialog('tags-move-to');
    this.tagToMove = tag;
  }

  @action.bound closeTagMovePanel(): void {
    this.tagToMove = undefined;
    this.openDialogs.delete('tags-move-to');
  }

  @action.bound openTagRemoval(tag: ClientTag): void {
    this.registerOpenDialog('tag-removal');
    this.tagToDelete = tag;
  }

  @action.bound closeTagRemoval(): void {
    this.tagToDelete = undefined;
    this.openDialogs.delete('tag-removal');
  }

  @action.bound toggleTagPaletteEditor(): void {
    if (this.isTagPaletteEditorOpen) {
      this.closeTagPaletteEditor();
    } else {
      this.openTagPaletteEditor();
    }
  }

  @action.bound openTagPaletteEditor(): void {
    this.registerOpenDialog('tag-palette-editor');
    this.isTagPaletteEditorOpen = true;
  }

  @action.bound closeTagPaletteEditor(): void {
    this.isTagPaletteEditorOpen = false;
    this.openDialogs.delete('tag-palette-editor');
  }

  // Locations
  @action.bound openLocationRecovery(locationId: ID): void {
    this.registerOpenDialog('location-recovery');
    this.isLocationRecoveryOpen = locationId;
  }

  @action.bound closeLocationRecovery(): void {
    this.isLocationRecoveryOpen = null;
    this.openDialogs.delete('location-recovery');
  }

  @action.bound openLocationCreation(location: ClientLocation): void {
    this.registerOpenDialog('location-creation');
    this.locationToCreate = location;
  }

  @action.bound closeLocationCreation(): void {
    this.locationToCreate = undefined;
    this.openDialogs.delete('location-creation');
  }

  @action.bound openLocationRemoval(location: ClientLocation): void {
    this.registerOpenDialog('location-removal');
    this.locationToDelete = location;
  }

  @action.bound closeLocationRemoval(): void {
    this.locationToDelete = undefined;
    this.openDialogs.delete('location-removal');
  }

  @action.bound openSubLocationExclusion(subLocation: ClientSubLocation): void {
    this.registerOpenDialog('sub-location-exclusion');
    this.subLocationToExclude = subLocation;
  }

  @action.bound closeSubLocationExclusion(): void {
    this.subLocationToExclude = undefined;
    this.openDialogs.delete('sub-location-exclusion');
  }

  @action.bound openLocationPropertiesEditor(location: ClientLocation | ClientSubLocation): void {
    this.registerOpenDialog('location-properties-editor');
    this.locationToEdit = location;
  }

  @action.bound closeLocationPropertiesEditor(): void {
    this.locationToEdit = undefined;
    this.openDialogs.delete('location-properties-editor');
  }

  // Saved searches
  @action.bound openSavedSearchEditor(searchItem: ClientFileSearchItem): void {
    this.registerOpenDialog('saved-search-editor');
    this.savedSearchToEdit = searchItem;
  }

  @action.bound closeSavedSearchEditor(): void {
    this.savedSearchToEdit = undefined;
    this.openDialogs.delete('saved-search-editor');
  }

  @action.bound openSavedSearchRemoval(searchItem: ClientFileSearchItem): void {
    this.registerOpenDialog('saved-search-removal');
    this.savedSearchToDelete = searchItem;
  }

  @action.bound closeSavedSearchRemoval(): void {
    this.savedSearchToDelete = undefined;
    this.openDialogs.delete('saved-search-removal');
  }

  // Extra properties
  @action.bound openExtraPropertyRemoval(extraProperty: ClientExtraProperty): void {
    this.registerOpenDialog('extra-property-removal');
    this.extraPropertyToDelete = extraProperty;
  }

  @action.bound closeExtraPropertyRemoval(): void {
    this.extraPropertyToDelete = undefined;
    this.openDialogs.delete('extra-property-removal');
  }

  @action.bound openExtraPropertyUnassign(
    files: ClientFile[],
    extraProperty: ClientExtraProperty,
  ): void {
    this.registerOpenDialog('extra-property-unassign');
    this.extraPropertyToUnassign = { files, extraProperty };
  }

  @action.bound closeExtraPropertyUnassign(): void {
    this.extraPropertyToUnassign = undefined;
    this.openDialogs.delete('extra-property-unassign');
  }

  @action.bound openExtraPropertyOverwrite(
    files: ClientFile[],
    extraProperty: ClientExtraProperty,
    value: ExtraPropertyValue,
  ): void {
    this.registerOpenDialog('extra-property-overwrite');
    this.extraPropertyToOverwrite = { files, extraProperty, value };
  }

  @action.bound closeExtraPropertyOverwrite(): void {
    this.extraPropertyToOverwrite = undefined;
    this.openDialogs.delete('extra-property-overwrite');
  }

  // Groups
  @action.bound openGroupFileRemoval(
    files: ClientFile[],
    group: ClientExtraProperty,
    isAllFilesSelected: boolean,
  ): void {
    this.registerOpenDialog('group-file-removal');
    this.groupFilesToRemove = { files, group, isAllFilesSelected };
  }

  @action.bound closeGroupFileRemoval(): void {
    this.groupFilesToRemove = undefined;
    this.openDialogs.delete('group-file-removal');
  }

  // Promoted markdown detail surface (explicit user intent from a tooltip card)
  @action.bound openMarkdownDetail(content: string, title: string = 'Details'): void {
    this.registerOpenDialog('markdown-detail');
    this.markdownDetail = { title, content };
  }

  @action.bound closeMarkdownDetail(): void {
    this.markdownDetail = undefined;
    this.openDialogs.delete('markdown-detail');
  }

  @action.bound setFocusTagEditor(value: boolean): void {
    this.focusTagEditor = value;
  }

  @action.bound closePreviewWindow(): void {
    this.isPreviewOpen = false;
  }

  @action.bound setThumbnailDirectory(dir: string = ''): void {
    this.thumbnailDirectory = dir;
  }

  @action.bound setTaggingServiceURL(url: string = ''): void {
    this.taggingServiceURL = encodeURI(url);
  }

  @action.bound setTaggingServiceParallelRequests(value: number = 1): void {
    this.taggingServiceParallelRequests = clamp(
      value,
      1,
      UiStore.MAX_TAGGING_SERVICE_PARALLEL_REQUESTS,
    );
  }

  @action.bound replaceTaggingServiceExtraPropertyIds(ids: unknown): void {
    const nextIds: string[] = [];
    const seen = new Set<string>();
    if (Array.isArray(ids)) {
      for (const value of ids) {
        if (typeof value !== 'string') {
          continue;
        }
        const id = value.trim();
        if (id.length === 0 || seen.has(id)) {
          continue;
        }
        seen.add(id);
        nextIds.push(id);
      }
    }
    this.taggingServiceExtraPropertyIds.replace(nextIds);
  }

  @action.bound addTaggingServiceExtraProperty(id: string): void {
    const trimmed = id.trim();
    if (trimmed.length > 0 && !this.taggingServiceExtraPropertyIds.includes(trimmed)) {
      this.taggingServiceExtraPropertyIds.push(trimmed);
    }
  }

  @action.bound removeTaggingServiceExtraProperty(id: string): void {
    this.taggingServiceExtraPropertyIds.remove(id);
  }

  @action.bound setTaggingServiceOverwriteExtraProperties(value: boolean): void {
    this.taggingServiceOverwriteExtraProperties = Boolean(value);
  }

  @action.bound setImportDirectory(dir: string): void {
    this.importDirectory = dir;
  }

  @action.bound setTheme(theme: Theme = 'dark'): void {
    if (!Themes.includes(theme)) {
      console.warn(theme, '- Invalid theme value, keeping previous value');
      return;
    }
    this.theme = theme;
    RendererMessenger.setTheme({ theme });
  }

  @action.bound setScrollbarsStyle(style: ScrollbarsStyle = 'hover'): void {
    if (!ScrollbarsStyles.includes(style)) {
      console.warn(style, '- Invalid scrollbarsStyle value, keeping previous value');
      return;
    }
    this.scrollbarsStyle = style;
  }

  @action.bound setGalleryScrollbarPosition(position: GalleryScrollbarPosition = 'right'): void {
    if (!GalleryScrollbarPositions.includes(position)) {
      console.warn(position, '- Invalid galleryScrollbarPosition value, keeping previous value');
      return;
    }
    this.galleryScrollbarPosition = position;
  }

  @action.bound toggleSearchMatchAny(): void {
    this.searchRootGroup.conjunction = this.searchRootGroup.conjunction === 'and' ? 'or' : 'and';
  }

  @computed get searchMatchAny(): boolean {
    return this.searchRootGroup.conjunction === 'or';
  }

  @computed get searchCriteriaList(): ClientFileSearchCriteria[] {
    return this.searchRootGroup.children.filter(
      (c) => c instanceof ClientFileSearchCriteria,
    ) as ClientFileSearchCriteria[];
  }

  /////////////////// Usage preferences actions //////////////////

  @action.bound toggleClearTagSelectorsOnSelect(): void {
    this.isClearTagSelectorsOnSelectEnabled = !this.isClearTagSelectorsOnSelectEnabled;
  }

  @action.bound toggleIncludeSubtagsOnMatch(): void {
    this.isIncludeSubtagsOnMatchEnabled = !this.isIncludeSubtagsOnMatchEnabled;
  }

  /////////////////// Recently used Tags //////////////////

  @action.bound setRecentlyUsedTagsMaxLength(val: number): void {
    this.recentlyUsedTagsMaxLength = Math.max(0, Math.min(UiStore.MAX_RECENTLY_USED_TAGS, val));
  }

  private _debounceTagsSet = new Set<ClientTag>();
  private _debounceTimeout: ReturnType<typeof setTimeout> | null = null;
  /**
   * Custom debounced method that adds a tag to the recently used tags list,
   * ensuring uniqueness and enforcing the maximum length constraint.
   * Designed for efficiency during batch tag assignments to files.
   */
  @action.bound addRecentlyUsedTag(tag?: ClientTag): void {
    if (this.recentlyUsedTagsMaxLength > 0 && tag) {
      this._debounceTagsSet.add(tag);
    }
    if (this._debounceTimeout) {
      clearTimeout(this._debounceTimeout);
    }

    this._debounceTimeout = setTimeout(
      action(() => {
        for (const t of this._debounceTagsSet) {
          this.recentlyUsedTags.remove(t);
          this.recentlyUsedTags.unshift(t);
        }
        // Apply max length constraint
        while (this.recentlyUsedTags.length > this.recentlyUsedTagsMaxLength) {
          this.recentlyUsedTags.pop();
        }
        // reset debounce
        this._debounceTagsSet.clear();
        this._debounceTimeout = null;
      }),
      // High debounce time for better UX, prevents list updates while the user is interacting
      2000,
    );
  }

  /////////////////// Tag Clipboard actions ///////////////

  // Since contextual menus are recreated each time, this does not need to be a computed value.
  // If in the future this method is used within observers or other reactive contexts,
  // consider making `this.tagClipboard` and the methods in this section observable/actions as well.
  isTagClipboardEmpty(): boolean {
    return this.tagClipboard.every((subArray) => subArray.length === 0);
  }

  clearTagClipboard(): void {
    this.tagClipboard = [];
  }

  @action.bound copyTagsToClipboard(): void {
    this.tagClipboard = Array.from(this.fileSelection).map((file) =>
      Array.from(file.tags).filter((tag) => !tag.isLocationTag),
    );
    const allTagNames = this.tagClipboard
      .flatMap((tags) => tags)
      .map((tag) => tag.name)
      .join(', ');
    clipboard.writeText(allTagNames);
    AppToaster.show({
      message: `Copied tags from ${this.tagClipboard.length} files.`,
      timeout: 3000,
    });
  }

  @action.bound pasteTags(): void {
    const clipboard = this.tagClipboard.slice();
    // If the file selection has the same size as the amount of tag groups copied,
    // Copy each tag group into their parallel file.
    if (!this.isAllFilesSelected && this.fileSelection.size === clipboard.length) {
      let index = 0;
      this.fileSelection.forEach((file) => {
        file.addTags(clipboard[index]);
        index++;
      });
    } else {
      // Otherwise, assign the sum of all tag groups to each file.
      const allTags = new Set<ClientTag>();
      for (let i = 0; i < clipboard.length; i++) {
        for (let j = 0; j < clipboard[i].length; j++) {
          allTags.add(clipboard[i][j]);
        }
      }
      this.addTagsToSelectedFiles(Array.from(allTags));
    }
  }

  /////////////////// Selection actions ///////////////////

  // General Dispatch to selected files function. This should be used instead of
  // processing the file selection directly.
  // If we want to manipulate file selection's tags, use the tag optimized methods below.
  @action.bound async dispatchToFileSelection(
    dispatchClientFiles: (files: ClientFile[]) => Promise<void>,
  ): Promise<void> {
    const isAllFilesSelected = this.isAllFilesSelected;
    await dispatchClientFiles(Array.from(this.fileSelection));
    if (isAllFilesSelected) {
      await this.rootStore.fileStore.dispatchToFilteredFiles(dispatchClientFiles);
    }
  }

  /** Adds tags to selection. If all files are selected, it updates the filtered set in backend.*/
  @action.bound async addTagsToSelectedFiles(tags: ClientTag[]): Promise<void> {
    const selection = Array.from(this.rootStore.uiStore.fileSelection);
    selection.forEach((f) => f.addTags(tags));
    if (this.isAllFilesSelected) {
      await this.rootStore.fileStore.addTagsToFilteredFiles(tags);
    }
  }

  /** Removes tags from selection. If all files are selected, it updates the filtered set in backend.*/
  @action.bound async removeTagsFromSelectedFiles(tags: ClientTag[]): Promise<void> {
    const selection = Array.from(this.rootStore.uiStore.fileSelection);
    selection.forEach((f) => tags.forEach((t) => f.removeTag(t)));
    if (this.isAllFilesSelected) {
      await this.rootStore.fileStore.removeTagsFromFilteredFiles(tags);
    }
  }

  @action.bound selectFile(file?: ClientFile | FileDTO, clear?: boolean): void {
    if (clear === true) {
      this.clearFileSelection();
    }
    if (!file) {
      return;
    }
    const clientFile = file instanceof ClientFile ? file : this.rootStore.fileStore.get(file.id);
    if (clientFile === undefined) {
      this.setFirstItem(file);
      return;
    }
    this.fileSelection.add(clientFile);
    this.setFirstItem(this.rootStore.fileStore.getIndex(clientFile.id));
  }

  @action.bound deselectFile(file: ClientFile): void {
    this.fileSelection.delete(file);
  }

  @action.bound toggleFileSelection(file: ClientFile, clear?: boolean): void {
    if (this.fileSelection.has(file)) {
      this.fileSelection.delete(file);
    } else {
      if (clear) {
        this.fileSelection.clear();
      }
      this.fileSelection.add(file);
      this.setFirstItem(this.rootStore.fileStore.getIndex(file.id));
    }
  }

  @action.bound selectFileRange(start: number, end: number, additive?: boolean): void {
    if (!additive) {
      this.fileSelection.clear();
    }
    for (let i = start; i <= end; i++) {
      const file = this.rootStore.fileStore.fileList[i];
      if (file) {
        this.fileSelection.add(file);
        if (i === end) {
          this.setFirstItem(this.rootStore.fileStore.getIndex(file.id));
        }
      }
    }
  }

  @action.bound selectAllFiles(): void {
    this.fileSelection.replace(this.rootStore.fileStore.definedFiles);
    this.isAllFilesSelected = true;
  }

  @action.bound clearFileSelection(): void {
    this.fileSelection.clear();
  }

  @action.bound selectTag(tag: ClientTag, clear?: boolean): void {
    if (clear === true) {
      this.clearTagSelection();
    }
    this.tagSelection.add(tag);
  }

  @action.bound deselectTag(tag: ClientTag): void {
    this.tagSelection.delete(tag);
  }

  @action.bound toggleTagSelection(tag: ClientTag): void {
    if (this.tagSelection.has(tag)) {
      this.tagSelection.delete(tag);
    } else {
      this.tagSelection.add(tag);
    }
  }

  /** Selects a range of tags, where indices correspond to the flattened tag list. */
  @action.bound selectTagRange(
    start: number,
    end: number,
    additive?: boolean,
    // If expansions is undefined behave as deep/sub-tree selection.
    expansions?: IExpansionState,
  ): void {
    const excluded = new Set<ClientTag>();
    const tagTreeList = this.rootStore.tagStore.tagList;
    const slice = tagTreeList.slice(start, end + 1);
    const tagsToSelect =
      // If expansions is avalible filter out items that are not visible because of the colapse
      expansions !== undefined
        ? slice.filter((tag) => {
            if (excluded.has(tag)) {
              return false;
            }
            const parentId = tag.parent.id;
            const isValid = parentId === ROOT_TAG_ID || expansions[parentId];
            if (!isValid) {
              for (const st of tag.getSubTree()) {
                excluded.add(st);
              }
            }
            return isValid;
          })
        : slice;
    if (!additive) {
      this.tagSelection.replace(tagsToSelect);
      return;
    }
    for (const tag of tagsToSelect) {
      this.tagSelection.add(tag);
    }
  }

  @action.bound selectAllTags(): void {
    this.tagSelection.replace(this.rootStore.tagStore.tagList);
  }

  @action.bound clearTagSelection(): void {
    this.tagSelection.clear();
  }

  @action.bound async removeSelectedTags(): Promise<void> {
    const ctx = this.getTagContextItems();
    return this.rootStore.tagStore.deleteTags(ctx);
  }

  @action.bound colorSelectedTagsAndCollections(activeElementId: ID, color: string): void {
    const ctx = this.getTagContextItems(activeElementId);
    const colorCollection = (tag: ClientTag) => {
      tag.setColor(color);
      // Perhaps the color should be applied only to selected tags to give the user more control.
      //tag.subTags.forEach((tag) => tag.setColor(color));
    };
    ctx.forEach(colorCollection);
  }

  @action.bound VisibleInheritSelectedTagsAndCollections(activeElementId: ID, val: boolean): void {
    const ctx = this.getTagContextItems(activeElementId);
    const setVisibility = (tag: ClientTag) => {
      tag.setVisibleInherited(val);
    };
    ctx.forEach(setVisibility);
  }

  /**
   * Returns the tags and tag collections that are in the context of an action,
   * e.g. all selected items when choosing to delete an item that is selected,
   * or only a single item when moving a single tag that is not selected.
   * @returns The collections and tags in the context. Tags belonging to collections in the context are not included,
   * but can be easily found by getting the tags from each collection.
   */
  @action.bound getTagContextItems(activeItemId?: ID): ClientTag[] {
    const { tagStore } = this.rootStore;

    // If no id was given, the context is the tag selection. Else, it might be a single tag/collection
    let isContextTheSelection = activeItemId === undefined;

    const contextTags: ClientTag[] = [];

    // If an id is given, check whether it belongs to a tag or collection
    if (activeItemId) {
      const selectedTag = tagStore.get(activeItemId);
      if (selectedTag) {
        if (selectedTag.isSelected) {
          isContextTheSelection = true;
        } else {
          contextTags.push(selectedTag);
        }
      }
    }

    // If no id is given or when the selected tag or collection is selected, the context is the whole selection
    if (isContextTheSelection) {
      contextTags.push(...this.tagSelection);
    }

    return contextTags;
  }

  /**
   * @param targetId Where to move the selection to
   */
  @action.bound moveSelectedTagItems(id: ID, pos = 0): void {
    const { tagStore } = this.rootStore;

    const target = tagStore.get(id);
    if (!target) {
      throw new Error('- Invalid target to move to');
    }

    // Find all tags + collections in the current context (all selected items)
    const ctx = this.getTagContextItems();

    // Move tags and collections
    ctx.reverse().forEach((tag) => target.insertSubTag(tag, pos));
  }

  /**
   * Sorts the selected tags without changing their parents in the hierarchy.
   * @param direction Direction of the sort ('ascending' | 'descending').
   * @param compareFn Optional sorting function.
   */
  @action.bound sortSelectedTagItems(
    direction: 'ascending' | 'descending' = 'ascending',
    compareFn: (a: ClientTag, b: ClientTag) => number = (a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
  ): void {
    // Find all tags + collections in the current context (all selected items)
    const ctx = this.getTagContextItems();
    const parentNodes: Map<ClientTag, ClientTag[]> = new Map();
    for (let i = 0; i < ctx.length; i++) {
      const tag = ctx[i];
      const selectedSubTags = parentNodes.get(tag.parent);
      if (selectedSubTags !== undefined) {
        selectedSubTags.push(tag);
      } else {
        parentNodes.set(tag.parent, [tag]);
      }
    }
    parentNodes.forEach((selectedSubTags, parent) => {
      if (selectedSubTags.length > 0) {
        // get top most pos
        const pos = parent.subTags.findIndex((t) => selectedSubTags.includes(t));
        selectedSubTags.sort(compareFn);
        // Due to the behavior of insertSubTag (if inserting at the same position, items get inserted in reverse order),
        // we apply an additional reverse when the direction is 'ascending' instead of when it's 'descending'.
        if (direction === 'ascending') {
          selectedSubTags.reverse();
        }
        // Move sorted selected subTags into their parent at the original position of the first item.
        selectedSubTags.forEach((tag) => parent.insertSubTag(tag, pos));
      }
    });
  }

  /////////////////// Search Actions ///////////////////
  // These actions just apply not nested conjunctions into the searchRootGroup children.

  @action.bound clearSearchCriteriaTree(): void {
    this.searchRootGroup.dispose();
    this.searchRootGroup.children.clear();
    this.viewAllContent();
  }

  @action.bound addSearchCriteria(query: Exclude<ClientFileSearchCriteria, 'key'>): void {
    this.searchRootGroup.children.push(query);
    // if is a TagSearchCriteria add its tag to recent used tags
    if (query instanceof ClientTagSearchCriteria) {
      this.addRecentlyUsedTag(this.rootStore.tagStore.get(query.value ?? ''));
    }
    this.viewQueryContent();
  }

  @action.bound addSearchCriterias(
    queries: Exclude<ClientFileSearchCriteria[] | ClientSearchGroup, 'key'>,
  ): void {
    if (queries instanceof ClientSearchGroup) {
      this.searchRootGroup.children.push(
        ClientSearchGroup.deserialize(queries.serialize(this.rootStore)),
      );
    } else {
      this.searchRootGroup.children.push(...queries);
      for (const query of queries) {
        if (query instanceof ClientTagSearchCriteria) {
          this.addRecentlyUsedTag(this.rootStore.tagStore.get(query.value ?? ''));
        }
      }
    }
    this.viewQueryContent();
  }

  @action.bound toggleSearchCriterias(
    queries: Exclude<ClientFileSearchCriteria[] | ClientSearchGroup, 'key'>,
  ): void {
    const idsToToggle = isClientSearchGroup(queries)
      ? [queries.id, ...queries.children.map((ch) => ch.id)]
      : queries.map((ch) => ch.id);
    const existingCrits = this.searchRootGroup.children.filter((other) =>
      idsToToggle.includes(other.id),
    );
    if (existingCrits.length > 0) {
      existingCrits.forEach((existing) => {
        this.searchRootGroup.children.remove(existing);
        existing.dispose();
      });
      if (this.searchRootGroup.children.length > 0) {
        this.viewQueryContent();
      } else {
        this.viewAllContent();
      }
    } else {
      this.addSearchCriterias(queries);
    }
  }

  @action.bound removeSearchCriteria(query: ClientFileSearchCriteria): void {
    query.dispose();
    this.searchRootGroup.children.remove(query);
    if (this.searchRootGroup.children.length > 0) {
      this.viewQueryContent();
    } else {
      this.viewAllContent();
    }
  }

  @action.bound replaceSearchWithExtraPropertyPresence(extraProperty: ClientExtraProperty): void {
    this.replaceSearchCriteriaWithoutRefetch(
      new ClientExtraPropertySearchCriteria(
        undefined,
        'extraProperties',
        [extraProperty.id, 0],
        'existsInFile',
      ),
    );
  }

  @action.bound replaceSearchCriteriaWithoutRefetch(
    query: Exclude<ClientFileSearchCriteria, 'key'>,
  ): void {
    this.searchRootGroup.dispose();
    this.searchRootGroup.children.replace([query]);
  }

  @action.bound replaceSearchCriteria(query: Exclude<ClientFileSearchCriteria, 'key'>): void {
    this.replaceSearchCriterias([query]);
    if (query instanceof ClientTagSearchCriteria) {
      this.addRecentlyUsedTag(this.rootStore.tagStore.get(query.value ?? ''));
    }
  }

  @action.bound replaceSearchCriterias(
    queries: Exclude<ClientFileSearchCriteria[] | ClientSearchGroup, 'key'>,
  ): void {
    this.searchRootGroup.dispose();

    if (queries instanceof ClientSearchGroup) {
      this.searchRootGroup = ClientSearchGroup.deserialize(queries.serialize(this.rootStore));
      this.searchRootGroup.id = generateId();
    } else {
      this.searchRootGroup.children.replace(queries);
    }

    if (this.searchRootGroup.children.length > 0) {
      this.viewQueryContent();
    } else {
      this.viewAllContent();
    }
  }

  @action.bound replaceSearchRootConjuction(conj: SearchConjunction): void {
    this.searchRootGroup.conjunction = conj;
  }

  @action.bound removeSearchCriteriaByIndex(i: number): void {
    const removedCrits = this.searchRootGroup.children.splice(i, 1);
    removedCrits.forEach((c) => c.dispose());

    if (this.searchRootGroup.children.length > 0) {
      this.viewQueryContent();
    } else {
      this.viewAllContent();
    }
  }

  @action.bound removeSearchCriteriaById(id: string): boolean {
    const result = this.searchRootGroup.removeNode(id);
    this.rootStore.fileStore.refetch();
    return result;
  }

  @action.bound addTagSelectionToCriteria(): void {
    const newCrits = Array.from(
      this.tagSelection,
      (tag) => new ClientTagSearchCriteria(undefined, 'tags', tag.id),
    );
    this.addSearchCriterias(newCrits);
    for (const tag of this.tagSelection) {
      this.addRecentlyUsedTag(tag);
    }
    this.clearTagSelection();
  }

  @action.bound replaceCriteriaWithTagSelection(): void {
    this.replaceSearchCriterias(
      Array.from(
        this.tagSelection,
        (tag) => new ClientTagSearchCriteria(undefined, 'tags', tag.id),
      ),
    );
    for (const tag of this.tagSelection) {
      this.addRecentlyUsedTag(tag);
    }
    this.clearTagSelection();
  }

  @action.bound replaceCriteriaItem(
    oldCrit: ClientFileSearchCriteria,
    crit: ClientFileSearchCriteria,
  ): void {
    const index = this.searchRootGroup.children.indexOf(oldCrit);
    if (index !== -1) {
      this.searchRootGroup.children[index].dispose();
      this.searchRootGroup.children[index] = crit;
      this.viewQueryContent();
    }
  }

  @action.bound remapHotkey(action: keyof IHotkeyMap, combo: string): void {
    this.hotkeyMap[action] = combo;
  }

  @action.bound processGlobalShortCuts(e: KeyboardEvent): void {
    const combo = getKeyCombo(e);
    const matches = (c: string): boolean => {
      return comboMatches(combo, parseKeyCombo(c));
    };
    const { hotkeyMap } = this;
    // DevTools toggle works in every app window (main and floats) and even
    // while a text field is focused, so handle it before the input guard.
    if (matches(hotkeyMap.toggleDevTools)) {
      if (!e.repeat) {
        // Main process resolves the active window so the shortcut toggles the
        // DevTools of whichever window received the key press.
        RendererMessenger.toggleDevTools();
      }
      e.preventDefault();
      return;
    }
    if ((e.target as HTMLElement | null)?.matches('input')) {
      return;
    }
    let isMatch = true;
    // UI
    if (matches(hotkeyMap.toggleAllPanels)) {
      this.rootStore.layoutStore.toggleAllPanels();
    } else if (matches(hotkeyMap.toggleInspector)) {
      this.rootStore.layoutStore.toggleInspector();
    } else if (matches(hotkeyMap.openFileTagsEditor)) {
      this.rootStore.layoutStore.focusOrCloseFileTagsEditor();
    } else if (matches(hotkeyMap.toggleExtraPropertiesEditor)) {
      this.rootStore.layoutStore.toggleFileExtraPropertiesEditor();
    } else if (matches(hotkeyMap.toggleLeftFileInfoViewer)) {
      this.rootStore.layoutStore.toggleFileExifEditor();
    } else if (matches(hotkeyMap.toggleTagPalettesEditor)) {
      this.toggleTagPaletteEditor();
    } else if (matches(hotkeyMap.toggleIncludeSubtagsInTagSelectorSuggestionMatches)) {
      this.toggleIncludeSubtagsOnMatch();
    } else if (matches(hotkeyMap.toggleEditTagProperties)) {
      this.toggleEditTagProperties();
    } else if (matches(hotkeyMap.refreshSearch)) {
      if (this.isWritable && !this.isWorkspaceInert) {
        this.refresh();
      }
    } else if (matches(hotkeyMap.refreshLocationsAndDetectFileChanges)) {
      if (this.isWritable && !this.isWorkspaceInert) {
        this.refreshLocations();
      }
    } else if (matches(hotkeyMap.toggleSettings)) {
      this.toggleSettings();
    } else if (matches(hotkeyMap.toggleHelpCenter)) {
      this.toggleHelpCenter();
    } else if (matches(hotkeyMap.openPreviewWindow)) {
      this.openPreviewWindow();
      e.preventDefault(); // prevent scrolling with space when opening the preview window
    } else if (matches(hotkeyMap.openExternal)) {
      this.openExternal();
      // Search
    } else if (matches(hotkeyMap.search)) {
      const searchInput = findElementInActiveDocuments<HTMLElement>('.searchbar input');
      if (searchInput) {
        searchInput.ownerDocument.defaultView?.focus();
        searchInput.focus();
      }
    } else if (matches(hotkeyMap.advancedSearch)) {
      this.toggleAdvancedSearch();
      // View
    } else if (matches(hotkeyMap.viewList)) {
      this.setMethodList();
    } else if (matches(hotkeyMap.viewGrid)) {
      this.setMethodGrid();
    } else if (matches(hotkeyMap.newRandomOrder)) {
      this.newRandomOrder();
    } else if (matches(hotkeyMap.viewMasonryVertical)) {
      this.setMethodMasonryVertical();
    } else if (matches(hotkeyMap.viewMasonryHorizontal)) {
      this.setMethodMasonryHorizontal();
    } else if (matches(hotkeyMap.viewSlide)) {
      this.toggleSlideMode();
    } else {
      isMatch = false;
    }

    if (isMatch) {
      e.preventDefault();
    }
  }

  @action.bound replaceBulkAutoRemoveStrings(newVal: string[]): void {
    this.bulkAutoRemoveStrings.replace(newVal);
  }

  @action.bound setBulkAutoRemoveString(newVal: string, index: number): void {
    this.bulkAutoRemoveStrings.splice(index, 1, newVal);
  }

  @action.bound addBulkAutoRemoveString(newVal: string): void {
    if (!this.bulkAutoRemoveStrings.includes(newVal)) {
      this.bulkAutoRemoveStrings.push(newVal);
    }
  }

  @action.bound removeBulkAutoRemoveString(val: string | number): void {
    if (typeof val === 'number') {
      this.bulkAutoRemoveStrings.splice(val, 1);
      return;
    }
    this.bulkAutoRemoveStrings.remove(val);
  }

  @action.bound replaceAutoDisableBulkTagNames(newVal: string[]): void {
    this.autoDisableBulkTagNames.replace(newVal);
  }

  @action.bound setAutoDisableBulkTagName(newVal: string, index: number): void {
    this.autoDisableBulkTagNames.splice(index, 1, newVal);
  }

  @action.bound addAutoDisableBulkTagName(newVal: string): void {
    if (!this.autoDisableBulkTagNames.includes(newVal)) {
      this.autoDisableBulkTagNames.push(newVal);
    }
  }

  @action.bound removeAutoDisableBulkTagName(val: string | number): void {
    if (typeof val === 'number') {
      this.autoDisableBulkTagNames.splice(val, 1);
      return;
    }
    this.autoDisableBulkTagNames.remove(val);
  }

  @action.bound moveSlideInspectorSplitter(x: number, width: number): void {
    // The inspector is on the right side, so we need to calculate the offset.
    const offsetX = width - x;
    const layoutStore = this.rootStore.layoutStore;
    if (layoutStore.isPanelOpen('inspector')) {
      const w = clamp(offsetX, UiStore.MIN_INSPECTOR_WIDTH, width * 0.75);
      this.slideInspectorWidth = w;

      if (offsetX < UiStore.MIN_INSPECTOR_WIDTH * 0.75) {
        layoutStore.closeInspector();
      }
    } else if (offsetX >= UiStore.MIN_INSPECTOR_WIDTH) {
      layoutStore.openInspector();
    }
  }

  @action.bound moveOverviewInspectorSplitter(x: number, width: number): void {
    // The inspector is on the right side, so we need to calculate the offset.
    const offsetX = width - x;
    const layoutStore = this.rootStore.layoutStore;
    if (layoutStore.isPanelOpen('inspector')) {
      const w = clamp(offsetX, UiStore.MIN_INSPECTOR_WIDTH, width * 0.75);
      this.overviewInspectorWidth = w;

      if (offsetX < UiStore.MIN_INSPECTOR_WIDTH * 0.75) {
        layoutStore.closeInspector();
      }
    } else if (offsetX >= UiStore.MIN_INSPECTOR_WIDTH) {
      layoutStore.openInspector();
    }
  }

  // Storing preferences
  @action recoverPersistentPreferences(): void {
    const prefsString = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (prefsString) {
      try {
        const prefs = JSON.parse(prefsString);
        if (prefs.zoomFactor) {
          this.setZoomFactor(prefs.zoomFactor);
        }
        if (prefs.markdownFieldZoomFactor) {
          this.setMarkdownFieldZoomFactor(prefs.markdownFieldZoomFactor);
        }
        if (prefs.markdownDialogZoomFactor) {
          this.setMarkdownDialogZoomFactor(prefs.markdownDialogZoomFactor);
        }
        if (prefs.markdownTooltipZoomFactor) {
          this.setMarkdownTooltipZoomFactor(prefs.markdownTooltipZoomFactor);
        }
        if (prefs.theme) {
          this.setTheme(prefs.theme);
        }
        if (prefs.scrollbarsStyle) {
          this.setScrollbarsStyle(prefs.scrollbarsStyle);
        }
        if (prefs.galleryScrollbarPosition) {
          this.setGalleryScrollbarPosition(prefs.galleryScrollbarPosition);
        }
        if (prefs.thumbnailDirectory) {
          this.setThumbnailDirectory(prefs.thumbnailDirectory);
        }
        if (prefs.taggingServiceURL) {
          this.setTaggingServiceURL(prefs.taggingServiceURL);
        }
        if ('taggingServiceParallelRequests' in prefs) {
          this.setTaggingServiceParallelRequests(prefs.taggingServiceParallelRequests);
        }
        if ('taggingServiceExtraPropertyIds' in prefs) {
          this.replaceTaggingServiceExtraPropertyIds(prefs.taggingServiceExtraPropertyIds);
          const extraPropertyStore = this.rootStore.extraPropertyStore;
          if (extraPropertyStore.isInitialized) {
            this.taggingServiceExtraPropertyIds.replace(
              this.taggingServiceExtraPropertyIds.filter(
                (id) => extraPropertyStore.get(id) !== undefined,
              ),
            );
          }
        }
        if ('taggingServiceOverwriteExtraProperties' in prefs) {
          this.setTaggingServiceOverwriteExtraProperties(
            prefs.taggingServiceOverwriteExtraProperties,
          );
        }
        if (prefs.importDirectory) {
          this.setImportDirectory(prefs.importDirectory);
        }
        this.setMethod(Number(prefs.method));
        if (prefs.thumbnailSize) {
          this.setThumbnailSize(prefs.thumbnailSize);
        }
        if (prefs.thumbnailRadius) {
          this.setThumbnailRadius(prefs.thumbnailRadius);
        }
        if ('largeThumbFullResThreshold' in prefs) {
          this.setLargeThumbFullResThreshold(prefs.largeThumbFullResThreshold);
        }
        if ('masonryItemPadding' in prefs) {
          this.setMasonryItemPadding(prefs.masonryItemPadding);
        }
        if (prefs.thumbnailShape) {
          this.setThumbnailShape(prefs.thumbnailShape);
        }
        if (prefs.upscaleMode) {
          this.setUpscaleMode(prefs.upscaleMode);
        }
        if (prefs.galleryVideoPlaybackMode) {
          this.setGalleryVideoPlaybackMode(prefs.galleryVideoPlaybackMode);
        }

        if (prefs.bulkAutoRemoveStrings) {
          this.replaceBulkAutoRemoveStrings(prefs.bulkAutoRemoveStrings);
        }
        if (prefs.autoDisableBulkTagNames) {
          this.replaceAutoDisableBulkTagNames(prefs.autoDisableBulkTagNames);
        }

        if (prefs.thumbnailTagOverlayMode) {
          this.setThumbnailTagOverlayMode(prefs.thumbnailTagOverlayMode);
        }
        if (prefs.inheritedTagsVisibilityMode) {
          this.setInheritedTagsVisibilityMode(prefs.inheritedTagsVisibilityMode);
        }
        if (prefs.recentlyUsedTagsMaxLength) {
          this.setRecentlyUsedTagsMaxLength(prefs.recentlyUsedTagsMaxLength);
        }
        if (prefs.recentlyUsedTags) {
          this.recentlyUsedTags.replace(
            Array.from(this.rootStore.tagStore.getTags(prefs.recentlyUsedTags)),
          );
        }
        this.showTreeConnectorLines = Boolean(prefs.showTreeConnectorLines ?? false);
        this.isThumbnailFilenameOverlayEnabled = Boolean(prefs.isThumbnailFilenameOverlayEnabled ?? false); // eslint-disable-line prettier/prettier
        this.isThumbnailResolutionOverlayEnabled = Boolean(prefs.isThumbnailResolutionOverlayEnabled ?? false); // eslint-disable-line prettier/prettier
        this.isThumbnailTagCountOverlayEnabled = Boolean(prefs.isThumbnailTagCountOverlayEnabled ?? false); // eslint-disable-line prettier/prettier
        this.isClearTagSelectorsOnSelectEnabled = Boolean(prefs.isClearTagSelectorsOnSelectEnabled ?? false); // eslint-disable-line prettier/prettier
        this.isIncludeSubtagsOnMatchEnabled = Boolean(prefs.isIncludeSubtagsOnMatchEnabled ?? false); // eslint-disable-line prettier/prettier
        this.slideInspectorWidth = Math.max(Number(prefs.slideInspectorWidth), UiStore.MIN_INSPECTOR_WIDTH); // eslint-disable-line prettier/prettier
        this.overviewInspectorWidth = Math.max(Number(prefs.overviewInspectorWidth), UiStore.MIN_INSPECTOR_WIDTH); // eslint-disable-line prettier/prettier
        Object.entries<string>(prefs.hotkeyMap).forEach(
          ([k, v]) => k in defaultHotkeyMap && (this.hotkeyMap[k as keyof IHotkeyMap] = v),
        );

        this.isRefreshLocationsStartupEnabled = Boolean(prefs.isRefreshLocationsStartupEnabled ?? false); // eslint-disable-line prettier/prettier
        this.isRememberSearchEnabled = Boolean(prefs.isRememberSearchEnabled);
        if (this.isRememberSearchEnabled) {
          // If remember search criteria, restore the search criteria list...
          const serializedCriterias: SearchGroupDTO | (SearchGroupDTO | SearchCriteria)[] =
            // BACKWARDS_COMPATIBILITY: searchCriteriaList used to be serialized to a string
            typeof (prefs.searchRootGroup ?? prefs.searchCriteriaList) === 'string'
              ? JSON.parse(prefs.searchRootGroup ?? prefs.searchCriteriaList ?? '[]')
              : prefs.searchRootGroup ?? prefs.searchCriteriaList ?? [];
          if ('children' in serializedCriterias) {
            this.searchRootGroup = ClientSearchGroup.deserialize(serializedCriterias);
          } else if (Array.isArray(serializedCriterias)) {
            this.searchRootGroup.children.push(
              ...serializedCriterias.map((c) => {
                if ('children' in c) {
                  const g = ClientSearchGroup.deserialize(c);
                  g.setParent(this.searchRootGroup);
                  return g;
                }
                const crit = ClientFileSearchCriteria.deserialize(c);
                crit.setParent(this.searchRootGroup);
                return crit;
              }),
            );
          }

          // and other content-related options. So it's just like you never closed Allusion!
          this.firstItem = prefs.firstItem;
          this.isSlideMode = prefs.isSlideMode;
        }
        console.info('recovered', prefs);
      } catch (e) {
        console.error('Cannot parse persistent preferences', e);
      }
      // Set the native window theme based on the application theme
      RendererMessenger.setTheme({ theme: this.theme === 'dark' ? 'dark' : 'light' });
    }

    // Set default thumbnail directory in case none was specified
    if (this.thumbnailDirectory.length === 0) {
      RendererMessenger.getDefaultThumbnailDirectory().then((defaultThumbDir) => {
        this.setThumbnailDirectory(defaultThumbDir);
        fse.ensureDirSync(this.thumbnailDirectory);
      });
    }
  }

  getPersistentPreferences(): Partial<Record<keyof UiStore, unknown>> {
    const preferences: Record<PersistentPreferenceFields, unknown> = {
      zoomFactor: this.zoomFactor,
      markdownFieldZoomFactor: this.markdownFieldZoomFactor,
      markdownDialogZoomFactor: this.markdownDialogZoomFactor,
      markdownTooltipZoomFactor: this.markdownTooltipZoomFactor,
      theme: this.theme,
      scrollbarsStyle: this.scrollbarsStyle,
      galleryScrollbarPosition: this.galleryScrollbarPosition,
      thumbnailDirectory: this.thumbnailDirectory,
      taggingServiceURL: this.taggingServiceURL,
      taggingServiceParallelRequests: this.taggingServiceParallelRequests,
      taggingServiceExtraPropertyIds: this.taggingServiceExtraPropertyIds.slice(),
      taggingServiceOverwriteExtraProperties: this.taggingServiceOverwriteExtraProperties,
      importDirectory: this.importDirectory,
      method: this.method,
      thumbnailSize: this.thumbnailSize,
      thumbnailRadius: this.thumbnailRadius,
      largeThumbFullResThreshold: this.largeThumbFullResThreshold,
      masonryItemPadding: this.masonryItemPadding,
      thumbnailShape: this.thumbnailShape,
      upscaleMode: this.upscaleMode,
      galleryVideoPlaybackMode: this.galleryVideoPlaybackMode,
      showTreeConnectorLines: this.showTreeConnectorLines,
      hotkeyMap: { ...this.hotkeyMap },
      isThumbnailFilenameOverlayEnabled: this.isThumbnailFilenameOverlayEnabled,
      thumbnailTagOverlayMode: this.thumbnailTagOverlayMode,
      inheritedTagsVisibilityMode: this.inheritedTagsVisibilityMode,
      isThumbnailResolutionOverlayEnabled: this.isThumbnailResolutionOverlayEnabled,
      isThumbnailTagCountOverlayEnabled: this.isThumbnailTagCountOverlayEnabled,
      autoDisableBulkTagNames: this.autoDisableBulkTagNames.slice(),
      bulkAutoRemoveStrings: this.bulkAutoRemoveStrings.slice(),
      slideInspectorWidth: this.slideInspectorWidth,
      overviewInspectorWidth: this.overviewInspectorWidth,
      isRefreshLocationsStartupEnabled: this.isRefreshLocationsStartupEnabled,
      isRememberSearchEnabled: this.isRememberSearchEnabled,
      isSlideMode: this.isSlideMode,
      firstItem: this.firstItem,
      searchRootGroup: this.searchRootGroup.serialize(this.rootStore),
      recentlyUsedTags: Array.from(this.recentlyUsedTags, (t) => t.id),
      recentlyUsedTagsMaxLength: this.recentlyUsedTagsMaxLength,
      isClearTagSelectorsOnSelectEnabled: this.isClearTagSelectorsOnSelectEnabled,
      isIncludeSubtagsOnMatchEnabled: this.isIncludeSubtagsOnMatchEnabled,
    };
    return preferences;
  }

  clearPersistentPreferences(): void {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  }

  /////////////////// Helper methods ///////////////////
  @action.bound clearSelection(): void {
    this.tagSelection.clear();
    this.fileSelection.clear();
  }

  getFirstSelectedFileId(): ID | undefined {
    return this.firstSelectedFile?.id;
  }

  @computed get firstSelectedFile(): ClientFile | undefined {
    for (const file of this.fileSelection) {
      return file;
    }
    return undefined;
  }

  /**
   * File shown by the selection-driven panels: the selected file while the view
   * is not empty, else the first file in view. Single guard for the inspector,
   * the file info panel and the docked editor surfaces.
   */
  @computed get focusedFile(): ClientFile | undefined {
    return this.firstFileInView ? this.firstSelectedFile ?? this.firstFileInView : undefined;
  }

  @computed get firstItemIndex(): number {
    this.rootStore.fileStore.fileDimensions.length; // Touch fileDimencions to re-compute when number of files change.
    if (this.firstItem) {
      return this.rootStore.fileStore.getIndex(this.firstItem.id) ?? 0;
    }
    return 0;
  }

  /** Return {@link UiStore.firstItemIndex}: first item visible in viewport, and the current item in SlideMode */
  @computed get firstFileInView(): ClientFile | undefined {
    this.rootStore.fileStore.fileListLastRefetch; // touch for reactivity
    return this.firstItem ? this.rootStore.fileStore.get(this.firstItem.id) : undefined;
  }

  @action private viewAllContent(): void {
    if (this.rootStore.fileStore.showsQueryContent) {
      this.rootStore.fileStore.fetchAllFiles();
    }
  }

  @action private viewQueryContent(): void {
    this.rootStore.fileStore.fetchFilesByQuery();
  }
}

export default UiStore;
