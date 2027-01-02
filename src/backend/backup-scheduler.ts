import { promises as fs } from 'fs';
import fse from 'fs-extra';
import path from 'path';
import Backend from './backend';
import { AUTO_BACKUP_TIMEOUT, DB_TO_IMPORT_NAME, NUM_AUTO_BACKUPS } from './config';
import { DataBackup } from 'src/api/data-backup';
import type BetterSqlite3 from 'better-sqlite3';
const nodeRequire: NodeJS.Require = require;
const SQLite = nodeRequire('better-sqlite3') as typeof BetterSqlite3;
import { debounce } from 'common/timeout';
import { getToday, getWeekStart } from 'common/core';

export default class BackupScheduler implements DataBackup {
  #db?: BetterSqlite3.Database;
  #backupDirectory: string | undefined = undefined;
  #databaseDirectory: string | undefined = undefined;
  #lastBackupIndex: number = 0;
  #lastBackupDate: Date = new Date(0);

  async init(
    databasePath: string,
    databaseDirectory: string | undefined,
    backupDirectory: string | undefined,
  ): Promise<string | undefined> {
    this.#databaseDirectory = databaseDirectory;
    this.#backupDirectory = backupDirectory;

    let tempJsonToImport = undefined;
    if (databaseDirectory && backupDirectory) {
      await fse.ensureDir(backupDirectory);
      await fse.ensureDir(databaseDirectory);
      tempJsonToImport = await BackupScheduler.checkAndRestoreDB(
        databasePath,
        databaseDirectory,
        backupDirectory,
      );
    }
    await fse.ensureFile(databasePath);

    this.#db = new SQLite(databasePath, { readonly: true });

    return tempJsonToImport;
  }

  private static async getLastJsonBackupPath(backupDirectory: string): Promise<string | undefined> {
    const files = await fse.readdir(backupDirectory);
    const jsonFiles = files.filter((f) => f.endsWith('.json'));
    if (!jsonFiles.length) {
      return undefined;
    }
    const stats = await Promise.all(
      jsonFiles.map(async (f) => ({
        path: path.join(backupDirectory, f),
        mtime: (await fse.stat(path.join(backupDirectory, f))).mtime,
      })),
    );
    return stats.reduce((a, b) => (a.mtime > b.mtime ? a : b)).path;
  }

  // Windows releases handles asynchronously after a process or connection closes.
  private static async withFileRetry<T>(action: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await action();
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  // Check if the DB to import exists,
  // if it does and its a json we delete the old DB and return the json path to import.
  // if it is a sqlite file we replace the old DB with the new file without opening it.
  private static async checkAndRestoreDB(
    databasePath: string,
    batabaseDirectory: string,
    backupDirectory: string,
  ): Promise<string | undefined> {
    const importJsonPath = path.join(batabaseDirectory, `${DB_TO_IMPORT_NAME}.json`);
    const importDbPath = path.join(batabaseDirectory, `${DB_TO_IMPORT_NAME}.sqlite`);
    try {
      const hasImportJson = await fse.pathExists(importJsonPath);
      const hasImportDb = await fse.pathExists(importDbPath);
      if (hasImportJson || hasImportDb) {
        console.info('BackupScheduler: Replacing database with pending import', databasePath);
        await BackupScheduler.withFileRetry(async () => {
          await fse.remove(databasePath);
          await fse.remove(`${databasePath}-shm`);
          await fse.remove(`${databasePath}-wal`);
          if (hasImportDb && !hasImportJson) {
            await fse.move(importDbPath, databasePath, { overwrite: true });
          }
        });
      }
      if (hasImportJson) {
        return importJsonPath;
      }
      if (hasImportDb) {
        return undefined;
      }
    } catch (error) {
      console.error('BackupScheduler: Could not replace database with pending import', error);
      throw error;
    }
    return this.getLastJsonBackupPath(backupDirectory);
  }

  schedule(): void {
    if (new Date().getTime() > this.#lastBackupDate.getTime() + AUTO_BACKUP_TIMEOUT) {
      this.#createPeriodicBackup();
    }
  }

  /** Creates a copy of a backup file, when the target file creation date is less than the provided date */
  static async #copyFileIfCreatedBeforeDate(
    srcPath: string,
    targetPath: string,
    dateToCheck: Date,
  ): Promise<boolean> {
    let createBackup = false;
    try {
      // If file creation date is less than provided date, create a back-up
      const stats = await fse.stat(targetPath);
      createBackup = stats.ctime < dateToCheck;
    } catch (e) {
      // File not found
      createBackup = true;
    }
    if (createBackup) {
      const tempPath = `${targetPath}.${process.pid}-${Date.now()}.tmp`;
      try {
        await fse.copyFile(srcPath, tempPath);
        await fse.move(tempPath, targetPath, { overwrite: true });
        console.log('Created backup', targetPath);
        return true;
      } catch (e) {
        console.error('Could not create backup', targetPath, e);
      } finally {
        try {
          await fse.remove(tempPath);
        } catch {
          // The temporary file was already moved or never created.
        }
      }
    }
    return false;
  }

  // Wait 10 seconds after a change for any other changes before creating a backup.
  #createPeriodicBackup = debounce(async (): Promise<void> => {
    if (!this.#backupDirectory) {
      console.debug('Skipping #createPeriodicBackup');
      return;
    }
    const filePath = path.join(
      this.#backupDirectory,
      `auto-backup-${this.#lastBackupIndex}.sqlite`,
    );
    const tempFilePath = `${filePath}.${process.pid}-${Date.now()}.tmp`;

    this.#lastBackupDate = new Date();
    this.#lastBackupIndex = (this.#lastBackupIndex + 1) % NUM_AUTO_BACKUPS;

    try {
      await this.backupToFile(tempFilePath);
      await fse.move(tempFilePath, filePath, { overwrite: true });

      console.log('Created automatic backup', filePath);

      // Check for daily backup
      await BackupScheduler.#copyFileIfCreatedBeforeDate(
        filePath,
        path.join(this.#backupDirectory, 'daily.sqlite'),
        getToday(),
      );

      // Check for weekly backup
      await BackupScheduler.#copyFileIfCreatedBeforeDate(
        filePath,
        path.join(this.#backupDirectory, 'weekly.sqlite'),
        getWeekStart(),
      );
    } catch (e) {
      console.error('Could not create periodic backup', filePath, e);
    } finally {
      try {
        await fse.remove(tempFilePath);
      } catch {
        // The temporary file was already moved or never created.
      }
    }
  }, 10000);

  async backupToFile(path: string): Promise<void> {
    if (!this.#db) {
      throw new Error('Database not initialized');
    }
    console.info('SQLite: Exporting database backup...', path);
    await this.#db.backup(path);
  }

  async restoreFromFile(sourcePath: string): Promise<void> {
    if (!this.#databaseDirectory) {
      console.debug('Skipping #restoreFromFile');
      return;
    }
    console.info('SQLite: Importing database backup...', sourcePath);

    if (!(await fse.pathExists(sourcePath))) {
      throw new Error(`Backup file not found: ${sourcePath}`);
    }
    const ext = path.extname(sourcePath);
    const destPath = path.join(this.#databaseDirectory, `${DB_TO_IMPORT_NAME}${ext}`);
    // Replace file to import if exists.
    await fse.remove(destPath);
    await fse.copyFile(sourcePath, destPath);
    console.info(`SQLite: Backup file copied to ${destPath}`);
  }

  async close(): Promise<void> {
    if (this.#db?.open) {
      this.#db.close();
    }
    this.#db = undefined;
  }

  async restoreEmpty(): Promise<void> {
    if (!this.#databaseDirectory) {
      console.debug('Skipping #restoreEmpty');
      return;
    }
    const emptyDBPath = path.join(this.#databaseDirectory, `${DB_TO_IMPORT_NAME}.sqlite`);
    await fse.remove(emptyDBPath);
    await fse.ensureFile(emptyDBPath);
    const db = new Backend();
    // Init the DB to apply the migrations but passing an empty string to not import data brom backup folder.
    try {
      await db.init(
        emptyDBPath,
        '',
        () => {},
        async () => {},
        'migrate',
      );
    } finally {
      await db.close();
    }
  }

  async peekFile(sourcePath: string): Promise<[numTags: number, numFiles: number]> {
    console.info('SQLite: Peeking database backup...', sourcePath);
    const ext = path.extname(sourcePath);
    if (ext === '.json') {
      const content = await fs.readFile(sourcePath, 'utf8');
      const json = JSON.parse(content);
      if (json.formatName !== 'dexie') {
        throw new Error('Invalid backup format (expected dexie .json)');
      }
      const tables = Object.fromEntries(
        json.data.data.map((table: any) => [table.tableName, table.rows]),
      );
      return [tables.tags.length, tables.files.length];
    }
    if (ext === '.sqlite') {
      const db = new Backend();
      try {
        await db.init(
          sourcePath,
          '',
          () => {},
          async () => {},
          'readonly',
        );
        const tags = (await db.fetchTags()).length;
        const files = (await db.countFiles({ files: true }))[0] ?? 0;
        return [tags, files];
      } finally {
        await db.close();
      }
    }
    throw new Error('Invalid backup format (expected dexie .json or .sqlite)');
  }
}
