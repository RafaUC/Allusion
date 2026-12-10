import {
  closePanelInLayout,
  containsPanel,
  createDefaultLayout,
  dockPanel,
  dockPanelToLayoutEdge,
  dockTabGroupToLayoutEdge,
  findPanelPath,
  getCollapseHandles,
  mergeTabGroups,
  movePanel,
  movePanelToTabGroup,
  moveTabGroup,
  normalizeLayout,
  openPanelInLayout,
  reorderTab,
  resizeSplit,
  setCollapsed,
  undockPanel,
  undockTabGroup,
} from '../src/frontend/layout/tree';
import type { DockNode, DockSplitNode, DockTabGroupNode } from '../src/frontend/layout/types';

/** First group that actually holds more than one tab; single-tab leaves are not interesting here. */
function findMultiTabGroup(node: DockNode): DockTabGroupNode | undefined {
  if (node.kind === 'tab-group') {
    return node.tabs.length > 1 ? node : undefined;
  }
  if (node.kind === 'split') {
    for (const child of node.children) {
      const group = findMultiTabGroup(child);
      if (group) {
        return group;
      }
    }
  }
  return undefined;
}

function collectMultiTabGroups(node: DockNode, out: DockTabGroupNode[] = []): DockTabGroupNode[] {
  if (node.kind === 'tab-group') {
    if (node.tabs.length > 1) {
      out.push(node);
    }
    return out;
  }
  if (node.kind === 'split') {
    for (const child of node.children) {
      collectMultiTabGroups(child, out);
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
    const group = findMultiTabGroup(layout.root);
    expect(group).toBeDefined();
    expect(group?.tabs).toEqual(['locations', 'tags']);
    expect(group?.activeTabId).toBe('tags');
    expect(group?.tabs).not.toContain('content');

    if (!group) {
      throw new Error('expected tab group');
    }
    layout = reorderTab(layout, group.id, 'tags', 0);
    expect(findMultiTabGroup(layout.root)?.tabs).toEqual(['tags', 'locations']);
    expect(findMultiTabGroup(layout.root)?.activeTabId).toBe('tags');
  });

  test('base content cannot join a tab group', () => {
    const layout = createDefaultLayout();
    const grouped = dockPanel(layout, 'content', 'locations', 'tab', 7);
    expect(findMultiTabGroup(grouped.root)).toBeUndefined();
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

  test('openPanel rebuilds the spot beside the donor when closing dissolved the split', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'content', 'split-right', 5);
    layout = closePanelInLayout(layout, 'tags');
    // Closing the only sibling dissolved the two-pane split, so the recorded
    // container id no longer exists when the panel is reopened.
    expect(containsPanel(layout.root, 'tags')).toBe(false);

    layout = openPanelInLayout(layout, 'tags', 6);
    expect(containsPanel(layout.root, 'tags')).toBe(true);
    expect(layout.panelState['tags'].open).toBe(true);

    const contentPath = findPanelPath(layout.root, 'content');
    const tagsPath = findPanelPath(layout.root, 'tags');
    if (!contentPath || !tagsPath) {
      throw new Error('expected content and tags in the tree');
    }
    // Rebuilt beside the donor, on the side and with the share it had.
    expect(tagsPath.slice(0, -1)).toEqual(contentPath.slice(0, -1));
    expect(tagsPath[tagsPath.length - 1]).toBe(contentPath[contentPath.length - 1] + 1);
  });

  test('openPanel follows the donor chain when the donor is gone too', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'inspector', 'split-right', 5);
    layout = closePanelInLayout(layout, 'tags');
    layout = closePanelInLayout(layout, 'inspector');
    expect(containsPanel(layout.root, 'tags')).toBe(false);
    expect(containsPanel(layout.root, 'inspector')).toBe(false);

    layout = openPanelInLayout(layout, 'tags', 6);
    expect(containsPanel(layout.root, 'tags')).toBe(true);

    // The recorded donor (inspector) is gone as well: the fallback uses the
    // inspector's own last placement, which still points at a live container.
    const tagsPath = findPanelPath(layout.root, 'tags');
    const fileTagsPath = findPanelPath(layout.root, 'file-tags-editor');
    if (!tagsPath || !fileTagsPath) {
      throw new Error('expected tags and file-tags-editor in the tree');
    }
    expect(tagsPath.slice(0, -1)).toEqual(fileTagsPath.slice(0, -1));
    expect(tagsPath[tagsPath.length - 1]).toBeLessThan(
      fileTagsPath[fileTagsPath.length - 1] as number,
    );
  });

  test('movePanelToTabGroup inserts at an explicit slot (cross-group)', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findMultiTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    expect(group.tabs).toEqual(['locations', 'tags']);

    layout = movePanelToTabGroup(layout, 'inspector', group.id, 1);
    expect(findMultiTabGroup(layout.root)?.tabs).toEqual(['locations', 'inspector', 'tags']);
    expect(containsPanel(layout.root, 'inspector')).toBe(true);
  });

  test('movePanelToTabGroup reorders inside the same group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findMultiTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    layout = movePanelToTabGroup(layout, 'inspector', group.id, 2);
    layout = movePanelToTabGroup(layout, 'inspector', group.id, 0);
    expect(findMultiTabGroup(layout.root)?.tabs).toEqual(['inspector', 'locations', 'tags']);
  });

  test('movePanel splits a tab out of its own group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    expect(findMultiTabGroup(layout.root)?.tabs).toEqual(['locations', 'tags']);

    // Dropping the active tab on a split anchor of its own group reports the
    // same panel as source and target. It must leave the group and create a
    // split with the remaining tabs instead of being ignored.
    layout = movePanel(layout, 'tags', 'tags', 'split-right', 43);

    expect(findMultiTabGroup(layout.root)).toBeUndefined();
    expect(containsPanel(layout.root, 'tags')).toBe(true);
    expect(containsPanel(layout.root, 'locations')).toBe(true);
    const locationsPath = findPanelPath(layout.root, 'locations');
    const tagsPath = findPanelPath(layout.root, 'tags');
    if (!locationsPath || !tagsPath) {
      throw new Error('expected both panels to stay in the tree');
    }
    expect(locationsPath.slice(0, -1)).toEqual(tagsPath.slice(0, -1));
    expect(locationsPath[locationsPath.length - 1]).not.toBe(tagsPath[tagsPath.length - 1]);
  });

  test('mergeTabGroups appends source tabs and removes the source group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    layout = dockPanel(layout, 'file-info', 'inspector', 'tab', 43);
    const groups = collectMultiTabGroups(layout.root);
    expect(groups).toHaveLength(2);
    const [source, target] = groups;

    layout = mergeTabGroups(layout, source.id, target.id);
    const merged = collectMultiTabGroups(layout.root);
    expect(merged).toHaveLength(1);
    expect(merged[0].tabs).toEqual([...target.tabs, ...source.tabs]);
    expect(containsPanel(layout.root, source.tabs[0])).toBe(true);
    expect(containsPanel(layout.root, source.tabs[1])).toBe(true);
  });

  test('moveTabGroup moves the whole group onto a split anchor', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findMultiTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    const tabs = [...group.tabs];

    layout = moveTabGroup(layout, group.id, 'content', 'split-bottom', 99);
    expect(findMultiTabGroup(layout.root)?.id).toBe(group.id);
    expect(findMultiTabGroup(layout.root)?.tabs).toEqual(tabs);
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
    expect(root.children[0]).toEqual({
      kind: 'tab-group',
      id: 'leaf-tags',
      tabs: ['tags'],
      activeTabId: 'tags',
    });
    expect(root.sizes[0]).toBeCloseTo(0.25, 5);
    expect(containsPanel(root, 'content')).toBe(true);
  });

  test('dockTabGroupToLayoutEdge wraps the root with the whole group', () => {
    let layout = createDefaultLayout();
    layout = dockPanel(layout, 'tags', 'locations', 'tab', 42);
    const group = findMultiTabGroup(layout.root);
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
    const group = findMultiTabGroup(layout.root);
    if (!group) {
      throw new Error('expected tab group');
    }
    const tabs = [...group.tabs];

    layout = undockTabGroup(layout, group.id, { x: 10, y: 20, width: 300, height: 200 }, 88);
    expect(collectMultiTabGroups(layout.root)).toHaveLength(0);
    expect(layout.floatingPanels).toHaveLength(1);
    expect(layout.floatingPanels[0].panelIds).toEqual(tabs);
    for (const tabId of tabs) {
      expect(containsPanel(layout.root, tabId)).toBe(false);
    }
  });

  test('collapse handles target each collapsible node and skip the content branch', () => {
    const layout = createDefaultLayout();
    const handles = getCollapseHandles(layout.root);

    // Each split gets its own handle, anchored to the parent split axis.
    expect(handles.get('split:split-outliner')).toMatchObject({
      target: { kind: 'container', id: 'split-outliner' },
      axis: 'horizontal',
      direction: 'left',
      depth: 1,
      collapsed: false,
    });
    expect(handles.get('split:split-inspector')).toMatchObject({
      target: { kind: 'container', id: 'split-inspector' },
      axis: 'horizontal',
      direction: 'right',
    });

    // The root split and the content band expose no handles.
    expect(handles.has('split:split-main')).toBe(false);
    expect([...handles.values()].some((handle) => handle.label === 'content')).toBe(false);

    // Leaf groups keep their own handles, pointing along the collapse axis.
    expect(handles.get('group:leaf-locations')).toMatchObject({
      target: { kind: 'container', id: 'leaf-locations' },
      axis: 'vertical',
      direction: 'up',
      depth: 2,
    });
    expect(handles.get('group:leaf-saved-searches')?.direction).toBe('down');
    expect(handles.get('group:leaf-tags')?.axis).toBe('vertical');
  });

  test('collapsing a split survives normalization and expands again', () => {
    let layout = createDefaultLayout();
    layout = setCollapsed(layout, { kind: 'container', id: 'split-outliner' }, true);

    expect(getCollapseHandles(layout.root).get('split:split-outliner')?.collapsed).toBe(true);
    // A collapsed split renders only its first leaf, so inner handles disappear.
    expect(getCollapseHandles(layout.root).has('group:leaf-locations')).toBe(false);
    expect(getCollapseHandles(layout.root).has('group:leaf-tags')).toBe(false);

    layout = resizeSplit(layout, 'split-main', [0.3, 0.5, 0.2]);
    expect(getCollapseHandles(layout.root).get('split:split-outliner')?.collapsed).toBe(true);

    layout = setCollapsed(layout, { kind: 'container', id: 'split-outliner' }, false);
    expect(getCollapseHandles(layout.root).get('split:split-outliner')?.collapsed).toBe(false);
    expect(getCollapseHandles(layout.root).has('group:leaf-locations')).toBe(true);
    expect(getCollapseHandles(layout.root).has('group:leaf-tags')).toBe(true);
  });

  test('collapsing a leaf group uses its parent split axis', () => {
    let layout = createDefaultLayout();
    layout = setCollapsed(layout, { kind: 'container', id: 'leaf-tags' }, true);

    const handle = getCollapseHandles(layout.root).get('group:leaf-tags');
    expect(handle?.axis).toBe('vertical');
    expect(handle?.direction).toBe('up');
    expect(handle?.collapsed).toBe(true);
  });

  test('panels and containers holding the content band never collapse', () => {
    const layout = createDefaultLayout();

    const rootCollapsed = setCollapsed(layout, { kind: 'container', id: 'split-main' }, true);
    expect((rootCollapsed.root as DockSplitNode).collapsed).toBeFalsy();

    const contentCollapsed = setCollapsed(layout, { kind: 'container', id: 'leaf-content' }, true);
    const root = contentCollapsed.root;
    if (root.kind !== 'split') {
      throw new Error('expected split root');
    }
    const content = root.children.find(
      (child) => child.kind === 'tab-group' && child.id === 'leaf-content',
    );
    expect(content && content.kind === 'tab-group' ? content.collapsed : true).toBeFalsy();
  });
});
