import { ClientDockSplit, ClientDockTabGroup } from '../src/frontend/entities/DockNode';
import LayoutStore, { LAYOUT_STORAGE_KEY } from '../src/frontend/stores/LayoutStore';
import {
  createDefaultToolbarVisibility,
  DEFAULT_TOOLBAR_ORDER,
} from '../src/frontend/layout/toolbarLayout';

function createStore(): LayoutStore {
  return new LayoutStore({} as never);
}

/** Minimal localStorage for the node test environment. */
function withLocalStorage(run: () => void): void {
  const data = new Map<string, string>();
  const target = globalThis as unknown as { localStorage?: Storage };
  const previous = target.localStorage;
  target.localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  } as Storage;
  try {
    run();
  } finally {
    target.localStorage = previous;
  }
}

describe('LayoutStore construction (MobX decorators)', () => {
  test('constructs with decorators only (no annotation mixing)', () => {
    const store = createStore();
    expect(store.layout.root).toBeDefined();
    expect(store.isPanelOpen('content')).toBe(true);
    expect(store.getOpenPanelIds()).toContain('content');
  });

  test('presence actions work on a fresh store without persistence', () => {
    const store = createStore();
    store.closePanel('tags');
    expect(store.isPanelOpen('tags')).toBe(false);
    store.openPanel('tags');
    expect(store.isPanelOpen('tags')).toBe(true);
    expect(() => store.setPanelsOpen(['locations', 'saved-searches'], false)).not.toThrow();
    expect(store.isPanelOpen('locations')).toBe(false);
  });

  test('persisted payload is JSON-safe', () => {
    const store = createStore();
    const payload = store.getPersistentPreferences();
    expect(payload).not.toHaveProperty('version');
    expect(() => JSON.stringify(payload)).not.toThrow();
  });

  test('toolbar order lives in the layout store and is sanitized', () => {
    const store = createStore();
    expect(store.toolbarOrder).toEqual([...DEFAULT_TOOLBAR_ORDER]);

    store.setToolbarOrder(['more', 'unknown-item' as never, 'more', 'searchbar']);
    expect(store.toolbarOrder[0]).toBe('more');
    expect(store.toolbarOrder[1]).toBe('searchbar');
    expect(new Set(store.toolbarOrder).size).toBe(store.toolbarOrder.length);
    expect(store.getPersistentPreferences().toolbarOrder).toEqual(store.toolbarOrder);

    store.resetToolbarOrder();
    expect(store.toolbarOrder).toEqual([...DEFAULT_TOOLBAR_ORDER]);
  });

  test('toolbar item visibility lives in the layout store and persists', () => {
    const store = createStore();
    expect(store.isToolbarItemVisible('more')).toBe(true);
    expect(store.isToolbarItemVisible('searchbar')).toBe(true);

    store.setToolbarItemVisible('searchbar', false);
    expect(store.isToolbarItemVisible('searchbar')).toBe(false);
    expect(store.getPersistentPreferences().toolbarItemVisibility.searchbar).toBe(false);

    store.toggleToolbarItemVisibility('sort');
    expect(store.isToolbarItemVisible('sort')).toBe(false);
    // The More menu cannot be hidden.
    store.setToolbarItemVisible('more' as never, false);
    expect(store.isToolbarItemVisible('more')).toBe(true);

    store.resetToolbarVisibility();
    expect(store.isToolbarItemVisible('searchbar')).toBe(true);
    expect(store.isToolbarItemVisible('sort')).toBe(true);
  });

  test('setCollapsed updates the layout and persists the flag', () => {
    const store = createStore();
    store.setCollapsed({ kind: 'container', id: 'split-outliner' }, true);
    expect(JSON.stringify(store.getPersistentPreferences())).toContain('"collapsed":true');

    store.setCollapsed({ kind: 'container', id: 'split-outliner' }, false);
    expect(JSON.stringify(store.getPersistentPreferences())).not.toContain('"collapsed":true');
  });

  test('node graph keeps live nodes registered with consistent parent links', () => {
    const store = createStore();
    // The production default drops the inspector/editor leaves from the tree.
    expect(store.nodes.size).toBe(6);
    expect(store.root.parent).toBeUndefined();
    expect(store.panelStates.size).toBe(8);

    const tags = store.nodes.get('leaf-tags');
    expect(tags).toBeInstanceOf(ClientDockTabGroup);
    expect(tags?.parent?.id).toBe('split-outliner');
    expect(store.nodes.get('leaf-inspector')).toBeUndefined();

    store.closePanel('tags');
    expect(store.nodes.has('leaf-tags')).toBe(false);
    expect(store.isPanelOpen('tags')).toBe(false);

    store.openPanel('tags');
    expect(store.nodes.has('leaf-tags')).toBe(true);
    expect(store.isPanelOpen('tags')).toBe(true);
  });

  test('setLayout rebuilds the graph from the DTO', () => {
    const store = createStore();
    const before = store.root;
    store.setLayout(store.layout);

    expect(store.root).not.toBe(before);
    expect(store.getPersistentPreferences().layout).toEqual(store.layout);
  });

  test('recoverPersistentPreferences merges defaults for a partial payload', () => {
    withLocalStorage(() => {
      const store = createStore();
      const partial = {
        version: 1,
        layout: {
          version: 1,
          root: {
            kind: 'tab-group',
            id: 'leaf-content',
            tabs: ['content'],
            activeTabId: 'content',
          },
          panelState: { tags: { open: true } },
        },
      };
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(partial));

      store.recoverPersistentPreferences();

      expect(store.isPanelOpen('content')).toBe(true);
      expect(store.isPanelOpen('tags')).toBe(false);
      expect(store.nodes.size).toBe(1);
      const payload = store.getPersistentPreferences();
      expect(payload.layout.panelState.tags.lastPlacement).toBeUndefined();
      expect(payload.toolbarOrder).toEqual([...DEFAULT_TOOLBAR_ORDER]);
      expect(payload.toolbarItemVisibility).toEqual(createDefaultToolbarVisibility());
    });
  });

  test('dock/undock round-trip keeps the graph and floats consistent', () => {
    const store = createStore();

    store.undockPanel('tags', { x: 0, y: 0, width: 300, height: 200 });
    expect(store.nodes.has('leaf-tags')).toBe(false);
    expect(store.floatingPanels.some((float) => float.panelIds.includes('tags'))).toBe(true);

    store.dockPanel('tags', 'content', 'split-right');
    expect(store.nodes.has('leaf-tags')).toBe(true);
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('tags')).toBe(true);
  });

  test('mergeTabGroups moves the tabs and removes the source node', () => {
    const store = createStore();
    store.mergeTabGroups('leaf-tags', 'leaf-locations');

    expect(store.nodes.has('leaf-tags')).toBe(false);
    const target = store.nodes.get('leaf-locations');
    expect(target).toBeInstanceOf(ClientDockTabGroup);
    expect(target instanceof ClientDockTabGroup ? target.tabs.slice() : []).toEqual([
      'locations',
      'tags',
    ]);
  });

  test('reorderTab updates the tab order inside a group', () => {
    const store = createStore();
    store.mergeTabGroups('leaf-tags', 'leaf-locations');
    store.reorderTab('leaf-locations', 'tags', 0);

    const target = store.nodes.get('leaf-locations');
    expect(target instanceof ClientDockTabGroup ? target.tabs.slice() : []).toEqual([
      'tags',
      'locations',
    ]);
  });

  test('moveTabGroup keeps the group node and edge docking rewraps the root', () => {
    const store = createStore();

    store.moveTabGroup('leaf-tags', 'content', 'split-right');
    expect(store.nodes.get('leaf-tags')?.parent?.id).not.toBe('split-outliner');

    store.dockTabGroupToLayoutEdge('leaf-tags', 'split-left');
    expect(store.root.kind).toBe('split');
    expect(store.nodes.has('leaf-tags')).toBe(true);
  });

  test('resizeSplit updates the observable sizes', () => {
    const store = createStore();
    store.resizeSplit('split-outliner', [0.5, 0.3, 0.2]);

    const split = store.nodes.get('split-outliner');
    expect(split).toBeInstanceOf(ClientDockSplit);
    if (split instanceof ClientDockSplit) {
      expect(split.sizes.slice()).toEqual([0.5, 0.3, 0.2]);
    }
  });
});
