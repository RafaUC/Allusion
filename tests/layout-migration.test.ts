import { getLeafNodeId, MAIN_SPLIT_ID } from '../src/frontend/containers/AppLayout/defaultLayout';
import { parsePersistedLayout } from '../src/frontend/containers/AppLayout/layoutUtils';
import LayoutStore, { LAYOUT_STORAGE_KEY } from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

/** Minimal synchronous localStorage stand-in for the Node test environment. */
class MemoryStorage {
  private readonly entries = new Map<string, string>();

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, String(value));
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

function createStore(): LayoutStore {
  return new LayoutStore({} as RootStore);
}

function bootStore(): LayoutStore {
  const store = createStore();
  store.recoverPersistentPreferences();
  return store;
}

describe('layout persistence recovery', () => {
  it('boots the default layout when no saved payload exists', () => {
    const reference = createStore();
    const recovered = bootStore();

    expect(recovered.getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
    expect(recovered.isPanelOpen('content')).toBe(true);
    expect(recovered.floatingPanels).toHaveLength(0);
  });

  it('falls back to the default layout for corrupt JSON without throwing', () => {
    storage.setItem(LAYOUT_STORAGE_KEY, '{not valid json');
    const reference = createStore();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const recovered = bootStore();
      expect(recovered.getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
    } finally {
      errors.mockRestore();
    }
  });

  it('ignores legacy preferences data that predates the layout key', () => {
    storage.setItem(
      'preferences',
      JSON.stringify({ outlinerWidth: 300, isOutlinerOpen: true, theme: 'dark' }),
    );
    const reference = createStore();

    expect(bootStore().getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
  });

  it('falls back for an old single-layout payload without snapshots', () => {
    const legacy = {
      layout: {
        root: {
          kind: 'tab-group',
          id: 'leaf-content',
          tabs: ['content'],
          activeTabId: 'content',
        },
        floatingPanels: [],
        panelState: {},
        focusedPanelId: 'content',
      },
    };
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(legacy));
    const reference = createStore();

    expect(bootStore().getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
    // The parser still accepts the legacy wrapper shape directly.
    expect(parsePersistedLayout(legacy).usedFallback).toBe(false);
  });

  it('keeps valid snapshots and falls back only for missing or invalid modes', () => {
    const reference = createStore();
    const defaults = reference.getPersistentPreferences();
    const source = createStore();
    source.openPanel('inspector');
    source.openPanel('tags');
    source.undockPanel('tags', { x: 500, y: 300, width: 360, height: 480 });
    const saved = source.getPersistentPreferences();

    storage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({
        layoutSnapshots: {
          normal: saved.layoutSnapshots.normal,
          slide: { root: { kind: 'split', id: 'broken' } },
          future: saved.layoutSnapshots.normal,
        },
        toolbarOrder: saved.toolbarOrder,
        toolbarItemVisibility: saved.toolbarItemVisibility,
      }),
    );
    const recovered = bootStore();
    const prefs = recovered.getPersistentPreferences();

    expect(prefs.layoutSnapshots.normal).toEqual(saved.layoutSnapshots.normal);
    expect(prefs.layoutSnapshots.slide).toEqual(defaults.layoutSnapshots.slide);
    expect(prefs.layoutSnapshots['all-closed']).toEqual(defaults.layoutSnapshots['all-closed']);
    expect(recovered.isPanelOpen('inspector')).toBe(true);
    expect(recovered.floatingPanels).toHaveLength(1);
    expect(recovered.isPanelOpen('tags')).toBe(true);
  });

  it('ignores unknown future fields on the payload and on snapshots', () => {
    const source = createStore();
    source.openPanel('inspector');
    const saved = source.getPersistentPreferences();

    const future = {
      ...saved,
      schemaVersion: 99,
      futureTopLevel: { enabled: true },
      layoutSnapshots: {
        ...saved.layoutSnapshots,
        normal: {
          ...saved.layoutSnapshots.normal,
          futureNodeFlag: true,
          panelState: {
            ...saved.layoutSnapshots.normal.panelState,
            inspector: { ...saved.layoutSnapshots.normal.panelState.inspector, future: 1 },
          },
        },
      },
    };
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(future));

    const recovered = bootStore();
    expect(recovered.getPersistentPreferences().layoutSnapshots.normal).toEqual(
      saved.layoutSnapshots.normal,
    );
    expect(recovered.isPanelOpen('inspector')).toBe(true);
  });

  it('clearPersistentPreferences removes only the layout key', () => {
    storage.setItem(LAYOUT_STORAGE_KEY, '{}');
    storage.setItem('preferences', '{"theme":"dark"}');
    const store = createStore();

    store.clearPersistentPreferences();

    expect(storage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
    expect(storage.getItem('preferences')).toBe('{"theme":"dark"}');
  });

  it('repairs saved layouts that predate the Groups panel', () => {
    interface LooseDockNode {
      kind: string;
      id: string;
      children?: LooseDockNode[];
      sizes?: number[];
    }
    interface LoosePayload {
      layoutSnapshots: Record<string, { root: LooseDockNode; panelState: Record<string, unknown> }>;
      toolbarOrder: string[];
      toolbarItemVisibility: Record<string, boolean>;
    }

    const source = createStore();
    const saved = source.getPersistentPreferences();
    const oldPrefs = JSON.parse(JSON.stringify(saved)) as LoosePayload;
    const normal = oldPrefs.layoutSnapshots.normal;
    const root = normal.root;
    expect(root.kind).toBe('split');
    const children = root.children ?? [];
    const sizes = root.sizes ?? [];
    const groupsIndex = children.findIndex((child) => child.id === getLeafNodeId('groups'));
    expect(groupsIndex).toBeGreaterThanOrEqual(0);
    children.splice(groupsIndex, 1);
    sizes.splice(groupsIndex, 1);
    const totalSize = sizes.reduce((total, size) => total + size, 0);
    root.sizes = sizes.map((size) => size / totalSize);
    delete normal.panelState.groups;
    oldPrefs.toolbarOrder = oldPrefs.toolbarOrder.filter((id) => id !== 'panel-groups');
    delete oldPrefs.toolbarItemVisibility['panel-groups'];

    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(oldPrefs));
    const recovered = bootStore();
    const prefs = recovered.getPersistentPreferences();

    expect(recovered.isPanelOpen('groups')).toBe(false);
    expect(prefs.layoutSnapshots.normal.panelState.groups).toEqual({ open: false });
    expect(recovered.isPanelOpen('content')).toBe(true);
    expect(prefs.toolbarOrder).toContain('panel-groups');
    expect(prefs.toolbarItemVisibility['panel-groups']).toBe(true);
  });

  it('round-trips a Groups placement through persistence', () => {
    const source = createStore();
    source.dockPanel('groups', 'inspector', 'tab');

    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(source.getPersistentPreferences()));
    const recovered = bootStore();

    expect(recovered.isPanelOpen('groups')).toBe(true);
    expect(recovered.getPersistentPreferences()).toEqual(source.getPersistentPreferences());
  });
});

describe('closed panels and last-placement restore across reloads', () => {
  it('restores a docked panel to its saved tab placement after reopen', () => {
    const source = createStore();
    source.openPanel('inspector');
    source.openPanel('locations');
    source.dockPanel('locations', 'inspector', 'tab');
    const layoutBeforeClose = source.getPersistentPreferences().layoutSnapshots.normal;

    source.closePanel('locations');
    const closed = source.getPersistentPreferences().layoutSnapshots.normal;
    expect(closed.panelState.locations.open).toBe(false);
    expect(closed.panelState.locations.lastPlacement?.mode).toBe('tab');

    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(source.getPersistentPreferences()));
    const recovered = bootStore();
    expect(recovered.isPanelOpen('locations')).toBe(false);
    expect(recovered.panelStates.get('locations')?.lastPlacement?.mode).toBe('tab');

    recovered.openPanel('locations');
    expect(recovered.isPanelOpen('locations')).toBe(true);
    const reopened = recovered.getPersistentPreferences().layoutSnapshots.normal;
    expect(reopened.root).toEqual(layoutBeforeClose.root);
    expect(reopened.focusedPanelId).toBe('locations');
    expect(reopened.panelState.locations).toMatchObject({
      open: true,
      lastPlacement: {
        containerId: getLeafNodeId('inspector'),
        index: 1,
        mode: 'tab',
      },
    });
  });

  it('restores a closed floating panel as a float at its saved bounds after reload', () => {
    const bounds = { x: 500, y: 300, width: 360, height: 480 };
    const source = createStore();
    source.openPanel('inspector');
    source.undockPanel('inspector', bounds);
    source.closePanel('inspector');

    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(source.getPersistentPreferences()));
    const recovered = bootStore();
    expect(recovered.isPanelOpen('inspector')).toBe(false);
    expect(recovered.floatingPanels).toHaveLength(0);
    expect(recovered.panelStates.get('inspector')?.lastPlacement?.mode).toBe('float');

    recovered.openPanel('inspector');
    expect(recovered.isPanelOpen('inspector')).toBe(true);
    expect(recovered.floatingPanels).toHaveLength(1);
    expect(recovered.floatingPanels[0].panelIds).toEqual(['inspector']);
    expect(recovered.floatingPanels[0].bounds).toMatchObject(bounds);
  });
});

describe('layout reset and rollback', () => {
  it('resetLayout returns to the boot default layout deterministically', () => {
    const reference = createStore();
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('locations');
    store.dockPanel('locations', 'inspector', 'tab');
    store.undockPanel('locations', { x: 400, y: 200, width: 320, height: 240 });
    store.startDragSession({ panelId: 'inspector', source: 'dock' });
    store.setHoveredAnchor({ containerId: MAIN_SPLIT_ID, mode: 'split-left' });

    store.resetLayout();

    expect(store.getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
    expect(store.activeDragSession).toBeNull();
    expect(store.hoveredAnchor).toBeNull();
    expect(store.floatingPanels).toHaveLength(0);

    store.resetLayout();
    expect(store.getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
  });

  it('resetLayout clears every mode snapshot while keeping the active mode', () => {
    const reference = createStore();
    const store = createStore();
    store.setLayoutMode('slide');
    store.openPanel('inspector');
    store.setLayoutMode('normal');
    store.openPanel('locations');

    store.setLayoutMode('slide');
    store.resetLayout();

    const defaults = reference.getPersistentPreferences();
    expect(store.activeLayoutMode).toBe('slide');
    expect(store.getPersistentPreferences().layoutSnapshots).toEqual(defaults.layoutSnapshots);
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('locations')).toBe(false);
  });

  it('resetting layout plus toolbar clears every persisted override', () => {
    const reference = createStore();
    const store = createStore();
    store.setToolbarOrder(['selection', 'more']);
    store.setToolbarItemVisible('searchbar', false);
    store.openPanel('inspector');

    store.resetLayout();
    store.resetToolbarOrder();
    store.resetToolbarVisibility();

    expect(store.getPersistentPreferences()).toEqual(reference.getPersistentPreferences());
  });
});
