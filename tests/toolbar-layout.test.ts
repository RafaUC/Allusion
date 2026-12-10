import {
  createDefaultToolbarVisibility,
  DEFAULT_TOOLBAR_ORDER,
  isGrowableToolbarItem,
  sanitizeToolbarOrder,
  sanitizeToolbarVisibility,
  TOGGLEABLE_TOOLBAR_ITEM_IDS,
  TOOLBAR_ITEM_IDS,
} from '../src/frontend/layout/toolbarLayout';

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
