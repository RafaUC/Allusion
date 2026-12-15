import { IImportItem } from '../clipper/server';
import { ID } from '../api/id';
import { TagDTO } from '../api/tag';
import { ViewMethod } from '../frontend/stores/UiStore';

/**
 * All types of messages between the main and renderer process in one place, with type safety.
 */
export type SYSTEM_PATHS =
  | 'home'
  | 'appData'
  | 'userData'
  | 'temp'
  | 'exe'
  | 'module'
  | 'desktop'
  | 'documents'
  | 'downloads'
  | 'music'
  | 'pictures'
  | 'videos'
  | 'logs';

/////////////////// General ////////////////////
export const INITIALIZED = 'INITIALIZED';
export const CLEAR_DATABASE = 'CLEAR_DATABASE';
export const TOGGLE_DEV_TOOLS = 'TOGGLE_DEV_TOOLS';
export const RELOAD = 'RELOAD';
export const RECREATE_WINDOW = 'RECREATE_WINDOW';
export const RECREATE_RENDERER = 'RECREATE_RENDERER';
export const OPEN_DIALOG = 'OPEN_DIALOG';
export const MESSAGE_BOX = 'MESSAGE_BOX';
export const MESSAGE_BOX_SYNC = 'MESSAGE_BOX_SYNC';
export const GET_PATH = 'GET_PATH';
export const TRASH_FILE = 'TRASH_FILE';
export const SET_FULL_SCREEN = 'SET_FULL_SCREEN';
export const IS_FULL_SCREEN = 'IS_FULL_SCREEN';
export const FULL_SCREEN_CHANGED = 'FULL_SCREEN_CHANGED';
export const SET_ZOOM_FACTOR = 'SET_ZOOM_FACTOR';
export const GET_ZOOM_FACTOR = 'GET_ZOOM_FACTOR';
export const WINDOW_MAXIMIZE = 'WINDOW_MAXIMIZE';
export const WINDOW_UNMAXIMIZE = 'WINDOW_UNMAXIMIZE';
export const WINDOW_FOCUS = 'WINDOW_FOCUS';
export const WINDOW_BLUR = 'WINDOW_BLUR';
export const IS_MAXIMIZED = 'IS_MAXIMIZED';

/////////////////// Window system buttons ////////////////////
export const WINDOW_SYSTEM_BUTTON_PRESS = 'WINDOW_SYSTEM_BUTTON_PRESS';
export const enum WindowSystemButtonPress {
  Minimize,
  Restore,
  Maximize,
  Close,
}

//////// Main proces (browser extension) ////////
export const GET_TAGS = 'GET_TAGS';
export const RECEIVE_TAGS = 'RECEIVE_TAGS';
export type TagsMessage = {
  tags: TagDTO[];
};

export const STORE_FILE = 'STORE_FILE';
export type StoreFileMessage = {
  directory: string;
  filenameWithExt: string;
  imgBase64: string;
};

export const STORE_FILE_REPLY = 'STORE_FILE_REPLY';
export type StoreFileReplyMessage = {
  downloadPath: string;
};

export const IMPORT_EXTERNAL_IMAGE = 'IMPORT_EXTERNAL_IMAGE';
export type ImportExternalImageMessage = {
  item: IImportItem;
};

export const ADD_TAGS_TO_FILE = 'ADD_TAGS_TO_FILE';
export type AddTagsToFileMessage = {
  item: IImportItem;
};

//////////////// Preview window ////////////////
export const CLOSED_PREVIEW_WINDOW = 'CLOSED_PREVIEW_WINDOW';

export const SEND_PREVIEW_FILES = 'SEND_PREVIEW_FILES_MESSAGE';
export const RECEIEVE_PREVIEW_FILES = 'RECEIEVE_PREVIEW_FILES_MESSAGE';
export type PreviewFilesMessage = {
  ids: ID[];
  activeImgId?: ID;
  thumbnailDirectory: string;
  viewMethod: ViewMethod;
};

/////////////// Drag n drop export ///////////////
export const DRAG_EXPORT = 'DRAG_EXPORT';
export type DragExportMessage = string[];

//////////////////// Settings ////////////////////
export const IS_CLIP_SERVER_RUNNING = 'IS_CLIP_SERVER_RUNNING';
export const SET_CLIP_SERVER_ENABLED = 'SET_CLIP_SERVER_ENABLED';
export const SET_CLIP_SERVER_IMPORT_LOCATION = 'SET_CLIP_SERVER_IMPORT_LOCATION';
export type ClipServerEnabledMessage = {
  isClipServerRunning: boolean;
};

export const SET_THEME = 'SET_THEME';
export type ThemeMessage = {
  theme: 'light' | 'dark';
};

export const IS_RUNNING_IN_BACKGROUND = 'IS_RUN_IN_BACKGROUND';
export const SET_RUN_IN_BACKGROUND = 'SET_RUN_IN_BACKGROUND';
export type RunInBackgroundMessage = {
  isRunInBackground: boolean;
};

export const GET_VERSION = 'GET_VERSION';
export const CHECK_FOR_UPDATES = 'CHECK_FOR_UPDATES';
export const TOGGLE_CHECK_UPDATES_ON_STARTUP = 'TOGGLE_CHECK_UPDATES_ON_STARTUP';
export const IS_CHECK_UPDATES_ON_STARTUP_ENABLED = 'IS_CHECK_UPDATES_ON_STARTUP_ENABLED';
export const CONSOLE_MESSAGE = 'CONSOLE_MESSAGE';

////////////////// Dock float windows //////////////////
/** Frame-name prefix required for float windows; anything else is denied. */
export const DOCK_FLOAT_FRAME_PREFIX = 'dock-float-';

export type DockFloatBoundsMessage = {
  floatId: string;
  bounds: { x: number; y: number; width: number; height: number };
  /**
   * Whether the shown float should take focus. Provisional drag floats (Task
   * 4.3) are shown without stealing the keyboard from the document that owns
   * the pointer capture.
   */
  focus?: boolean;
};

export type DockFloatOpacityMessage = {
  floatId: string;
  opacity: number;
};

/** Main-window content origin/size plus zoom, for screen -> client mapping. */
export type DockFloatMainBoundsMessage = {
  bounds: { x: number; y: number; width: number; height: number };
  zoom: number;
};

/** Desktop cursor position in DIP screen coordinates (drag fallback). */
export type DockFloatCursorMessage = {
  x: number;
  y: number;
};

export type DockFloatFocusMessage = {
  floatId: string;
  focused: boolean;
};

export type DockFloatIdMessage = {
  floatId: string;
};

export type DockFloatVisibilityMessage = {
  floatId: string;
  visible: boolean;
};

export type DisplayWorkAreaMessage = {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Renderer announces a float document is mounted; the main process shows it. */
export const DOCK_FLOAT_READY = 'DOCK_FLOAT_READY';
/** Main process applied bounds to the hidden float. */
export const DOCK_FLOAT_SET_BOUNDS = 'DOCK_FLOAT_SET_BOUNDS';
/** Renderer asks the main process to close a float window. */
export const DOCK_FLOAT_CLOSE = 'DOCK_FLOAT_CLOSE';
/** Main process reports the float window closed (OS close, quit, reload). */
export const DOCK_FLOAT_CLOSED = 'DOCK_FLOAT_CLOSED';
/** Main process reports focus changes for a float window. */
export const DOCK_FLOAT_FOCUSED = 'DOCK_FLOAT_FOCUSED';
/** Renderer asks for every display work area (DIP screen coordinates). */
export const DOCK_FLOAT_GET_DISPLAYS = 'DOCK_FLOAT_GET_DISPLAYS';
/** Renderer asks the dragged float to dim while the dock preview shows. */
export const DOCK_FLOAT_SET_OPACITY = 'DOCK_FLOAT_SET_OPACITY';
/** Renderer asks for the main window content bounds and zoom factor. */
export const DOCK_FLOAT_GET_MAIN_BOUNDS = 'DOCK_FLOAT_GET_MAIN_BOUNDS';
/** Renderer polls the desktop cursor when a drag document stops reporting. */
export const DOCK_FLOAT_GET_CURSOR = 'DOCK_FLOAT_GET_CURSOR';
/** Renderer hides or reshows a provisional drag float without closing it. */
export const DOCK_FLOAT_SET_VISIBLE = 'DOCK_FLOAT_SET_VISIBLE';
/** Renderer asks to toggle DevTools of one float window (dev-mode button). */
export const DOCK_FLOAT_TOGGLE_DEVTOOLS = 'DOCK_FLOAT_TOGGLE_DEVTOOLS';
/** Main process reports a display add/remove/metrics change so floats can re-clamp. */
export const DOCK_FLOAT_DISPLAYS_CHANGED = 'DOCK_FLOAT_DISPLAYS_CHANGED';

////////////////// Dialog windows //////////////////
/** Renderer asks for the opener content bounds and display work area. */
export const DIALOG_WINDOW_GET_OWNER_LAYOUT = 'DIALOG_WINDOW_GET_OWNER_LAYOUT';
/** Renderer mounted and measured the dialog; the main process shows it. */
export const DIALOG_WINDOW_READY = 'DIALOG_WINDOW_READY';
/** Renderer measured a new dialog content size. */
export const DIALOG_WINDOW_RESIZE = 'DIALOG_WINDOW_RESIZE';
/** Renderer asks the main process to close a dialog window. */
export const DIALOG_WINDOW_CLOSE = 'DIALOG_WINDOW_CLOSE';
/** Main process reports the dialog window closed (OS close, quit, reload). */
export const DIALOG_WINDOW_CLOSED = 'DIALOG_WINDOW_CLOSED';

export type DialogWindowOwnerMessage = {
  /** `main` or the id of the owning float. */
  ownerToken: string;
};

export type DialogWindowOwnerLayoutMessage = {
  ownerBounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  /** Zoom factor of the dialog window, for DIP <-> CSS pixel conversion. */
  zoom: number;
};

export type DialogWindowSizeMessage = {
  /** `main` or the id of the owning float; each owner has one dialog window. */
  ownerToken: string;
  /** Measured dialog content size in CSS pixels. */
  width: number;
  height: number;
};

export type DialogWindowIdMessage = {
  ownerToken: string;
};

export type DialogWindowClosedMessage = DialogWindowIdMessage;
