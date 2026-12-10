import { getActiveTabId, getFirstLeaf, getFirstLeafLabel } from '../widgets/dock/treeQueries';
import type { DockNode } from '../widgets/dock/types';

function leaf(id: string, tabs: string[], activeTabId: string): DockNode {
  return { kind: 'tab-group', id, tabs, activeTabId };
}

function split(id: string, axis: 'horizontal' | 'vertical', children: DockNode[]): DockNode {
  return { kind: 'split', id, axis, children, sizes: children.map(() => 1 / children.length) };
}

describe('unit', () => {
  describe('dock widget tree queries', () => {
    it('should return the leaf itself as its first leaf', () => {
      const group = leaf('leaf-a', ['a'], 'a');
      expect(getFirstLeaf(group)).toBe(group);
    });

    it('should descend to the first leaf of a split', () => {
      const deep = leaf('leaf-deep', ['deep'], 'deep');
      const root = split('root', 'horizontal', [
        split('left', 'vertical', [deep, leaf('leaf-a', ['a'], 'a')]),
        leaf('leaf-b', ['b'], 'b'),
      ]);
      expect(getFirstLeaf(root)).toBe(deep);
    });

    it('should keep a valid active tab', () => {
      expect(getActiveTabId(['a', 'b'], 'b')).toBe('b');
    });

    it('should fall back to the first tab when the active tab is stale', () => {
      expect(getActiveTabId(['a', 'b'], 'stale')).toBe('a');
      expect(getFirstLeafLabel(leaf('leaf-a', ['a', 'b'], 'stale'))).toBe('a');
    });

    it('should return an empty label when there are no tabs', () => {
      expect(getActiveTabId([], 'missing')).toBeUndefined();
      expect(getFirstLeafLabel(leaf('leaf-empty', [], 'missing'))).toBe('');
    });

    it('should label a split with its first leaf active tab', () => {
      const root = split('root', 'vertical', [
        leaf('leaf-a', ['a'], 'a'),
        leaf('leaf-b', ['b'], 'b'),
      ]);
      expect(getFirstLeafLabel(root)).toBe('a');
    });
  });
});
