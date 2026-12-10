import LayoutStore from '../src/frontend/stores/LayoutStore';
import { DEFAULT_TOOLBAR_ORDER } from '../src/frontend/layout/toolbarLayout';

function createStore(): LayoutStore {
  return new LayoutStore({} as never);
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
    expect(payload.version).toBe(1);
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
});
