/**
 * Persisted, JSON-safe layout DTOs.
 *
 * Layout has no database table, but it still crosses the persistence boundary,
 * so it follows the same DTO convention as the other features: plain JSON-safe
 * shapes declared in `src/api/`.
 *
 * Panel/toolbar ids and the generic node/bounds shapes are imported type-only
 * from their presentation modules, so the runtime dependency stays one-way.
 */
import type { PanelId } from '../frontend/containers/AppLayout/panelIds';
import type {
  ToolbarOrderItemId,
  ToolbarItemVisibility,
} from '../frontend/containers/AppToolbar/toolbarLayout';
import type { DockDropMode, DockNode, FloatingPanelBounds } from '../../widgets/dock/types';

/** Where a panel was last placed, used to restore it when reopened. */
export type LastPlacement = {
  /** Id of the container the panel lived in (tab group id, split id or float id). */
  containerId: string;
  /** Index within the container (tab index, split child index or float tab index). */
  index: number;
  /** How the panel was placed relative to the container/anchor (`float` = in a float window). */
  mode: DockDropMode | 'replace' | 'float';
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
  /** Desktop bounds of the float window when `mode === 'float'`. */
  floatBounds?: FloatingPanelBounds;
  /** Display hint of the float window when `mode === 'float'`. */
  displayId?: number;
};

/** Per-panel presence/restore state. Kept outside the tree so closed panels retain placement. */
export type PanelState = {
  open: boolean;
  lastPlacement?: LastPlacement;
};

/** A floating panel record. `content` is never allowed here. */
export type FloatingPanelState = {
  id: string;
  panelIds: PanelId[];
  activePanelId: PanelId;
  /** Desktop bounds in DIP screen coordinates; floats live on the desktop, not in the renderer viewport. */
  bounds: FloatingPanelBounds;
  /** Electron display id hint for restore; bounds are authoritative and clamped when the display set changes. */
  displayId?: number;
  /** Whether the float is collapsed vertically into its horizontal header bar. */
  collapsed?: boolean;
  /** Height restored when a collapsed float expands again. */
  expandedHeight?: number;
};

/** Persisted layout graph and per-panel presence state. */
export type LayoutDTO = {
  /** Main-window dock tree. Must always contain the base `content` panel. */
  root: DockNode<PanelId>;
  floatingPanels: FloatingPanelState[];
  /** Presence/restore state for every registered panel. */
  panelState: Record<PanelId, PanelState>;
  /** Panel that most recently received logical focus (may be closed on restore). */
  focusedPanelId?: PanelId;
};

/** Layout modes that keep their own independently persisted graph. */
export const LayoutModes = ['normal', 'slide', 'all-closed'] as const;

export type LayoutMode = (typeof LayoutModes)[number];

/** One layout snapshot per mode. */
export type LayoutSnapshots = Record<LayoutMode, LayoutDTO>;

/** Persisted payload wrapper stored in localStorage. */
export type LayoutPersistencePayload = {
  /** Layout graph per mode. */
  layoutSnapshots: LayoutSnapshots;
  /** Left-to-right order of the main toolbar items. */
  toolbarOrder: ToolbarOrderItemId[];
  /** Which main toolbar items are visible (the More menu always is). */
  toolbarItemVisibility: ToolbarItemVisibility;
};

/** Result of parsing a stored payload (or a bare layout). */
export type LayoutParseResult = {
  layout: LayoutDTO;
  /** True when the input was missing/invalid and defaults were used. */
  usedFallback: boolean;
};
