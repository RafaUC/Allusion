import {
  closePanelInLayout,
  containsPanel,
  createDefaultLayout,
  dockPanel,
  normalizeLayout,
  openPanelInLayout,
  reorderTab,
  resizeSplit,
  undockPanel,
} from '../src/frontend/layout/tree';
import type { DockNode, DockTabGroupNode } from '../src/frontend/layout/types';

function findTabGroup(node: DockNode): DockTabGroupNode | undefined {
  if (node.kind === 'tab-group') {
    return node;
  }
  if (node.kind === 'split') {
    for (const child of node.children) {
      const group = findTabGroup(child);
      if (group) {
        return group;
      }
    }
  }
  return undefined;
}

describe('layout tree (pure)', () => {
  test('default layout contains base content and registered panels', () => {
    const layout = createDefaultLayout();
    expect(containsPanel(layout.root, 'content')).toBe(true);
    expect(containsPanel(layout.root, 'locations')).toBe(true);
    expect(containsPanel(layout.root, 'tags')).toBe(true);
    expect(containsPanel(layout.root, 'inspector')).toBe(true);
  });

  test('base content cannot be closed or undocked', () => {
    const layout = createDefaultLayout();
    expect(closePanelInLayout(layout, 'content')).toEqual(layout);
    const undocked = undockPanel(layout, 'content', { x: 0, y: 0, width: 300, height: 200 }, 2);
    expect(undocked).toEqual(normalizeLayout(layout).layout);
    expect(containsPanel(undocked.root, 'content')).toBe(true);
    expect(undocked.floatingPanels).toHaveLength(0);
  });

  test('dock/undock round-trip keeps panel present and open', () => {
    let layout = createDefaultLayout();
    layout = undockPanel(layout, 'tags', { x: 10, y: 20, width: 320, height: 240 }, 5);
    expect(containsPanel(layout.root, 'tags')).toBe(false);
    expect(layout.floatingPanels.some((f) => f.panelIds.includes('tags'))).toBe(true);

    layout = dockPanel(layout, 'tags', 'content', 'split-right', 6);
    expect(containsPanel(layout.root, 'tags')).toBe(true);
    expect(layout.floatingPanels.some((f) => f.panelIds.includes('tags'))).toBe(false);
  });

  test('resizeSplit normalizes sizes', () => {
    const layout = createDefaultLayout();
    const resized = resizeSplit(layout, 'split-main', [1, 2, 1]);
    const root = resized.root;
    if (root.kind !== 'split') {
      throw new Error('expected split root');
    }
    const sum = root.sizes.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 5);
    expect(root.sizes[1]).toBeGreaterThan(root.sizes[0]);
  });

  test('tab groups activate and reorder tabs without joining base content', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    expect(group).toBeDefined();
    expect(group?.tabs).toEqual(['locations', 'tags']);
    expect(group?.activeTabId).toBe('tags');
    expect(group?.tabs).not.toContain('content');

    if (!group) {
      throw new Error('expected tab group');
    }
    layout = reorderTab(layout, group.id, 'tags', 0);
    expect(findTabGroup(layout.root)?.tabs).toEqual(['tags', 'locations']);
    expect(findTabGroup(layout.root)?.activeTabId).toBe('tags');
  });

  test('base content cannot join a tab group', () => {
    const layout = createDefaultLayout();
    const grouped = dockPanel(layout, 'content', 'locations', 'tab', 7);
    expect(findTabGroup(grouped.root)).toBeUndefined();
    expect(containsPanel(grouped.root, 'content')).toBe(true);
  });

  test('openPanel restores a closed panel', () => {
    let layout = createDefaultLayout();
    layout = closePanelInLayout(layout, 'file-tags-editor');
    expect(containsPanel(layout.root, 'file-tags-editor')).toBe(false);
    layout = openPanelInLayout(layout, 'file-tags-editor', 9);
    expect(containsPanel(layout.root, 'file-tags-editor')).toBe(true);
    expect(layout.panelState['file-tags-editor'].open).toBe(true);
  });
});
