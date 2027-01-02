import './app-paths';
import {
  app,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
  Rectangle,
  Tray,
} from 'electron';
import path from 'path';
import fs from 'fs';
import fse from 'fs-extra';
import log from 'electron-log/main';
import { autoUpdater, UpdateInfo } from 'electron-updater';
import TrayIcon from '../resources/logo/png/full-color/allusion-logomark-fc-256x256.png?asset';
import AppIcon from '../resources/logo/png/full-color/allusion-logomark-fc-512x512.png?asset';
import TrayIconMac from '../resources/logo/png/black/allusionTemplate@2x.png?asset'; // filename convention: https://www.electronjs.org/docs/api/native-image#template-image
import ClipServer, { IImportItem } from './clipper/server';
import SharedLocalStorage from './shared-local-storage';
import { createBugReport, githubUrl } from '../common/config';
import { DIALOG_WINDOW_FRAME_NAME, getDialogOverlayBounds } from '../common/dialogWindow';
import { IS_DEV, IS_MAC } from '../common/process';
import { TagDTO, ROOT_TAG_ID } from './api/tag';
import { MainMessenger } from './ipc/main';
import { WindowSystemButtonPress } from './ipc/messages';
import './logger/logger-main';
import { MainLoggerController } from './logger/logger-main';
import { LoggerConfig } from './logger/logger-utils';
import {
  APP_HOST,
  APP_PROTOCOL,
  getContentType,
  getRendererFilePath,
  isAllowedAppProtocolMethod,
  isAllowedChildWindowUrl,
} from './protocol';
import { FLOAT_COLLAPSED_HEIGHT, MIN_FLOAT_WIDTH } from '../widgets/dock/geometry';
import {
  DOCK_FLOAT_CLOSED,
  DOCK_FLOAT_FOCUSED,
  DOCK_FLOAT_FRAME_PREFIX,
  DOCK_FLOAT_GET_CURSOR,
  DOCK_FLOAT_GET_DISPLAYS,
  DOCK_FLOAT_GET_MAIN_BOUNDS,
  DIALOG_WINDOW_GET_OWNER_LAYOUT,
  type DialogWindowOwnerLayoutMessage,
  type DockFloatBoundsMessage,
  type DockFloatCursorMessage,
  type DockFloatFocusMessage,
  type DockFloatIdMessage,
  type DockFloatMainBoundsMessage,
  type DisplayWorkAreaMessage,
} from './ipc/messages';
import { preparePlatformStartup } from './platformStartup';

const startupContinues = preparePlatformStartup(app);

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');

function getRendererUrl(pathname: string, search = ''): string {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl) {
    const url = new URL(rendererUrl);
    url.pathname = pathname;
    url.search = search;
    url.hash = '';
    return url.toString();
  }
  return `${APP_PROTOCOL}://${APP_HOST}${pathname}${search}`;
}

let rendererProtocolRegistered = false;

function registerRendererProtocol(): void {
  if (rendererProtocolRegistered) {
    return;
  }
  rendererProtocolRegistered = true;
  protocol.handle(APP_PROTOCOL, async (request) => {
    if (!isAllowedAppProtocolMethod(request.method)) {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const filePath = getRendererFilePath(request.url, RENDERER_DIR);
    if (filePath === null) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      const data = await fs.promises.readFile(filePath);
      return new Response(data, {
        headers: {
          'Content-Type': getContentType(filePath),
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'credentialless',
        },
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

protocol.registerSchemesAsPrivileged([
  { scheme: APP_PROTOCOL, privileges: { secure: true, standard: true, supportFetchAPI: true } },
]);

const basePath = app.getPath('userData');

// True when `copyDir` holds every file of `sourceDir` with the same relative
// path and size. Used to verify a database copy before deleting the legacy
// directory.
function databaseCopyIsComplete(sourceDir: string, copyDir: string): boolean {
  if (!fse.pathExistsSync(sourceDir) || !fse.pathExistsSync(copyDir)) {
    return false;
  }
  const listFiles = (dir: string, prefix = ''): string[] =>
    fse.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const relative = prefix ? path.join(prefix, entry.name) : entry.name;
      if (entry.isDirectory()) {
        return listFiles(path.join(dir, entry.name), relative);
      }
      return entry.isFile() ? [relative] : [];
    });
  const sourceFiles = listFiles(sourceDir).sort();
  const copyFiles = listFiles(copyDir).sort();
  return (
    sourceFiles.length === copyFiles.length &&
    sourceFiles.every(
      (file, index) =>
        file === copyFiles[index] &&
        fse.statSync(path.join(sourceDir, file)).size ===
          fse.statSync(path.join(copyDir, file)).size,
    )
  );
}

// Migrate database from old 'databases/' directory to 'db/'.
// Must run before BrowserWindow creation: Chromium (Electron 32+) auto-deletes
// any 'databases' directory inside userData on startup (leftover from removed WebSQL).
{
  const OLD_DB_DIR = path.join(basePath, 'databases');
  const NEW_DB_DIR = path.join(basePath, 'db');
  if (fse.pathExistsSync(OLD_DB_DIR) && !fse.pathExistsSync(NEW_DB_DIR)) {
    // Copy first and delete the legacy directory only after the copy is verified,
    // so an interrupted migration never loses the original database.
    try {
      fse.copySync(OLD_DB_DIR, NEW_DB_DIR);
      if (databaseCopyIsComplete(OLD_DB_DIR, NEW_DB_DIR)) {
        fse.removeSync(OLD_DB_DIR);
      } else {
        fse.removeSync(NEW_DB_DIR);
        console.warn('Database migration copy could not be verified; keeping databases/.');
      }
    } catch (error) {
      fse.removeSync(NEW_DB_DIR);
      console.warn('Database migration failed; keeping databases/.', error);
    }
  } else if (fse.pathExistsSync(OLD_DB_DIR) && databaseCopyIsComplete(OLD_DB_DIR, NEW_DB_DIR)) {
    // Both directories exist: only drop the legacy one when db/ is a complete copy.
    fse.removeSync(OLD_DB_DIR);
  }
}
const preferencesFilePath = path.join(basePath, 'preferences.json');
const windowStateFilePath = path.join(basePath, 'windowState.json');
const sharedLocalStorage = new SharedLocalStorage(path.join(basePath, 'renderer-local-storage'));

type PreferencesFile = {
  checkForUpdatesOnStartup?: boolean;
  loggerConsoleEnabled?: boolean;
  loggerPrivacyActive?: boolean;
};
let preferences: PreferencesFile = {};
const updatePreferences = (prefs: PreferencesFile) => {
  preferences = prefs;
  fse.writeJSONSync(preferencesFilePath, prefs);
};

let mainWindow: BrowserWindow | null = null;
let previewWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let clipServer: ClipServer | null = null;
// True while the main window is being torn down and recreated (dev full reload).
// Prevents window-all-closed from quitting and the old window's 'closed' handler
// from dereferencing the replacement window.
let isRecreatingWindow = false;
let lastAppFocusState = false;
let appFocusUpdateScheduled = false;
const APP_FOCUS_SETTLE_MS = 50;

/** True while any window of this Allusion instance owns OS focus. */
function hasFocusedAppWindow(): boolean {
  return BrowserWindow.getAllWindows().some(
    (window) => !window.isDestroyed() && window.isFocused(),
  );
}

/**
 * Coalesces consecutive blur/focus events when focus moves between windows of
 * this same instance (main window, floats, dialogs, preview). The protocol uses
 * this app-level focus state so switching to a child window stays focused and
 * focus loss does not release the write grant; focus gain can trigger reclaim.
 */
function scheduleAppFocusUpdate(): void {
  if (appFocusUpdateScheduled) {
    return;
  }
  appFocusUpdateScheduled = true;
  setTimeout(() => {
    appFocusUpdateScheduled = false;
    const focused = hasFocusedAppWindow();
    if (focused === lastAppFocusState) {
      return;
    }
    lastAppFocusState = focused;
    if (mainWindow !== null && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      MainMessenger.sendAppFocusChanged(mainWindow.webContents, focused);
    }
  }, APP_FOCUS_SETTLE_MS);
}

app.on('browser-window-focus', scheduleAppFocusUpdate);
app.on('browser-window-blur', scheduleAppFocusUpdate);

function initialize() {
  console.log('Initializing Allusion...');
  log.info(`Build stamp: ${__COMMIT_SHA__} (built ${__BUILD_TIME__})`);

  // Disable spellchecker languages and block any download requests for spellcheck dictionaries *.bdic
  // TODO: Currently there are no spellchecker enhanced features implemented, like contextual menu
  // options or configurations, and it becomes annoying for users who use multiple languages or words not in the dictionary.
  // Maybe in the future it would be nice to have those features and allow configuring the spellchecker.
  session.defaultSession.setSpellCheckerLanguages([]);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (details.url.includes('.bdic')) {
      return callback({ cancel: true });
    }
    callback({});
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.responseHeaders === undefined) {
      callback({});
    } else {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Cross-Origin-Opener-Policy': ['same-origin'],
          'Cross-Origin-Embedder-Policy': ['credentialless'],
        },
      });
    }
  });

  // The app:// handler must be registered before any window is created. In
  // packaged builds it serves the renderer; in development the renderer is
  // loaded from ELECTRON_RENDERER_URL, but the handler stays active so preview
  // windows and security checks remain consistent.
  registerRendererProtocol();

  createWindow();
  bindDisplayChangeListeners();
  // TODO: During DB backup import, initializing a second window at the same time
  // will access the database and prevent the DB file from being removed when
  // importing a backup at startup. In the future, we could implement a preview
  // initialization that doesn't cause this conflict.
  // The preview window can safely be initialized at any time after the main
  // window initialization has completed.
  //createPreviewWindow();

  // Initialize preferences file and its consequences
  try {
    if (!fse.pathExistsSync(basePath)) {
      fse.mkdirSync(basePath);
    }
    try {
      if (fse.existsSync(preferencesFilePath)) {
        preferences = fse.readJSONSync(preferencesFilePath);
        console.log('Recovered preferences:', preferences);
        if (mainWindow !== null) {
          MainLoggerController.setLoggerConfig(mainWindow.webContents, {
            loggerConsoleEnabled: preferences.loggerConsoleEnabled ?? IS_DEV,
            loggerPrivacyActive: preferences.loggerPrivacyActive ?? false,
          });
        }
      } else {
        preferences = { checkForUpdatesOnStartup: true };
      }
    } catch (e) {
      // Auto update enabled by default
      preferences = { checkForUpdatesOnStartup: true };
    }
    if (preferences.checkForUpdatesOnStartup) {
      autoUpdater.checkForUpdates();
    }
  } catch (e) {
    console.error(e);
  }
}

// Live float windows by float id. The layout records are owned by the
// renderer's LayoutStore; this map only holds the OS window handles.
const floatWindows = new Map<string, BrowserWindow>();

type FloatEventMessage = DockFloatBoundsMessage | DockFloatFocusMessage | DockFloatIdMessage;

/**
 * Sends a float lifecycle event to the main renderer. During `app.quit()` the
 * child's `closed` handler can fire after the main window's webContents was
 * destroyed, so both guards are required (demo finding, details Appendix A.8).
 */
function sendFloatEvent(channel: string, msg: FloatEventMessage): void {
  if (closingAllFloats) {
    return;
  }
  if (mainWindow !== null && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, msg);
  }
}

/**
 * Wires a freshly created float child window: no menu bar, no navigation, and
 * focus/blur/closed forwarded to the renderer. The window stays hidden
 * until the renderer mounted the panel chrome and sent DOCK_FLOAT_READY.
 */
/** True while the main window tears down its floats: suppress lifecycle events. */
let closingAllFloats = false;

/**
 * Closes every float window during main-window teardown so no child window or
 * pending bounds update survives a reload, app quit or renderer crash. Their
 * lifecycle events are suppressed: otherwise the renderer would treat the
 * teardown as an OS close, remove the float records and persist the panels as
 * closed during the reload (so they would not reopen after F5).
 */
function closeAllFloatWindows(): void {
  closingAllFloats = true;
  pendingFloatBounds.clear();
  collapsedFloatWindows.clear();
  readyFloatWindows.clear();
  hiddenFloatWindows.clear();
  try {
    for (const [floatId, floatWindow] of Array.from(floatWindows.entries())) {
      floatWindows.delete(floatId);
      if (!floatWindow.isDestroyed()) {
        try {
          floatWindow.destroy();
        } catch {
          // The OS may already have destroyed the child with its owner.
        }
      }
    }
  } finally {
    // A `closed` handler can be delivered asynchronously; keep the teardown
    // quiet until those handlers have run too.
    setTimeout(() => {
      closingAllFloats = false;
    }, 0);
  }
}

function setupFloatWindow(childWindow: BrowserWindow, floatId: string): void {
  floatWindows.set(floatId, childWindow);
  childWindow.setMenu(null);
  childWindow.setMenuBarVisibility(false);

  // Float documents render app chrome only; navigation stays denied.
  childWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  childWindow.on('closed', () => {
    floatWindows.delete(floatId);
    collapsedFloatWindows.delete(floatId);
    readyFloatWindows.delete(floatId);
    hiddenFloatWindows.delete(floatId);
    sendFloatEvent(DOCK_FLOAT_CLOSED, { floatId });
  });
  // Chromium can rewrite the native window region when the window resizes or
  // is shown, which clears the collapsed bar shape; reapply it on those events.
  const reapplyCollapsedShape = () => refreshCollapsedFloatShape(floatId);
  childWindow.on('resize', reapplyCollapsedShape);
  childWindow.on('resized', reapplyCollapsedShape);
  childWindow.on('move', reapplyCollapsedShape);
  childWindow.on('moved', reapplyCollapsedShape);
  childWindow.on('show', reapplyCollapsedShape);
  childWindow.on('focus', () => {
    // Owned child windows are not raised by activation on Windows, so a
    // focused float would stay behind its sibling float. `moveTop` raises it
    // among the owner's children without changing focus.
    if (!childWindow.isDestroyed()) {
      childWindow.moveTop();
    }
    sendFloatEvent(DOCK_FLOAT_FOCUSED, { floatId, focused: true });
  });
  childWindow.on('blur', () => sendFloatEvent(DOCK_FLOAT_FOCUSED, { floatId, focused: false }));
  // `moved` is intentionally not forwarded: the drag coordinator streams
  // bounds itself, and an event per frame would add IPC work to every move.

  // Floats are closed centrally when the main window reloads, closes or its
  // renderer crashes (see closeAllFloatWindows), so no per-window listener can
  // outlive the window that registered it.
}

// Dialog windows --------------------------------------------------------------
// The main window owns one borderless, transparent modal child window that
// hosts all of its dialogs and covers the owner content area, so popovers
// inside a small dialog are not clipped to the dialog box. Native modality
// keeps the window above the main window; the rest of the app is blocked while
// one is open. Closing a dialog only hides the window, so the next dialog it
// opens reuses the loaded document and styles.

interface DialogWindowRecord {
  window: BrowserWindow;
  /** The window is visible: a dialog is open. */
  visible: boolean;
  /** Shows the overlay if the renderer never reports it is ready. */
  readyFallback?: ReturnType<typeof setTimeout>;
}

/**
 * Reusing a hidden modal child window keeps its renderer alive. Destroying it
 * while the renderer has pending Node.js callbacks (for example a location
 * scan in flight) drops those callbacks, so Windows and Linux hide/reuse the
 * window instead. macOS keeps the create/destroy lifecycle.
 */
const POOL_DIALOG_WINDOWS = !IS_MAC;

/** The dialog window record, or null when no dialog window exists. */
let dialogWindow: DialogWindowRecord | null = null;
/** Windows this process disabled for app-wide modality, restored on last close. */
const manuallyDisabledWindows = new Set<BrowserWindow>();
/** True while the main window tears its dialogs down: skip focus/modality churn. */
let closingAllDialogs = false;

function sendDialogClosedEvent(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    MainMessenger.sendDialogWindowClosed(mainWindow.webContents);
  }
}

/**
 * Enables/disables input for a window when the platform supports it. macOS has
 * no per-window enabled state; its native modality already blocks the owner.
 */
function setWindowInputEnabled(window: BrowserWindow, enabled: boolean): void {
  if (IS_MAC || window.isDestroyed()) {
    return;
  }
  try {
    window.setEnabled(enabled);
  } catch (error) {
    console.warn('Could not change a window input state', error);
  }
}

/**
 * Applies the app zoom to a dialog window. A reused window outlives zoom
 * changes, so every open re-checks it.
 */
function applyDialogZoom(dialogWindow: BrowserWindow): void {
  if (dialogWindow.isDestroyed() || mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  try {
    const zoom = mainWindow.webContents.zoomFactor;
    if (dialogWindow.webContents.zoomFactor !== zoom) {
      dialogWindow.webContents.setZoomFactor(zoom);
    }
  } catch (error) {
    console.warn('Could not apply the app zoom to a dialog window', error);
  }
}

/**
 * App-wide modality: while the dialog window is open, only it accepts input.
 * The main window is left to Electron's native modal disable; every float window
 * is disabled explicitly and restored when the dialog closes.
 */
function refreshDialogModality(): void {
  const open = dialogWindow !== null && dialogWindow.visible && !dialogWindow.window.isDestroyed();
  if (!open) {
    for (const window of Array.from(manuallyDisabledWindows)) {
      setWindowInputEnabled(window, true);
      manuallyDisabledWindows.delete(window);
    }
    return;
  }

  for (const window of floatWindows.values()) {
    if (!window.isDestroyed() && !manuallyDisabledWindows.has(window)) {
      setWindowInputEnabled(window, false);
      manuallyDisabledWindows.add(window);
    }
  }
}

/** Focuses the main window when the dialog window is gone. */
function focusAfterDialogClosed(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.focus();
  }
}

/** Full-owner overlay bounds clamped to the owner's display work area. */
function dialogWindowBounds(): Rectangle | null {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return null;
  }
  const owner = mainWindow.getContentBounds();
  const workArea = screen.getDisplayMatching(owner).workArea;
  return getDialogOverlayBounds(owner, workArea);
}

/** Fits a dialog window to the owner's visible overlay area. */
function syncDialogWindowBounds(record: DialogWindowRecord): void {
  if (record.window.isDestroyed()) {
    return;
  }
  const bounds = dialogWindowBounds();
  if (bounds === null) {
    return;
  }
  const current = record.window.getBounds();
  if (
    current.x !== bounds.x ||
    current.y !== bounds.y ||
    current.width !== bounds.width ||
    current.height !== bounds.height
  ) {
    record.window.setBounds(bounds);
  }
}

/** Shows the dialog overlay over the main window and focuses it. */
function showDialogWindow(record: DialogWindowRecord): void {
  if (record.readyFallback !== undefined) {
    clearTimeout(record.readyFallback);
    record.readyFallback = undefined;
  }
  applyDialogZoom(record.window);
  syncDialogWindowBounds(record);
  record.visible = true;
  record.window.show();
  record.window.moveTop();
  record.window.focus();
  refreshDialogModality();
}

function setupDialogWindow(childWindow: BrowserWindow): void {
  // A stale record can outlive its window by one tick while `closed` is
  // delivered: drop it instead of leaving an unused hidden window behind.
  const previous = dialogWindow;
  if (previous !== null && previous.window !== childWindow && !previous.window.isDestroyed()) {
    if (previous.readyFallback !== undefined) {
      clearTimeout(previous.readyFallback);
    }
    // Detach the old record before destroying its window so its `closed`
    // handler does not report an OS close to the renderer.
    dialogWindow = null;
    if (previous.window.isVisible()) {
      previous.window.hide();
    }
    previous.window.destroy();
  }

  const record: DialogWindowRecord = {
    window: childWindow,
    visible: false,
  };
  dialogWindow = record;
  childWindow.setMenu(null);
  childWindow.setMenuBarVisibility(false);
  childWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  // A reused window outlives zoom changes: match the app zoom on every open.
  applyDialogZoom(childWindow);
  // Lay the hidden overlay out at the owner overlay size before the first
  // paint, so the dialog document viewport matches the visible owner area.
  syncDialogWindowBounds(record);

  const owner = mainWindow;
  const resyncOwnerBounds = () => {
    if (record.visible && dialogWindow === record) {
      syncDialogWindowBounds(record);
    }
  };
  if (owner !== null && !owner.isDestroyed()) {
    owner.on('move', resyncOwnerBounds);
    owner.on('resize', resyncOwnerBounds);
  }

  // A dialog that never reports ready would stay hidden while its modal parent
  // is blocked, locking the app; show it anyway as a last resort.
  record.readyFallback = setTimeout(() => {
    if (dialogWindow !== record || record.visible) {
      return;
    }
    console.warn('Dialog window never reported ready');
    if (!childWindow.isDestroyed()) {
      syncDialogWindowBounds(record);
      showDialogWindow(record);
    }
  }, 3000);

  childWindow.on('closed', () => {
    if (record.readyFallback !== undefined) {
      clearTimeout(record.readyFallback);
      record.readyFallback = undefined;
    }
    if (owner !== null && !owner.isDestroyed()) {
      owner.removeListener('move', resyncOwnerBounds);
      owner.removeListener('resize', resyncOwnerBounds);
    }
    if (dialogWindow !== record) {
      // A newer dialog window already replaced this record.
      return;
    }
    dialogWindow = null;
    if (!closingAllDialogs) {
      refreshDialogModality();
      focusAfterDialogClosed();
      sendDialogClosedEvent();
    }
  });
}

/**
 * Closes a dialog: hides the reused window and hands input back to the app.
 * Hiding releases the owner because Electron counts modal children on
 * show/hide, not on close.
 */
function releaseDialogWindow(record: DialogWindowRecord): void {
  if (record.readyFallback !== undefined) {
    clearTimeout(record.readyFallback);
    record.readyFallback = undefined;
  }
  if (record.window.isVisible()) {
    record.window.hide();
  }
  record.visible = false;
  if (closingAllDialogs) {
    return;
  }
  refreshDialogModality();
  focusAfterDialogClosed();
  sendDialogClosedEvent();
}

/** Handles a renderer close request: hide the reused window or destroy it. */
function closeDialogWindow(): void {
  const record = dialogWindow;
  if (record === null || record.window.isDestroyed()) {
    return;
  }
  if (!POOL_DIALOG_WINDOWS) {
    if (record.window.isVisible()) {
      record.window.hide();
    }
    record.window.close();
    return;
  }
  releaseDialogWindow(record);
}

/** Closes the dialog window during main-window teardown. */
function closeAllDialogWindows(): void {
  closingAllDialogs = true;
  try {
    const record = dialogWindow;
    if (record !== null) {
      if (record.readyFallback !== undefined) {
        clearTimeout(record.readyFallback);
        record.readyFallback = undefined;
      }
      if (!record.window.isDestroyed()) {
        if (record.window.isVisible()) {
          record.window.hide();
        }
        record.window.destroy();
      }
    }
    dialogWindow = null;
  } finally {
    // A `closed` handler can be delivered asynchronously; keep the teardown
    // quiet until those handlers have run too.
    setTimeout(() => {
      closingAllDialogs = false;
    }, 0);
  }
  for (const window of Array.from(manuallyDisabledWindows)) {
    setWindowInputEnabled(window, true);
  }
  manuallyDisabledWindows.clear();
}

function createWindow() {
  // Remember window size and position
  const previousWindowState = getPreviousWindowState();
  const restoredBounds: Rectangle = {
    x: previousWindowState.x,
    y: previousWindowState.y,
    width: previousWindowState.width,
    height: previousWindowState.height,
  };

  const mainOptions: BrowserWindowConstructorOptions = {
    titleBarStyle: 'hidden',
    // Disable native frame: we use a custom titlebar for all platforms: a unique one for MacOS, and one for windows/linux
    frame: false,
    webPreferences: {
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      nodeIntegrationInSubFrames: true,
      contextIsolation: false,
      spellcheck: false,
      webSecurity: false, // TODO(task follow-up): remove when backend/file access no longer needs it; tracked in Phase 2.3 notes.
      backgroundThrottling: false,
    },
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    icon: AppIcon,
    // Should be same as body background: Only for split second before css is loaded
    backgroundColor: '#1c1e23',
    title: 'Allusion',
    show: false, // only show once initial loading is finished
    ...previousWindowState,
  };

  // Create the browser window.
  mainWindow = new BrowserWindow(mainOptions);
  const createdWindow = mainWindow;
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Cross-Origin-Opener-Policy': ['same-origin'],
        'Cross-Origin-Embedder-Policy': ['credentialless'],
      },
    });
  });
  let shown = false;
  const showMainWindow = () => {
    if (shown || mainWindow !== createdWindow || createdWindow.isDestroyed()) {
      return;
    }
    shown = true;
    createdWindow.show();
    // The BrowserWindow constructor scales bounds against the primary display's
    // scale factor when the window belongs to a monitor with a different DPI.
    // Reapplying the saved rectangle after showing restores the exact size on
    // mixed-DPI multi-monitor setups.
    createdWindow.setBounds(restoredBounds);
    if (previousWindowState.isMaximized) {
      createdWindow.maximize();
    }
  };
  createdWindow.once('ready-to-show', showMainWindow);
  // On Wayland (Electron 40+), a hidden window may never map its surface, so
  // Chromium never paints and 'ready-to-show' never fires. Show once the
  // document has loaded instead; the background colour above hides the gap.
  createdWindow.webContents.once('did-finish-load', () => {
    if (!createdWindow.isDestroyed() && !createdWindow.isVisible()) {
      showMainWindow();
    }
  });

  // Customize new window opening
  // https://www.electronjs.org/docs/api/window-open
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (
      mainWindow === null ||
      mainWindow.isDestroyed() ||
      !isAllowedChildWindowUrl(url, process.env['ELECTRON_RENDERER_URL'])
    ) {
      return { action: 'deny' };
    }

    const WINDOW_TITLES: { [key: string]: string } = {
      settings: 'Settings',
      'help-center': 'Help Center',
      about: 'About',
    };

    // Dialog window: borderless, transparent modal overlay covering the owner
    // content area, hidden until the React dialog host is ready
    // (DIALOG_WINDOW_READY).
    // TODO(platform): verify on macOS that this modal child stays a transparent
    // full-owner overlay instead of becoming a native sheet; use a non-modal
    // borderless window there if it does not.
    if (frameName === DIALOG_WINDOW_FRAME_NAME) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: false,
          transparent: true,
          backgroundColor: '#00000000',
          hasShadow: false,
          roundedCorners: false,
          parent: mainWindow,
          modal: true,
          show: false,
          skipTaskbar: true,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          resizable: false,
          icon: AppIcon,
          width: 720,
          height: 520,
        },
      };
    }

    // Floating dock panels: borderless, parented, hidden until the renderer
    // mounted the panel chrome (DOCK_FLOAT_READY). Only strict frame names are
    // allowed; the URL must stay blank/app-origin.
    if (frameName.startsWith(DOCK_FLOAT_FRAME_PREFIX)) {
      const floatId = frameName.slice(DOCK_FLOAT_FRAME_PREFIX.length);
      if (!/^[A-Za-z0-9_-]+$/.test(floatId)) {
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          // No OS title bar, menu bar or native window buttons: the app panel
          // header is the float's only chrome. Resize is custom.
          frame: false,
          // Square corners: a float is a panel, not a dialog, and Windows 11
          // rounds frameless windows by default.
          roundedCorners: false,
          parent: mainWindow,
          show: false,
          skipTaskbar: true,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          resizable: false,
          icon: AppIcon,
          // Should be same as body background: only for the moment before CSS
          // is cloned into the float document.
          backgroundColor: '#1c1e23',
          minWidth: MIN_FLOAT_WIDTH,
          // Collapsed floats shrink to their horizontal header bar; the custom
          // resize grips enforce the expanded minimum height themselves.
          minHeight: FLOAT_COLLAPSED_HEIGHT,
        },
      };
    }

    if (!(frameName in WINDOW_TITLES)) {
      return { action: 'deny' };
    }

    // Open window on same display as main window
    const targetDisplay = getMainWindowDisplay();
    const bounds: Rectangle = { width: 680, height: 480, x: 0, y: 0 };
    bounds.x = targetDisplay.bounds.x + bounds.width / 2;
    bounds.y = targetDisplay.bounds.y + bounds.height / 2;

    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...bounds,
        icon: AppIcon,
        // Should be same as body background: Only for split second before css is loaded
        backgroundColor: '#1c1e23',
        parent: mainWindow,
        title: `${WINDOW_TITLES[frameName]} • Allusion`,
        frame: true,
        titleBarStyle: 'default',
      },
    };
  });

  mainWindow.webContents.on('did-create-window', (childWindow, details) => {
    if (mainWindow === null || mainWindow.isDestroyed()) {
      return;
    }

    if (details.frameName.startsWith(DOCK_FLOAT_FRAME_PREFIX)) {
      setupFloatWindow(childWindow, details.frameName.slice(DOCK_FLOAT_FRAME_PREFIX.length));
      return;
    }

    if (details.frameName === DIALOG_WINDOW_FRAME_NAME) {
      setupDialogWindow(childWindow);
      return;
    }
    childWindow.center(); // "center" in additionalOptions doesn't work :/
    childWindow.setMenu(null); // no toolbar needed

    if (IS_DEV) {
      childWindow.webContents.openDevTools();
    }

    mainWindow.webContents.once('will-navigate', () => {
      if (!childWindow.isDestroyed()) {
        childWindow.close(); // close when main window is reloaded
      }
    });
  });

  mainWindow.addListener('enter-full-screen', () => {
    if (mainWindow !== null) {
      MainMessenger.fullscreenChanged(mainWindow.webContents, true);
    }
  });

  mainWindow.addListener('leave-full-screen', () => {
    if (mainWindow !== null) {
      MainMessenger.fullscreenChanged(mainWindow.webContents, false);
    }
  });

  mainWindow.addListener('resize', saveWindowState);
  mainWindow.addListener('move', saveWindowState);
  mainWindow.addListener('unmaximize', saveWindowState);
  mainWindow.addListener('maximize', saveWindowState);

  let menu = null;

  // Mac App menu - used for styling so shortcuts work
  // https://livebook.manning.com/book/cross-platform-desktop-applications/chapter-9/78

  // Create our menu entries so that we can use MAC shortcuts
  const menuBar: Electron.MenuItemConstructorOptions[] = [];

  menuBar.push({
    label: 'Allusion',
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'services', submenu: [] },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      {
        label: 'Quit',
        accelerator: 'Command+Q',
        click: () => app.quit(),
      },
    ],
  });

  menuBar.push({
    label: 'Edit',
    submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }],
  });

  menuBar.push({
    label: 'View',
    submenu: [
      {
        label: 'Reload',
        accelerator: 'CommandOrControl+R',
        click: (_, win) => {
          // In development, Ctrl+R recreates the window through the same pipeline
          // Vite uses for a full reload (the renderer closes its stores, then main
          // tears down and rebuilds the window). A full app.relaunch() would tear
          // down the electron-vite process and leave the next launch with
          // ERR_CONNECTION_REFUSED. Packaged builds keep the relaunch.
          if (IS_DEV) {
            if (win instanceof BrowserWindow) {
              MainMessenger.recreateRenderer(win.webContents);
            }
            return;
          }
          forceRelaunch();
        },
      },
      {
        label: 'Refresh',
        accelerator: 'F5',
        click: (_, win) =>
          win instanceof BrowserWindow ? MainMessenger.f5Reload(win.webContents, true) : undefined,
      },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      {
        label: 'Actual Size',
        accelerator: 'CommandOrControl+0',
        click: (_, browserWindow) => {
          if (browserWindow instanceof BrowserWindow) {
            MainMessenger.setZoomFactor(browserWindow.webContents, 1);
          }
        },
      },
      {
        label: 'Zoom In',
        // TODO: Fix by using custom solution...
        accelerator: 'CommandOrControl+=',
        click: (_, browserWindow) => {
          if (browserWindow instanceof BrowserWindow) {
            MainMessenger.setZoomFactor(
              browserWindow.webContents,
              Math.min(browserWindow.webContents.zoomFactor + 0.1, MAX_ZOOM_FACTOR),
            );
          }
        },
      },
      {
        label: 'Zoom Out',
        accelerator: 'CommandOrControl+-',
        click: (_, browserWindow) => {
          if (browserWindow instanceof BrowserWindow) {
            MainMessenger.setZoomFactor(
              browserWindow.webContents,
              Math.max(browserWindow.webContents.zoomFactor - 0.1, MIN_ZOOM_FACTOR),
            );
          }
        },
      },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  });

  menu = Menu.buildFromTemplate(menuBar);

  Menu.setApplicationMenu(menu);

  // and load the index.html of the app.
  mainWindow.loadURL(getRendererUrl('/index.html'));

  // Open the DevTools if in dev mode.
  if (IS_DEV) {
    mainWindow.webContents.openDevTools();
  }

  const window = mainWindow;

  // Dialog and float windows are children of this renderer, so a reload must
  // close them before the new document replaces the store state that created
  // them.
  window.webContents.on('will-navigate', () => {
    closeAllDialogWindows();
    closeAllFloatWindows();
  });

  // A crashed renderer cannot reconcile its child windows; tear them down so
  // the next load starts without orphan windows or stale store records.
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') {
      return;
    }
    closeAllDialogWindows();
    closeAllFloatWindows();
  });

  // Flush the debounced save when closing so the last move or resize is not
  // lost when the process exits right away.
  window.on('close', flushWindowState);

  // Emitted when the window is closed.
  window.on('closed', () => {
    closeAllDialogWindows();
    closeAllFloatWindows();
    // Dereference the window object, usually you would store windows
    // in an array if your app supports multi windows, this is the time
    // when you should delete the corresponding element. Only clear the global
    // if it still points at this window: during a dev reload a replacement
    // window is created before this old window's 'closed' event fires.
    if (mainWindow === window) {
      mainWindow = null;
    }
    if (previewWindow !== null && !previewWindow.isDestroyed()) {
      previewWindow.close();
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow !== null) {
      MainMessenger.maximize(mainWindow.webContents);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow !== null) {
      MainMessenger.unmaximize(mainWindow.webContents);
    }
  });

  mainWindow.addListener(
    'focus',
    () => mainWindow !== null && MainMessenger.focus(mainWindow.webContents),
  );

  mainWindow.addListener(
    'blur',
    () => mainWindow !== null && MainMessenger.blur(mainWindow.webContents),
  );

  if (clipServer === null) {
    clipServer = new ClipServer(importExternalImage, addTagsToFile, getTags);
  }

  // System tray icon: Always show on Mac, or other platforms when the app is running in the background
  // Useful for browser extension, so it will work even when the window is closed
  if (IS_MAC || clipServer.isRunInBackgroundEnabled()) {
    createTrayMenu();
  }

  // Import images that were added while the window was closed
  MainMessenger.onceInitialized().then(async () => {
    if (clipServer === null || mainWindow === null) {
      return;
    }
    const importItems = await clipServer.getImportQueue();
    await Promise.all(importItems.map(importExternalImage));
    clipServer.clearImportQueue();
  });
}

function createPreviewWindow() {
  // Get display where main window is located
  const display = getMainWindowDisplay();

  // preview window is is sized relative to screen resolution by default
  const bounds: Rectangle = {
    width: (display.size.width * 3) / 4,
    height: (display.size.height * 3) / 4,
    x: display.bounds.x + display.bounds.width / 8,
    y: display.bounds.y + display.bounds.height / 8,
  };

  previewWindow = new BrowserWindow({
    webPreferences: {
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      nodeIntegrationInSubFrames: true,
      contextIsolation: false,
      spellcheck: false,
      webSecurity: false, // TODO(task follow-up): remove when backend/file access no longer needs it; tracked in Phase 2.3 notes.
    },
    minWidth: 224,
    minHeight: 224,
    ...bounds,
    icon: AppIcon,
    // Should be same as body background: Only for split second before css is loaded
    backgroundColor: '#14181a',
    title: 'Allusion Quick View',
    show: false, // invis by default
  });
  previewWindow.setMenuBarVisibility(false);
  previewWindow.loadURL(getRendererUrl('/index.html', '?preview=true'));
  previewWindow.on('close', (e) => {
    // Prevent close, hide the window instead, for faster launch next time
    if (mainWindow !== null) {
      e.preventDefault();
      MainMessenger.sendClosedPreviewWindow(mainWindow.webContents);
      mainWindow.focus();
    }
    if (previewWindow !== null) {
      previewWindow.hide();
    }
  });
  return previewWindow;
}

function createTrayMenu() {
  if (tray === null || tray.isDestroyed()) {
    const onTrayClick = () =>
      mainWindow === null || mainWindow.isDestroyed() ? initialize() : mainWindow.focus();

    tray = new Tray(IS_MAC ? TrayIconMac : TrayIcon);
    const trayMenu = Menu.buildFromTemplate([
      {
        label: 'Open',
        type: 'normal',
        click: onTrayClick,
      },
      {
        label: 'Quit',
        click: () => app.quit(),
      },
    ]);
    tray.setContextMenu(trayMenu);
    tray.setToolTip('Allusion - Your Visual Library');
    tray.on('click', onTrayClick);
  }
}

// Persist the last window bounds before quitting (tray quit, shortcuts, updates).
app.on('before-quit', flushWindowState);

// Quit when all windows are closed.
app.on('window-all-closed', () => {
  if (isRecreatingWindow) {
    return;
  }
  if (clipServer === null || !clipServer.isRunInBackgroundEnabled()) {
    // On OS X it is common for applications and their menu bar
    // to stay active until the user quits explicitly with Cmd + Q
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});

// Multiple Allusion instances may run at once against the same library. Each
// instance is a separate protocol participant with its own session owner id,
// and the database grant serializes writers between instances and external tools.
// Disable the shared Chromium HTTP/GPU disk caches: only one process can open a
// cache directory at a time, so a second instance otherwise logs cache errors.
app.commandLine.appendSwitch('js-flags', '--expose-gc');
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-gpu-disk-cache');

if (startupContinues) {
  app.whenReady().then(initialize);
}

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (startupContinues && mainWindow === null) {
    createWindow();
  }
});

// Auto-updates: using electron-builders autoUpdater: https://www.electron.build/auto-update#quick-setup-guide
// How it should go:
// - Auto check for updates on startup (toggleable in settings) -> show toast message if update available
// - Option to check for updates in settings
// - Only download and install when user agrees
autoUpdater.autoDownload = false;
let hasCheckedForUpdateOnStartup = false;
if (IS_DEV) {
  autoUpdater.updateConfigPath = path.join(__dirname, '..', 'dev-app-update.yml');
}

autoUpdater.on('error', (error) => {
  // Don't show error messages on startup
  if (!hasCheckedForUpdateOnStartup) {
    hasCheckedForUpdateOnStartup = true;
    console.error('Auto-update error', error);
    return;
  }

  let errorMsg: string = (error.stack || error).toString() || 'Reason unknown, try again later.';

  // In case of no network connection...
  if (errorMsg.includes('INTERNET_DISCONNECTED')) {
    // This error occured during a manual update check from the user, show a friendlier message
    errorMsg = 'There seems to be an issue with your internet connection.';
  }
  dialog.showErrorBox('Auto-update error: ', errorMsg);
  hasCheckedForUpdateOnStartup = true;
});

autoUpdater.on('update-available', async (info: UpdateInfo) => {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }

  const message = `Update available: ${
    info.releaseName || info.version
  }:\nDo you wish to update now?`;
  // info.releaseNotes attribute is HTML, could show that in renderer at some point

  const dialogResult = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'Found Updates',
    message,
    buttons: ['Yes', 'No', 'Open release page'],
  });

  if (dialogResult.response === 0) {
    autoUpdater.downloadUpdate();
  } else if (dialogResult.response === 2) {
    shell.openExternal('https://github.com/RafaUC/Allusion/releases/latest');
  }
});

autoUpdater.on('update-not-available', () => {
  if (!hasCheckedForUpdateOnStartup) {
    // don't show a dialog if the update check was triggered automatically on start-up
    hasCheckedForUpdateOnStartup = true;
    return;
  }
  // Could also show this as a toast!
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  dialog.showMessageBox(mainWindow, {
    title: 'No Update Available',
    message: `Current version is up-to-date (v${getVersion()})!`,
  });
});

autoUpdater.on('update-downloaded', async () => {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.setProgressBar(10); // indeterminate mode until application is restarted
  }
  await dialog.showMessageBox({
    title: 'Install Updates',
    message: 'Updates downloaded, Allusion will restart...',
  });
  setImmediate(() => autoUpdater.quitAndInstall());
});

// Show the auto-update download progress in the task bar
autoUpdater.on('download-progress', (progressObj: { percent: number }) => {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(`Allusion - Downloading update ${progressObj.percent.toFixed(0)}%`);
  }
  // TODO: could also do this for other tasks (e.g. importing folders)
  mainWindow.setProgressBar(progressObj.percent / 100);
});

// Handling uncaught exceptions:
process.on('uncaughtException', async (error) => {
  console.error('Uncaught exception', error);

  const errorMessage = `An unexpected error occurred. Please file a bug report if you think this needs fixing!\n${
    error.stack?.includes(error.message) ? '' : `${error.name}: ${error.message.slice(0, 200)}\n`
  }\n${error.stack?.slice(0, 300)}`;

  try {
    if (mainWindow != null && !mainWindow.isDestroyed()) {
      // Show a dialog prompting the user to either restart, continue on or quit
      const dialogResult = await dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: 'Unexpected error',
        message: errorMessage,
        buttons: ['Try to keep running', 'File bug report', 'Restart Allusion', 'Quit Allusion'],
      });
      if (dialogResult.response === 0) {
        // Keep running
      } else if (dialogResult.response === 1) {
        // File bug report
        const encodedBody = encodeURIComponent(
          createBugReport(error.stack || error.name + ': ' + error.message, getVersion()),
        );
        const url = `${githubUrl}/issues/new?body=${encodedBody}`;
        shell.openExternal(url);
      } else if (dialogResult.response === 2) {
        forceRelaunch(); // Restart
      } else if (dialogResult.response === 3) {
        app.exit(0); // Quit
      }
    } else {
      // No main window, show a fallback dialog
      dialog.showErrorBox('Unexpected error', errorMessage);
      app.exit(1);
    }
  } catch (e) {
    console.error('Could not show error dialog', e);
    app.exit(1);
  }
});

//---------------------------------------------------------------------------------//
// Messaging: Sending and receiving messages between the main and renderer process //
//---------------------------------------------------------------------------------//
MainMessenger.onIsClipServerRunning(() => clipServer?.isEnabled() === true);
MainMessenger.onIsRunningInBackground(() => clipServer?.isRunInBackgroundEnabled() === true);

MainMessenger.onSetClipServerEnabled(({ isClipServerRunning }) =>
  clipServer?.setEnabled(isClipServerRunning),
);
MainMessenger.onSetClipServerImportLocation((dir) => clipServer?.setImportLocation(dir));
MainMessenger.onSetRunningInBackground(({ isRunInBackground }) => {
  if (clipServer === null) {
    return;
  }
  clipServer.setRunInBackground(isRunInBackground);
  if (isRunInBackground) {
    createTrayMenu();
  } else if (tray) {
    tray.destroy();
    tray = null;
  }
});

MainMessenger.onStoreFile(({ directory, filenameWithExt, imgBase64 }) =>
  clipServer!.storeImageWithoutImport(directory, filenameWithExt, imgBase64),
);

// Forward files from the main window to the preview window
MainMessenger.onSendPreviewFiles((msg) => {
  // Create preview window if needed, and send the files selected in the primary window
  if (previewWindow === null || previewWindow.isDestroyed()) {
    // The Window object might've been destroyed if it was hidden for too long -> Recreate it
    if (previewWindow?.isDestroyed()) {
      console.warn('Preview window was destroyed! Attemping to recreate...');
    }

    previewWindow = createPreviewWindow();
    MainMessenger.onceInitialized().then(() => {
      if (previewWindow) {
        MainMessenger.sendPreviewFiles(previewWindow.webContents, msg);
        if (!previewWindow.isVisible()) {
          previewWindow.show();
        }
        previewWindow.focus();
      }
    });
  } else {
    MainMessenger.sendPreviewFiles(previewWindow.webContents, msg);
    if (!previewWindow.isVisible()) {
      previewWindow.show();
    }
    previewWindow.focus();
  }
});

// Set native window theme (frame, menu bar)
MainMessenger.onSetTheme((msg) => (nativeTheme.themeSource = msg.theme));

async function tryCreateIcon(
  absolutePath: string,
  method: 'ThumbnailFromPath' | 'FromPath',
  description: string,
) {
  try {
    let icon;
    if (method === 'ThumbnailFromPath') {
      icon = await nativeImage.createThumbnailFromPath(absolutePath, { width: 150, height: 150 });
    } else {
      icon = nativeImage.createFromPath(absolutePath);
    }
    if (icon.isEmpty()) {
      throw new Error('Image is empty');
    }
    icon = icon.resize({ width: 150 });
    return icon;
  } catch (e) {
    console.error(`Could not create ${description}`, e);
    return null;
  }
}

async function getPreviewIcon(absolutePath: string) {
  let icon = await tryCreateIcon(absolutePath, 'ThumbnailFromPath', 'thumbnail drag icon');
  if (!icon) {
    icon = await tryCreateIcon(absolutePath, 'FromPath', 'fallback resized icon');
  }
  if (!icon) {
    icon = await tryCreateIcon(TrayIcon, 'FromPath', 'fallback tray icon');
  }
  return icon || nativeImage.createEmpty();
}

MainMessenger.onDragExport(async (absolutePaths) => {
  if (mainWindow === null || absolutePaths.length === 0) {
    return;
  }
  const previewIcon = await getPreviewIcon(absolutePaths[0]);
  mainWindow.webContents.startDrag({
    file: absolutePaths[0],
    files: absolutePaths,
    // Just show the first image as a thumbnail for now
    // TODO: Show some indication that multiple images are dragged, would be cool to show a stack of the first few of them
    // TODO: The icon doesn't seem to work at all since we upgraded Electron a while back
    icon: previewIcon,
  });
});

MainMessenger.onClearDatabase(forceRelaunch);

// Toggle DevTools for the active window: the focused child window (float,
// settings, dialog) when there is one, otherwise the main window. Works in
// production builds as well as development.
MainMessenger.onToggleDevTools(() => {
  const focused = BrowserWindow.getFocusedWindow();
  const target = focused !== null && !focused.isDestroyed() ? focused : mainWindow;
  if (target !== null && !target.isDestroyed()) {
    target.webContents.toggleDevTools();
  }
});

MainMessenger.onReload((frontEndOnly) => {
  if (frontEndOnly) {
    // F5 / View → Refresh: the normal in-place renderer reload (with the
    // beforeunload graceful close). Deliberate and occasional, so it does not
    // hit the repeated-reload async-hooks corruption.
    closeAllDialogWindows();
    closeAllFloatWindows();
    mainWindow?.webContents.reload();
    return;
  }
  if (IS_DEV) {
    // Renderer-requested reload with no flag (error boundary / settings buttons):
    // recreate the window instead of relaunching, so the dev server stays alive.
    recreateMainWindow();
    return;
  }
  forceRelaunch();
});

// Development only: the renderer asks for a fresh BrowserWindow instead of an
// in-process page reload. Reusing the renderer process with Node integration
// corrupts Node's async-hooks state over repeated reloads.
MainMessenger.onRecreateWindow(recreateMainWindow);

MainMessenger.onOpenDialog(dialog);

MainMessenger.onMessageBox(dialog);

MainMessenger.onMessageBoxSync(dialog);

MainMessenger.onGetPath((path) => app.getPath(path));

MainMessenger.onGetSharedLocalStorage(() => sharedLocalStorage.getAll());
MainMessenger.onSeedSharedLocalStorageItem((key, value) => sharedLocalStorage.seedItem(key, value));
MainMessenger.onSetSharedLocalStorageItem((key, value) => sharedLocalStorage.setItem(key, value));
MainMessenger.onRemoveSharedLocalStorageItem((key) => sharedLocalStorage.removeItem(key));
MainMessenger.onClearSharedLocalStorage(() => sharedLocalStorage.clear());

MainMessenger.onTrashFile((absolutePath) => shell.trashItem(absolutePath));

MainMessenger.onIsFullScreen(() => mainWindow?.isFullScreen() ?? false);

MainMessenger.onSetFullScreen((isFullScreen) => mainWindow?.setFullScreen(isFullScreen));

MainMessenger.onGetZoomFactor(() => mainWindow?.webContents.zoomFactor ?? 1);

// Floating dock panels --------------------------------------------------------

let displayListenersBound = false;
let displayChangeTimeout: ReturnType<typeof setTimeout> | undefined;

/**
 * Tells the renderer that the display layout changed (monitor added, removed
 * or rescaled) so open float records can be re-clamped into the remaining
 * work areas and restored on the nearest display.
 */
function bindDisplayChangeListeners(): void {
  if (displayListenersBound) {
    return;
  }
  displayListenersBound = true;
  const scheduleNotify = () => {
    if (displayChangeTimeout !== undefined) {
      clearTimeout(displayChangeTimeout);
    }
    displayChangeTimeout = setTimeout(() => {
      displayChangeTimeout = undefined;
      if (
        mainWindow !== null &&
        !mainWindow.isDestroyed() &&
        !mainWindow.webContents.isDestroyed()
      ) {
        MainMessenger.sendDockFloatDisplaysChanged(mainWindow.webContents);
      }
    }, 100);
  };
  screen.on('display-added', scheduleNotify);
  screen.on('display-removed', scheduleNotify);
  screen.on('display-metrics-changed', scheduleNotify);
}

// Rapid bound streams (drag moves) are conflated to the latest request per
// float and applied once per event-loop turn. The newest position always wins,
// and a burst of pointer moves cannot build a backlog of stale setBounds calls.
const pendingFloatBounds = new Map<string, Rectangle>();
const scheduledFloatBounds = new Set<string>();
/** Floats whose logical bounds are the collapsed header bar. */
const collapsedFloatWindows = new Set<string>();
/** Floats that received their chrome-ready signal. */
const readyFloatWindows = new Set<string>();
/** Floats explicitly hidden before or after their ready signal. */
const hiddenFloatWindows = new Set<string>();

/**
 * Clips a collapsed float window to its 1.5rem header bar. Windows enforces a
 * taller minimum height on frameless windows (~39 DIP at 100%, scaling with
 * DPI), so the native window may be taller than the store's collapsed bounds;
 * `setShape` limits drawing and hit testing to the bar.
 *
 * TODO(platform): Still doesn't set the correct collapsed height on windows, verify on Linux and macOS that the native window can reach
 * this collapsed bar height (macOS currently skips `setShape`); otherwise keep
 * the expanded minimum or mask the window instead of showing an empty tail.
 */
function shapeCollapsedFloat(floatId: string, floatWindow: BrowserWindow): void {
  try {
    const actual = floatWindow.getBounds();
    const width = Math.max(1, actual.width);
    const height = Math.max(1, Math.min(FLOAT_COLLAPSED_HEIGHT, actual.height));
    floatWindow.setShape([{ x: 0, y: 0, width, height }]);
  } catch {
    // setShape is experimental; if the platform rejects it, keep the CSS
    // collapsed presentation instead of failing bounds updates.
  }
}

function refreshCollapsedFloatShape(floatId: string): void {
  if (!collapsedFloatWindows.has(floatId) || IS_MAC) {
    return;
  }
  const floatWindow = floatWindows.get(floatId);
  if (floatWindow !== undefined && !floatWindow.isDestroyed()) {
    shapeCollapsedFloat(floatId, floatWindow);
  }
}

/**
 * Applies or clears the collapsed bar clipping for one bounds update. Passing
 * an empty shape restores the full expanded window.
 */
function applyFloatWindowShape(
  floatId: string,
  floatWindow: BrowserWindow,
  bounds: Rectangle,
): void {
  if (IS_MAC) {
    return;
  }
  if (bounds.height <= FLOAT_COLLAPSED_HEIGHT) {
    collapsedFloatWindows.add(floatId);
    shapeCollapsedFloat(floatId, floatWindow);
  } else if (collapsedFloatWindows.delete(floatId)) {
    try {
      floatWindow.setShape([]);
    } catch {
      // See shapeCollapsedFloat.
    }
  }
}

// Native Wayland cannot position top-level windows (`setBounds` x/y and global
// cursor queries are unavailable), so the app relaunches under XWayland when
// possible (see `platformStartup.ts`). In the rare pure-Wayland case without
// XWayland, bounds are still applied for size and local state, but the
// compositor decides the window position.
function scheduleFloatBounds(floatId: string, bounds: Rectangle): void {
  pendingFloatBounds.set(floatId, bounds);
  if (scheduledFloatBounds.has(floatId)) {
    return;
  }
  scheduledFloatBounds.add(floatId);
  setImmediate(() => {
    scheduledFloatBounds.delete(floatId);
    const next = pendingFloatBounds.get(floatId);
    pendingFloatBounds.delete(floatId);
    if (next === undefined) {
      return;
    }
    const floatWindow = floatWindows.get(floatId);
    if (floatWindow !== undefined && !floatWindow.isDestroyed()) {
      floatWindow.setBounds(next);
      applyFloatWindowShape(floatId, floatWindow, next);
    }
  });
}

// The renderer mounted the panel chrome inside the hidden float document;
// apply the persisted bounds and show the window only now, so no unstyled or
// empty float is ever visible.
MainMessenger.onDockFloatReady((msg) => {
  const floatWindow = floatWindows.get(msg.floatId);
  if (floatWindow === undefined || floatWindow.isDestroyed()) {
    return;
  }
  pendingFloatBounds.delete(msg.floatId);
  readyFloatWindows.add(msg.floatId);
  floatWindow.setBounds(msg.bounds);
  applyFloatWindowShape(msg.floatId, floatWindow, msg.bounds);
  // Provisional drag floats must not steal focus: the document that owns the
  // pointer capture started the drag, and `show()` would also blur it (which
  // cancels the gesture). `showInactive` shows without activating. A hide
  // request can arrive before ready while a provisional is crossing anchors;
  // honor it instead of showing a stale ghost window.
  if (msg.focus === false) {
    if (!hiddenFloatWindows.has(msg.floatId)) {
      floatWindow.showInactive();
    }
  } else {
    hiddenFloatWindows.delete(msg.floatId);
    floatWindow.show();
    floatWindow.moveTop();
    floatWindow.focus();
  }
  refreshCollapsedFloatShape(msg.floatId);
});

// Move/resize requests come from the float's own chrome; the bounds
// are DIP screen coordinates.
MainMessenger.onDockFloatSetBounds(({ floatId, bounds }) => {
  scheduleFloatBounds(floatId, bounds);
});

MainMessenger.onDockFloatClose(({ floatId }) => {
  pendingFloatBounds.delete(floatId);
  readyFloatWindows.delete(floatId);
  hiddenFloatWindows.delete(floatId);
  const floatWindow = floatWindows.get(floatId);
  if (floatWindow !== undefined && !floatWindow.isDestroyed()) {
    floatWindow.close();
  }
});

// Best-effort dim while the cursor is over the dock preview. `setOpacity` is a
// no-op on Linux; the preview remains visible around the float there.
MainMessenger.onDockFloatSetOpacity(({ floatId, opacity }) => {
  const floatWindow = floatWindows.get(floatId);
  if (floatWindow !== undefined && !floatWindow.isDestroyed()) {
    floatWindow.setOpacity(Math.max(0.1, Math.min(1, opacity)));
  }
});

// Provisional drag floats are hidden, not closed, while the pointer is over a
// dock anchor: closing and reopening a child window per pointer crossing was
// both slow and exposed the renderer to the Electron child-window teardown
// race. Hiding keeps the child document alive and reshows it inactive.
MainMessenger.onDockFloatSetVisible(({ floatId, visible }) => {
  if (visible) {
    hiddenFloatWindows.delete(floatId);
  } else {
    hiddenFloatWindows.add(floatId);
  }
  const floatWindow = floatWindows.get(floatId);
  if (floatWindow === undefined || floatWindow.isDestroyed()) {
    return;
  }
  if (visible) {
    if (readyFloatWindows.has(floatId)) {
      floatWindow.showInactive();
    }
  } else {
    floatWindow.hide();
  }
});

// Manual DevTools toggle for one float window (dev-mode header button). Each
// float is its own BrowserWindow, so its DevTools are independent from the
// main window's.
MainMessenger.onDockFloatToggleDevTools(({ floatId }) => {
  const floatWindow = floatWindows.get(floatId);
  if (floatWindow !== undefined && !floatWindow.isDestroyed()) {
    floatWindow.webContents.toggleDevTools();
  }
});

// Display work areas for clamping float bounds (DIP screen coordinates).
ipcMain.handle(DOCK_FLOAT_GET_DISPLAYS, (): DisplayWorkAreaMessage[] =>
  screen.getAllDisplays().map((display) => ({ id: display.id, ...display.workArea })),
);

// The drag coordinator maps desktop screen coordinates into the main window's
// client space. Zoom is applied so anchor rects (CSS px) and the cursor agree.
ipcMain.handle(
  DOCK_FLOAT_GET_MAIN_BOUNDS,
  (): DockFloatMainBoundsMessage => ({
    bounds:
      mainWindow !== null && !mainWindow.isDestroyed()
        ? mainWindow.getContentBounds()
        : { x: 0, y: 0, width: 0, height: 0 },
    zoom: mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow.webContents.zoomFactor : 1,
  }),
);

// Fallback cursor sampling: the drag document normally keeps pointer capture
// across window boundaries, but if it stops reporting this keeps the float
// following the pointer until pointerup arrives.
ipcMain.handle(DOCK_FLOAT_GET_CURSOR, (): DockFloatCursorMessage => screen.getCursorScreenPoint());

// Dialog windows --------------------------------------------------------------

MainMessenger.onDialogWindowReady(() => {
  const record = dialogWindow;
  if (record === null || record.window.isDestroyed() || record.visible) {
    return;
  }
  showDialogWindow(record);
});

MainMessenger.onDialogWindowClose(() => closeDialogWindow());

// The dialog host reads the main-window bounds, work area and zoom to compute
// the `--dialog-max-*` limits for dialog and popover content.
ipcMain.handle(DIALOG_WINDOW_GET_OWNER_LAYOUT, (event): DialogWindowOwnerLayoutMessage => {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (sender !== null) {
    // A pooled window survives app zoom changes: match them before measuring.
    applyDialogZoom(sender);
  }
  const owner = mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : null;
  const ownerBounds = owner?.getContentBounds() ?? { x: 0, y: 0, width: 0, height: 0 };
  const workArea = screen.getDisplayMatching(ownerBounds).workArea;
  return {
    ownerBounds,
    workArea,
    zoom: owner !== null ? owner.webContents.zoomFactor : 1,
  };
});

MainMessenger.onSetZoomFactor((factor) => {
  if (mainWindow !== null) {
    const zoom = Math.max(MIN_ZOOM_FACTOR, Math.min(factor, MAX_ZOOM_FACTOR));
    mainWindow.webContents.setZoomFactor(zoom);
  }
});

MainMessenger.onWindowSystemButtonPressed((button: WindowSystemButtonPress) => {
  if (mainWindow !== null) {
    switch (button) {
      case WindowSystemButtonPress.Close:
        mainWindow.close();
        break;

      case WindowSystemButtonPress.Maximize:
        mainWindow.maximize();
        break;

      case WindowSystemButtonPress.Minimize:
        mainWindow.minimize();
        break;

      case WindowSystemButtonPress.Restore:
        mainWindow.restore();
        break;

      default:
        break;
    }
  }
});

MainMessenger.onIsMaximized(() => mainWindow?.isMaximized() ?? false);
MainMessenger.onIsAppFocused(hasFocusedAppWindow);

MainMessenger.onGetVersion(getVersion);

MainMessenger.onCheckForUpdates(() => autoUpdater.checkForUpdates());

MainMessenger.onToggleCheckUpdatesOnStartup(() => {
  updatePreferences({
    ...preferences,
    checkForUpdatesOnStartup: !preferences.checkForUpdatesOnStartup,
  });
});

MainMessenger.onIsCheckUpdatesOnStartupEnabled(() => preferences.checkForUpdatesOnStartup === true);

MainLoggerController.onLoggerConfigChange((updatedConfig: LoggerConfig) => {
  console.log('Logger config updated:', updatedConfig);
  updatePreferences({
    ...preferences,
    loggerConsoleEnabled: updatedConfig.loggerConsoleEnabled,
    loggerPrivacyActive: updatedConfig.loggerPrivacyActive,
  });
});

// Helper functions and variables/constants

const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 2;
const MIN_WINDOW_WIDTH = 240;
const MIN_WINDOW_HEIGHT = 64;

function getMainWindowDisplay() {
  if (mainWindow !== null) {
    const winBounds = mainWindow.getBounds();
    return screen.getDisplayNearestPoint({
      x: winBounds.x + winBounds.width / 2,
      y: winBounds.y + winBounds.height / 2,
    });
  }
  return screen.getPrimaryDisplay();
}

// Based on https://github.com/electron/electron/issues/526
function getPreviousWindowState(): Electron.Rectangle & { isMaximized: boolean } {
  const options: Electron.Rectangle & { isMaximized: boolean } = {
    x: 0,
    y: 0,
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT,
    isMaximized: false,
  };
  try {
    const state = fse.readJSONSync(windowStateFilePath);
    const saved: Electron.Rectangle = {
      x: Number(state.x),
      y: Number(state.y),
      width: Number(state.width),
      height: Number(state.height),
    };
    if (
      !Number.isFinite(saved.x) ||
      !Number.isFinite(saved.y) ||
      !Number.isFinite(saved.width) ||
      !Number.isFinite(saved.height) ||
      saved.width <= 0 ||
      saved.height <= 0
    ) {
      throw new Error('Saved window bounds are invalid');
    }

    const area = screen.getDisplayMatching(saved).workArea;
    // If the saved position still valid (the window is entirely inside the display area), use it.
    if (
      saved.x >= area.x &&
      saved.y >= area.y &&
      saved.x + saved.width <= area.x + area.width &&
      saved.y + saved.height <= area.y + area.height
    ) {
      options.x = saved.x;
      options.y = saved.y;
    }
    // If the saved size fits the display, use it; otherwise clamp it to the work area.
    options.width = Math.min(saved.width, area.width);
    options.height = Math.min(saved.height, area.height);
    options.isMaximized = Boolean(state.isMaximized);
  } catch (e) {
    console.error('Could not read window state file!', e);
    // Fallback to primary display screen size
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    options.width = width;
    options.height = height;
  }
  return options;
}

// Save window position and bounds: https://github.com/electron/electron/issues/526
let saveBoundsTimeout: ReturnType<typeof setTimeout> | null = null;
function writeWindowState() {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    const state = Object.assign(
      { isMaximized: mainWindow.isMaximized() },
      mainWindow.getNormalBounds(),
    );
    fse.writeFileSync(windowStateFilePath, JSON.stringify(state, null, 2));
  }
}
function flushWindowState() {
  if (saveBoundsTimeout) {
    clearTimeout(saveBoundsTimeout);
    saveBoundsTimeout = null;
  }
  writeWindowState();
}
function saveWindowState() {
  if (saveBoundsTimeout) {
    clearTimeout(saveBoundsTimeout);
  }
  saveBoundsTimeout = setTimeout(() => {
    saveBoundsTimeout = null;
    writeWindowState();
  }, 1000);
}

function forceRelaunch() {
  app.relaunch();
  app.exit();
}

/**
 * Tear down the current main window and create a fresh one in the same process.
 * Used in development so a renderer full reload gets a brand-new renderer process
 * (and Node state) while the Vite dev server and --watch keep running.
 */
function recreateMainWindow() {
  if (!IS_DEV) {
    return;
  }
  isRecreatingWindow = true;
  const oldWindow = mainWindow;
  if (oldWindow !== null && !oldWindow.isDestroyed()) {
    // Dialog and float windows are children of the old renderer; close them
    // before the owner is destroyed so no orphan window or store reference
    // survives.
    closeAllDialogWindows();
    closeAllFloatWindows();
    // Detach the global first so the old window's 'closed' handler does not
    // dereference the replacement window.
    mainWindow = null;
    // destroy() skips beforeunload: the renderer already cleaned up its stores.
    oldWindow.destroy();
  }
  createWindow();
  isRecreatingWindow = false;
}

function getVersion(): string {
  if (IS_DEV) {
    // Weird quirk: it returns the Electron version in dev mode
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('../package.json').version;
  } else {
    return app.getVersion();
  }
}

/** Returns whether main window is open - so whether files can be immediately imported */
async function importExternalImage(item: IImportItem): Promise<boolean> {
  if (mainWindow !== null) {
    MainMessenger.sendImportExternalImage(mainWindow.webContents, { item });
    return true;
  }
  return false;
}

async function addTagsToFile(item: IImportItem): Promise<boolean> {
  if (mainWindow !== null) {
    MainMessenger.sendAddTagsToFile(mainWindow.webContents, { item });
    return true;
  }
  return false;
}

async function getTags(): Promise<TagDTO[]> {
  if (mainWindow !== null) {
    const { tags } = await MainMessenger.getTags(mainWindow.webContents);
    return tags.filter((t) => t.id !== ROOT_TAG_ID);
  }
  return [];
}
