import { getSplitCornerSlots, getTopRightLeafKey } from '../widgets/dock/splitSlots';
import type { DockCollapseHandle, DockNode } from '../widgets/dock/types';

function leaf(id: string): DockNode {
  return { kind: 'tab-group', id, tabs: [id], activeTabId: id };
}

function split(id: string, axis: 'horizontal' | 'vertical', children: DockNode[]): DockNode {
  return { kind: 'split', id, axis, children, sizes: children.map(() => 1 / children.length) };
}

function handle(id: string, depth: number): DockCollapseHandle {
  return {
    key: `split:${id}`,
    target: { kind: 'container', id },
    depth,
    axis: 'horizontal',
    direction: 'right',
    collapsed: false,
    label: id,
  };
}

describe('unit', () => {
  describe('dock widget split corner slots', () => {
    it('should resolve the top-right leaf of a horizontal split to its last child', () => {
      const root = split('s', 'horizontal', [leaf('leaf-a'), leaf('leaf-b')]);
      expect(getTopRightLeafKey(root)).toBe('group:leaf-b');
    });

    it('should resolve the top-right leaf of a vertical split to its first child', () => {
      const root = split('s', 'vertical', [leaf('leaf-a'), leaf('leaf-b')]);
      expect(getTopRightLeafKey(root)).toBe('group:leaf-a');
    });

    it('should descend nested splits to their top-right leaf', () => {
      const root = split('root', 'horizontal', [
        leaf('leaf-a'),
        leaf('leaf-b'),
        split('inner', 'vertical', [leaf('leaf-c'), leaf('leaf-d')]),
      ]);
      expect(getTopRightLeafKey(root)).toBe('group:leaf-c');
    });

    it('should stack split overlays by depth on the leaf sharing their corner', () => {
      const inner = split('inner', 'vertical', [leaf('leaf-c'), leaf('leaf-d')]);
      const outer = split('outer', 'horizontal', [leaf('leaf-b'), inner]);
      const root = split('root', 'horizontal', [leaf('leaf-a'), outer]);
      const handles = new Map<string, DockCollapseHandle>([
        ['split:outer', handle('outer', 1)],
        ['split:inner', handle('inner', 2)],
      ]);

      const { slotBySplit, slotsByLeaf } = getSplitCornerSlots(root, handles);

      expect(slotBySplit.get('outer')).toEqual({ slot: 0 });
      expect(slotBySplit.get('inner')).toEqual({ slot: 1 });
      expect(slotsByLeaf.get('group:leaf-c')).toBe(2);
      expect(slotsByLeaf.size).toBe(1);
    });

    it('should ignore splits without a collapse handle', () => {
      const inner = split('inner', 'vertical', [leaf('leaf-c'), leaf('leaf-d')]);
      const root = split('root', 'horizontal', [leaf('leaf-a'), inner]);
      const { slotBySplit, slotsByLeaf } = getSplitCornerSlots(root, new Map());

      expect(slotBySplit.size).toBe(0);
      expect(slotsByLeaf.size).toBe(0);
    });
  });
});
