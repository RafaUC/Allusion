import { autorun } from 'mobx';
import { PanelIds } from '../src/frontend/containers/AppLayout/panelIds';
import { MAIN_SPLIT_ID } from '../src/frontend/containers/AppLayout/defaultLayout';
import type { LayoutDTO } from '../src/api/layout';
import type { DockNode } from '../src/frontend/containers/AppLayout/types';
import LayoutStore from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

function createStore(options?: { legacyInspectorHost?: boolean }): LayoutStore {
  return new LayoutStore({} as RootStore, options);
}

function contentAndInspectorLayout(): LayoutDTO {
  const panelState = {} as LayoutDTO['panelState'];
  for (const id of PanelIds) {
    panelState[id] = { open: id === 'content' || id === 'inspector' };
  }
  const root: DockNode = {
    kind: 'split',
    id: MAIN_SPLIT_ID,
    axis: 'horizontal',
    children: [
      {
        kind: 'tab-group',
        id: 'leaf-content',
        tabs: ['content'],
        activeTabId: 'content',
      },
      {
        kind: 'tab-group',
        id: 'leaf-inspector',
        tabs: ['inspector'],
        activeTabId: 'inspector',
      },
    ],
    sizes: [0.7, 0.3],
  };
  return {
    root,
    floatingPanels: [],
    panelState,
    focusedPanelId: 'content',
  };
}

const UNDOCK_BOUNDS = { x: 500, y: 300, width: 360, height: 480 };

describe('LayoutStore.toggleInspectorVisibility', () => {
  it('hides and restores the docked right split without closing the Inspector', () => {
    const store = createStore();
    const split = store.nodes.get('split-inspector');
    expect(split?.hidden).toBe(true);

    store.toggleInspectorVisibility();
    expect(split?.hidden).toBe(false);
    expect(store.isPanelOpen('inspector')).toBe(true);

    store.toggleInspectorVisibility();
    expect(split?.hidden).toBe(true);
    expect(store.isPanelOpen('inspector')).toBe(true);
  });

  it('hides the split containing an Inspector tab group', () => {
    const store = createStore();
    store.dockPanel('file-info', 'inspector', 'tab');
    const split = store.nodes.get('split-inspector');
    expect(split?.hidden).toBe(true);

    store.toggleInspectorVisibility();
    expect(split?.hidden).toBe(false);
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(true);

    store.toggleInspectorVisibility();
    expect(split?.hidden).toBe(true);
  });

  it('falls back to closing when the Inspector shares the root split with content', () => {
    const store = createStore();
    store.setLayout(contentAndInspectorLayout());
    expect(store.isPanelOpen('inspector')).toBe(true);

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(false);
    expect(store.nodes.get(MAIN_SPLIT_ID)?.collapsed).toBe(false);
  });

  it('opens a closed Inspector normally', () => {
    const store = createStore();
    store.closeInspector();
    expect(store.isPanelOpen('inspector')).toBe(false);

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(true);
  });

  it('closes and reopens a floating Inspector as a float', () => {
    const store = createStore();
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    expect(store.floatingPanels.some((float) => float.panelIds.includes('inspector'))).toBe(true);

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(false);
    expect(store.floatingPanels.some((float) => float.panelIds.includes('inspector'))).toBe(false);

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.floatingPanels.some((float) => float.panelIds.includes('inspector'))).toBe(true);
  });

  it('keeps tab close and closeInspector as plain panel closes', () => {
    const store = createStore();
    store.setCollapsed({ kind: 'container', id: 'split-inspector' }, false);
    const split = store.nodes.get('split-inspector');
    expect(split?.collapsed).toBe(false);

    store.closeTab('inspector');
    expect(store.isPanelOpen('inspector')).toBe(false);
    expect(split?.collapsed).toBe(false);

    store.openPanel('inspector');
    store.closeInspector();
    expect(store.isPanelOpen('inspector')).toBe(false);
    expect(split?.collapsed).toBe(false);
  });

  it('keeps plain open/close behavior in a legacy Inspector host', () => {
    const store = createStore({ legacyInspectorHost: true });
    expect(store.isPanelOpen('inspector')).toBe(false);

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(true);
    for (const node of store.nodes.values()) {
      expect(node.collapsed).toBe(false);
    }

    store.toggleInspectorVisibility();
    expect(store.isPanelOpen('inspector')).toBe(false);
  });
});

describe('LayoutStore hidden reactivity', () => {
  it('notifies observers when a split hidden flag changes', () => {
    const store = createStore();
    const split = store.nodes.get('split-inspector');
    const seen: boolean[] = [];
    const dispose = autorun(() => {
      seen.push(!!split?.hidden);
    });
    store.setHidden({ kind: 'container', id: 'split-inspector' }, false);
    store.setHidden({ kind: 'container', id: 'split-inspector' }, true);
    dispose();
    expect(seen).toEqual([true, false, true]);
  });
});

describe('LayoutStore panel visibility toggling', () => {
  it('reports panels inside a collapsed split as not visible', () => {
    const store = createStore();
    expect(store.isPanelVisible('inspector')).toBe(false);
    expect(store.isPanelVisible('tag-summary')).toBe(false);
    expect(store.isPanelVisible('file-info')).toBe(false);
    expect(store.isPanelVisible('locations')).toBe(true);

    store.toggleInspectorVisibility();
    expect(store.isPanelVisible('inspector')).toBe(true);
    expect(store.isPanelVisible('tag-summary')).toBe(true);
    expect(store.isPanelVisible('file-info')).toBe(true);

    store.toggleInspectorVisibility();
    expect(store.isPanelVisible('tag-summary')).toBe(false);
  });

  it('expands the hidden split on the first panel button click, then closes on the next', () => {
    const store = createStore();
    const split = store.nodes.get('split-inspector');
    expect(split?.hidden).toBe(true);
    expect(store.isPanelVisible('tag-summary')).toBe(false);

    store.togglePanel('tag-summary');
    expect(split?.hidden).toBe(false);
    expect(store.isPanelOpen('tag-summary')).toBe(true);
    expect(store.isPanelVisible('tag-summary')).toBe(true);

    store.togglePanel('tag-summary');
    expect(store.isPanelOpen('tag-summary')).toBe(false);
    expect(store.isPanelVisible('tag-summary')).toBe(false);
  });

  it('opens a closed panel inside a hidden split and reveals the split', () => {
    const store = createStore();
    const split = store.nodes.get('split-inspector');
    store.setHidden({ kind: 'container', id: 'split-inspector' }, false);
    store.closePanel('tag-summary');
    store.setHidden({ kind: 'container', id: 'split-inspector' }, true);
    expect(store.isPanelOpen('tag-summary')).toBe(false);
    expect(store.isPanelVisible('tag-summary')).toBe(false);

    store.togglePanel('tag-summary');
    expect(store.isPanelOpen('tag-summary')).toBe(true);
    expect(split?.hidden).toBe(false);
    expect(store.isPanelVisible('tag-summary')).toBe(true);
  });

  it('applies collapsed visibility and reveal behavior to every split', () => {
    const store = createStore();
    const split = store.nodes.get('split-left-panels');
    expect(split?.collapsed).toBe(false);
    store.setCollapsed({ kind: 'container', id: 'split-left-panels' }, true);

    expect(store.isPanelVisible('locations')).toBe(false);
    expect(store.isPanelVisible('tags')).toBe(false);
    expect(store.isPanelVisible('saved-searches')).toBe(false);

    store.togglePanel('tags');
    expect(split?.collapsed).toBe(false);
    expect(store.isPanelOpen('tags')).toBe(true);
    expect(store.isPanelVisible('tags')).toBe(true);

    store.togglePanel('tags');
    expect(store.isPanelOpen('tags')).toBe(false);
  });

  it('keeps split sizes stable when reopening a panel whose stored donor is gone', () => {
    const store = createStore();
    store.toggleInspectorVisibility();
    const split = store.nodes.get('split-inspector') as unknown as {
      children: { id: string }[];
      sizes: number[];
    };

    store.closePanel('file-info');
    store.closePanel('file-extra-properties-editor');
    store.openPanel('file-info');
    const afterFirstRestore = split.sizes.slice();

    store.closePanel('file-info');
    store.openPanel('file-info');
    const afterSecondRestore = split.sizes.slice();

    expect(afterSecondRestore).toHaveLength(afterFirstRestore.length);
    afterSecondRestore.forEach((size, index) => {
      expect(size).toBeCloseTo(afterFirstRestore[index], 10);
    });
  });

  it('preserves the Inspector split for closed panels and restores them into it', () => {
    const store = createStore();
    store.toggleInspectorVisibility();
    for (const id of [
      'file-info',
      'file-extra-properties-editor',
      'file-tags-editor',
      'tag-summary',
    ] as const) {
      store.closePanel(id);
    }

    expect(store.nodes.get('split-inspector')).toBeDefined();
    expect(
      (store.root as unknown as { children: { id: string }[] }).children.map((c) => c.id),
    ).toContain('split-inspector');

    store.openPanel('tag-summary');
    const split = store.nodes.get('split-inspector') as unknown as {
      children: { id: string }[];
    };
    expect(split.children.map((child) => child.id)).toContain('leaf-tag-summary');
  });

  it('reveals a collapsed tab group containing the target panel', () => {
    const store = createStore();
    store.toggleInspectorVisibility();
    store.dockPanel('file-info', 'inspector', 'tab');
    const group = store.nodes.get('leaf-inspector');
    store.setCollapsed({ kind: 'container', id: 'leaf-inspector' }, true);
    expect(store.isPanelVisible('file-info')).toBe(false);

    store.togglePanel('file-info');
    expect(group?.collapsed).toBe(false);
    expect(store.isPanelVisible('file-info')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(true);
  });
});
