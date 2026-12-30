import { parsePersistedLayout } from 'src/frontend/containers/AppLayout/layoutUtils';
import {
  defaultPanelState,
  getLeafNodeId,
} from '../src/frontend/containers/AppLayout/defaultLayout';
import { PanelIds } from '../src/frontend/containers/AppLayout/panelIds';

function contentRoot() {
  return {
    kind: 'tab-group',
    id: getLeafNodeId('content'),
    tabs: ['content'],
    activeTabId: 'content',
  };
}

function layout(overrides: Record<string, unknown> = {}) {
  return {
    root: contentRoot(),
    floatingPanels: [],
    panelState: {},
    focusedPanelId: 'content',
    ...overrides,
  };
}

describe('layout payload parsing', () => {
  test('missing or unusable payloads fall back to the default layout', () => {
    for (const value of [undefined, null, 'nope', 42, {}, { layout: 'nope' }]) {
      const result = parsePersistedLayout(value);
      expect(result.usedFallback).toBe(true);
      expect(result.layout.root.kind).toBe('split');
      expect(result.layout.root.id).toBe('split-main');
    }
  });

  test('accepts both the persisted wrapper and a bare layout DTO', () => {
    const dto = layout({ focusedPanelId: 'tags' });

    const wrapped = parsePersistedLayout({ layout: dto });
    expect(wrapped.usedFallback).toBe(false);
    expect(wrapped.layout.focusedPanelId).toBe('tags');

    const bare = parsePersistedLayout(dto);
    expect(bare.usedFallback).toBe(false);
    expect(bare.layout.focusedPanelId).toBe('tags');
  });

  test('falls back when the dock root is not a node', () => {
    const result = parsePersistedLayout(layout({ root: { kind: 'split', id: 'x' } }));
    expect(result.usedFallback).toBe(true);
    expect(result.layout.root.id).toBe('split-main');
  });

  test('keeps valid floating panels and drops invalid records', () => {
    const valid = {
      id: 'float-1',
      panelIds: ['tags'],
      activePanelId: 'tags',
      bounds: { x: 0, y: 0, width: 320, height: 240 },
      displayId: 1,
    };
    const result = parsePersistedLayout(
      layout({
        floatingPanels: [
          valid,
          { id: 'float-2', panelIds: ['unknown'] },
          { ...valid, id: '', panelIds: ['locations'] },
          { ...valid, id: 'float-3', panelIds: [] },
        ],
      }),
    );

    expect(result.layout.floatingPanels).toEqual([valid]);
  });

  test('drops duplicate floating panel records by id', () => {
    const valid = {
      id: 'float-1',
      panelIds: ['tags'],
      activePanelId: 'tags',
      bounds: { x: 0, y: 0, width: 320, height: 240 },
    };
    const duplicate = { ...valid, panelIds: ['inspector'], activePanelId: 'inspector' };
    const result = parsePersistedLayout(layout({ floatingPanels: [valid, duplicate] }));

    expect(result.layout.floatingPanels).toEqual([valid]);
  });

  test('fills missing panel entries closed, except the base content panel', () => {
    const result = parsePersistedLayout(layout({ panelState: { tags: { open: false } } }));

    expect(result.layout.panelState['tags'].open).toBe(false);
    expect(result.layout.panelState['locations'].open).toBe(false);
    expect(result.layout.panelState.groups.open).toBe(false);
    expect(result.layout.panelState['content'].open).toBe(true);
    for (const id of PanelIds) {
      expect(result.layout.panelState[id]).toBeDefined();
    }
  });

  test('forces the base content panel open even when the payload closes it', () => {
    const result = parsePersistedLayout(layout({ panelState: { content: { open: false } } }));

    expect(result.layout.panelState['content'].open).toBe(true);
  });

  test('keeps a valid last placement including donor and share', () => {
    const result = parsePersistedLayout(
      layout({
        panelState: {
          tags: {
            open: true,
            lastPlacement: {
              containerId: 'split-main',
              index: 0,
              mode: 'split-right',
              donorPanelId: 'content',
              share: 0.3,
            },
          },
        },
      }),
    );

    expect(result.layout.panelState['tags']).toEqual({
      open: true,
      lastPlacement: {
        containerId: 'split-main',
        index: 0,
        mode: 'split-right',
        donorPanelId: 'content',
        share: 0.3,
      },
    });
  });

  test('keeps a valid floating last placement and rejects it without bounds', () => {
    const floatPlacement = {
      containerId: 'float-1',
      index: 0,
      mode: 'float',
      floatBounds: { x: 120, y: 80, width: 360, height: 480 },
      displayId: 1,
    };
    const valid = parsePersistedLayout(
      layout({
        panelState: { tags: { open: false, lastPlacement: floatPlacement } },
      }),
    );
    expect(valid.layout.panelState['tags']).toEqual({
      open: false,
      lastPlacement: floatPlacement,
    });

    const invalid = parsePersistedLayout(
      layout({
        panelState: {
          tags: {
            open: false,
            lastPlacement: { containerId: 'float-1', index: 0, mode: 'float' },
          },
        },
      }),
    );
    expect(invalid.layout.panelState['tags']).toEqual({ open: false });
  });

  test('drops a last placement with an unknown mode but keeps the open flag', () => {
    const result = parsePersistedLayout(
      layout({
        panelState: {
          tags: {
            open: true,
            lastPlacement: { containerId: 'split-main', index: 0, mode: 'nonsense' },
          },
        },
      }),
    );

    expect(result.layout.panelState['tags']).toEqual({ open: true });
  });

  test('drops invalid donor and non-positive share from a placement', () => {
    const result = parsePersistedLayout(
      layout({
        panelState: {
          tags: {
            open: true,
            lastPlacement: {
              containerId: 'split-main',
              index: 2,
              mode: 'replace',
              donorPanelId: 'not-a-panel',
              share: 0,
            },
          },
        },
      }),
    );

    expect(result.layout.panelState['tags'].lastPlacement).toEqual({
      containerId: 'split-main',
      index: 2,
      mode: 'replace',
    });
  });

  test('defaults an invalid focused panel to the base content panel', () => {
    const result = parsePersistedLayout(layout({ focusedPanelId: 'unknown' }));

    expect(result.layout.focusedPanelId).toBe('content');
  });
});

describe('default layout values', () => {
  test('leaf ids are deterministic and shared with the default layout', () => {
    const root = parsePersistedLayout(undefined).layout.root;
    expect(root.kind).toBe('split');
    if (root.kind !== 'split') {
      return;
    }
    const leftSplit = root.children[0];
    expect(leftSplit.kind).toBe('split');
    if (leftSplit.kind !== 'split') {
      return;
    }
    for (const child of leftSplit.children) {
      expect(child.kind).toBe('tab-group');
      if (child.kind === 'tab-group') {
        expect(child.id).toBe(getLeafNodeId(child.tabs[0]));
      }
    }
  });

  test('missing panel entries default to closed except content', () => {
    expect(defaultPanelState('content').open).toBe(true);
    expect(defaultPanelState('tags').open).toBe(false);
    expect(defaultPanelState('groups').open).toBe(false);
  });
});
