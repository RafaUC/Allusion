import {
  closePanelInLayout,
  containsPanel,
  createDefaultLayout,
  dockPanel,
  dockPanelToLayoutEdge,
  dockTabGroupToLayoutEdge,
  mergeTabGroups,
  movePanelToTabGroup,
  moveTabGroup,
  normalizeLayout,
  openPanelInLayout,
  reorderTab,
  resizeSplit,
  undockPanel,
  undockTabGroup,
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

function collectTabGroups(node: DockNode, out: DockTabGroupNode[] = []): DockTabGroupNode[] {
  if (node.kind === 'tab-group') {
    out.push(node);
    return out;
  }
  if (node.kind === 'split') {
    for (const child of node.children) {
      collectTabGroups(child, out);
    }
  }
  return out;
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

  test('movePanelToTabGroup inserts at an explicit slot (cross-group)', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    expect(group.tabs).toEqual(['locations', 'tags']);

    layout = movePanelToTabGroup(layout, 'inspector', group.id, 1);
    expect(findTabGroup(layout.root)?.tabs).toEqual(['locations', 'inspector', 'tags']);
    expect(containsPanel(layout.root, 'inspector')).toBe(true);
  });

  test('movePanelToTabGroup reorders inside the same group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    layout = movePanelToTabGroup(layout, 'inspector', group.id, 2);
    layout = movePanelToTabGroup(layout, 'inspector', group.id, 0);
    expect(findTabGroup(layout.root)?.tabs).toEqual(['inspector', 'locations', 'tags']);
  });

  test('mergeTabGroups appends source tabs and removes the source group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    layout = dockPanel(layout, 'file-info', 'inspector', 'tab', 43);
    const groups = collectTabGroups(layout.root);
    expect(groups).toHaveLength(2);
    const [source, target] = groups;

    layout = mergeTabGroups(layout, source.id, target.id);
    const merged = collectTabGroups(layout.root);
    expect(merged).toHaveLength(1);
    expect(merged[0].tabs).toEqual([...target.tabs, ...source.tabs]);
    expect(containsPanel(layout.root, source.tabs[0])).toBe(true);
    expect(containsPanel(layout.root, source.tabs[1])).toBe(true);
  });

  test('moveTabGroup moves the whole group onto a split anchor', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    const tabs = [...group.tabs];

    layout = moveTabGroup(layout, group.id, 'content', 'split-bottom', 99);
    expect(findTabGroup(layout.root)?.id).toBe(group.id);
    expect(findTabGroup(layout.root)?.tabs).toEqual(tabs);
    expect(containsPanel(layout.root, 'content')).toBe(true);
  });

  test('dockPanelToLayoutEdge wraps the whole root and spans a full side', () => {
    let layout = createDefaultLayout();
    layout = dockPanelToLayoutEdge(layout, 'tags', 'split-top', 77);
    const root = layout.root;
    if (root.kind !== 'split') {
      throw new Error('expected split root');
    }
    expect(root.axis).toBe('vertical');
    expect(root.children[0]).toEqual({ kind: 'panel', panelId: 'tags' });
    expect(root.sizes[0]).toBeCloseTo(0.25, 5);
    expect(containsPanel(root, 'content')).toBe(true);
  });

  test('dockTabGroupToLayoutEdge wraps the root with the whole group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    const tabs = [...group.tabs];

    layout = dockTabGroupToLayoutEdge(layout, group.id, 'split-right', 91);
    const root = layout.root;
    if (root.kind !== 'split') {
      throw new Error('expected split root');
    }
    expect(root.axis).toBe('horizontal');
    const lastChild = root.children[root.children.length - 1];
    expect(lastChild.kind).toBe('tab-group');
    if (lastChild.kind !== 'tab-group') {
      throw new Error('expected tab group child');
    }
    expect(lastChild.id).toBe(group.id);
    expect(lastChild.tabs).toEqual(tabs);
  });

  test('undockTabGroup floats every tab of the group in one window', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    const tabs = [...group.tabs];

    layout = undockTabGroup(layout, group.id, { x: 10, y: 20, width: 300, height: 200 }, 88);
    expect(collectTabGroups(layout.root)).toHaveLength(0);
    expect(layout.floatingPanels).toHaveLength(1);
    expect(layout.floatingPanels[0].panelIds).toEqual(tabs);
    for (const tabId of tabs) {
      expect(containsPanel(layout.root, tabId)).toBe(false);
    }
  });
});
