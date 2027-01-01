import {
  createDefaultToolbarVisibility,
  DEFAULT_TOOLBAR_ORDER,
  isGrowableToolbarItem,
  PANEL_TOGGLE_TOOLBAR_ITEMS,
  sanitizeToolbarOrder,
  sanitizeToolbarVisibility,
  TOGGLEABLE_TOOLBAR_ITEM_IDS,
  TOOLBAR_ITEM_IDS,
  TOOLBAR_ITEM_LABELS,
} from '../src/frontend/containers/AppToolbar/toolbarLayout';
import { PANEL_METADATA } from '../src/frontend/containers/AppLayout/panelIds';

describe('toolbar item order', () => {
  test('missing or invalid stored orders fall back to the default order', () => {
    expect(sanitizeToolbarOrder(undefined)).toEqual([...DEFAULT_TOOLBAR_ORDER]);
    expect(sanitizeToolbarOrder('nope')).toEqual([...DEFAULT_TOOLBAR_ORDER]);
    expect(sanitizeToolbarOrder([42, null])).toEqual([...DEFAULT_TOOLBAR_ORDER]);
  });

  test('known ids keep their stored order and duplicates are dropped', () => {
    const stored = ['more', 'panel-tags', 'more', 'searchbar'];
    const result = sanitizeToolbarOrder(stored);
    expect(result.slice(0, 3)).toEqual(['more', 'panel-tags', 'searchbar']);
    expect(new Set(result).size).toBe(result.length);
    expect(result).toEqual(expect.arrayContaining([...TOOLBAR_ITEM_IDS]));
  });

  test('unknown ids are ignored and new items still appear once', () => {
    const result = sanitizeToolbarOrder(['unknown-item', 'selection']);
    expect(result[0]).toBe('selection');
    expect(result).toEqual(expect.arrayContaining([...TOOLBAR_ITEM_IDS]));
    expect(result).toHaveLength(TOOLBAR_ITEM_IDS.length);
  });

  test('default separators divide the content filters, panels and selection', () => {
    expect(DEFAULT_TOOLBAR_ORDER.slice(0, 3)).toEqual([
      'separator-1',
      'content-filters',
      'separator-2',
    ]);
    expect(DEFAULT_TOOLBAR_ORDER.slice(10, 13)).toEqual([
      'panel-file-info',
      'separator-3',
      'selection',
    ]);
  });

  test('Groups follows Saved Searches by default', () => {
    const savedSearchesIndex = DEFAULT_TOOLBAR_ORDER.indexOf('panel-saved-searches');
    expect(DEFAULT_TOOLBAR_ORDER[savedSearchesIndex + 1]).toBe('panel-groups');
  });

  test('Tag Summary follows the File Tags Editor button by default', () => {
    const fileTagsIndex = DEFAULT_TOOLBAR_ORDER.indexOf('panel-file-tags');
    expect(DEFAULT_TOOLBAR_ORDER[fileTagsIndex + 1]).toBe('panel-tag-summary');
  });

  test('stored separators retain their order and removed defaults stay removed', () => {
    const result = sanitizeToolbarOrder(['panel-tags', 'separator-custom', 'selection']);
    expect(result.slice(0, 3)).toEqual(['panel-tags', 'separator-custom', 'selection']);
    expect(result).not.toContain('separator-content');
    expect(result).not.toContain('separator-panels');
  });

  test('duplicate and invalid separator ids are discarded', () => {
    const result = sanitizeToolbarOrder(['separator-one', 'separator-one', 'separator-', 'more']);
    expect(result.filter((id) => id === 'separator-one')).toHaveLength(1);
    expect(result).not.toContain('separator-');
  });

  test('default order keeps the selection and counter left of the searchbar', () => {
    const selection = DEFAULT_TOOLBAR_ORDER.indexOf('selection');
    const searchbar = DEFAULT_TOOLBAR_ORDER.indexOf('searchbar');
    expect(selection).toBeGreaterThanOrEqual(0);
    expect(selection).toBeLessThan(searchbar);
  });

  test('only the searchbar absorbs the free toolbar space', () => {
    expect(isGrowableToolbarItem('searchbar')).toBe(true);
    expect(
      TOOLBAR_ITEM_IDS.filter((id) => id !== 'searchbar' && isGrowableToolbarItem(id)),
    ).toEqual([]);
  });

  test('history toolbar item sits between selection and searchbar', () => {
    expect(TOOLBAR_ITEM_IDS).toContain('history');
    const historyIndex = DEFAULT_TOOLBAR_ORDER.indexOf('history');
    expect(historyIndex).toBeGreaterThan(DEFAULT_TOOLBAR_ORDER.indexOf('selection'));
    expect(historyIndex).toBeLessThan(DEFAULT_TOOLBAR_ORDER.indexOf('searchbar'));
    expect(TOOLBAR_ITEM_LABELS.history).toBe('Search history');
  });

  test('every panel-backed toolbar item uses the shared presence toggle', () => {
    expect(PANEL_TOGGLE_TOOLBAR_ITEMS).toEqual({
      'panel-locations': 'locations',
      'panel-tags': 'tags',
      'panel-saved-searches': 'saved-searches',
      'panel-groups': 'groups',
      'panel-inspector': 'inspector',
      'panel-file-tags': 'file-tags-editor',
      'panel-extra-properties': 'file-extra-properties-editor',
      'panel-file-info': 'file-info',
      'panel-tag-summary': 'tag-summary',
    });
    const panelItemIds = TOOLBAR_ITEM_IDS.filter((id) => id.startsWith('panel-'));
    expect(Object.keys(PANEL_TOGGLE_TOOLBAR_ITEMS).sort()).toEqual([...panelItemIds].sort());
  });

  test('panel-backed labels follow the panel catalog titles', () => {
    expect(TOOLBAR_ITEM_LABELS['panel-locations']).toBe(PANEL_METADATA.locations.title);
    expect(TOOLBAR_ITEM_LABELS['panel-groups']).toBe(PANEL_METADATA.groups.title);
    expect(TOOLBAR_ITEM_LABELS['panel-extra-properties']).toBe(
      PANEL_METADATA['file-extra-properties-editor'].title,
    );
    expect(TOOLBAR_ITEM_LABELS['panel-file-info']).toBe(PANEL_METADATA['file-info'].title);
    expect(TOOLBAR_ITEM_LABELS['panel-inspector']).toBe(PANEL_METADATA.inspector.title);
    expect(TOOLBAR_ITEM_LABELS['panel-tag-summary']).toBe(PANEL_METADATA['tag-summary'].title);
  });
});

describe('toolbar item visibility', () => {
  test('every item except the More menu can be hidden', () => {
    expect(TOGGLEABLE_TOOLBAR_ITEM_IDS).not.toContain('more');
    expect(TOGGLEABLE_TOOLBAR_ITEM_IDS).toHaveLength(TOOLBAR_ITEM_IDS.length - 1);
  });

  test('defaults show every toggleable item', () => {
    const visibility = createDefaultToolbarVisibility();
    for (const id of TOGGLEABLE_TOOLBAR_ITEM_IDS) {
      expect(visibility[id]).toBe(true);
    }
    expect(Object.keys(visibility)).toEqual([...TOGGLEABLE_TOOLBAR_ITEM_IDS]);
  });

  test('missing or invalid stored visibility defaults to visible', () => {
    expect(sanitizeToolbarVisibility(undefined)).toEqual(createDefaultToolbarVisibility());
    expect(sanitizeToolbarVisibility('nope')).toEqual(createDefaultToolbarVisibility());
    expect(sanitizeToolbarVisibility({ searchbar: 'nope' }).searchbar).toBe(true);
  });

  test('stored booleans are kept and unknown keys are dropped', () => {
    const result = sanitizeToolbarVisibility({ searchbar: false, unknown: false });
    expect(result.searchbar).toBe(false);
    expect(result['more' as never]).toBeUndefined();
    expect(Object.keys(result)).toEqual([...TOGGLEABLE_TOOLBAR_ITEM_IDS]);
  });
});
