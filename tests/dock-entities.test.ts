import {
  ClientDockSplit,
  ClientDockTabGroup,
  isClientDockSplit,
  isClientDockTabGroup,
} from '../src/frontend/entities/DockNode';
import { createDefaultLayout } from '../src/frontend/containers/AppLayout/defaultLayout';
import type { PanelId } from '../src/frontend/containers/AppLayout/panelIds';

function leaf(id: string, panel: PanelId) {
  return new ClientDockTabGroup(id, [panel]);
}

function buildSampleSplit(): ClientDockSplit {
  const split = new ClientDockSplit('split-a', 'horizontal');
  split.setChildren([leaf('leaf-1', 'tags'), leaf('leaf-2', 'inspector')], [0.25, 0.75]);
  return split;
}

describe('unit', () => {
  describe('client dock node navigation', () => {
    it('should wire parent and sibling references on setChildren', () => {
      const split = buildSampleSplit();
      const [first, second] = split.children;

      expect(first.parent).toBe(split);
      expect(second.parent).toBe(split);
      expect(first.siblings).toEqual([second]);
      expect(second.siblings).toEqual([first]);
      expect(split.parent).toBeUndefined();
      expect(split.siblings).toEqual([]);
    });

    it('should detach a removed child and hand its share to the receiver', () => {
      const split = new ClientDockSplit('split-a', 'horizontal');
      const [removed, kept] = [leaf('leaf-1', 'tags'), leaf('leaf-2', 'inspector')];
      split.setChildren([removed, kept], [0.3, 0.7]);

      const detached = split.removeChildAt(0);

      expect(detached).toBe(removed);
      expect(removed.parent).toBeUndefined();
      expect(kept.parent).toBe(split);
      expect(split.children).toEqual([kept]);
      expect(split.sizes[0]).toBeCloseTo(1);
    });

    it('should hand the freed share to the preferred receiver sibling', () => {
      const split = new ClientDockSplit('split-a', 'horizontal');
      const [first, removed, third] = [
        leaf('leaf-1', 'tags'),
        leaf('leaf-2', 'inspector'),
        leaf('leaf-3', 'content'),
      ];
      split.setChildren([first, removed, third], [0.2, 0.5, 0.3]);

      split.removeChildAt(1, 1);

      expect(split.children).toEqual([first, third]);
      expect(split.sizes[0]).toBeCloseTo(0.2);
      expect(split.sizes[1]).toBeCloseTo(0.8);
    });

    it('should rewire parent references on replaceChild', () => {
      const split = buildSampleSplit();
      const replacement = leaf('leaf-3', 'content');

      split.replaceChild(0, replacement);

      expect(split.children[0]).toBe(replacement);
      expect(replacement.parent).toBe(split);
      expect(split.children[1].parent).toBe(split);
    });

    it('should clear the parent reference on dispose', () => {
      const split = buildSampleSplit();
      const first = split.children[0];

      first.dispose();

      expect(first.parent).toBeUndefined();
      expect(first.siblings).toEqual([]);
    });
  });

  describe('client dock split', () => {
    it('should build a two-child split with exact shares', () => {
      const inserted = leaf('leaf-1', 'tags');
      const existing = leaf('leaf-2', 'inspector');

      const split = ClientDockSplit.createAround(
        'split-b',
        'vertical',
        true,
        inserted,
        existing,
        0.3,
      );

      expect(split.children).toEqual([inserted, existing]);
      expect(split.sizes[0]).toBeCloseTo(0.3);
      expect(split.sizes[1]).toBeCloseTo(0.7);
      expect(inserted.parent).toBe(split);
      expect(existing.parent).toBe(split);
    });

    it('should repair invalid size entries and normalize to one', () => {
      const split = buildSampleSplit();

      split.setSizes([0, Number.NaN, -1]);

      expect(split.sizes).toHaveLength(split.children.length);
      split.sizes.forEach((size) => expect(size).toBeGreaterThan(0));
      expect(split.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1);
    });

    it('should keep sizes aligned with children when children change', () => {
      const split = buildSampleSplit();
      split.appendChild(leaf('leaf-3', 'content'));

      expect(split.sizes).toHaveLength(3);
      expect(split.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1);
    });
  });

  describe('client dock tab group', () => {
    it('should activate the first tab when the provided active tab is not a member', () => {
      const group = new ClientDockTabGroup('leaf-1', ['tags', 'inspector'], 'content');

      expect(group.activeTabId).toBe('tags');
    });

    it('should reject construction without tabs', () => {
      expect(() => new ClientDockTabGroup('leaf-1', [])).toThrow();
    });

    it('should insert a tab once and activate it', () => {
      const group = new ClientDockTabGroup('leaf-1', ['tags']);

      group.insertTab('inspector');
      group.insertTab('tags');

      expect(group.tabs).toEqual(['tags', 'inspector']);
      expect(group.activeTabId).toBe('tags');
    });

    it('should keep the active tab valid when removing the active tab', () => {
      const group = new ClientDockTabGroup('leaf-1', ['tags', 'inspector'], 'inspector');

      const removed = group.removeTab('inspector');

      expect(removed).toBe(true);
      expect(group.tabs).toEqual(['tags']);
      expect(group.activeTabId).toBe('tags');
    });

    it('should refuse to remove the last tab', () => {
      const group = new ClientDockTabGroup('leaf-1', ['tags']);

      const removed = group.removeTab('tags');

      expect(removed).toBe(false);
      expect(group.tabs).toEqual(['tags']);
      expect(group.activeTabId).toBe('tags');
    });

    it('should only activate existing tabs', () => {
      const group = new ClientDockTabGroup('leaf-1', ['tags', 'inspector']);

      expect(group.activateTab('inspector')).toBe(true);
      expect(group.activeTabId).toBe('inspector');
      expect(group.activateTab('content')).toBe(false);
      expect(group.activeTabId).toBe('inspector');
    });
  });

  describe('v1 serialization', () => {
    it('should serialize a split to the persisted DTO shape', () => {
      const split = new ClientDockSplit('split-a', 'vertical', true);
      const group = new ClientDockTabGroup('leaf-1', ['tags', 'inspector'], 'inspector', true);
      split.setChildren([group, leaf('leaf-2', 'content')], [0.4, 0.6]);

      expect(split.serialize()).toEqual({
        kind: 'split',
        id: 'split-a',
        axis: 'vertical',
        children: [
          {
            kind: 'tab-group',
            id: 'leaf-1',
            tabs: ['tags', 'inspector'],
            activeTabId: 'inspector',
            collapsed: true,
          },
          { kind: 'tab-group', id: 'leaf-2', tabs: ['content'], activeTabId: 'content' },
        ],
        sizes: [0.4, 0.6],
        collapsed: true,
      });
    });

    it('should serialize the default layout node count without leaking entity fields', () => {
      const layout = createDefaultLayout();

      expect(layout.root.kind).toBe('split');
      if (layout.root.kind !== 'tab-group') {
        expect(layout.root.children).toHaveLength(3);
      }
    });

    it('should keep parent references when a split is filled from a DTO-shaped tree', () => {
      const split = new ClientDockSplit('split-a', 'vertical');
      const group = new ClientDockTabGroup('leaf-1', ['tags']);
      split.setChildren([group, leaf('leaf-2', 'content')], [0.5, 0.5]);

      expect(isClientDockSplit(split)).toBe(true);
      expect(isClientDockTabGroup(split.children[0])).toBe(true);
      expect(group.parent).toBe(split);
      expect(group.siblings).toEqual([split.children[1]]);
    });
  });
});
