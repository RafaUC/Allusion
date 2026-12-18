/**
 * Presentation-generic model for the dock widget.
 *
 * The widget knows how to render and drag a tree of splits and tab groups; it
 * does not know which panels exist, what they may do, or what they contain.
 * Panel ids are opaque generic values (`P`, default `string`) supplied by the
 * consumer, exactly like `nodeData`/`treeData` in `widgets/tree.tsx`.
 */

export type DockAxis = 'horizontal' | 'vertical';

export type DockDropMode = 'split-left' | 'split-right' | 'split-top' | 'split-bottom' | 'tab';

export type DockNodeKind = 'split' | 'tab-group';

/**
 * A leaf tab group. Every leaf is one of these, including a leaf that renders
 * a single panel: when `tabs` has one entry the tab strip expands that tab to
 * fill the bar instead of showing panel chrome.
 */
export interface DockTabGroupNode<P = string> {
  kind: 'tab-group';
  id: string;
  /** Always at least one entry. */
  tabs: P[];
  /** Must be a member of `tabs`. */
  activeTabId: P;
  /** When true, the group is collapsed to its tab-bar thickness. */
  collapsed?: boolean;
  /** When true, the group is fully hidden and takes no layout space. */
  hidden?: boolean;
}

/** A split container. `sizes` are normalized ratios aligned with `children`. */
export interface DockSplitNode<P = string> {
  kind: 'split';
  id: string;
  axis: DockAxis;
  children: DockNode<P>[];
  /** Normalized ratios in the same order as `children`; sum should be ~1. */
  sizes: number[];
  /** When true, the whole split collapses to the thickness of its first bar. */
  collapsed?: boolean;
  /** When true, the whole split is fully hidden and takes no layout space. */
  hidden?: boolean;
}

export type DockNode<P = string> = DockSplitNode<P> | DockTabGroupNode<P>;

/** Identifies the node that a collapse control collapses. */
export type DockCollapseTarget = { kind: 'container'; id: string };

/** Edge a collapsible node shrinks toward when it collapses. */
export type DockCollapseDirection = 'left' | 'right' | 'up' | 'down';

/**
 * A collapsible dock node derived from the tree.
 *
 * Every split inside another split (except branches holding the base content
 * panel) is collapsible, as is every non-base leaf. `axis` is the parent split's
 * axis and `direction` is the edge the node shrinks toward.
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

export interface FloatingPanelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Drag/drop session state. Transient (not persisted). */
export interface DockDragSession<P = string> {
  panelId: P;
  source: 'dock' | 'float' | 'panel-command';
  pointerId?: number;
  /** When set, the drag moves the whole tab group instead of a single panel. */
  groupId?: string;
  /** Panels moved together when `groupId` is set (same order as the group tabs). */
  groupPanelIds?: P[];
}

/** Anchor target during a drag session. Transient (not persisted). */
export interface DockAnchorTarget<P = string> {
  containerId: string;
  mode: DockDropMode;
  /** Panel/group being targeted, when applicable. */
  targetPanelId?: P;
  /** Tab group receiving a tab/group drop, when applicable. */
  groupId?: string;
  /** Insertion slot within a tab strip (0..tab count). */
  tabIndex?: number;
}
