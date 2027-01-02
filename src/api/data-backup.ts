/**
 * The data storage backup system and scheduler.
 */
export interface DataBackup {
  schedule(): void;
  backupToFile(path: string): Promise<void>;
  restoreFromFile(path: string): Promise<void>;
  restoreEmpty(): Promise<void>;
  peekFile(path: string): Promise<[numTags: number, numFiles: number]>;
  /** Releases file handles before the database file is replaced or reloaded. */
  close?(): Promise<void>;
}
