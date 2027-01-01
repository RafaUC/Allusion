// This file is required by the index.html file and will
// be executed in the renderer process for that window.
// All of the Node.js APIs are available in this process.

// Import the styles here so Vite includes them in the renderer bundle.
import 'normalize.css';
import './style.scss';

import { autorun, reaction, runInAction } from 'mobx';
import React from 'react';
import { Root, createRoot } from 'react-dom/client';

import Backend from './backend/backend';

import { IS_DEV } from 'common/process';
import { promiseRetry } from 'common/timeout';
import { IS_PREVIEW_WINDOW, WINDOW_STORAGE_KEY } from 'common/window';
import { RendererMessenger } from 'src/ipc/renderer';
import App from './frontend/App';
import SplashScreen from './frontend/containers/SplashScreen';
import StoreProvider from './frontend/contexts/StoreContext';
import Overlay from './frontend/Overlay';
import PreviewApp from './frontend/Preview';
import { FILE_STORAGE_KEY } from './frontend/stores/FileStore';
import RootStore from './frontend/stores/RootStore';
import { PREFERENCES_STORAGE_KEY } from './frontend/stores/UiStore';
import { LAYOUT_STORAGE_KEY } from './frontend/stores/LayoutStore';
import { HISTORY_STORAGE_KEY } from './frontend/stores/HistoryStore';
import BackupScheduler from './backend/backup-scheduler';
import path from 'path';
import { DB_NAME } from './backend/config';
import fse from 'fs-extra';
import { USE_BACKEND_AS_WORKER } from 'src/backend/config';
import { BackendService } from 'src/frontend/workers/BackendService';
import { PROTOCOL_VERSION, ProtocolInitOptions, WriteRefusal } from 'src/backend/writeProtocol';
import { ProtocolService, captureProtocolBaseline } from './frontend/protocol/ProtocolService';
import { createBackendProtocolTransport } from './frontend/protocol/backendTransport';
import { initializeSharedLocalStorage } from './frontend/sharedLocalStorage';
import { BackupSchedulerService } from './frontend/workers/BackupSchedulerService';
import { initializeRendererLogger } from './logger/logger-renderer';

async function main(): Promise<void> {
  if (!IS_PREVIEW_WINDOW) {
    initializeSharedLocalStorage();
  }
  initializeRendererLogger({ maxDepth: 8 });
  // Render our react components in the div with id 'app' in the html file
  const container = document.getElementById('app');

  if (container === null) {
    throw new Error('Unable to create user interface.');
  }

  const root = createRoot(container);

  root.render(<SplashScreen />);

  const basePath = await RendererMessenger.getPath('userData');
  const databaseDirectory = path.join(basePath, 'db');
  const databaseFilePath = path.join(databaseDirectory, `${DB_NAME}.sqlite`);

  if (!IS_PREVIEW_WINDOW) {
    await runMainApp(databaseFilePath, databaseDirectory, root);
  } else {
    await runPreviewApp(databaseFilePath, root);
  }
}

async function runMainApp(dbPath: string, dbDirectory: string, root: Root): Promise<void> {
  const pendingRefusals: WriteRefusal[] = [];
  const protocolBridge: { service?: ProtocolService } = {};
  const onWriteRefused = (refusal: WriteRefusal): void => {
    if (protocolBridge.service !== undefined) {
      void protocolBridge.service.handleWriteRefused(refusal);
    } else {
      pendingRefusals.push(refusal);
    }
  };

  // Check if the database file already exists
  const defaultBackupDirectory = await RendererMessenger.getDefaultBackupDirectory();
  const { backupScheduler, tempJsonToImport } = await initBackupSchedulerOrWorker(
    USE_BACKEND_AS_WORKER,
    dbPath,
    dbDirectory,
    defaultBackupDirectory,
  );
  const notifyChange = () => {
    return backupScheduler.schedule();
  };
  const restoreEmpty = (): Promise<void> => {
    return backupScheduler.restoreEmpty();
  };

  const backend = await initBackendOrWorker(
    USE_BACKEND_AS_WORKER,
    dbPath,
    tempJsonToImport,
    notifyChange,
    restoreEmpty,
    undefined,
    { actor: 'app' },
    onWriteRefused,
  );

  let isAppFocused = false;
  const removeAppFocusListener = RendererMessenger.onAppFocusChanged((focused) => {
    isAppFocused = focused;
    if (protocolBridge.service === undefined) {
      return;
    }
    if (focused) {
      void protocolBridge.service.handleWindowFocus();
    } else {
      void protocolBridge.service.handleWindowBlur();
    }
  });
  isAppFocused = RendererMessenger.isAppFocused();

  const [owner, initialProtocol] = await Promise.all([
    backend.getProtocolOwner(),
    backend.getProtocolSnapshot(),
  ]);
  const protocolCompatible =
    initialProtocol.protocolVersion === null || initialProtocol.protocolVersion <= PROTOCOL_VERSION;
  // Do not take a grant from a newer protocol version; start read-only instead.
  if (protocolCompatible && isAppFocused) {
    try {
      await backend.claimProtocolGrant();
    } catch (error) {
      console.error('Cannot claim write grant on startup', error);
    }
  }
  // Capture the baseline before stores load so writes from another app instance
  // or an external tool during startup are reconciled rather than skipped.
  const initialBaseline = protocolCompatible ? await captureProtocolBaseline(backend) : undefined;

  const rootStore = await RootStore.main(backend, backupScheduler);

  RendererMessenger.initialized();

  const protocolTransport = createBackendProtocolTransport(backend);
  const protocolService = new ProtocolService(rootStore, backend, protocolTransport, owner, {
    isFocused: () => isAppFocused,
    initialBaseline,
  });
  protocolBridge.service = protocolService;
  await protocolService.start();
  for (const refusal of pendingRefusals.splice(0)) {
    await protocolService.handleWriteRefused(refusal);
  }

  const handleVisibilityChange = (): void => {
    if (document.hidden) {
      void protocolService.handleWindowBlur();
    } else if (isAppFocused) {
      void protocolService.handleWindowFocus();
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  const disposeProtocol = (): void => {
    removeAppFocusListener();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    protocolService.dispose();
  };

  const closeProtocolSession = async (): Promise<void> => {
    try {
      await backend.closeProtocol();
    } catch (error) {
      console.error('Cannot close write protocol session', error);
    }
  };

  // Recover global preferences
  try {
    const window_preferences = localStorage.getItem(WINDOW_STORAGE_KEY);
    if (window_preferences === null) {
      localStorage.setItem(WINDOW_STORAGE_KEY, JSON.stringify({ isFullScreen: false }));
    } else {
      const prefs = JSON.parse(window_preferences);
      if (prefs.isFullScreen === true) {
        RendererMessenger.setFullScreen(true);
        rootStore.uiStore.setFullScreen(true);
      }
    }
  } catch (e) {
    console.error('Cannot load window preferences', e);
  }

  // Debounced and automatic storing of preferences
  reaction(
    () => rootStore.fileStore.getPersistentPreferences(),
    (preferences) => {
      localStorage.setItem(FILE_STORAGE_KEY, JSON.stringify(preferences));
    },
    { delay: 200 },
  );

  reaction(
    () => rootStore.uiStore.getPersistentPreferences(),
    (preferences) => {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
    },
    { delay: 200 },
  );

  reaction(
    () => rootStore.layoutStore.getPersistentPreferences(),
    (preferences) => {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(preferences));
    },
    { delay: 200 },
  );

  reaction(
    () => rootStore.historyStore.getPersistentPreferences(),
    (preferences) => {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(preferences));
    },
    { delay: 200 },
  );

  autorun(() => {
    document.title = rootStore.getWindowTitle();
  });

  root.render(
    <StoreProvider value={rootStore}>
      <App />
      <Overlay />
    </StoreProvider>,
  );

  // -------------------------------------------
  // Messaging with the main process
  // -------------------------------------------
  let f5Reload: boolean | undefined = undefined;
  let isRecreatingWindow = false;

  // In development a full reload must not reuse the renderer process: with Node
  // integration enabled, reloading in place reuses Node's async-hooks bookkeeping
  // and repeated reloads corrupt it ("async hook stack has become corrupted").
  // Instead, close the native resources and ask main to recreate the window, which
  // gives the renderer a fresh process while the Vite dev server keeps running.
  async function recreateRendererWindow(): Promise<void> {
    if (isRecreatingWindow) {
      return;
    }
    isRecreatingWindow = true;
    disposeProtocol();
    try {
      // Close file watchers and the exiftool child process so the teardown below
      // does not orphan them. Bounded so a stuck close cannot block the reload.
      await Promise.race([
        Promise.all([
          rootStore.locationStore.close(),
          rootStore.exifTool.close(),
          closeProtocolSession(),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
    } catch (error) {
      console.error('Error while closing stores before recreating the window', error);
    }
    RendererMessenger.recreateWindow();
  }

  // The dev server emits this custom event (see electron.vite.config.ts) when a
  // renderer module has no HMR boundary and Vite would otherwise reload the page
  // in place. Recreate the window instead so the renderer gets a fresh process.
  // (location.reload cannot be overridden here: the property is read-only.)
  (
    import.meta as ImportMeta & {
      hot?: { on: (event: string, cb: (data: unknown) => void) => void };
    }
  ).hot?.on('allusion:recreate-window', () => {
    void recreateRendererWindow();
  });

  // Ctrl+R / View → Reload in development routes here, through the same recreate
  // pipeline as the Vite full reload above.
  RendererMessenger.onRecreateRenderer(() => {
    void recreateRendererWindow();
  });

  // F5 / View → Refresh keeps the normal in-place renderer reload.
  RendererMessenger.onf5Reload((frontendOnly?: boolean) => {
    f5Reload = frontendOnly;
    RendererMessenger.reload(frontendOnly);
  });

  RendererMessenger.onImportExternalImage(async ({ item }) => {
    console.log('Importing image...', item);
    // Might take a while for the file watcher to detect the image - otherwise the image is not in the DB and cannot be tagged
    promiseRetry(() => addTagsToFile(item.filePath, item.tagNames));
  });

  RendererMessenger.onAddTagsToFile(async ({ item }) => {
    console.log('Adding tags to file...', item);
    await addTagsToFile(item.filePath, item.tagNames);
  });

  // `backend` is initialized before this handler is registered, so the optional
  // calls are defensive only: they keep the IPC safe if registration ever moves
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  RendererMessenger.onGetTags(async () => ({ tags: (await backend?.fetchTags()) ?? [] }));

  RendererMessenger.onFullScreenChanged((val) => rootStore.uiStore.setFullScreen(val));

  RendererMessenger.onSetZoomFactor((val) => rootStore.uiStore.setZoomFactor(val));

  /**
   * Adds tags to a file, given its name and the names of the tags
   * @param filePath The path of the file
   * @param tagNames The names of the tags
   */
  async function addTagsToFile(filePath: string, tagNames: string[]) {
    const { fileStore, tagStore } = rootStore;
    const clientFile = runInAction(() =>
      fileStore.definedFiles.find((file) => file.absolutePath === filePath),
    );
    if (clientFile) {
      const tags = await Promise.all(
        tagNames.map(async (tagName) => {
          const clientTag = tagStore.findByNameOrAlias(tagName);
          if (clientTag !== undefined) {
            return clientTag;
          } else {
            const newClientTag = await tagStore.create(tagStore.root, tagName);
            return newClientTag;
          }
        }),
      );
      tags.forEach(clientFile.addTag);
    } else {
      throw new Error('Could not find image to set tags for ' + filePath);
    }
  }

  RendererMessenger.onClosedPreviewWindow(() => {
    rootStore.uiStore.closePreviewWindow();
  });

  /*
  // Runs operations to run before closing the app, e.g. closing child-processes
  // TODO: for async operations, look into https://github.com/electron/electron/issues/9433#issuecomment-960635576
  window.addEventListener('beforeunload', () => {
    rootStore.close();
  }); */
  let asyncOperationDone = false;
  const handleBeforeUnload = async (event: BeforeUnloadEvent) => {
    if (!asyncOperationDone) {
      disposeProtocol();
      event.preventDefault();
      event.returnValue = false;
      // TODO: Show a warning to prevent closing if rootStore.fileStore.isSaving is true.
      await rootStore.close();
      await closeProtocolSession();
      asyncOperationDone = true;
      console.log('async operation done, closing');
      if (f5Reload !== undefined) {
        RendererMessenger.reload(f5Reload);
      } else {
        window.close();
      }
    }
  };
  window.addEventListener('beforeunload', handleBeforeUnload);
}

async function runPreviewApp(dbPath: string, root: Root): Promise<void> {
  // Initialize the backend the same way the main window does (in a worker when
  // USE_BACKEND_AS_WORKER is set). better-sqlite3 13 builds its row mapper with
  // the Function constructor, which the renderer CSP (`script-src 'self'`)
  // rejects; running the backend in a worker keeps it outside that CSP.
  const backend = await initBackendOrWorker(
    USE_BACKEND_AS_WORKER,
    dbPath,
    undefined,
    () => {},
    async () => {},
  );
  // Keep the scheduler read-only and skip checkAndRestoreDB (undefined dirs):
  // the preview must never delete/restore the DB the main window has open.
  const backupScheduler = new BackupScheduler();
  await backupScheduler.init(dbPath, undefined, undefined);
  const rootStore = await RootStore.preview(backend, backupScheduler);

  RendererMessenger.initialized();

  await new Promise<void>((executor) => {
    let initRender: (() => void) | undefined = executor;

    RendererMessenger.onReceivePreviewFiles(
      async ({ ids, thumbnailDirectory, viewMethod, activeImgId }) => {
        rootStore.uiStore.setThumbnailDirectory(thumbnailDirectory);
        rootStore.uiStore.setMethod(viewMethod);
        rootStore.uiStore.enableSlideMode();

        runInAction(() => {
          rootStore.layoutStore.setPanelOpen('inspector', false);
        });

        const files = await backend.fetchFilesByID(ids);

        // If a file has a location we don't know about (e.g. when a new location was added to the main window),
        // re-fetch the locations in the preview window
        const hasNewLocation = runInAction(() =>
          files.some((f) => !rootStore.locationStore.locationList.find((l) => l.id === f.id)),
        );
        if (hasNewLocation) {
          await rootStore.locationStore.init();
        }

        await rootStore.fileStore.updateFromBackend(files);
        rootStore.uiStore.setFirstItem((activeImgId && ids.indexOf(activeImgId)) || 0);

        if (initRender !== undefined) {
          initRender();
          initRender = undefined;
        }
      },
    );
  });

  autorun(() => {
    document.title = rootStore.getWindowTitle();
  });

  // Render our react components in the div with id 'app' in the html file
  // The Provider component provides the state management for the application
  root.render(
    <StoreProvider value={rootStore}>
      <PreviewApp />
      <Overlay showToaster={false} />
    </StoreProvider>,
  );

  // Close preview with space
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Escape') {
      rootStore.uiStore.clearFileSelection();
      rootStore.fileStore.clearFileList();
      rootStore.uiStore.enableSlideMode();

      // remove focus from element so closing preview with spacebar does not trigger any ui elements
      if (document.activeElement && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      window.close();
    }
  });
}

async function initBackupSchedulerOrWorker(
  useWorker: boolean,
  dbPath: string,
  dbDirectory: string,
  defaultBackupDirectory: string,
): Promise<{ backupScheduler: BackupScheduler; tempJsonToImport: string | undefined }> {
  if (useWorker) {
    const backupService = new BackupSchedulerService();
    const { backupScheduler, tempJsonToImport } = await backupService.init(
      dbPath,
      dbDirectory,
      defaultBackupDirectory,
    );
    return { backupScheduler: backupScheduler as unknown as BackupScheduler, tempJsonToImport };
  } else {
    const backupScheduler = new BackupScheduler();
    const tempJsonToImport = await backupScheduler.init(
      dbPath,
      dbDirectory,
      defaultBackupDirectory,
    );
    return { backupScheduler, tempJsonToImport };
  }
}

async function initBackendOrWorker(
  useWorker: boolean,
  dbPath: string,
  tempJsonToImport: string | undefined,
  notifyChange: () => void,
  restoreEmpty: () => Promise<void>,
  defaultBackupDirectory?: string | undefined,
  protocol?: ProtocolInitOptions,
  onWriteRefused?: (refusal: WriteRefusal) => void,
): Promise<Backend> {
  //const dbExists = await fse.pathExists(dbPath);
  let backend: Backend;
  // If using worker mode and DB already exists, initialize backend in worker
  if (useWorker) {
    const backendService = new BackendService();
    const [remoteBackend] = await Promise.all([
      backendService.init(
        dbPath,
        tempJsonToImport,
        notifyChange,
        restoreEmpty,
        protocol,
        onWriteRefused,
      ),
      defaultBackupDirectory ? fse.ensureDir(defaultBackupDirectory) : Promise.resolve(),
    ]);
    backend = remoteBackend as unknown as Backend;
  } else {
    // If DB does not exist or worker mode is disabled,
    // initialize backend in the main thread to safely run migrations
    backend = new Backend();
    await Promise.all([
      backend.init(
        dbPath,
        tempJsonToImport,
        notifyChange,
        restoreEmpty,
        'default',
        protocol,
        onWriteRefused,
      ),
      defaultBackupDirectory ? fse.ensureDir(defaultBackupDirectory) : Promise.resolve(),
    ]);
  }
  // remove temporal json to avoid infinite re import.
  if (tempJsonToImport) {
    await fse.remove(tempJsonToImport);
  }
  return backend;
}

main()
  .then(() => console.info('Successfully initialized Allusion!'))
  .catch((err) => {
    console.error('Could not initialize Allusion!', err);
    window.alert('An error has occurred, check the console for more details');

    // In dev mode, the console is already automatically opened: only open in non-dev mode here
    if (!IS_DEV) {
      RendererMessenger.toggleDevTools();
    }
  });
