import { BASE_PANEL_ID, type PanelId } from '../src/frontend/containers/AppLayout/panelIds';
import type { FloatingPanelState } from '../src/api/layout';
import type { DockNode } from '../src/frontend/containers/AppLayout/types';
import {
  findFloatAtScreenPoint,
  sanitizeFloatingRecords,
  workAreaFromDisplay,
} from '../src/frontend/layout/floating';
import LayoutStore from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

function createStore(): LayoutStore {
  return new LayoutStore({} as RootStore);
}

const UNDOCK_BOUNDS = { x: 500, y: 300, width: 360, height: 480 };
const WORK_AREAS = [
  workAreaFromDisplay({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  workAreaFromDisplay({ id: 2, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } }),
];

/** Walks the serialized tree and returns the group id holding `panelId`. */
function groupIdOf(store: LayoutStore, panelId: PanelId): string {
  let found = '';
  const walk = (node: DockNode): void => {
    if (node.kind === 'tab-group') {
      if (node.tabs.includes(panelId)) {
        found = node.id;
      }
    } else {
      node.children.forEach(walk);
    }
  };
  walk(store.getPersistentPreferences().layoutSnapshots.normal.root);
  return found;
}

describe('LayoutStore floating panels (desktop coordinates)', () => {
  it('undocks a panel into a screen-coordinate record', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);

    const floats = store.floatingPanels;
    expect(floats).toHaveLength(1);
    expect(floats[0].panelIds).toEqual(['inspector']);
    expect(floats[0].bounds).toEqual(UNDOCK_BOUNDS);
    expect('zIndex' in floats[0]).toBe(false);
    expect('windowId' in floats[0]).toBe(false);
    expect(store.isPanelOpen('inspector')).toBe(true);
    // The panel left the tree but stays present as a float.
    expect(store.getOpenPanelIds()).toContain('inspector');
  });

  it('refuses to float the base content panel', () => {
    const store = createStore();
    store.undockPanel(BASE_PANEL_ID, UNDOCK_BOUNDS);
    expect(store.floatingPanels).toHaveLength(0);
  });

  it('normalizes undock bounds (integers, minimum size)', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', { x: 10.4, y: 20.2, width: 50, height: 40 });

    const bounds = store.floatingPanels[0].bounds;
    expect(bounds.x).toBe(10);
    expect(bounds.y).toBe(20);
    expect(bounds.width).toBeGreaterThanOrEqual(220);
    expect(bounds.height).toBeGreaterThanOrEqual(160);
  });

  it('moves and resizes a float without leaving orphan records', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.moveFloatingPanel(floatId, { x: 900, y: 200, width: 360, height: 480 });
    expect(store.floatingPanels[0].bounds).toEqual({
      x: 900,
      y: 200,
      width: 360,
      height: 480,
    });

    store.resizeFloatingPanel(floatId, { x: 900, y: 200, width: 500, height: 400 });
    expect(store.floatingPanels[0].bounds).toEqual({ x: 900, y: 200, width: 500, height: 400 });

    // The record stays one and the same float.
    expect(store.floatingPanels).toHaveLength(1);
  });

  it('focus raises the float to the restore order and focuses its active panel', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    store.undockPanel('file-info', UNDOCK_BOUNDS);
    const [first, second] = store.floatingPanels;

    store.focusFloatingPanel(first.id);
    expect(store.floatingPanels.map((float) => float.id)).toEqual([second.id, first.id]);
    expect(store.focusedPanelId).toBe('inspector');
  });

  it('activates and closes tabs inside a float', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.dockPanel('file-info', 'inspector', 'tab');
    store.undockTabGroup(groupIdOf(store, 'inspector'), UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;
    expect(store.floatingPanels[0].panelIds).toEqual(['inspector', 'file-info']);

    store.activateFloatingTab(floatId, 'file-info');
    expect(store.floatingPanels[0].activePanelId).toBe('file-info');
    expect(store.focusedPanelId).toBe('file-info');

    store.closeFloatingTab(floatId, 'file-info');
    expect(store.floatingPanels[0].panelIds).toEqual(['inspector']);
    expect(store.isPanelOpen('file-info')).toBe(false);

    store.closeFloatingTab(floatId, 'inspector');
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(false);
  });

  it('docks a float back into the tree as one tab group and clears the record', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.dockPanel('file-info', 'inspector', 'tab');
    store.undockTabGroup(groupIdOf(store, 'inspector'), UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.dockFloatingGroup(floatId, BASE_PANEL_ID, 'split-right');
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(true);

    // Both panels returned into the tree as one group beside the content leaf.
    const groups: DockNode[] = [];
    const walk = (node: DockNode): void => {
      if (node.kind === 'tab-group' && node.tabs.includes('inspector')) {
        groups.push(node);
      } else if (node.kind === 'split') {
        node.children.forEach(walk);
      }
    };
    walk(store.getPersistentPreferences().layoutSnapshots.normal.root);
    expect(groups).toHaveLength(1);
    const group = groups[0];
    if (group.kind !== 'tab-group') {
      throw new Error('expected the float to dock as one tab group');
    }
    expect(group.tabs).toEqual(['inspector', 'file-info']);
    // Focus follows the float's active tab, which stayed active through the
    // undock/dock round trip.
    expect(store.focusedPanelId).toBe('file-info');
  });

  it('removes a float when its window closes outside the store', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.removeFloatingPanel(floatId);
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(false);
  });

  it('does not reuse a restored float id when creating a new float', () => {
    const first = createStore();
    first.openPanel('inspector');
    first.undockPanel('inspector', UNDOCK_BOUNDS);
    const restoredId = first.floatingPanels[0].id;

    const reloaded = createStore();
    reloaded.setLayout(first.getPersistentPreferences().layoutSnapshots.normal);
    reloaded.openPanel('locations');
    reloaded.undockPanel('locations', UNDOCK_BOUNDS);

    const ids = reloaded.floatingPanels.map((float) => float.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(restoredId);
  });

  it('restores a float as docked panels when its window cannot open', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.dockPanel('file-info', 'inspector', 'tab');
    store.undockTabGroup(groupIdOf(store, 'inspector'), UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.restoreFloatAsDocked(floatId);

    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(true);
    expect(groupIdOf(store, 'inspector')).not.toBe('');
    expect(store.panelStates.get('inspector')?.lastPlacement?.mode).not.toBe('float');
  });

  it('re-clamps floats into the current work areas and repairs displayId', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', { x: 5000, y: 300, width: 360, height: 480 });
    store.clampFloatingPanels(WORK_AREAS);
    expect(store.floatingPanels[0].bounds.x).toBe(3480);
    expect(store.floatingPanels[0].displayId).toBe(2);

    // Removing the second display moves the float into the remaining display.
    store.undockPanel('locations', { x: 2100, y: 300, width: 360, height: 480 });
    const singleDisplay = [WORK_AREAS[0]];
    store.clampFloatingPanels(singleDisplay);
    const moved = floatOf(store, 'locations');
    expect(moved.bounds.x).toBe(1920 - 360);
    expect(moved.displayId).toBe(1);
  });

  it('round-trips screen bounds through persistence', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);

    const persisted = store.getPersistentPreferences().layoutSnapshots.normal.floatingPanels;
    expect(persisted).toHaveLength(1);
    expect(persisted[0].bounds).toEqual(UNDOCK_BOUNDS);
    expect(persisted[0].displayId).toBeUndefined();

    const reloaded = createStore();
    reloaded.setLayout(store.getPersistentPreferences().layoutSnapshots.normal);
    expect(reloaded.floatingPanels[0].bounds).toEqual(UNDOCK_BOUNDS);
  });
});

/** Returns the float holding `panelId`, or fails the test. */
function floatOf(store: LayoutStore, panelId: PanelId): FloatingPanelState {
  const float = store.floatingPanels.find((record) => record.panelIds.includes(panelId));
  if (!float) {
    throw new Error(`expected a float holding ${panelId}`);
  }
  return float;
}

/**
 * Two floating tab groups: `inspector` + `file-info` and `locations` + `tags`,
 * the shapes a float tab transfer/merge/split starts from.
 */
function createTwoFloats(): {
  store: LayoutStore;
  inspectorFloatId: string;
  locationsFloatId: string;
} {
  const store = createStore();
  for (const panelId of ['inspector', 'file-info', 'locations', 'tags'] as const) {
    store.openPanel(panelId);
  }
  store.dockPanel('file-info', 'inspector', 'tab');
  store.dockPanel('tags', 'locations', 'tab');
  store.undockTabGroup(groupIdOf(store, 'inspector'), UNDOCK_BOUNDS);
  store.undockTabGroup(groupIdOf(store, 'locations'), UNDOCK_BOUNDS);
  return {
    store,
    inspectorFloatId: floatOf(store, 'inspector').id,
    locationsFloatId: floatOf(store, 'locations').id,
  };
}

describe('LayoutStore float tab transfer, merge and split', () => {
  it('moves one tab between floats at the resolved slot', () => {
    const { store, inspectorFloatId, locationsFloatId } = createTwoFloats();

    store.transferFloatingTab(inspectorFloatId, 'inspector', locationsFloatId, 1);

    const source = store.floatingPanels.find((record) => record.id === inspectorFloatId);
    expect(source?.panelIds).toEqual(['file-info']);
    expect(source?.activePanelId).toBe('file-info');
    const target = store.floatingPanels.find((record) => record.id === locationsFloatId);
    expect(target?.panelIds).toEqual(['locations', 'inspector', 'tags']);
    expect(target?.activePanelId).toBe('inspector');
    expect(store.focusedPanelId).toBe('inspector');
    // Both panels stay open: the move is not a close.
    expect(store.isPanelOpen('inspector')).toBe(true);
  });

  it('closes the source float when its last tab moves away', () => {
    const { store, inspectorFloatId, locationsFloatId } = createTwoFloats();

    store.transferFloatingTab(inspectorFloatId, 'inspector', locationsFloatId);
    store.transferFloatingTab(inspectorFloatId, 'file-info', locationsFloatId);

    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(locationsFloatId);
    expect(store.floatingPanels[0].panelIds).toEqual([
      'locations',
      'tags',
      'inspector',
      'file-info',
    ]);
  });

  it('merges every tab of one float into the other', () => {
    const { store, inspectorFloatId, locationsFloatId } = createTwoFloats();

    store.mergeFloatingPanels(inspectorFloatId, locationsFloatId);

    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(locationsFloatId);
    expect(store.floatingPanels[0].panelIds).toEqual([
      'locations',
      'tags',
      'inspector',
      'file-info',
    ]);
    expect(store.floatingPanels[0].activePanelId).toBe('inspector');
    expect(store.focusedPanelId).toBe('inspector');
  });

  it('splits one tab out of a multi-tab float at the drop bounds', () => {
    const { store, inspectorFloatId } = createTwoFloats();
    store.activateFloatingTab(inspectorFloatId, 'file-info');

    store.splitFloatingTab(inspectorFloatId, 'file-info', {
      x: 1200,
      y: 500,
      width: 300,
      height: 260,
    });

    expect(floatOf(store, 'inspector').panelIds).toEqual(['inspector']);
    expect(floatOf(store, 'inspector').activePanelId).toBe('inspector');
    const split = floatOf(store, 'file-info');
    expect(split.panelIds).toEqual(['file-info']);
    expect(split.bounds).toEqual({ x: 1200, y: 500, width: 300, height: 260 });
    expect(store.focusedPanelId).toBe('file-info');
  });

  it('leaves a single-tab float alone when its tab is dropped on the desktop', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = floatOf(store, 'inspector').id;

    store.splitFloatingTab(floatId, 'inspector', { x: 1200, y: 500, width: 300, height: 260 });

    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(floatId);
    expect(store.floatingPanels[0].bounds).toEqual(UNDOCK_BOUNDS);
  });

  it('adopts a provisional float id supplied by the drag coordinator', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS, 'drag-1');
    expect(store.floatingPanels[0].id).toBe('drag-1');

    const groupStore = createStore();
    groupStore.openPanel('inspector');
    groupStore.openPanel('file-info');
    groupStore.dockPanel('file-info', 'inspector', 'tab');
    groupStore.undockTabGroup(groupIdOf(groupStore, 'inspector'), UNDOCK_BOUNDS, 'drag-2');
    expect(groupStore.floatingPanels[0].id).toBe('drag-2');
    expect(groupStore.floatingPanels[0].panelIds).toEqual(['inspector', 'file-info']);
  });
});

describe('LayoutStore float restore on close/open', () => {
  it('restores a panel closed from a float as a float at the same bounds', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;
    const bounds = { ...store.floatingPanels[0].bounds };

    store.closePanel('inspector');
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(false);
    expect(store.panelStates.get('inspector')?.lastPlacement?.mode).toBe('float');

    store.openPanel('inspector');
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(floatId);
    expect(store.floatingPanels[0].panelIds).toEqual(['inspector']);
    expect(store.floatingPanels[0].bounds).toEqual(bounds);
    // It reopened as a float, not at its old docked spot.
    expect(groupIdOf(store, 'inspector')).toBe('');
  });

  it('rejoins the open float when a tab closed from it is reopened', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.dockPanel('file-info', 'inspector', 'tab');
    store.undockTabGroup(groupIdOf(store, 'inspector'), UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.closePanel('inspector');
    expect(store.floatingPanels[0].panelIds).toEqual(['file-info']);
    expect(store.isPanelOpen('inspector')).toBe(false);

    store.openPanel('inspector');
    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(floatId);
    expect(store.floatingPanels[0].panelIds).toEqual(['inspector', 'file-info']);
    expect(store.floatingPanels[0].activePanelId).toBe('inspector');
    expect(store.focusedPanelId).toBe('inspector');
  });

  it('recreates the float after its last tab was closed from the float chrome', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.closeFloatingTab(floatId, 'inspector');
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(false);

    store.openPanel('inspector');
    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(floatId);
    expect(store.floatingPanels[0].bounds).toEqual(UNDOCK_BOUNDS);
  });

  it('recreates the float after the window closed externally', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.removeFloatingPanel(floatId);
    expect(store.floatingPanels).toHaveLength(0);
    expect(store.isPanelOpen('inspector')).toBe(false);

    store.openPanel('inspector');
    expect(store.floatingPanels).toHaveLength(1);
    expect(store.floatingPanels[0].id).toBe(floatId);
    expect(store.floatingPanels[0].bounds).toEqual(UNDOCK_BOUNDS);
  });
});

describe('LayoutStore float collapse and cross-window drops', () => {
  it('collapses vertically into a horizontal bar and restores the expanded height', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = store.floatingPanels[0].id;

    store.setFloatingPanelCollapsed(floatId, true);
    expect(store.floatingPanels[0].collapsed).toBe(true);
    expect(store.floatingPanels[0].expandedHeight).toBe(UNDOCK_BOUNDS.height);
    expect(store.floatingPanels[0].bounds).toEqual({
      x: UNDOCK_BOUNDS.x,
      y: UNDOCK_BOUNDS.y,
      width: UNDOCK_BOUNDS.width,
      height: 24,
    });

    // Moving a collapsed bar keeps its collapsed height.
    store.moveFloatingPanel(floatId, { ...UNDOCK_BOUNDS, x: 700, y: 100, height: 24 });
    expect(store.floatingPanels[0].bounds.height).toBe(24);

    store.toggleFloatingPanelCollapsed(floatId);
    expect(store.floatingPanels[0].collapsed).toBeUndefined();
    expect(store.floatingPanels[0].expandedHeight).toBeUndefined();
    expect(store.floatingPanels[0].bounds).toEqual({
      x: 700,
      y: 100,
      width: UNDOCK_BOUNDS.width,
      height: UNDOCK_BOUNDS.height,
    });
  });

  it('round-trips the collapsed state through persistence', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    store.setFloatingPanelCollapsed(store.floatingPanels[0].id, true);

    const reloaded = createStore();
    reloaded.setLayout(store.getPersistentPreferences().layoutSnapshots.normal);
    expect(reloaded.floatingPanels[0].collapsed).toBe(true);
    expect(reloaded.floatingPanels[0].expandedHeight).toBe(UNDOCK_BOUNDS.height);
    expect(reloaded.floatingPanels[0].bounds.height).toBe(24);
  });

  it('adds a docked panel dragged from the main window to a float and expands it', () => {
    const store = createStore();
    store.openPanel('inspector');
    store.openPanel('file-info');
    store.dockPanel('file-info', 'inspector', 'tab');
    store.undockPanel('inspector', UNDOCK_BOUNDS);
    const floatId = floatOf(store, 'inspector').id;
    store.setFloatingPanelCollapsed(floatId, true);

    store.movePanelToFloat('file-info', floatId);

    const float = store.floatingPanels[0];
    expect(float.panelIds).toEqual(['inspector', 'file-info']);
    expect(float.activePanelId).toBe('file-info');
    expect(float.collapsed).toBeUndefined();
    expect(float.bounds.height).toBe(UNDOCK_BOUNDS.height);
    expect(store.focusedPanelId).toBe('file-info');
    expect(groupIdOf(store, 'file-info')).toBe('');
  });

  it('adds a docked tab group dragged from the main window to a float', () => {
    const store = createStore();
    for (const panelId of ['inspector', 'file-info', 'locations', 'tags'] as const) {
      store.openPanel(panelId);
    }
    store.dockPanel('file-info', 'inspector', 'tab');
    store.dockPanel('tags', 'locations', 'tab');
    store.undockTabGroup(groupIdOf(store, 'locations'), UNDOCK_BOUNDS);
    const floatId = floatOf(store, 'locations').id;

    store.moveTabGroupToFloat(groupIdOf(store, 'inspector'), floatId);

    const float = store.floatingPanels[0];
    expect(float.panelIds).toEqual(['locations', 'tags', 'inspector', 'file-info']);
    expect(float.activePanelId).toBe('inspector');
    expect(store.isPanelOpen('inspector')).toBe(true);
    expect(store.isPanelOpen('file-info')).toBe(true);
    expect(groupIdOf(store, 'inspector')).toBe('');
  });
});

describe('floating hit testing and record sanitization', () => {
  it('finds the topmost float whose whole rect contains the desktop point', () => {
    const records: FloatingPanelState[] = [
      {
        id: 'back',
        panelIds: ['inspector'],
        activePanelId: 'inspector',
        bounds: { x: 100, y: 100, width: 300, height: 200 },
      },
      {
        id: 'front',
        panelIds: ['locations'],
        activePanelId: 'locations',
        bounds: { x: 250, y: 150, width: 300, height: 200 },
      },
    ];
    // Body of the front float (not only its header) counts as target.
    expect(findFloatAtScreenPoint(records, 350, 300)).toBe('front');
    // Overlap resolves to the topmost (last) float.
    expect(findFloatAtScreenPoint(records, 300, 200)).toBe('front');
    // Excluding the dragged float falls back to the one underneath.
    expect(findFloatAtScreenPoint(records, 300, 200, 'front')).toBe('back');
    expect(findFloatAtScreenPoint(records, 50, 50)).toBeNull();
  });

  it('clamps a collapsed float into the work areas while keeping its bar height', () => {
    const record: FloatingPanelState = {
      id: 'float-1',
      panelIds: ['inspector'],
      activePanelId: 'inspector',
      bounds: { x: 5000, y: 1075, width: 360, height: 24 },
      collapsed: true,
      expandedHeight: 480,
    };
    const sanitized = sanitizeFloatingRecords([record], WORK_AREAS);
    expect(sanitized[0].bounds).toEqual({ x: 3480, y: 1056, width: 360, height: 24 });
    expect(sanitized[0].collapsed).toBe(true);
    expect(sanitized[0].expandedHeight).toBe(480);
  });
});

describe('floating record sanitization (app policy)', () => {
  it('clamps persisted bounds into the work areas and repairs displayId', () => {
    const record: FloatingPanelState = {
      id: 'float-1',
      panelIds: ['inspector'],
      activePanelId: 'inspector',
      bounds: { x: 5000, y: 300, width: 360, height: 480 },
      displayId: 99,
    };
    const sanitized = sanitizeFloatingRecords([record], WORK_AREAS);
    expect(sanitized[0].bounds).toEqual({ x: 3480, y: 300, width: 360, height: 480 });
    expect(sanitized[0].displayId).toBe(2);
  });

  it('leaves records untouched when no work areas are known yet', () => {
    const record: FloatingPanelState = {
      id: 'float-1',
      panelIds: ['inspector'],
      activePanelId: 'inspector',
      bounds: { x: 5000, y: 300, width: 360, height: 480 },
    };
    expect(sanitizeFloatingRecords([record], [])).toEqual([record]);
  });

  it('preserves the saved display hint when no work areas are known yet', () => {
    const record: FloatingPanelState = {
      id: 'float-1',
      panelIds: ['inspector'],
      activePanelId: 'inspector',
      bounds: { x: 5000, y: 300, width: 360, height: 480 },
      displayId: 2,
    };
    expect(sanitizeFloatingRecords([record], [])).toEqual([record]);
  });
});
