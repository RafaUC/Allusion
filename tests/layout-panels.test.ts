import {
  BASE_PANEL_ID,
  PanelIds,
  type PanelId,
} from '../src/frontend/containers/AppLayout/panelIds';
import LayoutStore from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

const NON_BASE_PANELS = PanelIds.filter((id) => id !== BASE_PANEL_ID);

function createStore(): LayoutStore {
  return new LayoutStore({} as RootStore);
}

function openPanels(store: LayoutStore): PanelId[] {
  return NON_BASE_PANELS.filter((id) => store.isPanelOpen(id));
}

describe('LayoutStore.toggleAllPanels', () => {
  it('restores the exact layout captured before hiding', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('locations');
    // Build a non-trivial layout: a tab group with a specific active tab.
    store.dockPanel('file-info', 'inspector', 'tab');

    const openBefore = openPanels(store);
    const layoutBefore = store.getPersistentPreferences().layout;
    expect(openBefore.length).toBeGreaterThan(0);

    store.toggleAllPanels();
    expect(openPanels(store)).toEqual([]);
    expect(store.isPanelOpen(BASE_PANEL_ID)).toBe(true);
    // While hidden, persistence keeps the last visible layout.
    expect(store.getPersistentPreferences().layout).toEqual(layoutBefore);

    store.toggleAllPanels();
    expect(store.getPersistentPreferences().layout).toEqual(layoutBefore);
    expect(openPanels(store)).toEqual(openBefore);
  });

  it('invalidates the restore snapshot after a manual change', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.toggleAllPanels();
    expect(openPanels(store)).toEqual([]);

    // A manual presence change ends the hidden session.
    store.openPanel('locations');
    expect(openPanels(store)).toEqual(['locations']);

    store.toggleAllPanels();
    expect(openPanels(store)).toEqual([]);

    // Restoring returns the new snapshot, not the stale inspector layout.
    store.toggleAllPanels();
    expect(openPanels(store)).toEqual(['locations']);
  });
});
