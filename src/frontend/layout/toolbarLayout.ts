/**
 * Stable ids for the top-level items the main toolbar can show.
 *
 * The order is persisted in local storage, so these ids must not change without
 * a fallback (see `sanitizeToolbarOrder`).
 */
export const TOOLBAR_ITEM_IDS = [
  'panel-locations',
  'panel-tags',
  'panel-saved-searches',
  'panel-file-tags',
  'panel-extra-properties',
  'panel-file-info',
  'panel-inspector',
  'selection',
  'searchbar',
  'remove-files',
  'sort',
  'view',
  'content-filters',
  'more',
] as const;

export type ToolbarItemId = (typeof TOOLBAR_ITEM_IDS)[number];

/**
 * Initial arrangement: panel controls and the selection/counter left of the
 * searchbar; content controls and the former outliner action bar controls
 * right of it.
 */
export const DEFAULT_TOOLBAR_ORDER: readonly ToolbarItemId[] = [
  'content-filters',
  'panel-locations',
  'panel-tags',
  'panel-saved-searches',
  'panel-file-tags',
  'panel-extra-properties',
  'panel-file-info',
  'selection',
  'searchbar',
  'remove-files',
  'panel-inspector',
  'sort',
  'view',
  'more',
];

/** Only the searchbar should absorb the free space between the two sides. */
export function isGrowableToolbarItem(id: ToolbarItemId): boolean {
  return id === 'searchbar';
}

/** Every toolbar item can be hidden except the `more` menu. */
export type ToggleableToolbarItemId = Exclude<ToolbarItemId, 'more'>;

export const TOGGLEABLE_TOOLBAR_ITEM_IDS: readonly ToggleableToolbarItemId[] =
  TOOLBAR_ITEM_IDS.filter((id): id is ToggleableToolbarItemId => id !== 'more');

export type ToolbarItemVisibility = Record<ToggleableToolbarItemId, boolean>;

/** Human-readable labels used by the Appearance settings and tooltips. */
export const TOOLBAR_ITEM_LABELS: Record<ToolbarItemId, string> = {
  'panel-locations': 'Locations panel',
  'panel-tags': 'Tags panel',
  'panel-saved-searches': 'Saved Searches panel',
  'panel-file-tags': 'File Tags Editor',
  'panel-extra-properties': 'File Extra Properties Editor',
  'panel-file-info': 'File Info Viewer',
  'panel-inspector': 'Inspector',
  selection: 'Selection counter',
  searchbar: 'Search bar',
  'remove-files': 'Delete missing files',
  sort: 'Sort',
  view: 'View',
  'content-filters': 'Content filters',
  more: 'More menu',
};

export function createDefaultToolbarVisibility(): ToolbarItemVisibility {
  return Object.fromEntries(
    TOGGLEABLE_TOOLBAR_ITEM_IDS.map((id) => [id, true]),
  ) as ToolbarItemVisibility;
}

/** Missing or invalid entries default to visible so new items show up once. */
export function sanitizeToolbarVisibility(value: unknown): ToolbarItemVisibility {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const result = {} as ToolbarItemVisibility;
  for (const id of TOGGLEABLE_TOOLBAR_ITEM_IDS) {
    result[id] = typeof record[id] === 'boolean' ? (record[id] as boolean) : true;
  }
  return result;
}

/**
 * Keeps a stored order usable: unknown ids and duplicates are dropped and any
 * new item is appended in its default position relative to the others.
 */
export function sanitizeToolbarOrder(value: unknown): ToolbarItemId[] {
  const stored = Array.isArray(value) ? value : [];
  const known = new Set<ToolbarItemId>();
  for (const id of stored) {
    if (isToolbarItemId(id)) {
      known.add(id);
    }
  }
  const order: ToolbarItemId[] = [];
  for (const id of stored) {
    if (isToolbarItemId(id) && order.indexOf(id) === -1) {
      order.push(id);
    }
  }
  for (const id of DEFAULT_TOOLBAR_ORDER) {
    if (!known.has(id)) {
      order.push(id);
    }
  }
  return order;
}

export function isToolbarItemId(value: unknown): value is ToolbarItemId {
  return typeof value === 'string' && (TOOLBAR_ITEM_IDS as readonly string[]).includes(value);
}
