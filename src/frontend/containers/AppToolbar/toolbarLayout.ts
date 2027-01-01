/**
 * Toolbar item vocabulary and persisted order/visibility helpers.
 *
 * The ids are persisted in local storage, so they must not change without a
 * fallback (see `sanitizeToolbarOrder`). Panel-backed items take their label
 * from the panel catalog so the toolbar and the dock cannot drift.
 */
import { PANEL_METADATA, type PanelId } from '../AppLayout/panelIds';

/**
 * Canonical membership list used for validation. The display order is
 * `DEFAULT_TOOLBAR_ORDER` (and whatever the user persisted); the order of this
 * list is not significant.
 */
export const TOOLBAR_ITEM_IDS = [
  'panel-locations',
  'panel-tags',
  'panel-saved-searches',
  'panel-groups',
  'panel-file-tags',
  'panel-tag-summary',
  'panel-extra-properties',
  'panel-file-info',
  'panel-inspector',
  'selection',
  'history',
  'searchbar',
  'remove-files',
  'sort',
  'view',
  'content-filters',
  'more',
] as const;

export type ToolbarItemId = (typeof TOOLBAR_ITEM_IDS)[number];
export type ToolbarSeparatorId = `separator-${string}`;
export type ToolbarOrderItemId = ToolbarItemId | ToolbarSeparatorId;

/**
 * Initial arrangement: content filters and panel controls left of the
 * searchbar; selection, removal, sorting and view controls right of it.
 */
export const DEFAULT_TOOLBAR_ORDER: readonly ToolbarOrderItemId[] = [
  'separator-1',
  'content-filters',
  'separator-2',
  'panel-locations',
  'panel-tags',
  'panel-saved-searches',
  'panel-groups',
  'panel-file-tags',
  'panel-tag-summary',
  'panel-extra-properties',
  'panel-file-info',
  'separator-3',
  'selection',
  'history',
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

/** Toolbar items whose only job is toggling a dock panel's presence. */
export type PanelToggleToolbarItemId = Extract<ToolbarItemId, `panel-${string}`>;

/**
 * Panel-backed items rendered by the shared presence toggle: the toolbar button
 * is always just "show/hide this panel". Selection guards, editor modes and
 * other panel-specific behaviour belong to the panel content, not the toolbar.
 *
 * Typing this as a full record keeps every `panel-*` toolbar item mapped, so a
 * new panel cannot silently fall back to a bespoke button.
 */
export const PANEL_TOGGLE_TOOLBAR_ITEMS: Record<PanelToggleToolbarItemId, PanelId> = {
  'panel-locations': 'locations',
  'panel-tags': 'tags',
  'panel-saved-searches': 'saved-searches',
  'panel-groups': 'groups',
  'panel-inspector': 'inspector',
  'panel-file-tags': 'file-tags-editor',
  'panel-extra-properties': 'file-extra-properties-editor',
  'panel-file-info': 'file-info',
  'panel-tag-summary': 'tag-summary',
};

export function isPanelToggleToolbarItemId(id: ToolbarItemId): id is PanelToggleToolbarItemId {
  return Object.prototype.hasOwnProperty.call(PANEL_TOGGLE_TOOLBAR_ITEMS, id);
}

const NON_PANEL_TOOLBAR_ITEM_LABELS = {
  selection: 'Selection counter',
  history: 'Search history',
  searchbar: 'Search bar',
  'remove-files': 'Delete missing files',
  sort: 'Sort',
  view: 'View',
  'content-filters': 'Content filters',
  more: 'More menu',
} as const;

/** Human-readable labels used by the Appearance settings and tooltips. */
export const TOOLBAR_ITEM_LABELS: Record<ToolbarItemId, string> = {
  ...NON_PANEL_TOOLBAR_ITEM_LABELS,
  'panel-locations': PANEL_METADATA.locations.title,
  'panel-tags': PANEL_METADATA.tags.title,
  'panel-saved-searches': PANEL_METADATA['saved-searches'].title,
  'panel-groups': PANEL_METADATA.groups.title,
  'panel-file-tags': PANEL_METADATA['file-tags-editor'].title,
  'panel-extra-properties': PANEL_METADATA['file-extra-properties-editor'].title,
  'panel-file-info': PANEL_METADATA['file-info'].title,
  'panel-inspector': PANEL_METADATA.inspector.title,
  'panel-tag-summary': PANEL_METADATA['tag-summary'].title,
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
 * Keeps a stored order usable: unknown ids and duplicates are dropped, and any
 * item missing from the stored order is appended in default order.
 */
export function sanitizeToolbarOrder(value: unknown): ToolbarOrderItemId[] {
  const stored = Array.isArray(value) ? value : [];
  const seen = new Set<ToolbarOrderItemId>();
  const order: ToolbarOrderItemId[] = [];
  for (const id of stored) {
    if ((isToolbarItemId(id) || isToolbarSeparatorId(id)) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  if (order.length === 0) {
    return [...DEFAULT_TOOLBAR_ORDER];
  }
  for (const id of DEFAULT_TOOLBAR_ORDER) {
    if (isToolbarItemId(id) && !seen.has(id)) {
      order.push(id);
    }
  }
  return order;
}

export function isToolbarSeparatorId(value: unknown): value is ToolbarSeparatorId {
  return typeof value === 'string' && /^separator-[a-zA-Z0-9_-]+$/.test(value);
}

export function isToolbarItemId(value: unknown): value is ToolbarItemId {
  return typeof value === 'string' && (TOOLBAR_ITEM_IDS as readonly string[]).includes(value);
}
