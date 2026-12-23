import crypto from 'crypto';
import fs from 'fs';
import fse from 'fs-extra';
import path from 'path';

const LOG_SCOPE = '[SharedLocalStorage]';

/**
 * Cross-process renderer preference store. Electron localStorage is scoped to
 * the renderer origin, so dev instances on different Vite ports would otherwise
 * see different preferences. Each key lives in its own file under userData so
 * instances cannot clobber each other's unrelated keys.
 */
export default class SharedLocalStorage {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  getAll(): Record<string, string> {
    const values: Record<string, string> = {};
    if (!fs.existsSync(this.#directory)) {
      return values;
    }
    let fileNames: string[];
    try {
      fileNames = fs.readdirSync(this.#directory).filter((name) => name.endsWith('.json'));
    } catch (error) {
      console.warn(`${LOG_SCOPE} read-directory:failed`, { error });
      return values;
    }
    for (const fileName of fileNames) {
      try {
        const raw = fs.readFileSync(path.join(this.#directory, fileName), 'utf8');
        const entry = JSON.parse(raw) as { key?: unknown; value?: unknown; removed?: unknown };
        if (
          entry.removed !== true &&
          typeof entry.key === 'string' &&
          typeof entry.value === 'string'
        ) {
          values[entry.key] = entry.value;
        }
      } catch (error) {
        console.warn(`${LOG_SCOPE} read-item:failed`, { fileName, error });
      }
    }
    return values;
  }

  setItem(key: string, value: string): void {
    this.#writeItem(key, { key, value });
  }

  /** Seeds a missing key from an origin that predates the shared store. */
  seedItem(key: string, value: string): boolean {
    try {
      const filePath = this.#filePath(key);
      if (fs.existsSync(filePath)) {
        return false;
      }
      this.#writeItem(key, { key, value });
      return true;
    } catch (error) {
      console.warn(`${LOG_SCOPE} seed-item:failed`, { key, error });
      return false;
    }
  }

  removeItem(key: string): void {
    // Keep a tombstone file so another origin's stale localStorage copy does
    // not re-seed the removed preference on its next startup.
    this.#writeItem(key, { key, removed: true });
  }

  #writeItem(key: string, entry: { key: string; value?: string; removed?: boolean }): void {
    try {
      fs.mkdirSync(this.#directory, { recursive: true });
      const filePath = this.#filePath(key);
      const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      try {
        fs.writeFileSync(tempPath, JSON.stringify(entry), 'utf8');
        fse.moveSync(tempPath, filePath, { overwrite: true });
      } finally {
        try {
          fse.removeSync(tempPath);
        } catch {
          // The temporary file was already moved or never created.
        }
      }
    } catch (error) {
      console.error(`${LOG_SCOPE} write-item:failed`, { key, error });
    }
  }

  clear(): void {
    try {
      if (fs.existsSync(this.#directory)) {
        fse.emptyDirSync(this.#directory);
      }
    } catch (error) {
      console.warn(`${LOG_SCOPE} clear:failed`, { error });
    }
  }

  #filePath(key: string): string {
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    return path.join(this.#directory, `${hash}.json`);
  }
}
