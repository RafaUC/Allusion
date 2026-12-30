/**
 * Panel catalog: stable ids, capabilities and presentation metadata for every
 * pane the dock engine can host.
 *
 * The ids are persisted in the layout model, so they must never change without a
 * layout migration. `content` is the base panel: it keeps the gallery mounted and
 * cannot be floated, closed, hidden, tabbed or removed from the dock tree.
 *
 * `FileEditorsPanel` is only a wrapper that switches between the three real file
 * editor surfaces below; those surfaces are the registered dock panels.
 */
import type { IconSet } from 'widgets/icons';

export const PanelIds = [
  'content',
  'locations',
  'tags',
  'saved-searches',
  'groups',
  'inspector',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
  'tag-summary',
] as const;

export type PanelId = (typeof PanelIds)[number];

export interface PanelCapabilities {
  /** Base panels stay mounted in the main window and cannot leave the dock tree. */
  isBase: boolean;
  /** Whether the panel can be undocked into a floating panel. */
  canFloat: boolean;
  /** Whether the panel can be closed (unmounted from the dock while it stays in the registry). */
  canClose: boolean;
  /** Whether the panel can be hidden and reopened from the Panels command. */
  canHide: boolean;
  /** Whether the panel can join a tab group with other panels. */
  canTab: boolean;
}

export interface PanelMetadata {
  title: string;
  icon: keyof typeof IconSet;
}

/** The base content panel; see the `content` capability entry below. */
export const BASE_PANEL_ID: PanelId = 'content';

/**
 * `canClose` and `canHide` are intentionally different flags: closing unmounts a
 * panel from the dock tree, while hiding only removes it from view. The base
 * `content` panel allows neither, and also cannot float or be a tab host.
 */
export const PANEL_CAPABILITIES: Readonly<Record<PanelId, PanelCapabilities>> = {
  content: { isBase: true, canFloat: false, canClose: false, canHide: false, canTab: false },
  locations: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  tags: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  'saved-searches': { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  groups: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  inspector: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  'file-tags-editor': {
    isBase: false,
    canFloat: true,
    canClose: true,
    canHide: true,
    canTab: true,
  },
  'file-extra-properties-editor': {
    isBase: false,
    canFloat: true,
    canClose: true,
    canHide: true,
    canTab: true,
  },
  'file-info': { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  'tag-summary': { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
};

/** Display metadata for menus, tooltips and toolbar labels. */
// prettier-ignore
export const PANEL_METADATA: Readonly<Record<PanelId, PanelMetadata>> = {
  content:                        { title: 'Content',                      icon: 'MEDIA' },
  locations:                      { title: 'Locations',                    icon: 'FOLDER_CLOSE' },
  tags:                           { title: 'Tags',                         icon: 'TAG_TREE' },
  'saved-searches':               { title: 'Saved Searches',               icon: 'SEARCH' },
  groups:                         { title: 'Groups',                       icon: 'FILE_GROUP' },
  inspector:                      { title: 'Inspector',                    icon: 'INFO' },
  'file-tags-editor':             { title: 'File Tags Editor',             icon: 'TAG_LINE' },
  'file-extra-properties-editor': { title: 'Extra File Properties Editor', icon: 'META_INFO' },
  'file-info':                    { title: 'File Info',                    icon: 'META_INFO_2' },
  'tag-summary':                  { title: 'Tag Summary',                  icon: 'TAG_GROUP' },
};

export function isBasePanel(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].isBase;
}

export function canPanelFloat(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canFloat;
}

export function canPanelTab(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canTab;
}

export function isPanelId(value: unknown): value is PanelId {
  return typeof value === 'string' && (PanelIds as readonly string[]).includes(value);
}
