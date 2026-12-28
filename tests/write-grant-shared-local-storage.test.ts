import fs from 'fs';
import os from 'os';
import path from 'path';

import SharedLocalStorage from '../src/shared-local-storage';
import { initializeSharedLocalStorage } from '../src/frontend/sharedLocalStorage';
import { RendererMessenger } from '../src/ipc/renderer';

class MemoryStorage {
  private readonly entries = new Map<string, string>();

  get length(): number {
    return this.entries.size;
  }

  key(index: number): string | null {
    return Array.from(this.entries.keys())[index] ?? null;
  }

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, String(value));
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

describe('shared local storage', () => {
  let tempDir: string;
  let storage: SharedLocalStorage;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allusion-shared-storage-'));
    storage = new SharedLocalStorage(tempDir);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as { Storage?: unknown }).Storage;
    delete (globalThis as { window?: unknown }).window;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows may keep a file handle briefly while the directory is removed.
    }
  });

  it('should store each key in a separate file and read it back', () => {
    expect(new SharedLocalStorage(path.join(tempDir, 'missing')).getAll()).toEqual({});

    storage.setItem('layout', 'grid');
    storage.setItem('theme', 'dark');

    expect(storage.getAll()).toEqual({ layout: 'grid', theme: 'dark' });
    expect(fs.readdirSync(tempDir).filter((name) => name.endsWith('.json'))).toHaveLength(2);

    storage.setItem('layout', 'list');
    expect(storage.getAll()).toEqual({ layout: 'list', theme: 'dark' });

    storage.clear();
    expect(storage.getAll()).toEqual({});
    expect(fs.readdirSync(tempDir).filter((name) => name.endsWith('.json'))).toHaveLength(0);
  });

  it('should seed only missing keys and keep removal tombstones', () => {
    expect(storage.seedItem('theme', 'dark')).toBe(true);
    expect(storage.seedItem('theme', 'light')).toBe(false);
    expect(storage.getAll()).toEqual({ theme: 'dark' });

    storage.removeItem('theme');
    expect(storage.getAll()).toEqual({});
    expect(storage.seedItem('theme', 'stale-origin-copy')).toBe(false);
    expect(storage.getAll()).toEqual({});

    storage.setItem('theme', 'system');
    expect(storage.getAll()).toEqual({ theme: 'system' });
  });

  it('should merge origin keys into shared values and mirror later local writes', () => {
    const local = new MemoryStorage();
    const otherStorage = new MemoryStorage();
    Object.defineProperty(globalThis, 'Storage', {
      value: MemoryStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: local },
      configurable: true,
      writable: true,
    });
    local.setItem('layout', 'origin-layout');
    local.setItem('theme', 'dark');
    local.setItem('stale', 'old-origin-value');
    otherStorage.setItem('layout', 'other-origin-layout');

    const shared: Record<string, string> = { theme: 'light' };
    const seeded: string[] = [];
    jest
      .spyOn(RendererMessenger, 'getSharedLocalStorage')
      .mockImplementation(() => ({ ...shared }));
    jest.spyOn(RendererMessenger, 'seedSharedLocalStorageItem').mockImplementation((key, value) => {
      seeded.push(key);
      if (key === 'layout') {
        shared[key] = value;
        return true;
      }
      return false;
    });
    const setShared = jest
      .spyOn(RendererMessenger, 'setSharedLocalStorageItem')
      .mockImplementation();
    const removeShared = jest
      .spyOn(RendererMessenger, 'removeSharedLocalStorageItem')
      .mockImplementation();
    const clearShared = jest
      .spyOn(RendererMessenger, 'clearSharedLocalStorage')
      .mockImplementation();

    initializeSharedLocalStorage();

    expect(seeded).toEqual(['layout', 'stale']);
    expect(local.getItem('layout')).toBe('origin-layout');
    expect(local.getItem('theme')).toBe('light');
    expect(local.getItem('stale')).toBeNull();
    expect(local.getItem('layout')).not.toBe('other-origin-layout');

    setShared.mockClear();
    local.setItem('new-key', 'new-value');
    local.removeItem('new-key');
    local.clear();
    expect(setShared).toHaveBeenCalledWith('new-key', 'new-value');
    expect(removeShared).toHaveBeenCalledWith('new-key');
    expect(clearShared).toHaveBeenCalledTimes(1);

    setShared.mockClear();
    removeShared.mockClear();
    clearShared.mockClear();
    otherStorage.setItem('new-key', 'other-value');
    otherStorage.removeItem('new-key');
    otherStorage.clear();
    expect(setShared).not.toHaveBeenCalled();
    expect(removeShared).not.toHaveBeenCalled();
    expect(clearShared).not.toHaveBeenCalled();
  });
});
