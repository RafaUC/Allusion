/**
 * Versioned, JSON-safe layout model for the app.
 *
 * Presentation-generic node and gesture types live in `widgets/dock/types`;
 * this module specializes them to `PanelId`, adds the app persistence payload,
 * and keeps the existing import path stable.
 *
 * Sizes are normalized ratios (0..1) so layouts survive window resizes without
 * persisting pixel values.
 */
import type { PanelId } from './panelIds';
import type {
  DockAnchorTarget as GenericDockAnchorTarget,
  DockAxis,
  DockCollapseDirection,
  DockCollapseHandle,
  DockCollapseTarget,
  DockDragSession as GenericDockDragSession,
  DockDropMode,
  DockNodeKind,
  DockSplitNode as GenericDockSplitNode,
  DockTabGroupNode as GenericDockTabGroupNode,
  FloatingPanelBounds,
} from '../../../widgets/dock/types';
import type { ToolbarItemId, ToolbarItemVisibility } from './toolbarLayout';

export const LAYOUT_SCHEMA_VERSION = 1 as const;

export type {
  DockAxis,
  DockCollapseDirection,
  DockCollapseHandle,
  DockCollapseTarget,
  DockDropMode,
  DockNodeKind,
  FloatingPanelBounds,
};

export type DockTabGroupNode = GenericDockTabGroupNode<PanelId>;
export type DockSplitNode = GenericDockSplitNode<PanelId>;
export type DockNode = DockSplitNode | DockTabGroupNode;
export type DockDragSession = GenericDockDragSession<PanelId>;
export type DockAnchorTarget = GenericDockAnchorTarget<PanelId>;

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

/** Diagnostic produced by layout normalization/validation. */
export interface LayoutIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Result of a layout-normalizing operation. */
export interface OperationResult {
  layout: LayoutModel;
  issues: LayoutIssue[];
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
