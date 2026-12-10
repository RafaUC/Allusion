/**
 * App layout types.
 *
 * Presentation-generic node and gesture types live in `widgets/dock/types`.
 * The persisted, JSON-safe DTOs are declared in `src/api/layout` (following the
 * DTO convention of the other features) and re-exported here so existing
 * imports keep working. This module specializes the generic node types to
 * `PanelId` and adds the pure-tree issue/result types.
 *
 * There is no schema version and no migration: loading validates a payload and
 * reconciles it against the default layout.
 *
 * Sizes are normalized ratios (0..1) so layouts survive window resizes without
 * persisting pixel values.
 */
import type { LayoutDTO } from '../../api/layout';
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
import type { PanelId } from './panelIds';

export type {
  FloatingPanelState,
  LastPlacement,
  LayoutDTO,
  LayoutParseResult,
  LayoutPersistencePayload,
  PanelState,
} from '../../api/layout';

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

/** Diagnostic produced by layout normalization/validation. */
export interface LayoutIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Result of a layout-normalizing operation. */
export interface OperationResult {
  layout: LayoutDTO;
  issues: LayoutIssue[];
}
