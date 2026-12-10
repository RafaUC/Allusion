/**
 * Stable ids for every pane the dock engine can host.
 *
 * The ids are persisted in the layout model, so they must never change without a
 * layout migration. `content` is the base panel: it keeps the gallery mounted and
 * cannot be floated, closed, hidden, tabbed or removed from the dock tree.
 *
 * `FileEditorsPanel` is only a wrapper that switches between the three real file
 * editor surfaces below; those surfaces are the registered dock panels.
 */
export const PanelIds = [
  'content',
  'locations',
  'tags',
  'saved-searches',
  'inspector',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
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
};

/**
 * DOM ids and attributes owned by the content panel that other features query
 * directly. The dock engine must keep these mounted and unique; do not rename
 * them without updating `FocusManager`, `SlideMode` and the gallery renderers.
 */
export const CONTENT_DOM_CONTRACTS = {
  main: '#main',
  contentView: '#content-view',
  gallery: '#gallery-content',
  list: '#list',
  inspector: '#inspector',
  fileItemAttribute: 'data-file-id',
} as const;

/** `FocusManager.focusGallery()` targets this element; it must never be unmounted. */
export const FOCUS_GALLERY_TARGET = '#gallery-content';

export function getPanelCapabilities(panelId: PanelId): PanelCapabilities {
  return PANEL_CAPABILITIES[panelId];
}

export function isBasePanel(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].isBase;
}

export function canPanelFloat(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canFloat;
}

export function canPanelClose(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canClose;
}

export function canPanelHide(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canHide;
}

export function canPanelTab(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canTab;
}

export function isPanelId(value: unknown): value is PanelId {
  return typeof value === 'string' && (PanelIds as readonly string[]).includes(value);
}
