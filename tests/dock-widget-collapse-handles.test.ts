import { getCollapseHandles, type DockCollapsePolicy } from '../widgets/dock/collapseHandles';
import type { DockNode } from '../widgets/dock/types';

function leaf(id: string, panelId: string): DockNode {
  return { kind: 'tab-group', id, tabs: [panelId], activeTabId: panelId };
}

function split(
  id: string,
  axis: 'horizontal' | 'vertical',
  children: DockNode[],
  collapsed = false,
): DockNode {
  return {
    kind: 'split',
    id,
    axis,
    children,
    sizes: children.map(() => 1 / children.length),
    ...(collapsed ? { collapsed: true } : {}),
  };
}

const policy: DockCollapsePolicy = { isBase: (panelId) => panelId === 'content' };

function buildLayout(): DockNode {
  return split('root', 'horizontal', [
    leaf('leaf-content', 'content'),
    leaf('leaf-tags', 'tags'),
    split('split-side', 'vertical', [
      leaf('leaf-info', 'info'),
      leaf('leaf-inspector', 'inspector'),
    ]),
  ]);
}

describe('unit', () => {
  describe('dock widget collapse handles', () => {
    it('should never expose the root split', () => {
      expect(getCollapseHandles(buildLayout(), policy).has('split:root')).toBe(false);
    });

    it('should expose handles for non-base leaves and nested splits', () => {
      const handles = getCollapseHandles(buildLayout(), policy);

      expect([...handles.keys()].sort()).toEqual([
        'group:leaf-info',
        'group:leaf-inspector',
        'group:leaf-tags',
        'split:split-side',
      ]);
    });

    it('should skip every node of a branch holding the base panel', () => {
      const root = split('root', 'horizontal', [
        split('base-branch', 'horizontal', [
          leaf('leaf-content', 'content'),
          leaf('leaf-tags', 'tags'),
        ]),
      ]);
      const handles = getCollapseHandles(root, policy);

      expect(handles.has('split:base-branch')).toBe(false);
      expect(handles.has('group:leaf-content')).toBe(false);
      expect(handles.has('group:leaf-tags')).toBe(true);
    });

    it('should derive axis and collapse direction from the parent split', () => {
      const handles = getCollapseHandles(buildLayout(), policy);

      expect(handles.get('group:leaf-tags')).toMatchObject({
        axis: 'horizontal',
        direction: 'left',
        depth: 1,
        collapsed: false,
        label: 'tags',
      });
      expect(handles.get('split:split-side')).toMatchObject({
        axis: 'horizontal',
        direction: 'right',
        depth: 1,
      });
      expect(handles.get('group:leaf-info')).toMatchObject({ axis: 'vertical', direction: 'up' });
      expect(handles.get('group:leaf-inspector')).toMatchObject({
        axis: 'vertical',
        direction: 'down',
        depth: 2,
      });
    });

    it('should keep a collapsed split handle and skip its children', () => {
      const root = split('root', 'horizontal', [
        leaf('leaf-content', 'content'),
        split('split-side', 'vertical', [leaf('leaf-info', 'info')], true),
      ]);
      const handles = getCollapseHandles(root, policy);

      expect(handles.get('split:split-side')).toMatchObject({ collapsed: true });
      expect(handles.has('group:leaf-info')).toBe(false);
    });
  });
});
