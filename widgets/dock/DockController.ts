/**
 * Dock widget controller seam.
 *
 * The widget renders and drags a tree of splits and tab groups, but it does not
 * own that tree: the consumer supplies a controller that applies the mutations
 * and a capability record that answers policy questions (base content, tab
 * eligibility, closability). Panel ids are opaque `string`s here, exactly like
 * `treeData`/`nodeData` in `widgets/tree.tsx`.
 */
import type {
  DockAnchorTarget,
  DockCollapseTarget,
  DockDragSession,
  DockDropMode,
  FloatingPanelBounds,
} from './types';

/** What the widget needs to know about the panels it hosts. */
export interface DockPanelCapabilities {
  /** Base content panel: stays mounted, cannot be dragged or tabbed. */
  isBase(panelId: string): boolean;
  /** Whether the panel may join a tab strip. */
  canTab(panelId: string): boolean;
  /** Whether the panel can be closed from its tab. */
  canClose(panelId: string): boolean;
}

/** Mutations and transient drag state the widget applies through the consumer. */
export interface DockController {
  startDragSession(session: DockDragSession): void;
  setHoveredAnchor(anchor: DockAnchorTarget | null): void;
  clearDragSession(): void;
  focusPanel(panelId: string): void;
  activateTab(groupId: string, panelId: string): void;
  closeTab(panelId: string): void;
  resizeSplit(splitId: string, sizes: number[]): void;
  setCollapsed(target: DockCollapseTarget, collapsed: boolean): void;
  movePanel(panelId: string, targetPanelId: string, mode: DockDropMode): void;
  movePanelToTabGroup(panelId: string, targetGroupId: string, index: number): void;
  mergeTabGroups(sourceGroupId: string, targetGroupId: string, index?: number): void;
  moveTabGroup(groupId: string, targetPanelId: string, mode: DockDropMode): void;
  dockPanelToLayoutEdge(panelId: string, mode: DockDropMode): void;
  dockTabGroupToLayoutEdge(groupId: string, mode: DockDropMode): void;
  undockPanel(panelId: string, bounds: FloatingPanelBounds): void;
  undockTabGroup(groupId: string, bounds: FloatingPanelBounds): void;
}
