import { expose } from 'comlink';
import { statSync } from 'fs';
import SysPath from 'path';
import { FileStats, IMG_EXTENSIONS_TYPE } from 'src/api/file';
import type { AsyncSubscription, BackendType, Event as WatcherEvent } from '@parcel/watcher';
import { initializeWorkerLogger } from 'src/logger/logger-worker';

initializeWorkerLogger();

// @parcel/watcher is a native CommonJS addon. Inside a Vite module worker an ESM
// `import` makes Electron resolve its internal `require('./wrapper')` against the
// served URL instead of the package directory, which throws
// "Cannot find module './wrapper'" and leaves the worker dead (comlink then waits
// forever). Loading it with `require` makes Node resolve the real package path,
// the same way src/backend/backend.ts loads better-sqlite3.
// Captured in a local so ESLint/TS do not suggest converting this call to an import.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const nodeRequire: NodeJS.Require = require;
const parcelWatcher = nodeRequire('@parcel/watcher');

const ctx: Worker = self as any;
const LOG_SCOPE = '[FolderWatcherWorker]';

export class FolderWatcherWorker {
  private watcher?: AsyncSubscription;
  private isCancelled = false;
  private directory?: string;
  private snapshotFilePath?: string;
  private backend?: BackendType;

  cancel() {
    this.isCancelled = true;
  }

  async close() {
    if (this.watcher) {
      this.watcher.unsubscribe();
      this.watcher = undefined;
      console.info(`${LOG_SCOPE} close:watcher-unsubscribed`, { directory: this.directory });
    }
    // Save watcher snapshot on close
    if (this.snapshotFilePath && this.directory) {
      console.debug(`Creating watcher snapshot for ${this.directory}: ${this.snapshotFilePath}`);
      try {
        await parcelWatcher.writeSnapshot(this.directory, this.snapshotFilePath, {
          backend: this.backend,
        });
      } catch (err) {
        console.error(`${this.snapshotFilePath} - Failed writing snapshot on close:`, err);
      }
    }
  }

  /** Returns all supported image files in the given directly, and callbacks for new or removed files */
  async watch(
    directory: string,
    extensions: IMG_EXTENSIONS_TYPE[],
    snapshotFilePath: string,
    backend: BackendType,
  ): Promise<void> {
    this.isCancelled = false;
    this.backend = backend;
    console.info(`${LOG_SCOPE} watch:start`, {
      directory,
      extensionsCount: extensions.length,
      backend,
      snapshotFilePath,
    });

    // Replace backslash with forward slash, recommended by chokidar
    // See docs for the .watch method: https://github.com/paulmillr/chokidar#api
    directory = directory.replace(/\\/g, '/');
    snapshotFilePath = snapshotFilePath.replace(/\\/g, '/');
    this.directory = directory;
    this.snapshotFilePath = snapshotFilePath;

    // Watch for files being added/changed/removed:
    // Usually you'd include a glob in the watch argument, e.g. `directory/**/.{jpg|png|...}`, but we cannot use globs unfortunately (see disableGlobbing)
    // watch for this https://github.com/parcel-bundler/watcher/pull/207

    const handleEvents = // Small indentation hack to avoid affecting git blame
      async (events: WatcherEvent[], extensions: IMG_EXTENSIONS_TYPE[]) => {
        let createCount = 0;
        let updateCount = 0;
        let deleteCount = 0;
        for (const event of events) {
          // Ignore Files that aren't our extension type
          const ext = SysPath.extname(event.path).toLowerCase().split('.')[1];
          if (!extensions.includes(ext as IMG_EXTENSIONS_TYPE)) {
            continue;
          }
          if (event.type === 'create') {
            createCount += 1;
            const stats = statSync(event.path);
            if (this.isCancelled) {
              console.log('Cancelling file watching');
              this.watcher?.unsubscribe();
              this.isCancelled = false;
            }
            /**
             * Chokidar and @parcel/watcher doesn't detect renames as a unique event, it detects a "remove" and "add" event.
             * We use the "ino" field of file stats to detect whether a new file is a previously detected file that was moved/renamed
             * Relevant issue https://github.com/paulmillr/chokidar/issues/303#issuecomment-127039892
             * Inspiration for using "ino" from https://github.com/chrismaltby/gb-studio/pull/576
             * The stats given by chokidar is supposedly BigIntStats for Windows (since the ino is a 64 bit integer),
             * https://github.com/paulmillr/chokidar/issues/844
             * But my tests don't confirm this: console.log('ino', stats.ino, typeof stats.ino); -> type is number
             */

            const fileStats: FileStats = {
              absolutePath: event.path,
              dateCreated: stats.birthtime,
              dateModified: stats.mtime,
              size: Number(stats.size),
              ino: stats.ino.toString(),
            };

            ctx.postMessage({ type: 'add', value: fileStats });
          } else if (event.type === 'update') {
            updateCount += 1;
            const stats = statSync(event.path);
            if (this.isCancelled) {
              console.log('Cancelling file watching');
              this.watcher?.unsubscribe();
              this.isCancelled = false;
            }
            const ext = SysPath.extname(event.path).toLowerCase().split('.')[1];
            if (extensions.includes(ext as IMG_EXTENSIONS_TYPE)) {
              const fileStats: FileStats = {
                absolutePath: event.path,
                dateCreated: stats.birthtime,
                dateModified: stats.mtime,
                size: Number(stats.size),
                ino: stats.ino.toString(),
              };
              ctx.postMessage({ type: 'update', value: fileStats });
            }
          } else if (event.type === 'delete') {
            deleteCount += 1;
            ctx.postMessage({ type: 'remove', value: event.path });
          }
        }
        if (createCount + updateCount + deleteCount > 0) {
          console.info(`${LOG_SCOPE} watch:event-batch`, {
            directory: this.directory,
            create: createCount,
            update: updateCount,
            delete: deleteCount,
            total: createCount + updateCount + deleteCount,
          });
        }
      };

    //Query for changes made while the watcher was down.
    try {
      console.debug(`${LOG_SCOPE} snapshot:read`, {
        directory,
        snapshotFilePath: this.snapshotFilePath,
      });
      const historical = await parcelWatcher.getEventsSince(directory, this.snapshotFilePath, {
        backend: this.backend,
      });
      console.info(`${LOG_SCOPE} snapshot:historical-events`, {
        directory,
        events: historical.length,
      });
      handleEvents(historical, extensions);
    } catch (err) {
      console.warn(`${LOG_SCOPE} snapshot:missing-or-invalid`, { directory, error: err });
    }

    this.watcher = await parcelWatcher.subscribe(
      directory,
      (err: Error | null, events: WatcherEvent[]) => {
        if (err) {
          console.error(`${LOG_SCOPE} watch:subscription-error`, { directory, error: err });
          ctx.postMessage({ type: 'error', value: err });
        }
        handleEvents(events, extensions).catch((err) => {
          console.error(`${LOG_SCOPE} watch:handle-events-error`, {
            directory,
            error: err,
          });
          ctx.postMessage({ type: 'error', value: err.code });
        });
      },
      { ignore: [], backend: backend },
    );
    console.info(`${LOG_SCOPE} watch:subscribed`, { directory, backend });
  }
}

// https://lorefnon.tech/2019/03/24/using-comlink-with-typescript-and-worker-loader/
expose(FolderWatcherWorker, self);
