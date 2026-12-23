import { ipcRenderer } from 'electron';
import path from 'path';
import {
  ADD_TAGS_TO_FILE,
  APP_FOCUS_CHANGED,
  CHECK_FOR_UPDATES,
  CLEAR_DATABASE,
  CLEAR_SHARED_LOCAL_STORAGE,
  CLOSED_PREVIEW_WINDOW,
  DOCK_FLOAT_CLOSE,
  DOCK_FLOAT_CLOSED,
  DOCK_FLOAT_DISPLAYS_CHANGED,
  DOCK_FLOAT_FOCUSED,
  DOCK_FLOAT_GET_CURSOR,
  DOCK_FLOAT_GET_DISPLAYS,
  DOCK_FLOAT_GET_MAIN_BOUNDS,
  DOCK_FLOAT_READY,
  DOCK_FLOAT_SET_BOUNDS,
  DOCK_FLOAT_SET_OPACITY,
  DOCK_FLOAT_SET_VISIBLE,
  DOCK_FLOAT_TOGGLE_DEVTOOLS,
  DIALOG_WINDOW_CLOSE,
  DIALOG_WINDOW_CLOSED,
  DIALOG_WINDOW_GET_OWNER_LAYOUT,
  DIALOG_WINDOW_READY,
  DRAG_EXPORT,
  DialogWindowOwnerLayoutMessage,
  DisplayWorkAreaMessage,
  DockFloatBoundsMessage,
  DockFloatCursorMessage,
  DockFloatFocusMessage,
  DockFloatIdMessage,
  DockFloatMainBoundsMessage,
  DockFloatOpacityMessage,
  DockFloatVisibilityMessage,
  FULL_SCREEN_CHANGED,
  GET_PATH,
  GET_SHARED_LOCAL_STORAGE,
  GET_TAGS,
  GET_VERSION,
  SEED_SHARED_LOCAL_STORAGE_ITEM,
  GET_ZOOM_FACTOR,
  AddTagsToFileMessage,
  ClipServerEnabledMessage,
  DragExportMessage,
  ImportExternalImageMessage,
  IMPORT_EXTERNAL_IMAGE,
  INITIALIZED,
  PreviewFilesMessage,
  RunInBackgroundMessage,
  StoreFileMessage,
  StoreFileReplyMessage,
  IS_APP_FOCUSED,
  IS_CHECK_UPDATES_ON_STARTUP_ENABLED,
  IS_CLIP_SERVER_RUNNING,
  IS_FULL_SCREEN,
  IS_MAXIMIZED,
  IS_RUNNING_IN_BACKGROUND,
  TagsMessage,
  ThemeMessage,
  MESSAGE_BOX,
  MESSAGE_BOX_SYNC,
  OPEN_DIALOG,
  RECEIEVE_PREVIEW_FILES,
  RECEIVE_TAGS,
  RELOAD,
  RECREATE_WINDOW,
  RECREATE_RENDERER,
  REMOVE_SHARED_LOCAL_STORAGE_ITEM,
  SEND_PREVIEW_FILES,
  SET_CLIP_SERVER_ENABLED,
  SET_CLIP_SERVER_IMPORT_LOCATION,
  SET_FULL_SCREEN,
  SET_RUN_IN_BACKGROUND,
  SET_SHARED_LOCAL_STORAGE_ITEM,
  SET_THEME,
  SET_ZOOM_FACTOR,
  STORE_FILE,
  STORE_FILE_REPLY,
  SYSTEM_PATHS,
  TOGGLE_CHECK_UPDATES_ON_STARTUP,
  TOGGLE_DEV_TOOLS,
  TRASH_FILE,
  WindowSystemButtonPress,
  WINDOW_BLUR,
  WINDOW_FOCUS,
  WINDOW_MAXIMIZE,
  WINDOW_SYSTEM_BUTTON_PRESS,
  WINDOW_UNMAXIMIZE,
  CONSOLE_MESSAGE,
} from './messages';

export class RendererMessenger {
  static initialized = () => ipcRenderer.send(INITIALIZED);

  static clearDatabase = () => ipcRenderer.send(CLEAR_DATABASE);

  static toggleDevTools = () => ipcRenderer.send(TOGGLE_DEV_TOOLS);

  static reload = (frontEndOnly?: boolean) => ipcRenderer.send(RELOAD, frontEndOnly);

  static onf5Reload = (cb: (frontEndOnly?: boolean) => void) =>
    ipcRenderer.on(RELOAD, (_, frontEndOnly) => cb(frontEndOnly));

  static recreateWindow = () => ipcRenderer.send(RECREATE_WINDOW);

  static onRecreateRenderer = (cb: () => void) => ipcRenderer.on(RECREATE_RENDERER, cb);

  static showOpenDialog = (
    options: Electron.OpenDialogOptions,
  ): Promise<Electron.OpenDialogReturnValue> => ipcRenderer.invoke(OPEN_DIALOG, options);

  static showMessageBox = (
    options: Electron.MessageBoxOptions,
  ): Promise<Electron.MessageBoxReturnValue> => ipcRenderer.invoke(MESSAGE_BOX, options);

  static showMessageBoxSync = (options: Electron.MessageBoxSyncOptions): Promise<number> =>
    ipcRenderer.invoke(MESSAGE_BOX_SYNC, options);

  static getPath = (name: SYSTEM_PATHS): Promise<string> => ipcRenderer.invoke(GET_PATH, name);

  static trashFile = (absolutePath: string): Promise<Error | undefined> =>
    ipcRenderer.invoke(TRASH_FILE, absolutePath);

  static setFullScreen = (isFullScreen: boolean) =>
    ipcRenderer.invoke(SET_FULL_SCREEN, isFullScreen);

  static isFullScreen = (): boolean => ipcRenderer.sendSync(IS_FULL_SCREEN);

  static onFullScreenChanged = (cb: (val: boolean) => void) =>
    ipcRenderer.on(FULL_SCREEN_CHANGED, (_, val: boolean) => cb(val));

  static onSetZoomFactor = (cb: (level: number) => void) =>
    ipcRenderer.on(SET_ZOOM_FACTOR, (_, level) => cb(level));

  static setZoomFactor = (level: number) => ipcRenderer.invoke(SET_ZOOM_FACTOR, level);

  static getZoomFactor = (): number => ipcRenderer.sendSync(GET_ZOOM_FACTOR);

  static onGetTags = (fetchTags: () => Promise<TagsMessage>) =>
    ipcRenderer.on(GET_TAGS, async () => {
      const msg = await fetchTags();
      ipcRenderer.send(RECEIVE_TAGS, msg);
    });

  static isClipServerEnabled = (): boolean => ipcRenderer.sendSync(IS_CLIP_SERVER_RUNNING);

  static setClipServerImportLocation = (dir: string): Promise<void> =>
    ipcRenderer.invoke(SET_CLIP_SERVER_IMPORT_LOCATION, dir);

  static isRunningInBackground = (): boolean => ipcRenderer.sendSync(IS_RUNNING_IN_BACKGROUND);

  static setClipServerEnabled = (msg: ClipServerEnabledMessage) =>
    ipcRenderer.send(SET_CLIP_SERVER_ENABLED, msg);

  static setTheme = (msg: ThemeMessage) => ipcRenderer.send(SET_THEME, msg);

  static setRunInBackground = (msg: RunInBackgroundMessage) =>
    ipcRenderer.send(SET_RUN_IN_BACKGROUND, msg);

  static storeFile = (msg: StoreFileMessage): Promise<StoreFileReplyMessage> => {
    ipcRenderer.send(STORE_FILE, msg);
    return new Promise<StoreFileReplyMessage>((resolve) =>
      ipcRenderer.once(STORE_FILE_REPLY, (_, msg: StoreFileReplyMessage) => resolve(msg)),
    );
  };

  static startDragExport = (msg: DragExportMessage) => ipcRenderer.send(DRAG_EXPORT, msg);

  static onImportExternalImage = (cb: (msg: ImportExternalImageMessage) => void) =>
    ipcRenderer.on(IMPORT_EXTERNAL_IMAGE, (_, msg: ImportExternalImageMessage) => cb(msg));

  static onAddTagsToFile = (cb: (msg: AddTagsToFileMessage) => void) =>
    ipcRenderer.on(ADD_TAGS_TO_FILE, (_, msg: AddTagsToFileMessage) => cb(msg));

  static sendPreviewFiles = (msg: PreviewFilesMessage) => {
    ipcRenderer.send(SEND_PREVIEW_FILES, msg);
  };

  static onReceivePreviewFiles = (cb: (msg: PreviewFilesMessage) => void) =>
    ipcRenderer.on(RECEIEVE_PREVIEW_FILES, (_, msg: PreviewFilesMessage) => cb(msg));

  static onClosedPreviewWindow = (cb: () => void) => ipcRenderer.on(CLOSED_PREVIEW_WINDOW, cb);

  static onMaximize = (cb: () => void) => {
    ipcRenderer.on(WINDOW_MAXIMIZE, cb);
    return () => ipcRenderer.removeListener(WINDOW_MAXIMIZE, cb);
  };

  static onUnmaximize = (cb: () => void) => {
    ipcRenderer.on(WINDOW_UNMAXIMIZE, cb);
    return () => ipcRenderer.removeListener(WINDOW_UNMAXIMIZE, cb);
  };

  static onFocus = (cb: () => void) => {
    ipcRenderer.on(WINDOW_FOCUS, cb);
    return () => ipcRenderer.removeListener(WINDOW_FOCUS, cb);
  };

  static onBlur = (cb: () => void) => {
    ipcRenderer.on(WINDOW_BLUR, cb);
    return () => ipcRenderer.removeListener(WINDOW_BLUR, cb);
  };

  static isAppFocused = (): boolean => ipcRenderer.sendSync(IS_APP_FOCUSED);

  static onAppFocusChanged = (cb: (focused: boolean) => void) => {
    const listener = (_: Electron.IpcRendererEvent, focused: boolean) => cb(focused);
    ipcRenderer.on(APP_FOCUS_CHANGED, listener);
    return () => ipcRenderer.removeListener(APP_FOCUS_CHANGED, listener);
  };

  static getSharedLocalStorage = (): Record<string, string> =>
    ipcRenderer.sendSync(GET_SHARED_LOCAL_STORAGE);

  static seedSharedLocalStorageItem = (key: string, value: string): boolean =>
    ipcRenderer.sendSync(SEED_SHARED_LOCAL_STORAGE_ITEM, key, value) === true;

  static setSharedLocalStorageItem = (key: string, value: string): void => {
    ipcRenderer.sendSync(SET_SHARED_LOCAL_STORAGE_ITEM, key, value);
  };

  static removeSharedLocalStorageItem = (key: string): void => {
    ipcRenderer.sendSync(REMOVE_SHARED_LOCAL_STORAGE_ITEM, key);
  };

  static clearSharedLocalStorage = (): void => {
    ipcRenderer.sendSync(CLEAR_SHARED_LOCAL_STORAGE);
  };

  static pressWindowSystemButton = (button: WindowSystemButtonPress) =>
    ipcRenderer.send(WINDOW_SYSTEM_BUTTON_PRESS, button);

  static isMaximized = (): boolean => ipcRenderer.sendSync(IS_MAXIMIZED);

  static getVersion = (): string => ipcRenderer.sendSync(GET_VERSION);

  static checkForUpdates = async () => ipcRenderer.invoke(CHECK_FOR_UPDATES);

  static isCheckUpdatesOnStartupEnabled = (): boolean =>
    ipcRenderer.sendSync(IS_CHECK_UPDATES_ON_STARTUP_ENABLED);

  static toggleCheckUpdatesOnStartup = (): void =>
    ipcRenderer.send(TOGGLE_CHECK_UPDATES_ON_STARTUP);

  static getDefaultThumbnailDirectory = async () => {
    const userDataPath = await RendererMessenger.getPath('temp');
    return path.join(userDataPath, 'Allusion', 'thumbnails');
  };

  static getDefaultLogsDirectory = async () => {
    const userDataPath = await RendererMessenger.getPath('userData');
    return path.join(userDataPath, 'logs');
  };

  static getDefaultBackupDirectory = async () => {
    const userDataPath = await RendererMessenger.getPath('userData');
    return path.join(userDataPath, 'backups');
  };

  static getThemesDirectory = async () => {
    const userDataPath = await RendererMessenger.getPath('userData');
    return path.join(userDataPath, 'themes');
  };

  static getWatcherSnapshotsDirectory = async () => {
    const userDataPath = await RendererMessenger.getPath('userData');
    return path.join(userDataPath, 'watcher_snapshots');
  };

  static sendConsoleMessage = (
    type: 'log' | 'info' | 'error' | 'warn' | 'debug',
    message: string,
  ) => ipcRenderer.send(CONSOLE_MESSAGE, { type, message });

  /** Announces a mounted float document; the main process applies bounds and shows it. */
  static dockFloatReady = (msg: DockFloatBoundsMessage) => ipcRenderer.send(DOCK_FLOAT_READY, msg);

  /** Asks the main process to move/resize a float window (DIP screen bounds). */
  static dockFloatSetBounds = (msg: DockFloatBoundsMessage) =>
    ipcRenderer.send(DOCK_FLOAT_SET_BOUNDS, msg);

  /** Asks the main process to close a float window. */
  static dockFloatClose = (msg: DockFloatIdMessage) => ipcRenderer.send(DOCK_FLOAT_CLOSE, msg);

  static onDockFloatClosed = (cb: (msg: DockFloatIdMessage) => void) =>
    ipcRenderer.on(DOCK_FLOAT_CLOSED, (_, msg: DockFloatIdMessage) => cb(msg));

  static onDockFloatFocused = (cb: (msg: DockFloatFocusMessage) => void) =>
    ipcRenderer.on(DOCK_FLOAT_FOCUSED, (_, msg: DockFloatFocusMessage) => cb(msg));

  static onDockFloatDisplaysChanged = (cb: () => void) =>
    ipcRenderer.on(DOCK_FLOAT_DISPLAYS_CHANGED, () => cb());

  /** Every display work area in DIP screen coordinates. */
  static getDisplayWorkAreas = (): Promise<DisplayWorkAreaMessage[]> =>
    ipcRenderer.invoke(DOCK_FLOAT_GET_DISPLAYS);

  /** Best-effort dim of a dragged float so the dock preview stays readable. */
  static dockFloatSetOpacity = (msg: DockFloatOpacityMessage) =>
    ipcRenderer.send(DOCK_FLOAT_SET_OPACITY, msg);

  /** Main-window content bounds and zoom, for screen -> main client mapping. */
  static getDockFloatMainBounds = (): Promise<DockFloatMainBoundsMessage> =>
    ipcRenderer.invoke(DOCK_FLOAT_GET_MAIN_BOUNDS);

  /** Desktop cursor position in DIP screen coordinates (drag fallback). */
  static getDockFloatCursor = (): Promise<DockFloatCursorMessage> =>
    ipcRenderer.invoke(DOCK_FLOAT_GET_CURSOR);

  /** Shows or hides a provisional drag float in place. */
  static dockFloatSetVisible = (msg: DockFloatVisibilityMessage) =>
    ipcRenderer.send(DOCK_FLOAT_SET_VISIBLE, msg);

  /** Toggles Chrome DevTools for one float window. */
  static dockFloatToggleDevTools = (msg: DockFloatIdMessage) =>
    ipcRenderer.send(DOCK_FLOAT_TOGGLE_DEVTOOLS, msg);

  /** Main-window bounds, display work area and dialog zoom. */
  static getDialogWindowOwnerLayout = (): Promise<DialogWindowOwnerLayoutMessage> =>
    ipcRenderer.invoke(DIALOG_WINDOW_GET_OWNER_LAYOUT);

  /** Announces the mounted dialog host; the main process shows the overlay. */
  static dialogWindowReady = () => ipcRenderer.send(DIALOG_WINDOW_READY);

  /** Asks the main process to close the dialog window. */
  static dialogWindowClose = () => ipcRenderer.send(DIALOG_WINDOW_CLOSE);

  static onDialogWindowClosed = (cb: () => void) =>
    ipcRenderer.on(DIALOG_WINDOW_CLOSED, () => cb());
}
