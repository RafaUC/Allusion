import { BrowserWindow, ipcMain, WebContents } from 'electron';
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
  DOCK_FLOAT_READY,
  DOCK_FLOAT_SET_BOUNDS,
  DOCK_FLOAT_SET_OPACITY,
  DOCK_FLOAT_SET_VISIBLE,
  DOCK_FLOAT_TOGGLE_DEVTOOLS,
  DIALOG_WINDOW_CLOSE,
  DIALOG_WINDOW_CLOSED,
  DIALOG_WINDOW_READY,
  DRAG_EXPORT,
  DockFloatBoundsMessage,
  DockFloatFocusMessage,
  DockFloatIdMessage,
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
  IS_APP_FOCUSED,
  PreviewFilesMessage,
  RunInBackgroundMessage,
  StoreFileMessage,
  StoreFileReplyMessage,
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

export class MainMessenger {
  static onceInitialized = async (): Promise<unknown> => {
    return new Promise((resolve) => ipcMain.once(INITIALIZED, resolve));
  };

  static onClearDatabase = (cb: () => void) => ipcMain.on(CLEAR_DATABASE, cb);

  static onToggleDevTools = (cb: () => void) => ipcMain.on(TOGGLE_DEV_TOOLS, cb);

  static f5Reload = (wc: WebContents, frontEndOnly?: boolean) => wc.send(RELOAD, frontEndOnly);

  static onReload = (cb: (frontEndOnly?: boolean) => void) =>
    ipcMain.on(RELOAD, (_, frontEndOnly) => cb(frontEndOnly));

  static onRecreateWindow = (cb: () => void) => ipcMain.on(RECREATE_WINDOW, cb);

  // Asks the renderer to run its recreate pipeline (close stores, then recreate).
  static recreateRenderer = (wc: WebContents) => wc.send(RECREATE_RENDERER);

  static onOpenDialog = (dialog: Electron.Dialog) =>
    ipcMain.handle(OPEN_DIALOG, (e, options) => {
      const bw = BrowserWindow.fromWebContents(e.sender);
      return bw ? dialog.showOpenDialog(bw, options) : dialog.showOpenDialog(options);
    });

  static onMessageBox = (dialog: Electron.Dialog) =>
    ipcMain.handle(MESSAGE_BOX, (e, options) => {
      const bw = BrowserWindow.fromWebContents(e.sender);
      return bw ? dialog.showMessageBox(bw, options) : dialog.showMessageBox(options);
    });

  static onMessageBoxSync = (dialog: Electron.Dialog) =>
    ipcMain.handle(MESSAGE_BOX_SYNC, (e, options) => {
      const bw = BrowserWindow.fromWebContents(e.sender);
      return bw ? dialog.showMessageBoxSync(bw, options) : dialog.showMessageBoxSync(options);
    });

  static onGetPath = (cb: (name: SYSTEM_PATHS) => string) =>
    ipcMain.handle(GET_PATH, (_, name) => cb(name));

  static onGetSharedLocalStorage = (cb: () => Record<string, string>) =>
    ipcMain.on(GET_SHARED_LOCAL_STORAGE, (e) => (e.returnValue = cb()));

  static onSeedSharedLocalStorageItem = (cb: (key: string, value: string) => boolean) =>
    ipcMain.on(SEED_SHARED_LOCAL_STORAGE_ITEM, (e, key, value) => {
      e.returnValue = typeof key === 'string' && typeof value === 'string' ? cb(key, value) : false;
    });

  static onSetSharedLocalStorageItem = (cb: (key: string, value: string) => void) =>
    ipcMain.on(SET_SHARED_LOCAL_STORAGE_ITEM, (e, key, value) => {
      if (typeof key === 'string' && typeof value === 'string') {
        cb(key, value);
      }
      e.returnValue = null;
    });

  static onRemoveSharedLocalStorageItem = (cb: (key: string) => void) =>
    ipcMain.on(REMOVE_SHARED_LOCAL_STORAGE_ITEM, (e, key) => {
      if (typeof key === 'string') {
        cb(key);
      }
      e.returnValue = null;
    });

  static onClearSharedLocalStorage = (cb: () => void) =>
    ipcMain.on(CLEAR_SHARED_LOCAL_STORAGE, (e) => {
      cb();
      e.returnValue = null;
    });

  static onTrashFile = (cb: (absolutePath: string) => Promise<void>) =>
    ipcMain.handle(TRASH_FILE, async (_, absolutePath) => {
      try {
        await cb(absolutePath);
      } catch (e) {
        return e;
      }
    });

  static onSetFullScreen = (cb: (isFullScreen: boolean) => void) =>
    ipcMain.handle(SET_FULL_SCREEN, (_, isFullScreen) => cb(isFullScreen));

  static onIsFullScreen = (cb: () => boolean) =>
    ipcMain.on(IS_FULL_SCREEN, (e) => (e.returnValue = cb()));

  static fullscreenChanged = (wc: WebContents, isFullScreen: boolean) =>
    wc.send(FULL_SCREEN_CHANGED, isFullScreen);

  static onSetZoomFactor = (cb: (level: number) => void) =>
    ipcMain.handle(SET_ZOOM_FACTOR, (_, level) => cb(level));

  static setZoomFactor = (wc: WebContents, val: number) => wc.send(SET_ZOOM_FACTOR, val);

  static onGetZoomFactor = (cb: () => number) =>
    ipcMain.on(GET_ZOOM_FACTOR, (e) => (e.returnValue = cb()));

  static getTags = async (wc: WebContents): Promise<TagsMessage> => {
    wc.send(GET_TAGS);
    return new Promise((resolve) =>
      ipcMain.once(RECEIVE_TAGS, (_, msg: TagsMessage) => resolve(msg)),
    );
  };

  static onSetClipServerEnabled = (cb: (msg: ClipServerEnabledMessage) => void) =>
    ipcMain.on(SET_CLIP_SERVER_ENABLED, (_, msg: ClipServerEnabledMessage) => cb(msg));

  static onSetClipServerImportLocation = (cb: (dir: string) => void) =>
    ipcMain.handle(SET_CLIP_SERVER_IMPORT_LOCATION, (_, dir) => cb(dir));

  static onSetTheme = (cb: (msg: ThemeMessage) => void) =>
    ipcMain.on(SET_THEME, (_, msg: ThemeMessage) => cb(msg));

  static onSetRunningInBackground = (cb: (msg: RunInBackgroundMessage) => void) =>
    ipcMain.on(SET_RUN_IN_BACKGROUND, (_, msg: RunInBackgroundMessage) => cb(msg));

  static onIsClipServerRunning = (cb: () => boolean) =>
    ipcMain.on(IS_CLIP_SERVER_RUNNING, (e) => (e.returnValue = cb()));

  static onIsRunningInBackground = (cb: () => boolean) =>
    ipcMain.on(IS_RUNNING_IN_BACKGROUND, (e) => (e.returnValue = cb()));

  static sendPreviewFiles = (wc: WebContents, msg: PreviewFilesMessage) =>
    wc.send(RECEIEVE_PREVIEW_FILES, msg);

  static sendImportExternalImage = (wc: WebContents, msg: ImportExternalImageMessage) =>
    wc.send(IMPORT_EXTERNAL_IMAGE, msg);

  static sendAddTagsToFile = (wc: WebContents, msg: AddTagsToFileMessage) =>
    wc.send(ADD_TAGS_TO_FILE, msg);

  static onSendPreviewFiles = (cb: (msg: PreviewFilesMessage) => void) =>
    ipcMain.on(SEND_PREVIEW_FILES, (_, msg: PreviewFilesMessage) => cb(msg));

  static sendClosedPreviewWindow = (wc: WebContents) => wc.send(CLOSED_PREVIEW_WINDOW);

  static onStoreFile = (getDownloadPath: (msg: StoreFileMessage) => Promise<string>) =>
    ipcMain.on(STORE_FILE, async (e, msg: StoreFileMessage) => {
      const downloadPath = await getDownloadPath(msg);
      e.sender.send(STORE_FILE_REPLY, { downloadPath } as StoreFileReplyMessage);
    });

  static onDragExport = (cb: (msg: DragExportMessage) => void) =>
    ipcMain.on(DRAG_EXPORT, (_, msg: DragExportMessage) => cb(msg));

  static maximize = (wc: WebContents) => wc.send(WINDOW_MAXIMIZE);

  static unmaximize = (wc: WebContents) => wc.send(WINDOW_UNMAXIMIZE);

  static focus = (wc: WebContents) => wc.send(WINDOW_FOCUS);

  static blur = (wc: WebContents) => wc.send(WINDOW_BLUR);

  static sendAppFocusChanged = (wc: WebContents, focused: boolean) =>
    wc.send(APP_FOCUS_CHANGED, focused);

  static onIsAppFocused = (cb: () => boolean) =>
    ipcMain.on(IS_APP_FOCUSED, (e) => (e.returnValue = cb()));

  static onWindowSystemButtonPressed = (cb: (button: WindowSystemButtonPress) => void) =>
    ipcMain.on(WINDOW_SYSTEM_BUTTON_PRESS, (_, button: WindowSystemButtonPress) => cb(button));

  static onIsMaximized = (cb: () => boolean) =>
    ipcMain.on(IS_MAXIMIZED, (e) => (e.returnValue = cb()));

  static onGetVersion = (cb: () => string) =>
    ipcMain.on(GET_VERSION, (e) => (e.returnValue = cb()));

  static onCheckForUpdates = (cb: () => void) => ipcMain.handle(CHECK_FOR_UPDATES, cb);

  static onToggleCheckUpdatesOnStartup = (cb: () => void) =>
    ipcMain.on(TOGGLE_CHECK_UPDATES_ON_STARTUP, cb);

  static onIsCheckUpdatesOnStartupEnabled = (cb: () => boolean) =>
    ipcMain.on(IS_CHECK_UPDATES_ON_STARTUP_ENABLED, (e) => (e.returnValue = cb()));

  static onConsoleMessage = (
    cb: (type: 'log' | 'info' | 'error' | 'warn' | 'debug', message: string) => void,
  ) => ipcMain.on(CONSOLE_MESSAGE, (_, { type, message }) => cb(type, message));

  static onDockFloatReady = (cb: (msg: DockFloatBoundsMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_READY, (_, msg: DockFloatBoundsMessage) => cb(msg));

  static onDockFloatSetBounds = (cb: (msg: DockFloatBoundsMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_SET_BOUNDS, (_, msg: DockFloatBoundsMessage) => cb(msg));

  static onDockFloatClose = (cb: (msg: DockFloatIdMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_CLOSE, (_, msg: DockFloatIdMessage) => cb(msg));

  static onDockFloatSetOpacity = (cb: (msg: DockFloatOpacityMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_SET_OPACITY, (_, msg: DockFloatOpacityMessage) => cb(msg));

  static onDockFloatSetVisible = (cb: (msg: DockFloatVisibilityMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_SET_VISIBLE, (_, msg: DockFloatVisibilityMessage) => cb(msg));

  static onDockFloatToggleDevTools = (cb: (msg: DockFloatIdMessage) => void) =>
    ipcMain.on(DOCK_FLOAT_TOGGLE_DEVTOOLS, (_, msg: DockFloatIdMessage) => cb(msg));

  static sendDockFloatClosed = (wc: WebContents, msg: DockFloatIdMessage) =>
    wc.send(DOCK_FLOAT_CLOSED, msg);

  static sendDockFloatFocused = (wc: WebContents, msg: DockFloatFocusMessage) =>
    wc.send(DOCK_FLOAT_FOCUSED, msg);

  static sendDockFloatDisplaysChanged = (wc: WebContents) => wc.send(DOCK_FLOAT_DISPLAYS_CHANGED);

  static onDialogWindowReady = (cb: () => void) => ipcMain.on(DIALOG_WINDOW_READY, () => cb());

  static onDialogWindowClose = (cb: () => void) => ipcMain.on(DIALOG_WINDOW_CLOSE, () => cb());

  static sendDialogWindowClosed = (wc: WebContents) => wc.send(DIALOG_WINDOW_CLOSED);
}
