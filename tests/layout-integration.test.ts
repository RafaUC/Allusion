import { createInitialLayout } from '../src/frontend/layout/migration';
import { isPanelOpen } from '../src/frontend/layout/selectors';
import {
  closePanelInLayout,
  containsPanel,
  createDefaultLayout,
  findNodeById,
  openPanelInLayout,
} from '../src/frontend/layout/tree';
import type { DockSplitNode } from '../src/frontend/layout/types';
import LayoutStore from '../src/frontend/stores/LayoutStore';

const CLOSED_BY_DEFAULT = [
  'inspector',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
] as const;

describe('dock integration defaults and legacy adapters', () => {
  test('production default shows the outliner and content, hides inspector and editors', () => {
    const layout = createInitialLayout();

    expect(containsPanel(layout.root, 'content')).toBe(true);
    for (const id of ['locations', 'tags', 'saved-searches'] as const) {
      expect(containsPanel(layout.root, id)).toBe(true);
      expect(isPanelOpen(layout, id)).toBe(true);
    }
    for (const id of CLOSED_BY_DEFAULT) {
      expect(containsPanel(layout.root, id)).toBe(false);
      expect(isPanelOpen(layout, id)).toBe(false);
    }

    // `createDefaultLayout` stays the all-panels fixture used by the pure tests.
    expect(containsPanel(createDefaultLayout().root, 'inspector')).toBe(true);
  });

  test('outliner toggle collapses and expands without detaching panels', () => {
    const store = new LayoutStore({} as never);
    store.setLayout(createInitialLayout());

    expect(store.isOutlinerOpen()).toBe(true);
    store.setOutlinerOpen(false);
    expect(store.isOutlinerOpen()).toBe(false);
    // Collapsing keeps the panels placed so expanding restores the layout.
    expect(containsPanel(store.layout.root, 'locations')).toBe(true);

    store.setOutlinerOpen(true);
    expect(store.isOutlinerOpen()).toBe(true);
  });

  test('setPanelOpen is idempotent and never closes the base content panel', () => {
    const store = new LayoutStore({} as never);
    store.setLayout(createInitialLayout());

    store.setPanelOpen('content', false);
    expect(store.isPanelOpen('content')).toBe(true);

    store.setPanelOpen('inspector', true);
    const opened = store.layout;
    store.setPanelOpen('inspector', true);
    expect(store.layout).toBe(opened);
  });

  test('repeated toggles trade space with the same donor (no drift)', () => {
    let layout = createInitialLayout();
    const root = layout.root;
    if (root.kind !== 'split') {
      throw new Error('expected a split root');
    }
    const baseline = root.sizes.slice();

    for (let i = 0; i < 5; i++) {
      layout = openPanelInLayout(layout, 'inspector');
      expect(containsPanel(layout.root, 'inspector')).toBe(true);
      layout = closePanelInLayout(layout, 'inspector');
      expect(containsPanel(layout.root, 'inspector')).toBe(false);

      const nextRoot = layout.root as DockSplitNode;
      expect(nextRoot.sizes).toHaveLength(baseline.length);
      nextRoot.sizes.forEach((size, index) => {
        expect(size).toBeCloseTo(baseline[index], 5);
      });
    }
  });

  test('reopening restores the recorded slot and share inside an existing split', () => {
    let layout = createDefaultLayout();
    const splitSizes = () => {
      const split = findNodeById(layout.root, 'split-inspector');
      if (!split || split.kind !== 'split') {
        throw new Error('expected split-inspector');
      }
      return split.sizes.slice();
    };
    const before = splitSizes();

    layout = closePanelInLayout(layout, 'inspector');
    layout = openPanelInLayout(layout, 'inspector');

    const split = findNodeById(layout.root, 'split-inspector');
    expect(split?.kind).toBe('split');
    expect(containsPanel(split as DockSplitNode, 'inspector')).toBe(true);
    const after = splitSizes();
    expect(after).toHaveLength(before.length);
    after.forEach((size, index) => {
      expect(size).toBeCloseTo(before[index], 5);
    });
  });
});
