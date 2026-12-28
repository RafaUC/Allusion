import { RendererMessenger } from 'src/ipc/renderer';

const LOG_SCOPE = '[SharedLocalStorage]';

function readLocalStorageKeys(storage: Storage): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key === null) {
      continue;
    }
    const value = storage.getItem(key);
    if (value !== null) {
      values[key] = value;
    }
  }
  return values;
}

function patchLocalStorageWrites(): void {
  const prototype = Storage.prototype as Storage & { __allusionSharedPatched?: boolean };
  if (prototype.__allusionSharedPatched) {
    return;
  }
  const originalSetItem = prototype.setItem;
  const originalRemoveItem = prototype.removeItem;
  const originalClear = prototype.clear;

  prototype.setItem = function setItem(key: string, value: string): void {
    originalSetItem.call(this, key, value);
    if (this === window.localStorage) {
      try {
        RendererMessenger.setSharedLocalStorageItem(key, value);
      } catch (error) {
        console.error(`${LOG_SCOPE} sync-set-item:failed`, { error });
      }
    }
  };

  prototype.removeItem = function removeItem(key: string): void {
    originalRemoveItem.call(this, key);
    if (this === window.localStorage) {
      try {
        RendererMessenger.removeSharedLocalStorageItem(key);
      } catch (error) {
        console.error(`${LOG_SCOPE} sync-remove-item:failed`, { error });
      }
    }
  };

  prototype.clear = function clear(): void {
    originalClear.call(this);
    if (this === window.localStorage) {
      try {
        RendererMessenger.clearSharedLocalStorage();
      } catch (error) {
        console.error(`${LOG_SCOPE} sync-clear:failed`, { error });
      }
    }
  };

  prototype.__allusionSharedPatched = true;
}

/**
 * Loads shared renderer preferences into this origin's localStorage (for dev
 * instances served from different ports) and mirrors later writes back to the
 * shared main-process store.
 */
export function initializeSharedLocalStorage(): void {
  try {
    const local = window.localStorage;
    const originValues = readLocalStorageKeys(local);
    let shared = { ...RendererMessenger.getSharedLocalStorage() };
    let attemptedSeed = false;

    for (const [key, value] of Object.entries(originValues)) {
      if (!(key in shared)) {
        attemptedSeed = true;
        if (RendererMessenger.seedSharedLocalStorageItem(key, value)) {
          shared[key] = value;
        }
      }
    }
    if (attemptedSeed) {
      shared = { ...RendererMessenger.getSharedLocalStorage() };
    }

    for (const key of Object.keys(originValues)) {
      if (!(key in shared)) {
        local.removeItem(key);
      }
    }
    for (const [key, value] of Object.entries(shared)) {
      if (local.getItem(key) !== value) {
        local.setItem(key, value);
      }
    }
    patchLocalStorageWrites();
  } catch (error) {
    console.error(`${LOG_SCOPE} initialize:failed`, { error });
  }
}
