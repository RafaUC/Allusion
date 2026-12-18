import {
  BASE_PANEL_ID,
  PanelIds,
  type PanelId,
} from '../src/frontend/containers/AppLayout/panelIds';
import { getLeafNodeId, MAIN_SPLIT_ID } from '../src/frontend/containers/AppLayout/defaultLayout';
import LayoutStore from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

const NON_BASE_PANELS = PanelIds.filter((id) => id !== BASE_PANEL_ID);
const LEFT_PANEL_IDS: PanelId[] = ['locations', 'tags', 'saved-searches'];
const RIGHT_PANEL_IDS: PanelId[] = [
  'inspector',
  'tag-summary',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
];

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
    const layoutBefore = store.getPersistentPreferences().layoutSnapshots.normal;
    expect(openBefore.length).toBeGreaterThan(0);

    store.toggleAllPanels();
    expect(store.activeLayoutMode).toBe('all-closed');
    expect(openPanels(store)).toEqual([]);
    expect(store.isPanelOpen(BASE_PANEL_ID)).toBe(true);
    // While hidden, persistence keeps the last visible layout.
    expect(store.getPersistentPreferences().layoutSnapshots.normal).toEqual(layoutBefore);

    store.toggleAllPanels();
    expect(store.activeLayoutMode).toBe('normal');
    expect(store.getPersistentPreferences().layoutSnapshots.normal).toEqual(layoutBefore);
    expect(openPanels(store)).toEqual(openBefore);
  });

  it('keeps edits in the all-closed snapshot and re-enters fresh', () => {
    const store = createStore();
    store.openPanel('inspector');
    const openBefore = openPanels(store);
    const normalBefore = store.getPersistentPreferences().layoutSnapshots.normal;

    store.toggleAllPanels();
    expect(store.isAllClosedMode).toBe(true);
    expect(openPanels(store)).toEqual([]);

    // A manual change while hidden only touches the all-closed snapshot.
    store.openPanel('locations');
    expect(openPanels(store)).toEqual(['locations']);
    const prefs = store.getPersistentPreferences();
    expect(prefs.layoutSnapshots.normal).toEqual(normalBefore);
    expect(prefs.layoutSnapshots['all-closed'].panelState.locations.open).toBe(true);

    // Leaving restores the normal mode, not the edited all-closed arrangement.
    store.toggleAllPanels();
    expect(store.isAllClosedMode).toBe(false);
    expect(openPanels(store)).toEqual(openBefore);

    // Re-entering always starts from a fresh empty layout.
    store.toggleAllPanels();
    expect(openPanels(store)).toEqual([]);
    expect(
      store.getPersistentPreferences().layoutSnapshots['all-closed'].panelState.locations.open,
    ).toBe(false);
  });
});

describe('LayoutStore layout modes', () => {
  it('keeps the content leaf inside the main split in every mode', () => {
    const store = createStore();
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
    expect(store.root.kind).toBe('split');

    store.setLayoutMode('slide');
    expect(store.root.kind).toBe('split');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
    // The stable wrapper is what keeps the content panel mounted across modes.
    if (store.root.kind === 'split') {
      expect(store.root.children[0].id).toBe(getLeafNodeId(BASE_PANEL_ID));
    }

    store.setLayoutMode('normal');
    expect(store.root.kind).toBe('split');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
  });

  it('keeps the root split stable through open/close cycles while all closed', () => {
    const store = createStore();
    store.setLayoutMode('all-closed');
    // Opening a panel from the empty layout splits beside the content leaf...
    store.openPanel('inspector');
    expect(store.root.kind).toBe('split');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
    // ...and closing it flattens the wrapper instead of nesting splits, so the
    // root keeps wrapping content alone.
    store.closePanel('inspector');
    expect(store.root.kind).toBe('split');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
    if (store.root.kind === 'split') {
      expect(store.root.children).toHaveLength(1);
      expect(store.root.children[0].id).toBe(getLeafNodeId(BASE_PANEL_ID));
    }
    store.setLayoutMode('slide');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
    if (store.root.kind === 'split') {
      expect(store.root.children[0].id).toBe(getLeafNodeId(BASE_PANEL_ID));
    }
  });

  it('keeps the root split when a panel is docked on the opposite axis', () => {
    const store = createStore();
    store.setLayoutMode('all-closed');
    store.openPanel('inspector');
    // A vertical drop cannot reuse the horizontal wrapper, so it nests a split;
    // the root must still be the stable split or the next mode switch remounts
    // the content pane.
    store.dockPanel('inspector', 'content', 'split-bottom');
    expect(store.root.kind).toBe('split');
    expect(store.root.id).toBe(MAIN_SPLIT_ID);
  });

  it('keeps a separate snapshot per mode', () => {
    const store = createStore();
    store.closePanel('file-info');
    const normal = store.getPersistentPreferences().layoutSnapshots.normal;

    store.setLayoutMode('slide');
    expect(store.activeLayoutMode).toBe('slide');
    expect([...openPanels(store)].sort()).toEqual([...RIGHT_PANEL_IDS].sort());

    // Edits in slide mode stay in the slide snapshot.
    store.closePanel('tag-summary');
    store.setLayoutMode('normal');
    expect(store.getPersistentPreferences().layoutSnapshots.normal).toEqual(normal);
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(false);
    expect(store.isPanelOpen('tag-summary')).toBe(true);

    store.setLayoutMode('slide');
    expect(store.isPanelOpen('tag-summary')).toBe(false);
    expect(store.isPanelOpen('file-info')).toBe(true);
  });

  it('groups the right panels in one collapsed split by default', () => {
    const store = createStore();

    for (const id of [...LEFT_PANEL_IDS, ...RIGHT_PANEL_IDS]) {
      expect(store.isPanelOpen(id)).toBe(true);
    }
    expect(store.nodes.get('split-inspector')?.hidden).toBe(true);
  });

  it('keeps the collapsed right split without left panels in the slide default', () => {
    const store = createStore();
    store.setLayoutMode('slide');

    for (const id of LEFT_PANEL_IDS) {
      expect(store.isPanelOpen(id)).toBe(false);
    }
    for (const id of RIGHT_PANEL_IDS) {
      expect(store.isPanelOpen(id)).toBe(true);
    }
    expect(store.nodes.get('split-inspector')?.hidden).toBe(true);
  });

  it('keeps the all-closed default empty', () => {
    const store = createStore();
    store.setLayoutMode('all-closed');

    expect(openPanels(store)).toEqual([]);
    expect(store.nodes.get('split-inspector')).toBeUndefined();
  });

  it('returns to the previous mode through the all-closed snapshot', () => {
    const store = createStore();
    store.setLayoutMode('slide');
    expect(store.activeLayoutMode).toBe('slide');

    store.toggleAllPanels();
    expect(store.activeLayoutMode).toBe('all-closed');

    store.toggleAllPanels();
    expect(store.activeLayoutMode).toBe('slide');
  });
});
