/**
 * Versioned, JSON-safe layout model for the dock framework.
 *
 * This module is pure data/types only: no React, no MobX, no DOM. The tree is
 * normalized and operated on by pure functions in `tree.ts`/`validation.ts`.
 *
 * Sizes are normalized ratios (0..1) so layouts survive window resizes without
 * persisting pixel values.
 */
import type { PanelId } from './panelIds';
import type { ToolbarItemId, ToolbarItemVisibility } from './toolbarLayout';

export const LAYOUT_SCHEMA_VERSION = 1 as const;

export type DockAxis = 'horizontal' | 'vertical';

export type DockDropMode = 'split-left' | 'split-right' | 'split-top' | 'split-bottom' | 'tab';

export type DockNodeKind = 'split' | 'tab-group';

/**
 * A leaf tab group. Every leaf of the dock tree is one of these, including a
 * leaf that renders a single panel: when `tabs` has one entry the tab strip
 * expands that tab to fill the bar instead of showing panel chrome.
 */
export interface DockTabGroupNode {
  kind: 'tab-group';
  id: string;
  /** Always at least one entry. `content` is only valid as a sole tab. */
  tabs: PanelId[];
  /** Must be a member of `tabs`. */
  activeTabId: PanelId;
  /** When true, the group is collapsed to its tab-bar thickness. */
  collapsed?: boolean;
}

/** A split container. `sizes` are normalized ratios aligned with `children`. */
export interface DockSplitNode {
  kind: 'split';
  id: string;
  axis: DockAxis;
  children: DockNode[];
  /** Normalized ratios in the same order as `children`; sum should be ~1. */
  sizes: number[];
  /** When true, the whole split collapses to the thickness of its first bar. */
  collapsed?: boolean;
}

export type DockNode = DockSplitNode | DockTabGroupNode;

/** Identifies the node that a collapse control collapses. */
export type DockCollapseTarget = { kind: 'container'; id: string };

/** Edge a collapsible node shrinks toward when it collapses. */
export type DockCollapseDirection = 'left' | 'right' | 'up' | 'down';

/**
 * A collapsible dock node derived from the tree.
 *
 * Every split inside another split (except branches holding the base content
 * panel) is collapsible, as is every non-base leaf. `axis` is the parent split's
 * axis: collapsing shrinks the node along that axis (width for rows, height for
 * columns). `direction` is the edge the node shrinks toward, so controls can
 * point a chevron along the collapse axis.
 */
export interface DockCollapseHandle {
  /** Node key: `split:<id>` or `group:<id>`. */
  key: string;
  /** Node collapsed by this handle. */
  target: DockCollapseTarget;
  /** Nesting depth in the dock tree (root split = 0), used to stagger controls. */
  depth: number;
  /** Axis along which the node is collapsed. */
  axis: DockAxis;
  /** Edge the node collapses toward while expanded. */
  direction: DockCollapseDirection;
  /** Current collapsed state of the node. */
  collapsed: boolean;
  /** Display label for the collapsed rail. */
  label: string;
}

/** Where a panel was last placed, used to restore it when reopened. */
export interface LastPlacement {
  /** Id of the container the panel lived in (tab group id or split id). */
  containerId: string;
  /** Index within the container (tab index or split child index). */
  index: number;
  /** How the panel was placed relative to the container/anchor. */
  mode: DockDropMode | 'replace';
  /**
   * Panel that lent the space this panel occupies. Closing the panel hands its
   * share back to this panel so repeated open/close cycles do not drift.
   */
  donorPanelId?: PanelId;
  /**
   * Share of the parent split the panel's leaf occupied when it was closed.
   * Reopening takes that same share back from the donor.
   */
  share?: number;
}

/** Per-panel presence/restore state. Kept outside the tree so closed panels retain placement. */
export interface PanelState {
  open: boolean;
  lastPlacement?: LastPlacement;
}

export interface FloatingPanelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A floating panel record. `content` is never allowed here. */
export interface FloatingPanelState {
  id: string;
  panelIds: PanelId[];
  activePanelId: PanelId;
  bounds: FloatingPanelBounds;
  /** Native float window id when using the native path; absent for DOM fallback. */
  windowId?: string;
  zIndex: number;
}

export interface LayoutModel {
  version: typeof LAYOUT_SCHEMA_VERSION;
  /** Main-window dock tree. Must always contain the base `content` panel. */
  root: DockNode;
  floatingPanels: FloatingPanelState[];
  /** Presence/restore state for every registered panel. */
  panelState: Record<PanelId, PanelState>;
  /** Panel that most recently received logical focus (may be closed on restore). */
  focusedPanelId?: PanelId;
}

/** Drag/drop session state. Transient (not persisted). */
export interface DockDragSession {
  panelId: PanelId;
  source: 'dock' | 'float' | 'panel-command';
  pointerId?: number;
  /** When set, the drag moves the whole tab group instead of a single panel. */
  groupId?: string;
  /** Panels moved together when `groupId` is set (same order as the group tabs). */
  groupPanelIds?: PanelId[];
}

/** Anchor target during a drag session. Transient (not persisted). */
export interface DockAnchorTarget {
  containerId: string;
  mode: DockDropMode;
  /** Panel/group being targeted, when applicable. */
  targetPanelId?: PanelId;
  /** Tab group receiving a tab/group drop, when applicable. */
  groupId?: string;
  /** Insertion slot within a tab strip (0..tab count). */
  tabIndex?: number;
}

/** Diagnostic produced by layout normalization/validation. */
export interface LayoutIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Result of a layout-normalizing operation. */
export interface OperationResult {
  layout: LayoutModel;
  issues: LayoutIssue[];
  changed: boolean;
}

/** Persisted payload wrapper stored in localStorage. */
export interface LayoutPersistencePayload {
  version: typeof LAYOUT_SCHEMA_VERSION;
  layout: LayoutModel;
  /** Left-to-right order of the main toolbar items. */
  toolbarOrder: ToolbarItemId[];
  /** Which main toolbar items are visible (the More menu always is). */
  toolbarItemVisibility: ToolbarItemVisibility;
}

export type LayoutMigrationSource = 'v0' | 'v1' | 'unknown';

export interface LayoutMigrationResult {
  layout: LayoutModel;
  source: LayoutMigrationSource;
  /** True when the input was missing/invalid and defaults were used. */
  usedFallback: boolean;
}
