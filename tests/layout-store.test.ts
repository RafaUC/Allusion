import LayoutStore from '../src/frontend/stores/LayoutStore';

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

  test('setCollapsed updates the layout and persists the flag', () => {
    const store = createStore();
    store.setCollapsed({ kind: 'container', id: 'split-outliner' }, true);
    expect(JSON.stringify(store.getPersistentPreferences())).toContain('"collapsed":true');

    store.setCollapsed({ kind: 'container', id: 'split-outliner' }, false);
    expect(JSON.stringify(store.getPersistentPreferences())).not.toContain('"collapsed":true');
  });
});
