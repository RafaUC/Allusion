import { action, computed, makeObservable, observable, toJS } from 'mobx';

import {
  ClientDockNode,
  ClientDockSplit,
  ClientDockTabGroup,
  isClientDockSplit,
  isClientDockTabGroup,
} from '../entities/DockNode';
import type {
  FloatingPanelState,
  LastPlacement,
  LayoutDTO,
  LayoutMode,
  LayoutPersistencePayload,
  LayoutSnapshots,
  PanelState,
} from '../../api/layout';
import {
  clampFloatingBounds,
  collapseFloatingBounds,
  DEFAULT_FLOAT_SIZE,
  expandFloatingBounds,
  floatingBoundsEqual,
  insertPaneSizes,
  MIN_SPLIT_RATIO,
  planPaneInsertion,
  splitSpecForMode,
} from '../../../widgets/dock/geometry';
import type { FloatArea } from '../../../widgets/dock/geometry';
import {
  BASE_PANEL_ID,
  canPanelFloat,
  canPanelTab,
  isPanelId,
  PanelIds,
  type PanelId,
} from '../containers/AppLayout/panelIds';
import {
  createDefaultToolbarVisibility,
  DEFAULT_TOOLBAR_ORDER,
  sanitizeToolbarOrder,
  sanitizeToolbarVisibility,
  type ToggleableToolbarItemId,
  type ToolbarItemId,
  type ToolbarItemVisibility,
  type ToolbarOrderItemId,
} from '../containers/AppToolbar/toolbarLayout';
import type {
  DockAnchorTarget,
  DockAxis,
  DockCollapseTarget,
  DockDragSession,
  DockDropMode,
  DockNode,
} from '../containers/AppLayout/types';
import type RootStore from './RootStore';
import {
  parsePersistedLayout,
  parsePersistedLayoutSnapshots,
} from '../containers/AppLayout/layoutUtils';
import {
  createContentOnlyLayout,
  createDefaultLayout,
  createSlideDefaultLayout,
  defaultPanelState,
  getLeafNodeId,
  MAIN_SPLIT_ID,
} from '../containers/AppLayout/defaultLayout';
import { sanitizeFloatingRecords, type WorkArea } from '../layout/floating';
import { findElementInActiveDocuments } from '../windows/documentBridge';

export const LAYOUT_STORAGE_KEY = 'layout';
const LOG_SCOPE = '[LayoutStore]';

export interface LayoutStoreOptions {
  /** Preview window keeps the legacy Inspector split instead of the dock Inspector. */
  legacyInspectorHost?: boolean;
}

/**
 * Flip to `true` to trace layout mutations in the console. Off by default:
 * building the before/after summaries is a full recursive walk of the tree and
 * resize drags run continuously.
 */
const DEBUG_LAYOUT: boolean = false;

/**
 * Dev-only graph assertions. Cheap enough for development/test runs; disabled
 * in packaged builds so the hot path only pays for the mutation itself.
 */
const ASSERT_LAYOUT_INTEGRITY: boolean = process.env.NODE_ENV !== 'production';

/** Default ratio used when docking a panel/group to an outer layout edge. */
const LAYOUT_EDGE_SIZE = 0.25;

/** Insertion mode that places a leaf at `index` in a split with `axis`. */
function splitModeForPosition(axis: DockAxis, index: number, count: number): DockDropMode {
  const last = index >= count - 1;
  if (axis === 'horizontal') {
    return last ? 'split-right' : 'split-left';
  }
  return last ? 'split-bottom' : 'split-top';
}

/** Clamps a remembered pane share to a usable split ratio. */
function clampShare(share: number | undefined): number {
  return share && share > 0 && share < 1
    ? Math.min(Math.max(share, MIN_SPLIT_RATIO), 1 - MIN_SPLIT_RATIO)
    : 0.5;
}

/**
 * Reactive owner of the dock layout.
 *
 * The tree is a mutable graph of `ClientDockNode` entities: every split and tab
 * group is registered in `nodes` (keyed by id) and `_root` points at the tree
 * root. Mutation methods keep the graph consistent through entity actions and
 * private store helpers; callers never patch nodes directly.
 *
 * Persistence is store-level: the whole graph is serialized into the versioned
 * preferences payload, and loading only validates plus merges defaults (no
 * migration logic). Each layout mode (`normal`, `slide`, `all-closed`) keeps its
 * own snapshot; switching modes stores the live graph in the outgoing snapshot
 * so every mode survives a restart with the arrangement the user left it in.
 * Graph↔DTO conversion lives here as private helpers.
 *
 * Toolbar order/visibility and the toolbar actions over panels belong to this
 * store as well.
 */
export default class LayoutStore {
  private readonly rootStore: RootStore;
  private readonly legacyInspectorHost: boolean;

  /** Every live split and tab group, keyed by node id. Store-private; use `nodes` to read. */
  private readonly nodeRegistry = observable.map<string, ClientDockNode>();
  @observable private _root: ClientDockNode | null = null;
  private readonly floatingPanelList = observable<FloatingPanelState>([]);
  /** Presence/restore state per registered panel. Store-private; use `panelStates` to read. */
  private readonly panelStateRegistry = observable.map<PanelId, PanelState>();
  @observable private _focusedPanelId: PanelId = BASE_PANEL_ID;
  /** Mode whose live layout is currently installed. */
  @observable private _activeLayoutMode: LayoutMode = 'normal';
  /**
   * Static per-mode layouts. The active mode's live graph is written back on
   * mode switches and persistence, so edits survive a restart. The all-closed
   * snapshot only ever holds its own edits; entering the mode always rebuilds it
   * from scratch, so it never restores a previous arrangement.
   */
  @observable.ref private _layoutSnapshots: LayoutSnapshots = {
    normal: createContentOnlyLayout(),
    slide: createContentOnlyLayout(),
    'all-closed': createContentOnlyLayout(),
  };
  /** Boot normal layout, kept as the reset target for the normal mode. */
  private _defaultNormalLayout: LayoutDTO = createContentOnlyLayout();
  /** Mode to return to when `toggleAllPanels` leaves the all-closed mode. */
  private _modeBeforeAllClosed: LayoutMode = 'normal';

  /**
   * Transient drag snapshots. These are immutable values replaced wholesale on
   * every gesture step, so reference observability is the right semantics:
   * deep conversion would wrap a throwaway object on the drag hot path and
   * invite nested mutation that the store never performs.
   */
  @observable.ref private _activeDragSession: DockDragSession | null = null;
  @observable.ref private _hoveredAnchor: DockAnchorTarget | null = null;
  /** Left-to-right order of the main toolbar items. */
  private readonly toolbarOrderList = observable<ToolbarOrderItemId>([...DEFAULT_TOOLBAR_ORDER]);
  /** Which toolbar items are visible. The `more` menu is always visible. */
  @observable private _toolbarItemVisibility: ToolbarItemVisibility =
    createDefaultToolbarVisibility();
  /** Monotonic seed for generated split/float ids. */
  private idSeed = 1;

  constructor(rootStore: RootStore, options: LayoutStoreOptions = {}) {
    this.rootStore = rootStore;
    this.legacyInspectorHost = options.legacyInspectorHost ?? false;
    makeObservable(this);
    if (this.legacyInspectorHost) {
      const contentOnly = createContentOnlyLayout();
      this._installLayoutDTO(contentOnly);
      this._defaultNormalLayout = contentOnly;
    } else {
      this._installInitialLayout();
    }
    this._layoutSnapshots = this._defaultLayoutSnapshots();
  }

  // ---------------------------------------------------------------------------
  // Read-only state views (writes go through the actions below)
  // ---------------------------------------------------------------------------

  /** Live node graph, keyed by node id. */
  get nodes(): ReadonlyMap<string, ClientDockNode> {
    return this.nodeRegistry;
  }

  /** Presence/restore state per registered panel. */
  get panelStates(): ReadonlyMap<PanelId, PanelState> {
    return this.panelStateRegistry;
  }

  /** Floating panel records. Replaced through actions only. */
  get floatingPanels(): readonly FloatingPanelState[] {
    return this.floatingPanelList;
  }

  get focusedPanelId(): PanelId {
    return this._focusedPanelId;
  }

  get activeDragSession(): DockDragSession | null {
    return this._activeDragSession;
  }

  get hoveredAnchor(): DockAnchorTarget | null {
    return this._hoveredAnchor;
  }

  /** Left-to-right order of the main toolbar items. */
  get toolbarOrder(): readonly ToolbarOrderItemId[] {
    return this.toolbarOrderList;
  }

  /** Which toolbar items are visible. The `more` menu is always visible. */
  get toolbarItemVisibility(): Readonly<ToolbarItemVisibility> {
    return this._toolbarItemVisibility;
  }

  /** Snapshot held for each layout mode. */
  get layoutSnapshots(): Readonly<LayoutSnapshots> {
    return this._layoutSnapshots;
  }

  /** Mode whose layout is currently installed. */
  get activeLayoutMode(): LayoutMode {
    return this._activeLayoutMode;
  }

  /** True while the all-closed mode is active (all optional panels hidden). */
  get isAllClosedMode(): boolean {
    return this._activeLayoutMode === 'all-closed';
  }

  // ---------------------------------------------------------------------------
  // Derived state
  // ---------------------------------------------------------------------------

  @computed get root(): ClientDockSplit | ClientDockTabGroup {
    const root = this._root;
    if (!root) {
      throw new Error('LayoutStore root is not initialized');
    }
    if (!isClientDockSplit(root) && !isClientDockTabGroup(root)) {
      throw new Error('LayoutStore root is not a concrete dock node');
    }
    return root;
  }

  /** Serializes the graph in the persisted shape (not a reactive snapshot). */
  private _serializeLayout(): LayoutDTO {
    return {
      root: this._serializeRoot(),
      floatingPanels: toJS(this.floatingPanelList),
      panelState: Object.fromEntries(toJS(this.panelStateRegistry)) as Record<PanelId, PanelState>,
      focusedPanelId: this._focusedPanelId,
    };
  }

  // ---------------------------------------------------------------------------
  // Public mutation API (kept in sync with the former pure operations)
  // ---------------------------------------------------------------------------

  @action.bound setLayout(layout: LayoutDTO): void {
    this._installLayoutDTO(parsePersistedLayout({ layout }).layout);
  }

  @action.bound dockPanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    this._detachPanel(panelId);
    const target = this._containsPanel(this.root, targetPanelId)
      ? targetPanelId
      : this._fallbackTarget();
    this._insertPanelAtTarget(target, panelId, mode);
    if (!this._containsPanel(this.root, panelId)) {
      this._insertPanelAtTarget(this._fallbackTarget(), panelId, 'split-right');
    }
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('dockPanel', { panelId, targetPanelId, mode });
  }

  /**
   * Moves one docked panel into a float. `floatId` is supplied when the drag
   * coordinator already opened a provisional float window for it;
   * the record then adopts that window instead of opening a second one.
   */
  @action.bound undockPanel(
    panelId: PanelId,
    bounds: FloatingPanelState['bounds'],
    floatId?: string,
  ): void {
    if (panelId === BASE_PANEL_ID || !canPanelFloat(panelId)) {
      return;
    }
    this._detachPanel(panelId);
    this.floatingPanelList.push({
      id: floatId ?? this._nextNodeId('float'),
      panelIds: [panelId],
      activePanelId: panelId,
      // Screen-DIP bounds arrive from the drag coordinator, already clamped to
      // the display set; the store only normalizes integers and min sizes.
      bounds: clampFloatingBounds(bounds, []),
    });
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('undockPanel', { panelId, bounds });
  }

  @action.bound movePanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    if (panelId === targetPanelId) {
      // A panel dropped on its own split anchor cannot be duplicated. When it
      // is a tab, detach it from its group and split it against the rest.
      const owner = this._findOwningTabGroup(panelId);
      if (!owner || mode === 'tab') {
        return;
      }
      const sibling = owner.group.tabs.find((id) => id !== panelId);
      if (!sibling) {
        return;
      }
      this.dockPanel(panelId, sibling, mode);
      return;
    }
    this.dockPanel(panelId, targetPanelId, mode);
  }

  @action.bound resizeSplit(splitId: string, sizes: number[]): void {
    const split = this.nodeRegistry.get(splitId);
    if (!isClientDockSplit(split) || sizes.length !== split.children.length) {
      return;
    }
    split.setSizes(sizes);
    if (ASSERT_LAYOUT_INTEGRITY) {
      this._assertIntegrity();
    }
  }

  @action.bound setCollapsed(target: DockCollapseTarget, collapsed: boolean): void {
    const node = this.nodeRegistry.get(target.id);
    if (!node || node.collapsed === collapsed) {
      return;
    }
    node.collapsed = collapsed;
    this._applyGraph('setCollapsed', { target, collapsed });
  }

  @action.bound setHidden(target: DockCollapseTarget, hidden: boolean): void {
    const node = this.nodeRegistry.get(target.id);
    if (!node || node.hidden === hidden) {
      return;
    }
    node.hidden = hidden;
    if (
      hidden &&
      this._focusedPanelId !== BASE_PANEL_ID &&
      this._containsPanel(node, this._focusedPanelId)
    ) {
      this._focusedPanelId = BASE_PANEL_ID;
    }
    this._applyGraph('setHidden', { target, hidden });
  }

  @action.bound movePanelToTabGroup(panelId: PanelId, targetGroupId: string, index: number): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    const target = this._findTabGroupById(targetGroupId);
    if (!target) {
      return;
    }
    const owner = this._findOwningTabGroup(panelId);
    if (owner && owner.group.id === targetGroupId) {
      // Reorder inside the same group: the drop slot was measured against the
      // current tab order, so compensate when the tab is removed.
      let insertAt = Math.max(0, Math.min(index, owner.group.tabs.length));
      if (owner.index < insertAt) {
        insertAt -= 1;
      }
      this.reorderTab(targetGroupId, panelId, insertAt);
      return;
    }
    this._detachPanel(panelId);
    target.insertTab(panelId, index);
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('movePanelToTabGroup', { panelId, targetGroupId, index });
  }

  @action.bound mergeTabGroups(sourceGroupId: string, targetGroupId: string, index?: number): void {
    if (sourceGroupId === targetGroupId) {
      return;
    }
    const source = this._findTabGroupById(sourceGroupId);
    const target = this._findTabGroupById(targetGroupId);
    if (!source || !target) {
      return;
    }
    const movingTabs = source.tabs.filter((id) => id !== BASE_PANEL_ID);
    if (movingTabs.length === 0) {
      return;
    }
    const targetTabCount = target.tabs.length;
    this._removeNodeProportionally(source);
    this._unregisterSubtree(source);
    if (!this._findTabGroupById(targetGroupId)) {
      this._applyGraph('mergeTabGroups', { sourceGroupId, targetGroupId });
      return;
    }
    let insertAt =
      index === undefined ? targetTabCount : Math.max(0, Math.min(index, targetTabCount));
    for (const tabId of movingTabs) {
      target.insertTab(tabId, insertAt);
      insertAt += 1;
    }
    target.activateTab(movingTabs[0]);
    for (const tabId of movingTabs) {
      this._setPanelOpen(tabId, true);
    }
    this._focusedPanelId = movingTabs[0];
    this._applyGraph('mergeTabGroups', { sourceGroupId, targetGroupId, index });
  }

  @action.bound moveTabGroup(groupId: string, targetPanelId: PanelId, mode: DockDropMode): void {
    if (mode === 'tab') {
      return;
    }
    const group = this._findTabGroupById(groupId);
    if (
      !group ||
      group.tabs.includes(targetPanelId) ||
      !this._containsPanel(this.root, targetPanelId)
    ) {
      return;
    }
    this._removeNodeProportionally(group);
    if (!this._containsPanel(this.root, targetPanelId)) {
      this._applyGraph('moveTabGroup', { groupId, targetPanelId, mode });
      return;
    }
    if (!this._splitBesidePanel(targetPanelId, group, mode)) {
      this._applyGraph('moveTabGroup', { groupId, targetPanelId, mode });
      return;
    }
    this._focusedPanelId = group.activeTabId;
    this._applyGraph('moveTabGroup', { groupId, targetPanelId, mode });
  }

  @action.bound dockPanelToLayoutEdge(panelId: PanelId, mode: DockDropMode): void {
    if (panelId === BASE_PANEL_ID || mode === 'tab') {
      return;
    }
    this._detachPanel(panelId);
    const leaf = this._createLeaf(panelId);
    if (!this._wrapRootAtEdge(leaf, mode)) {
      this._unregisterSubtree(leaf);
      return;
    }
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('dockPanelToLayoutEdge', { panelId, mode });
  }

  @action.bound dockTabGroupToLayoutEdge(groupId: string, mode: DockDropMode): void {
    if (mode === 'tab') {
      return;
    }
    const group = this._findTabGroupById(groupId);
    if (!group) {
      return;
    }
    this._removeNodeProportionally(group);
    if (!this._wrapRootAtEdge(group, mode)) {
      this._applyGraph('dockTabGroupToLayoutEdge', { groupId, mode });
      return;
    }
    this._focusedPanelId = group.activeTabId;
    this._applyGraph('dockTabGroupToLayoutEdge', { groupId, mode });
  }

  /** Floats a whole tab group; `floatId` adopts a provisional window as above. */
  @action.bound undockTabGroup(
    groupId: string,
    bounds: FloatingPanelState['bounds'],
    floatId?: string,
  ): void {
    const group = this._findTabGroupById(groupId);
    if (!group) {
      return;
    }
    const panelIds = group.tabs.filter((id) => id !== BASE_PANEL_ID && canPanelFloat(id));
    if (panelIds.length === 0) {
      return;
    }
    this._removeNodeProportionally(group);
    this._unregisterSubtree(group);
    for (const id of panelIds) {
      this._removePanelFromFloating(id);
    }
    const activePanelId = panelIds.includes(group.activeTabId) ? group.activeTabId : panelIds[0];
    this.floatingPanelList.push({
      id: floatId ?? this._nextNodeId('float'),
      panelIds,
      activePanelId,
      bounds: clampFloatingBounds(bounds, []),
    });
    for (const id of panelIds) {
      this._setPanelOpen(id, true);
    }
    this._focusedPanelId = activePanelId;
    this._applyGraph('undockTabGroup', { groupId, bounds });
  }

  @action.bound moveFloatingPanel(floatId: string, bounds: FloatingPanelState['bounds']): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    this._replaceFloatingRecord(float, { ...float, bounds: this._clampFloatBounds(float, bounds) });
  }

  @action.bound resizeFloatingPanel(floatId: string, bounds: FloatingPanelState['bounds']): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    // A collapsed float is a fixed-height bar; only an expand restores its body.
    if (!float || float.collapsed) {
      return;
    }
    this._replaceFloatingRecord(float, { ...float, bounds: this._clampFloatBounds(float, bounds) });
  }

  /**
   * Collapses a float vertically into its horizontal header bar at the same
   * position, remembering the expanded height. Expanding restores that height.
   */
  @action.bound setFloatingPanelCollapsed(floatId: string, collapsed: boolean): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float || !!float.collapsed === collapsed) {
      return;
    }
    if (collapsed) {
      this._replaceFloatingRecord(float, {
        ...float,
        collapsed: true,
        expandedHeight: float.bounds.height,
        bounds: collapseFloatingBounds(float.bounds, []),
      });
    } else {
      const next: FloatingPanelState = {
        ...float,
        bounds: expandFloatingBounds(float.bounds, float.expandedHeight, []),
      };
      delete next.collapsed;
      delete next.expandedHeight;
      this._replaceFloatingRecord(float, next);
    }
    this._applyGraph('setFloatingPanelCollapsed', { floatId, collapsed });
  }

  @action.bound toggleFloatingPanelCollapsed(floatId: string): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    this.setFloatingPanelCollapsed(floatId, !float.collapsed);
  }

  /**
   * Moves one tab of a float into another float. The
   * source closes when its last tab moves, mirroring `closeFloatingTab`.
   */
  @action.bound transferFloatingTab(
    sourceFloatId: string,
    panelId: PanelId,
    targetFloatId: string,
    index?: number,
  ): void {
    if (sourceFloatId === targetFloatId || panelId === BASE_PANEL_ID) {
      return;
    }
    const source = this.floatingPanelList.find((record) => record.id === sourceFloatId);
    const target = this.floatingPanelList.find((record) => record.id === targetFloatId);
    if (!source || !target || !source.panelIds.includes(panelId)) {
      return;
    }
    const remaining = source.panelIds.filter((id) => id !== panelId);
    // Adding a tab to a collapsed bar reveals the panel it just received.
    const expandedTarget = this._expandedFloat(target);
    const targetTabs = expandedTarget.panelIds.filter((id) => id !== panelId);
    const insertAt = Math.max(0, Math.min(index ?? targetTabs.length, targetTabs.length));
    targetTabs.splice(insertAt, 0, panelId);
    this._replaceFloatingRecord(target, {
      ...expandedTarget,
      panelIds: targetTabs,
      activePanelId: panelId,
    });
    if (remaining.length === 0) {
      this.floatingPanelList.remove(source);
    } else {
      this._replaceFloatingRecord(source, {
        ...source,
        panelIds: remaining,
        activePanelId: source.activePanelId === panelId ? remaining[0] : source.activePanelId,
      });
    }
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('transferFloatingTab', { sourceFloatId, panelId, targetFloatId, index });
  }

  /** Merges every tab of one float into another and closes the source float. */
  @action.bound mergeFloatingPanels(
    sourceFloatId: string,
    targetFloatId: string,
    index?: number,
  ): void {
    if (sourceFloatId === targetFloatId) {
      return;
    }
    const source = this.floatingPanelList.find((record) => record.id === sourceFloatId);
    const target = this.floatingPanelList.find((record) => record.id === targetFloatId);
    if (!source || !target) {
      return;
    }
    const movingTabs = source.panelIds.filter(
      (id) => id !== BASE_PANEL_ID && !target.panelIds.includes(id),
    );
    if (movingTabs.length === 0) {
      return;
    }
    this.floatingPanelList.remove(source);
    const expandedTarget = this._expandedFloat(target);
    const targetTabs = expandedTarget.panelIds.slice();
    const insertAt = Math.max(0, Math.min(index ?? targetTabs.length, targetTabs.length));
    targetTabs.splice(insertAt, 0, ...movingTabs);
    this._replaceFloatingRecord(target, {
      ...expandedTarget,
      panelIds: targetTabs,
      activePanelId: movingTabs[0],
    });
    for (const id of movingTabs) {
      this._setPanelOpen(id, true);
    }
    this._focusedPanelId = movingTabs[0];
    this._applyGraph('mergeFloatingPanels', { sourceFloatId, targetFloatId, index });
  }

  /**
   * Adds one docked panel to a float's tabs (a tab dragged from the main
   * window onto the float window). The panel leaves its old group; an emptied
   * group is removed with the same proportional reallocation as a dock move.
   */
  @action.bound movePanelToFloat(panelId: PanelId, targetFloatId: string, index?: number): void {
    if (panelId === BASE_PANEL_ID || !canPanelFloat(panelId)) {
      return;
    }
    const target = this.floatingPanelList.find((record) => record.id === targetFloatId);
    if (!target || target.panelIds.includes(panelId)) {
      return;
    }
    this._detachPanel(panelId);
    const expandedTarget = this._expandedFloat(target);
    const tabs = expandedTarget.panelIds.slice();
    const insertAt = Math.max(0, Math.min(index ?? tabs.length, tabs.length));
    tabs.splice(insertAt, 0, panelId);
    this._replaceFloatingRecord(target, {
      ...expandedTarget,
      panelIds: tabs,
      activePanelId: panelId,
    });
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('movePanelToFloat', { panelId, targetFloatId, index });
  }

  /**
   * Turns a whole docked tab group into tabs of a float (the group was dragged
   * from the main window onto the float window). Mirrors `mergeTabGroups`: the
   * source group is removed with its share returned to a sibling.
   */
  @action.bound moveTabGroupToFloat(groupId: string, targetFloatId: string, index?: number): void {
    const group = this._findTabGroupById(groupId);
    const target = this.floatingPanelList.find((record) => record.id === targetFloatId);
    if (!group || !target || group.tabs.includes(BASE_PANEL_ID)) {
      return;
    }
    const movingTabs = group.tabs.filter(
      (id) => id !== BASE_PANEL_ID && canPanelFloat(id) && !target.panelIds.includes(id),
    );
    if (movingTabs.length === 0) {
      return;
    }
    this._removeNodeProportionally(group);
    this._unregisterSubtree(group);
    for (const id of movingTabs) {
      this._removePanelFromFloating(id);
    }
    const expandedTarget = this._expandedFloat(target);
    const tabs = expandedTarget.panelIds.slice();
    const insertAt = Math.max(0, Math.min(index ?? tabs.length, tabs.length));
    tabs.splice(insertAt, 0, ...movingTabs);
    this._replaceFloatingRecord(target, {
      ...expandedTarget,
      panelIds: tabs,
      activePanelId: movingTabs[0],
    });
    for (const id of movingTabs) {
      this._setPanelOpen(id, true);
    }
    this._focusedPanelId = movingTabs[0];
    this._applyGraph('moveTabGroupToFloat', { groupId, targetFloatId, index });
  }

  /**
   * Splits one tab out of a multi-tab float into a new float at `bounds`
   * (dropping a float tab on the desktop). A single-tab float is left alone:
   * there is nothing to split and the window already sits there.
   */
  @action.bound splitFloatingTab(
    sourceFloatId: string,
    panelId: PanelId,
    bounds: FloatingPanelState['bounds'],
  ): void {
    const source = this.floatingPanelList.find((record) => record.id === sourceFloatId);
    if (!source || !source.panelIds.includes(panelId) || source.panelIds.length < 2) {
      return;
    }
    const remaining = source.panelIds.filter((id) => id !== panelId);
    this._replaceFloatingRecord(source, {
      ...source,
      panelIds: remaining,
      activePanelId: source.activePanelId === panelId ? remaining[0] : source.activePanelId,
    });
    this.floatingPanelList.push({
      id: this._nextNodeId('float'),
      panelIds: [panelId],
      activePanelId: panelId,
      bounds: clampFloatingBounds(bounds, []),
    });
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('splitFloatingTab', { sourceFloatId, panelId, bounds });
  }

  /**
   * Raises a float in restore order (last-focused last, so it ends on top when
   * the layout is reopened) and moves logical focus to its active panel. The
   * OS owns the actual stacking of the float windows.
   */
  @action.bound focusFloatingPanel(floatId: string): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    const index = this.floatingPanelList.indexOf(float);
    if (index >= 0 && index !== this.floatingPanelList.length - 1) {
      this.floatingPanelList.splice(index, 1);
      this.floatingPanelList.push(float);
    }
    this._focusedPanelId = float.activePanelId;
  }

  @action.bound activateFloatingTab(floatId: string, panelId: PanelId): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float || !float.panelIds.includes(panelId)) {
      return;
    }
    this._replaceFloatingRecord(float, { ...float, activePanelId: panelId });
    this._focusedPanelId = panelId;
  }

  /** Closes one tab of a float; the last tab closes the float itself. */
  @action.bound closeFloatingTab(floatId: string, panelId: PanelId): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float || panelId === BASE_PANEL_ID || !float.panelIds.includes(panelId)) {
      return;
    }
    const placement = this._describeFloatPlacement(panelId);
    const panelIds = float.panelIds.filter((id) => id !== panelId);
    if (panelIds.length === 0) {
      this.floatingPanelList.remove(float);
    } else {
      this._replaceFloatingRecord(float, {
        ...float,
        panelIds,
        activePanelId: float.activePanelId === panelId ? panelIds[0] : float.activePanelId,
      });
    }
    this._setPanelState(panelId, false, placement);
    this._applyGraph('closeFloatingTab', { floatId, panelId });
  }

  /**
   * Docks a whole float back into the tree at the anchor the drag coordinator
   * resolved. The float's panels arrive as one tab group: on `tab` they join
   * the target group, otherwise a new leaf is split beside the target. Panels
   * that cannot dock at the resolved target fall back beside the base panel;
   * if nothing can dock, the float record is restored untouched.
   */
  @action.bound dockFloatingGroup(
    floatId: string,
    targetPanelId: PanelId,
    mode: DockDropMode,
  ): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    const panels = float.panelIds.filter((id) => id !== BASE_PANEL_ID && canPanelFloat(id));
    if (panels.length === 0) {
      this.floatingPanelList.remove(float);
      return;
    }
    this.floatingPanelList.remove(float);
    let docked = this._dockFloatPanelsAt(panels, targetPanelId, mode);
    if (!docked) {
      const fallbackTarget = this._fallbackTarget();
      docked = this._dockFloatPanelsAt(panels, fallbackTarget, mode);
    }
    if (!docked) {
      docked = this._dockFloatPanelsAt(panels, this._fallbackTarget(), 'split-right');
    }
    if (!docked) {
      // Keep the float rather than losing the panels.
      this.floatingPanelList.push(float);
      return;
    }
    // Presence must match the tree: a panel that could not join the group
    // (capability mismatch) is closed instead of left in a limbo state; it
    // keeps its last placement for the next open.
    for (const id of panels) {
      this._setPanelOpen(id, this._containsPanel(this.root, id));
    }
    const activePanelId = panels.includes(float.activePanelId) ? float.activePanelId : panels[0];
    this._focusedPanelId = this._containsPanel(this.root, activePanelId)
      ? activePanelId
      : this._fallbackTarget();
    this._applyGraph('dockFloatingGroup', { floatId, targetPanelId, mode });
  }

  /**
   * Drops a float record whose window closed outside the store (Alt+F4, app
   * quit, crash): the panels are marked closed and keep their last placement
   * so they reopen where they were docked before.
   */
  @action.bound removeFloatingPanel(floatId: string): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    const placements = float.panelIds.map((panelId) => this._describeFloatPlacement(panelId));
    this.floatingPanelList.remove(float);
    float.panelIds.forEach((panelId, index) => {
      this._setPanelState(panelId, false, placements[index]);
    });
    this._applyGraph('removeFloatingPanel', { floatId });
  }

  /**
   * Restores a float as docked panels when its native window cannot open
   * (denied popup, display lookup failure or platform refusal). Unlike an OS
   * close, the panels do not keep a float placement; otherwise reopening them
   * would immediately recreate the float and re-enter the failed open path.
   */
  @action.bound restoreFloatAsDocked(floatId: string): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    const panelIds = float.panelIds.filter((id) => id !== BASE_PANEL_ID && canPanelFloat(id));
    this.floatingPanelList.remove(float);
    for (const panelId of panelIds) {
      const previous = this.panelStateRegistry.get(panelId);
      const dockedPlacement =
        previous?.lastPlacement?.mode === 'float' ? undefined : previous?.lastPlacement;
      this.panelStateRegistry.set(
        panelId,
        dockedPlacement ? { open: false, lastPlacement: dockedPlacement } : { open: false },
      );
      this.openPanel(panelId);
    }
    this._applyGraph('restoreFloatAsDocked', { floatId });
  }

  /** Records the display a float window was opened on (restore hint). */
  @action.bound setFloatingPanelDisplay(floatId: string, displayId: number | undefined): void {
    const float = this.floatingPanelList.find((record) => record.id === floatId);
    if (!float) {
      return;
    }
    this._replaceFloatingRecord(float, { ...float, displayId });
  }

  /** Re-clamps every float into the current display work areas and repairs displayId. */
  @action.bound clampFloatingPanels(workAreas: readonly WorkArea[]): void {
    this.floatingPanelList.forEach((float) => {
      const sanitized = sanitizeFloatingRecords([float], workAreas)[0];
      if (
        sanitized.displayId !== float.displayId ||
        !floatingBoundsEqual(sanitized.bounds, float.bounds)
      ) {
        this._replaceFloatingRecord(float, sanitized);
      }
    });
  }

  /** Replaces one observable float record in place. */
  private _replaceFloatingRecord(current: FloatingPanelState, next: FloatingPanelState): void {
    const index = this.floatingPanelList.indexOf(current);
    if (index >= 0) {
      this.floatingPanelList[index] = next;
    }
  }

  /** Clamps float bounds, allowing the shorter horizontal-bar height when collapsed. */
  private _clampFloatBounds(
    float: Pick<FloatingPanelState, 'collapsed'>,
    bounds: FloatingPanelState['bounds'],
    workAreas: readonly FloatArea[] = [],
  ): FloatingPanelState['bounds'] {
    return float.collapsed
      ? collapseFloatingBounds(bounds, workAreas)
      : clampFloatingBounds(bounds, workAreas);
  }

  /** Restores the expanded body of a collapsed float record (used on tab drops). */
  private _expandedFloat(float: FloatingPanelState): FloatingPanelState {
    if (!float.collapsed) {
      return float;
    }
    const next: FloatingPanelState = {
      ...float,
      bounds: expandFloatingBounds(float.bounds, float.expandedHeight, []),
    };
    delete next.collapsed;
    delete next.expandedHeight;
    return next;
  }

  /**
   * Inserts the float's panels at one target. A `tab` mode joins the target's
   * group; any split mode creates one leaf holding the whole float and splits
   * it beside the target, mirroring how the group floated out in the first
   * place.
   */
  private _dockFloatPanelsAt(
    panels: readonly PanelId[],
    targetPanelId: PanelId,
    mode: DockDropMode,
  ): boolean {
    if (mode === 'tab') {
      let placedAll = true;
      for (const [index, panelId] of panels.entries()) {
        if (!this._insertPanelTab(targetPanelId, panelId)) {
          placedAll = index > 0;
          break;
        }
      }
      return placedAll;
    }
    if (panels.length === 0) {
      return false;
    }
    const first = panels[0];
    const leaf = this._createLeaf(first);
    if (!this._splitBesidePanel(targetPanelId, leaf, mode)) {
      this._unregisterSubtree(leaf);
      return false;
    }
    for (const panelId of panels.slice(1)) {
      this._insertPanelTab(first, panelId);
    }
    return true;
  }

  @action.bound activateTab(groupId: string, panelId: PanelId): void {
    this._findTabGroupById(groupId)?.activateTab(panelId);
    this._focusedPanelId = panelId;
  }

  @action.bound reorderTab(groupId: string, panelId: PanelId, targetIndex: number): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    const group = this._findTabGroupById(groupId);
    if (!group || !group.moveTab(panelId, targetIndex)) {
      return;
    }
    this._applyGraph('reorderTab', { groupId, panelId, targetIndex });
  }

  @action.bound closeTab(panelId: PanelId): void {
    this.closePanel(panelId);
  }

  @action.bound focusPanel(panelId: PanelId): void {
    if (!isPanelId(panelId)) {
      return;
    }
    this._focusedPanelId = panelId;
  }

  @action.bound resetLayout(): void {
    this._layoutSnapshots = this._defaultLayoutSnapshots();
    this._modeBeforeAllClosed = 'normal';
    this._installLayoutDTO(this._layoutSnapshots[this._activeLayoutMode]);
    this._activeDragSession = null;
    this._hoveredAnchor = null;
  }

  // ---------------------------------------------------------------------------
  // Layout modes
  // ---------------------------------------------------------------------------

  /**
   * Switches modes: the live graph is stored in the outgoing mode's own
   * snapshot, then the target snapshot is installed. Entering all-closed always
   * rebuilds its snapshot as an empty layout, so a previous visit never leaks
   * panels back in.
   */
  @action.bound setLayoutMode(mode: LayoutMode): void {
    if (mode === this._activeLayoutMode) {
      return;
    }
    this._captureActiveLayoutSnapshot();
    if (mode === 'all-closed') {
      this._modeBeforeAllClosed = this._activeLayoutMode;
      this._layoutSnapshots = {
        ...this._layoutSnapshots,
        'all-closed': createContentOnlyLayout(),
      };
    }
    this._installLayoutDTO(this._layoutSnapshots[mode]);
    this._activeLayoutMode = mode;
    this._activeDragSession = null;
    this._hoveredAnchor = null;
  }

  /** Stores the live layout in a mode snapshot, by default the active mode. */
  @action.bound saveLayoutSnapshot(mode: LayoutMode = this._activeLayoutMode): void {
    this._layoutSnapshots = { ...this._layoutSnapshots, [mode]: this._serializeLayout() };
  }

  /** Restores a mode snapshot to its boot default; installs it when active. */
  @action.bound resetLayoutSnapshot(mode: LayoutMode): void {
    const snapshot = this._defaultSnapshot(mode);
    this._layoutSnapshots = { ...this._layoutSnapshots, [mode]: snapshot };
    if (this._activeLayoutMode === mode) {
      this._installLayoutDTO(snapshot);
    }
  }

  private _defaultSnapshot(mode: LayoutMode): LayoutDTO {
    if (this.legacyInspectorHost) {
      return createContentOnlyLayout();
    }
    if (mode === 'normal') {
      return this._defaultNormalLayout;
    }
    if (mode === 'slide') {
      return createSlideDefaultLayout();
    }
    return createContentOnlyLayout();
  }

  /** Boot snapshots: the per-mode defaults, with all-closed always empty. */
  private _defaultLayoutSnapshots(): LayoutSnapshots {
    return {
      normal: this._defaultSnapshot('normal'),
      slide: this._defaultSnapshot('slide'),
      'all-closed': this._defaultSnapshot('all-closed'),
    };
  }

  /** Writes the live layout into the active mode's own snapshot. */
  private _captureActiveLayoutSnapshot(): void {
    this._layoutSnapshots = {
      ...this._layoutSnapshots,
      [this._activeLayoutMode]: this._serializeLayout(),
    };
  }

  // ---------------------------------------------------------------------------
  // Toolbar
  // ---------------------------------------------------------------------------

  @action.bound resetToolbarOrder(): void {
    this.toolbarOrderList.replace([...DEFAULT_TOOLBAR_ORDER]);
  }

  @action.bound setToolbarOrder(order: ToolbarOrderItemId[]): void {
    this.toolbarOrderList.replace(sanitizeToolbarOrder(order));
  }

  @action.bound setToolbarItemVisible(id: ToggleableToolbarItemId, visible: boolean): void {
    this._toolbarItemVisibility = { ...this._toolbarItemVisibility, [id]: visible };
  }

  @action.bound toggleToolbarItemVisibility(id: ToggleableToolbarItemId): void {
    this.setToolbarItemVisible(id, !this._toolbarItemVisibility[id]);
  }

  @action.bound resetToolbarVisibility(): void {
    this._toolbarItemVisibility = createDefaultToolbarVisibility();
  }

  isToolbarItemVisible(id: ToolbarItemId): boolean {
    return id === 'more' || this._toolbarItemVisibility[id] !== false;
  }

  // ---------------------------------------------------------------------------
  // Panel presence
  // ---------------------------------------------------------------------------

  @action.bound openPanel(panelId: PanelId): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    const state = this.panelStateRegistry.get(panelId) ?? { open: false };
    if (state.open && this._isPanelPlaced(panelId)) {
      this._expandPanelAncestors(panelId);
      return;
    }

    // A panel that was closed while floating reappears in its float window
    // (joining it again if the float is still open, or recreating it at the
    // saved bounds) instead of restoring its older docked placement.
    if (state.lastPlacement?.mode === 'float') {
      this._openPanelAsFloat(panelId, state.lastPlacement);
      return;
    }

    let donorPanelId: PanelId | undefined;
    const restored = this._restorePanelPlacement(panelId, state.lastPlacement);
    if (restored?.restored && this._containsPanel(this.root, panelId)) {
      donorPanelId = restored.donorPanelId;
    } else {
      const targetPanelId = this._fallbackTarget();
      if (!this._insertPanelTab(targetPanelId, panelId)) {
        // The fallback target is usually the base content panel, which cannot
        // host tabs: split beside it and remember it as the space donor.
        const leaf = this._createLeaf(panelId);
        if (this._splitBesidePanel(targetPanelId, leaf, 'split-right')) {
          donorPanelId = targetPanelId;
        } else {
          this._unregisterSubtree(leaf);
        }
      }
    }

    const placement = this._describePlacement(panelId, donorPanelId) ?? state.lastPlacement;
    this._setPanelState(panelId, true, placement);
    this._focusedPanelId = panelId;
    this._applyGraph('openPanel', { panelId });
    this._expandPanelAncestors(panelId);
  }

  @action.bound closePanel(panelId: PanelId): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    const state = this.panelStateRegistry.get(panelId) ?? { open: false };
    if (!state.open && !this._containsPanel(this.root, panelId) && !this._isFloating(panelId)) {
      return;
    }
    // A floating panel records its float and bounds as its last placement, so
    // reopening it through shortcuts/toolbar restores it as a float.
    const floatPlacement = this._describeFloatPlacement(panelId);
    if (floatPlacement) {
      this._detachPanel(panelId);
      this._setPanelState(panelId, false, floatPlacement);
      if (this._focusedPanelId === panelId) {
        this._focusedPanelId = BASE_PANEL_ID;
      }
      this._applyGraph('closePanel', { panelId });
      return;
    }
    // Describe the placement before detaching: the parent split, index and
    // share are needed to put the panel back and to return its space to the
    // donor. Only reuse the remembered donor while it still lives beside the
    // panel; otherwise fall back to the current neighboring sibling.
    const storedDonor = this._validSiblingDonor(panelId, state.lastPlacement?.donorPanelId);
    const placement = this._describePlacement(panelId, storedDonor);
    const donorPanelId =
      storedDonor ?? (placement ? this._siblingDonorForPlacement(placement) : undefined);
    const nextPlacement = placement ? { ...placement, donorPanelId } : state.lastPlacement;
    this._detachPanel(panelId, donorPanelId);
    this._setPanelState(panelId, false, nextPlacement);
    if (this._focusedPanelId === panelId) {
      this._focusedPanelId = BASE_PANEL_ID;
    }
    this._applyGraph('closePanel', { panelId });
  }

  @action.bound togglePanel(panelId: PanelId): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    if (this.isPanelVisible(panelId)) {
      this.closePanel(panelId);
      return;
    }
    if (this.isPanelOpen(panelId)) {
      // Open but hidden inside a collapsed section: reveal it instead of closing.
      this._expandPanelAncestors(panelId);
      this._focusedPanelId = panelId;
      return;
    }
    this.openPanel(panelId);
    // Opening the tag editor means the user wants to type a tag right away;
    // keep that behaviour on this shared presence path so the toolbar does not
    // need a dedicated button.
    if (panelId === 'file-tags-editor') {
      this.rootStore.uiStore.setFocusTagEditor(true);
    }
  }

  @action.bound setPanelOpen(panelId: PanelId, open: boolean): void {
    if (panelId === BASE_PANEL_ID) {
      return;
    }
    if (open) {
      if (!this.isPanelVisible(panelId)) {
        this.openPanel(panelId);
      }
      return;
    }
    if (this.isPanelOpen(panelId)) {
      this.closePanel(panelId);
    }
  }

  @action.bound setPanelsOpen(panelIds: PanelId[], open: boolean): void {
    for (const panelId of panelIds) {
      this.setPanelOpen(panelId, open);
    }
  }

  /**
   * Collapse-aware Inspector toggle used by the toolbar button and shortcut.
   * Plain close actions (`closeTab`, `closeInspector`, `closePanel`) stay unchanged.
   */
  @action.bound toggleInspectorVisibility(): void {
    if (this.legacyInspectorHost) {
      this.togglePanel('inspector');
      return;
    }
    if (!this.isPanelOpen('inspector')) {
      this.openPanel('inspector');
      return;
    }
    if (this._isFloating('inspector')) {
      this.closePanel('inspector');
      return;
    }
    const split = this._inspectorCollapseTarget();
    if (split) {
      const target = { kind: 'container' as const, id: split.id };
      if (split.hidden) {
        if (split.collapsed) {
          this.setCollapsed(target, false);
        }
        this.setHidden(target, false);
      } else if (split.collapsed) {
        this.setCollapsed(target, false);
      } else {
        this.setHidden(target, true);
      }
      return;
    }
    this.closePanel('inspector');
  }

  @action.bound toggleInspector(): void {
    this.toggleInspectorVisibility();
  }

  /** Parent split of the Inspector's tab group, when it can be collapsed visibly. */
  private _inspectorCollapseTarget(): ClientDockSplit | undefined {
    const owner = this._findOwningTabGroup('inspector');
    const split = owner?.group.parent;
    if (!split || split === this._root || this._containsPanel(split, BASE_PANEL_ID)) {
      return undefined;
    }
    return split;
  }

  /**
   * Whether a panel is open and not hidden by a collapsed group or split.
   * Toolbar buttons use this so a collapsed section reads as unchecked.
   */
  isPanelVisible(panelId: PanelId): boolean {
    if (!this.isPanelOpen(panelId)) {
      return false;
    }
    if (this._isFloating(panelId)) {
      return true;
    }
    const owner = this._findOwningTabGroup(panelId);
    if (!owner) {
      return true;
    }
    if (owner.group.collapsed || owner.group.hidden) {
      return false;
    }
    let split = owner.group.parent;
    while (split) {
      if (split.collapsed || split.hidden) {
        return false;
      }
      split = split.parent;
    }
    return true;
  }

  /** Expands every collapsed or hidden dock container hiding a docked panel. */
  private _expandPanelAncestors(panelId: PanelId): void {
    const owner = this._findOwningTabGroup(panelId);
    if (!owner) {
      return;
    }
    if (owner.group.collapsed || owner.group.hidden) {
      owner.group.activateTab(panelId);
    }
    const nodes: ClientDockNode[] = [];
    let current: ClientDockNode | undefined = owner.group;
    while (current) {
      nodes.push(current);
      current = current.parent;
    }
    for (const node of nodes.reverse()) {
      const target = { kind: 'container' as const, id: node.id };
      if (node.hidden) {
        this.setHidden(target, false);
      }
      if (node.collapsed) {
        this.setCollapsed(target, false);
      }
    }
  }

  @action.bound openInspector(): void {
    this.openPanel('inspector');
  }

  @action.bound closeInspector(): void {
    this.closePanel('inspector');
  }

  /**
   * Shortcut behaviour: focus the editor input when it does not have focus,
   * and only close the editor when the input itself already has focus.
   * `focusedPanelId` is not used here because the dock engine marks the panel as
   * focused when it opens, even if the input has since lost DOM focus.
   */
  @action.bound focusOrCloseFileTagsEditor(): void {
    // The tag editor may be docked in the main window or hosted by a float.
    const input =
      findElementInActiveDocuments<HTMLElement>('#tag-editor')?.querySelector('input') ?? null;
    const ownerDocument = input?.ownerDocument;
    const isInputFocused =
      input !== null &&
      ownerDocument !== undefined &&
      ownerDocument.activeElement === input &&
      (typeof ownerDocument.hasFocus !== 'function' || ownerDocument.hasFocus());
    if (this.isPanelOpen('file-tags-editor') && isInputFocused) {
      this.closeFileTagsEditor();
    } else {
      this.openFileTagsEditor();
    }
  }

  @action.bound openFileTagsEditor(): void {
    this.openPanel('file-tags-editor');
    this.rootStore.uiStore.setFocusTagEditor(true);
  }

  @action.bound closeFileTagsEditor(): void {
    this.closePanel('file-tags-editor');
  }

  @action.bound toggleFileExtraPropertiesEditor(): void {
    this.togglePanel('file-extra-properties-editor');
  }

  @action.bound openFileExtraPropertiesEditor(): void {
    if (this.rootStore.uiStore.fileSelection.size > 0) {
      this.openPanel('file-extra-properties-editor');
    }
  }

  @action.bound closeFileExtraPropertiesEditor(): void {
    this.closePanel('file-extra-properties-editor');
  }

  @action.bound toggleFileExifEditor(): void {
    this.togglePanel('file-info');
  }

  @action.bound openFileExifEditor(): void {
    if (this.rootStore.uiStore.fileSelection.size > 0) {
      this.openPanel('file-info');
    }
  }

  @action.bound closeFileExifEditor(): void {
    this.closePanel('file-info');
  }

  @action.bound openAllPanels(): void {
    for (const panelId of PanelIds) {
      if (!this.isPanelOpen(panelId)) {
        this.openPanel(panelId);
      }
    }
  }

  /**
   * Switches between the last visible mode and all-closed. Entering all-closed
   * always installs a fresh empty layout; leaving restores the mode that was
   * active before.
   */
  @action.bound toggleAllPanels(): void {
    const target: LayoutMode = this.isAllClosedMode ? this._modeBeforeAllClosed : 'all-closed';
    this.setLayoutMode(target);
  }

  @action.bound resetPanelVisibility(): void {
    this.resetLayout();
  }

  isPanelOpen(panelId: PanelId): boolean {
    const state = this.panelStateRegistry.get(panelId);
    return state ? state.open : this._isPanelPlaced(panelId);
  }

  getOpenPanelIds(): PanelId[] {
    return PanelIds.filter((id) => this.isPanelOpen(id));
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  clearPersistentPreferences(): void {
    localStorage.removeItem(LAYOUT_STORAGE_KEY);
  }

  @action.bound recoverPersistentPreferences(): void {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw) {
      try {
        const prefs = JSON.parse(raw) as Partial<LayoutPersistencePayload> | null;
        const defaults = this._defaultLayoutSnapshots();
        const snapshots = parsePersistedLayoutSnapshots(prefs);
        this._layoutSnapshots = {
          normal: snapshots.normal ?? defaults.normal,
          slide: snapshots.slide ?? defaults.slide,
          'all-closed': snapshots['all-closed'] ?? defaults['all-closed'],
        };
        // The visible layout always starts in normal mode; UiStore re-activates
        // slide mode (and its snapshot) after the remembered files are loaded.
        this._activeLayoutMode = 'normal';
        this._modeBeforeAllClosed = 'normal';
        this._installLayoutDTO(this._layoutSnapshots.normal);
        this.setToolbarOrder(sanitizeToolbarOrder(prefs?.toolbarOrder));
        this._toolbarItemVisibility = sanitizeToolbarVisibility(prefs?.toolbarItemVisibility);
        return;
      } catch (e) {
        console.error('Cannot parse layout preferences, falling back to defaults', e);
      }
    }
    // No saved layout (or an unreadable one): start from the default arrangement.
    // Legacy UiStore layout fields are intentionally not migrated.
    this.resetLayout();
    this.resetToolbarOrder();
    this.resetToolbarVisibility();
  }

  getPersistentPreferences(): LayoutPersistencePayload {
    // The active mode's snapshot always mirrors the live graph, including
    // all-closed: edits made there only ever overwrite its own snapshot and
    // never leak into the normal or slide layouts.
    const snapshots: LayoutSnapshots = {
      ...this._layoutSnapshots,
      [this._activeLayoutMode]: this._serializeLayout(),
    };
    return {
      layoutSnapshots: snapshots,
      toolbarOrder: this.toolbarOrderList.slice(),
      toolbarItemVisibility: { ...this._toolbarItemVisibility },
    };
  }

  // ---------------------------------------------------------------------------
  // Drag session
  // ---------------------------------------------------------------------------

  @action.bound startDragSession(session: DockDragSession): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} drag:start`, { session, layout: this._serializeLayout() });
    }
    this._activeDragSession = session;
  }

  @action.bound setHoveredAnchor(anchor: DockAnchorTarget | null): void {
    this._hoveredAnchor = anchor;
  }

  @action.bound clearDragSession(): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} drag:clear`, { layout: this._serializeLayout() });
    }
    this._activeDragSession = null;
    this._hoveredAnchor = null;
  }

  // ---------------------------------------------------------------------------
  // Graph ↔ DTO conversion (store-private; no standalone codec module)
  // ---------------------------------------------------------------------------

  /** Serializes the live root, or a lone content leaf when the graph is empty. */
  private _serializeRoot(): DockNode {
    const root = this._root;
    if (root) {
      return root.serialize();
    }
    return {
      kind: 'tab-group',
      id: `leaf-${BASE_PANEL_ID}`,
      tabs: [BASE_PANEL_ID],
      activeTabId: BASE_PANEL_ID,
    };
  }

  /**
   * Installs the production default: left panels and content open, with the
   * right-side panel family grouped in one collapsed split. The resulting graph
   * is kept as the normal reset target.
   *
   * Runs as an action: this is the one place that serializes the graph without a
   * reactive context (nothing observes it yet), and the reads are a one-off
   * snapshot rather than a subscription.
   */
  @action
  private _installInitialLayout(): void {
    this._installLayoutDTO(createDefaultLayout());
    this._defaultNormalLayout = this._serializeLayout();
  }

  @action
  private _installLayoutDTO(dto: LayoutDTO): void {
    for (const node of this.nodeRegistry.values()) {
      node.dispose();
    }
    this.nodeRegistry.clear();
    this.panelStateRegistry.clear();
    for (const id of PanelIds) {
      // Persisted/partial payloads may omit entries; the validator normally
      // fills them, but installation stays defensive here.
      const state = (dto.panelState as Partial<Record<PanelId, PanelState>>)[id];
      this.panelStateRegistry.set(
        id,
        state
          ? {
              open: state.open,
              ...(state.lastPlacement
                ? {
                    lastPlacement: {
                      ...state.lastPlacement,
                      ...(state.lastPlacement.floatBounds
                        ? { floatBounds: { ...state.lastPlacement.floatBounds } }
                        : {}),
                    },
                  }
                : {}),
            }
          : defaultPanelState(id),
      );
    }
    this.floatingPanelList.replace(
      dto.floatingPanels.map((float) => ({
        ...float,
        panelIds: float.panelIds.slice(),
        // Normalize persisted bounds (integers, minimum size) without any
        // display knowledge; work-area clamping happens when the window
        // manager opens each float. A collapsed float keeps its bar height.
        bounds: float.collapsed
          ? collapseFloatingBounds(float.bounds, [])
          : clampFloatingBounds(float.bounds, []),
      })),
    );
    this._focusedPanelId =
      dto.focusedPanelId && isPanelId(dto.focusedPanelId) ? dto.focusedPanelId : BASE_PANEL_ID;
    this._root = this._buildNode(dto.root);
    this._root.attachTo(undefined);
    this._applyGraph('installLayout');
  }

  private _buildNode(dto: DockNode): ClientDockNode {
    if (dto.kind === 'tab-group') {
      const group = new ClientDockTabGroup(
        dto.id,
        dto.tabs.slice(),
        dto.activeTabId,
        !!dto.collapsed,
        !!dto.hidden,
      );
      this.nodeRegistry.set(group.id, group);
      return group;
    }
    const split = new ClientDockSplit(dto.id, dto.axis, !!dto.collapsed, !!dto.hidden);
    this.nodeRegistry.set(split.id, split);
    split.setChildren(
      dto.children.map((child) => this._buildNode(child)),
      dto.sizes.slice(),
    );
    return split;
  }

  // ---------------------------------------------------------------------------
  // Graph queries
  // ---------------------------------------------------------------------------

  private *_walkNodes(node: ClientDockNode): Generator<ClientDockNode> {
    yield node;
    if (isClientDockSplit(node)) {
      for (const child of node.children) {
        yield* this._walkNodes(child);
      }
    }
  }

  private _containsPanel(node: ClientDockNode, panelId: PanelId): boolean {
    if (isClientDockTabGroup(node)) {
      return node.tabs.includes(panelId);
    }
    if (isClientDockSplit(node)) {
      return node.children.some((child) => this._containsPanel(child, panelId));
    }
    return false;
  }

  private _collectPanelIds(node: ClientDockNode, out: PanelId[] = []): PanelId[] {
    for (const walked of this._walkNodes(node)) {
      if (isClientDockTabGroup(walked)) {
        out.push(...walked.tabs);
      }
    }
    return out;
  }

  private _findTabGroupById(id: string): ClientDockTabGroup | undefined {
    const node = this.nodeRegistry.get(id);
    return isClientDockTabGroup(node) ? node : undefined;
  }

  /**
   * Tab group that currently holds `panelId`.
   *
   * `panelState.lastPlacement.containerId` is only refreshed on open/close, so it
   * can lag behind for a panel that was dragged while open. It is therefore used
   * as a validated fast path: only when the recorded container still exists and
   * still contains the panel. Otherwise the tree is walked.
   */
  private _findOwningTabGroup(
    panelId: PanelId,
  ): { group: ClientDockTabGroup; index: number } | undefined {
    const containerId = this.panelStateRegistry.get(panelId)?.lastPlacement?.containerId;
    const hinted = containerId ? this._findTabGroupById(containerId) : undefined;
    const hintedIndex = hinted?.tabs.indexOf(panelId) ?? -1;
    if (hinted && hintedIndex >= 0) {
      return { group: hinted, index: hintedIndex };
    }
    for (const node of this._walkNodes(this.root)) {
      if (isClientDockTabGroup(node)) {
        const index = node.tabs.indexOf(panelId);
        if (index >= 0) {
          return { group: node, index };
        }
      }
    }
    return undefined;
  }

  private _isPanelPlaced(panelId: PanelId): boolean {
    return (
      this._containsPanel(this.root, panelId) ||
      this.floatingPanelList.some((float) => float.panelIds.includes(panelId))
    );
  }

  private _isFloating(panelId: PanelId): boolean {
    return this.floatingPanelList.some((float) => float.panelIds.includes(panelId));
  }

  private _fallbackTarget(): PanelId {
    if (this._containsPanel(this.root, BASE_PANEL_ID)) {
      return BASE_PANEL_ID;
    }
    const ids = this._collectPanelIds(this.root);
    return ids[0] ?? BASE_PANEL_ID;
  }

  /** True when an id is already claimed by a tree node or a floating record. */
  private _isIdInUse(id: string): boolean {
    return this.nodeRegistry.has(id) || this.floatingPanelList.some((record) => record.id === id);
  }

  private _nextNodeId(prefix: string): string {
    let id: string;
    do {
      id = `${prefix}-${this.nextIdSeed()}`;
    } while (this._isIdInUse(id));
    return id;
  }

  private nextIdSeed(): number {
    this.idSeed += 1;
    return this.idSeed;
  }

  // ---------------------------------------------------------------------------
  // Graph mutations
  // ---------------------------------------------------------------------------

  private _createLeaf(panelId: PanelId, collapsed = false): ClientDockTabGroup {
    // The deterministic id is also the reuse key: a leaf for this panel may
    // already exist (default layout or a previous open), and callers expect the
    // registered instance back instead of a duplicate.
    const id = getLeafNodeId(panelId);
    const existing = this.nodeRegistry.get(id);
    if (isClientDockTabGroup(existing)) {
      return existing;
    }
    const leaf = new ClientDockTabGroup(id, [panelId], panelId, collapsed);
    this.nodeRegistry.set(leaf.id, leaf);
    return leaf;
  }

  private _insertPanelAtTarget(
    targetPanelId: PanelId,
    panelId: PanelId,
    mode: DockDropMode,
  ): boolean {
    if (mode === 'tab') {
      return this._insertPanelTab(targetPanelId, panelId);
    }
    const leaf = this._createLeaf(panelId);
    if (this._splitBesidePanel(targetPanelId, leaf, mode)) {
      return true;
    }
    this._unregisterSubtree(leaf);
    return false;
  }

  private _insertPanelTab(targetPanelId: PanelId, panelId: PanelId): boolean {
    const owner = this._findOwningTabGroup(targetPanelId);
    if (!owner) {
      return false;
    }
    const group = owner.group;
    if (group.tabs.includes(BASE_PANEL_ID) || panelId === BASE_PANEL_ID || !canPanelTab(panelId)) {
      return false;
    }
    group.insertTab(panelId, group.tabs.indexOf(targetPanelId) + 1);
    return true;
  }

  /**
   * Replaces the leaf holding `anchorPanelId` with a new split around it.
   * `inserted` must already be registered in the node map.
   */
  private _splitBesidePanel(
    anchorPanelId: PanelId,
    inserted: ClientDockNode,
    mode: DockDropMode,
    share = 0.5,
  ): boolean {
    const spec = splitSpecForMode(mode);
    const anchor = this._findOwningTabGroup(anchorPanelId);
    if (!spec || !anchor) {
      return false;
    }
    const oldParent = anchor.group.parent;
    const oldIndex = oldParent?.indexOf(anchor.group) ?? -1;
    if (oldParent && oldIndex < 0) {
      return false;
    }
    if (!oldParent && this._root !== anchor.group) {
      return false;
    }

    const parentSizes = oldParent ? oldParent.sizes.slice() : [1];
    const plan = planPaneInsertion(parentSizes, oldParent ? oldIndex : 0, clampShare(share));
    if (!plan) {
      return false;
    }

    const pairChildren = spec.before ? [inserted, anchor.group] : [anchor.group, inserted];

    // Same-axis insertion lands directly in the parent split. Keeping the
    // parent id preserves the root wrapper and closed-panel placement homes
    // that normalization would otherwise flatten into a new split.
    if (oldParent && oldParent.axis === spec.axis) {
      const children: ClientDockNode[] = [
        ...oldParent.children.slice(0, oldIndex),
        ...pairChildren,
        ...oldParent.children.slice(oldIndex + 1),
      ];
      const sizes = plan.parentSizes.slice();
      const pairSizes = spec.before
        ? [plan.insertedSize, plan.anchorSize]
        : [plan.anchorSize, plan.insertedSize];
      sizes.splice(oldIndex, 1, ...pairSizes);
      oldParent.setChildren(children, sizes);
      return true;
    }

    const split = new ClientDockSplit(this._nextNodeId('split'), spec.axis);
    this.nodeRegistry.set(split.id, split);
    if (oldParent) {
      oldParent.replaceChild(oldIndex, split);
    } else {
      this._root = split;
      split.attachTo(undefined);
    }
    const pairRatios = spec.before
      ? [plan.insertedRatio, plan.anchorRatio]
      : [plan.anchorRatio, plan.insertedRatio];
    split.setChildren(pairChildren, pairRatios);
    if (oldParent) {
      oldParent.setSizes(plan.parentSizes);
    }
    return true;
  }

  /** Wraps the whole layout root in an extra split with `inserted` on one side. */
  private _wrapRootAtEdge(inserted: ClientDockNode, mode: DockDropMode): boolean {
    const spec = splitSpecForMode(mode);
    const oldRoot = this._root;
    if (!spec) {
      return false;
    }
    const split = new ClientDockSplit(this._nextNodeId('split'), spec.axis);
    this.nodeRegistry.set(split.id, split);
    if (oldRoot) {
      split.setChildren(
        spec.before ? [inserted, oldRoot] : [oldRoot, inserted],
        spec.before
          ? [LAYOUT_EDGE_SIZE, 1 - LAYOUT_EDGE_SIZE]
          : [1 - LAYOUT_EDGE_SIZE, LAYOUT_EDGE_SIZE],
      );
    } else {
      split.setChildren([inserted], [1]);
    }
    this._root = split;
    split.attachTo(undefined);
    return true;
  }

  /**
   * Removes a node from its parent while keeping it registered (used when the
   * node is re-inserted elsewhere). Remaining siblings keep their relative
   * shares, matching the former proportional normalization.
   */
  private _removeNodeProportionally(node: ClientDockNode): void {
    const parent = node.parent;
    if (!parent) {
      if (this._root === node) {
        this._root = null;
      }
      return;
    }
    const index = parent.indexOf(node);
    parent.setChildren(
      parent.children.filter((_, i) => i !== index),
      parent.sizes.filter((_, i) => i !== index),
    );
  }

  /**
   * Detaches `panelId` from the tree and from any floating record. When its
   * leaf disappears, the freed share goes to the donor panel (or the previous
   * sibling) instead of being spread across every sibling.
   */
  private _detachPanel(panelId: PanelId, donorPanelId?: PanelId): void {
    this._removePanelFromFloating(panelId);
    const owner = this._findOwningTabGroup(panelId);
    if (!owner) {
      return;
    }
    const group = owner.group;
    if (group.tabs.length > 1) {
      group.removeTab(panelId);
      return;
    }
    const parent = group.parent;
    if (!parent) {
      if (this._root === group) {
        this._root = null;
        this._unregisterSubtree(group);
      }
      return;
    }
    const index = parent.indexOf(group);
    const donorIndex = donorPanelId
      ? parent.children.findIndex(
          (child, childIndex) => childIndex !== index && this._containsPanel(child, donorPanelId),
        )
      : -1;
    const receiverIndex =
      donorIndex >= 0 ? (donorIndex > index ? donorIndex - 1 : donorIndex) : undefined;
    const removed = parent.removeChildAt(index, receiverIndex);
    if (removed) {
      this._unregisterSubtree(removed);
    }
  }

  private _removePanelFromFloating(panelId: PanelId): void {
    let changed = false;
    const next: FloatingPanelState[] = [];
    for (const float of this.floatingPanelList) {
      if (!float.panelIds.includes(panelId)) {
        next.push(float);
        continue;
      }
      changed = true;
      const panelIds = float.panelIds.filter((id) => id !== panelId);
      if (panelIds.length === 0) {
        continue;
      }
      next.push({
        ...float,
        panelIds,
        activePanelId: float.activePanelId === panelId ? panelIds[0] : float.activePanelId,
      });
    }
    if (changed) {
      this.floatingPanelList.replace(next);
    }
  }

  private _setPanelOpen(panelId: PanelId, open: boolean): void {
    this._setPanelState(panelId, open);
  }

  private _setPanelState(panelId: PanelId, open: boolean, lastPlacement?: LastPlacement): void {
    const previous = this.panelStateRegistry.get(panelId) ?? { open };
    this.panelStateRegistry.set(panelId, {
      open,
      lastPlacement: lastPlacement ?? previous.lastPlacement,
    });
  }

  // ---------------------------------------------------------------------------
  // Placement bookkeeping (open/close restore)
  // ---------------------------------------------------------------------------

  /** The float placement of a panel currently living in a float, if any. */
  private _describeFloatPlacement(panelId: PanelId): LastPlacement | undefined {
    const float = this.floatingPanelList.find((record) => record.panelIds.includes(panelId));
    if (!float) {
      return undefined;
    }
    return {
      containerId: float.id,
      index: float.panelIds.indexOf(panelId),
      mode: 'float',
      floatBounds: { ...float.bounds },
      ...(float.displayId !== undefined ? { displayId: float.displayId } : {}),
    };
  }

  /**
   * Reopens a panel whose last placement was floating: it rejoins its float
   * (same id, recorded tab slot) when that float is still open, otherwise a
   * float record is recreated at the saved desktop bounds.
   */
  private _openPanelAsFloat(panelId: PanelId, placement: LastPlacement): void {
    const existing = this.floatingPanelList.find((float) => float.id === placement.containerId);
    if (existing) {
      if (existing.panelIds.includes(panelId)) {
        this._replaceFloatingRecord(existing, { ...existing, activePanelId: panelId });
      } else {
        // Reopening a panel into a collapsed float reveals it again.
        const expanded = this._expandedFloat(existing);
        const panelIds = expanded.panelIds.slice();
        const index = Math.max(0, Math.min(placement.index, panelIds.length));
        panelIds.splice(index, 0, panelId);
        this._replaceFloatingRecord(existing, { ...expanded, panelIds, activePanelId: panelId });
      }
    } else {
      const bounds = clampFloatingBounds(
        placement.floatBounds ?? {
          x: 0,
          y: 0,
          width: DEFAULT_FLOAT_SIZE.width,
          height: DEFAULT_FLOAT_SIZE.height,
        },
        [],
      );
      const id = this._isIdInUse(placement.containerId)
        ? this._nextNodeId('float')
        : placement.containerId;
      this.floatingPanelList.push({
        id,
        panelIds: [panelId],
        activePanelId: panelId,
        bounds,
        ...(placement.displayId !== undefined ? { displayId: placement.displayId } : {}),
      });
    }
    this._setPanelOpen(panelId, true);
    this._focusedPanelId = panelId;
    this._applyGraph('openPanel', { panelId });
  }

  private _describePlacement(panelId: PanelId, donorPanelId?: PanelId): LastPlacement | undefined {
    const owner = this._findOwningTabGroup(panelId);
    if (!owner) {
      return undefined;
    }
    if (owner.group.tabs.length > 1) {
      return { containerId: owner.group.id, index: owner.index, mode: 'tab', donorPanelId };
    }
    const parent = owner.group.parent;
    if (!parent) {
      return { containerId: owner.group.id, index: owner.index, mode: 'tab', donorPanelId };
    }
    const index = parent.indexOf(owner.group);
    return {
      containerId: parent.id,
      index,
      mode: splitModeForPosition(parent.axis, index, parent.children.length),
      share: parent.sizes[index],
      donorPanelId,
    };
  }

  private _validSiblingDonor(
    panelId: PanelId,
    donorPanelId: PanelId | undefined,
  ): PanelId | undefined {
    if (!donorPanelId) {
      return undefined;
    }
    const owner = this._findOwningTabGroup(panelId);
    const parent = owner?.group.parent;
    if (!owner || !parent) {
      return undefined;
    }
    const index = parent.indexOf(owner.group);
    const found = parent.children.some(
      (child, childIndex) => childIndex !== index && this._containsPanel(child, donorPanelId),
    );
    return found ? donorPanelId : undefined;
  }

  private _siblingDonorForPlacement(placement: LastPlacement): PanelId | undefined {
    if (placement.mode === 'tab' || placement.mode === 'replace') {
      return undefined;
    }
    const container = this.nodeRegistry.get(placement.containerId);
    if (!isClientDockSplit(container) || container.children.length < 2) {
      return undefined;
    }
    const donorIndex = Math.min(
      placement.index > 0 ? placement.index - 1 : 1,
      container.children.length - 1,
    );
    return this._collectPanelIds(container.children[donorIndex])[0];
  }

  private _restorePanelPlacement(
    panelId: PanelId,
    placement: LastPlacement | undefined,
    visited: Set<PanelId> = new Set(),
  ): { restored: boolean; donorPanelId?: PanelId } | null {
    if (!placement || placement.mode === 'float') {
      return null;
    }
    if (placement.mode === 'tab') {
      const group = this._findTabGroupById(placement.containerId);
      if (group && !group.tabs.includes(BASE_PANEL_ID) && canPanelTab(panelId)) {
        group.insertTab(panelId, placement.index);
        return { restored: true, donorPanelId: placement.donorPanelId };
      }
      return this._restoreBesideDonor(panelId, placement, visited);
    }
    if (placement.mode === 'replace') {
      return null;
    }
    const container = this.nodeRegistry.get(placement.containerId);
    if (!isClientDockSplit(container)) {
      return this._restoreBesideDonor(panelId, placement, visited);
    }
    const spec = splitSpecForMode(placement.mode);
    if (!spec || spec.axis !== container.axis) {
      return this._restoreBesideDonor(panelId, placement, visited);
    }
    const index = Math.min(Math.max(placement.index, 0), container.children.length);
    const share =
      placement.share && placement.share > 0
        ? placement.share
        : 1 / (container.children.length + 1);
    const donorPanelId = placement.donorPanelId;
    const donorIndex = donorPanelId
      ? container.children.findIndex((child) => this._containsPanel(child, donorPanelId))
      : -1;
    const sizes = insertPaneSizes(
      container.sizes.slice(),
      index,
      share,
      donorIndex >= 0 ? donorIndex : undefined,
    );
    const children = container.children.slice();
    const leaf = this._createLeaf(panelId);
    children.splice(index, 0, leaf);
    container.setChildren(children, sizes);
    return { restored: true, donorPanelId };
  }

  private _restoreBesideDonor(
    panelId: PanelId,
    placement: LastPlacement,
    visited: Set<PanelId>,
  ): { restored: boolean; donorPanelId?: PanelId } | null {
    const donorPanelId = placement.donorPanelId;
    if (!donorPanelId || donorPanelId === panelId || visited.has(donorPanelId)) {
      return null;
    }
    visited.add(donorPanelId);
    const donor = this._findOwningTabGroup(donorPanelId);
    if (donor) {
      if (
        placement.mode === 'tab' &&
        !donor.group.tabs.includes(BASE_PANEL_ID) &&
        canPanelTab(panelId)
      ) {
        donor.group.insertTab(panelId, donor.index + 1);
        return { restored: true, donorPanelId };
      }
      const mode: DockDropMode =
        placement.mode === 'tab' || placement.mode === 'replace' || placement.mode === 'float'
          ? 'split-right'
          : placement.mode;
      const leaf = this._createLeaf(panelId);
      if (this._splitBesidePanel(donorPanelId, leaf, mode, placement.share)) {
        return { restored: true, donorPanelId };
      }
      this._unregisterSubtree(leaf);
      return null;
    }
    const donorPlacement = this.panelStateRegistry.get(donorPanelId)?.lastPlacement;
    return donorPlacement ? this._restorePanelPlacement(panelId, donorPlacement, visited) : null;
  }

  // ---------------------------------------------------------------------------
  // Normalization + integrity
  // ---------------------------------------------------------------------------

  private _applyGraph(reason: string, meta?: Record<string, unknown>): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} layout:${reason}`, {
        ...(meta ?? {}),
        layout: this._serializeLayout(),
      });
    }
    this._normalizeGraph();
    if (ASSERT_LAYOUT_INTEGRITY) {
      this._assertIntegrity();
    }
  }

  private _normalizeGraph(): void {
    const seen = new Set<PanelId>();
    let root = this._root ? this._normalizeNode(this._root, seen, true) : null;

    // Content must exist and always sit alone in its own leaf inside a split. In dock mode,
    // its gallery is the only child of the overview splitter, so it matches
    // both the first- and last-child flex rules. Keep the dock-content-splitter
    // override in sync to prevent the first-child rule from blocking shrinkage.
    if (!root || !this._containsPanel(root, BASE_PANEL_ID)) {
      const content = this._createLeaf(BASE_PANEL_ID);
      if (root) {
        const split = new ClientDockSplit(this._nextNodeId('split-main'), 'horizontal');
        this.nodeRegistry.set(split.id, split);
        split.setChildren([content, root], [0.7, 0.3]);
        root = split;
      } else {
        root = content;
      }
      root = this._normalizeNode(root, new Set(), true) ?? content;
    }

    // A bare content root (a persisted snapshot from before the wrapper existed)
    // gets the stable main split too, so every mode keeps the content leaf at the
    // same tree position and a mode switch never remounts the gallery.
    if (isClientDockTabGroup(root)) {
      const split = new ClientDockSplit(
        this.nodeRegistry.has(MAIN_SPLIT_ID) ? this._nextNodeId('split-main') : MAIN_SPLIT_ID,
        'horizontal',
      );
      this.nodeRegistry.set(split.id, split);
      split.setChildren([root], [1]);
      root = split;
    }

    root.attachTo(undefined);
    this._root = root;
    this._clearCollapsedOnContent(root);
    this._sanitizeFloatingPanels(root);
    this._syncPanelStates(root);
    if (!isPanelId(this._focusedPanelId)) {
      this._focusedPanelId = BASE_PANEL_ID;
    }
  }

  private _normalizeNode(
    node: ClientDockNode,
    seen: Set<PanelId>,
    isRoot = false,
  ): ClientDockNode | null {
    if (isClientDockTabGroup(node)) {
      return this._normalizeTabGroup(node, seen);
    }
    if (!isClientDockSplit(node)) {
      return null;
    }
    const children: ClientDockNode[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < node.children.length; i++) {
      const child = this._normalizeNode(node.children[i], seen);
      if (!child) {
        continue;
      }
      children.push(child);
      sizes.push(node.sizes[i]);
    }
    if (children.length === 0) {
      this._deleteNode(node);
      return null;
    }
    if (children.length === 1) {
      // Keep the root split when it only wraps the base content panel: it anchors
      // the content pane at the same tree position in every layout mode, so a
      // mode switch reuses the content pane instead of remounting the gallery.
      if (isRoot && this._containsPanel(children[0], BASE_PANEL_ID)) {
        node.setChildren(children, [1]);
        return node;
      }
      // Preserve a split that carries collapse state or is still the recorded
      // home of a closed panel, so reopening that panel restores into the same
      // container instead of splitting beside its former parent/sibling.
      if (node.hidden || node.collapsed || this._isSplitReferencedByClosedPanel(node.id)) {
        node.setChildren(children, [1]);
        return node;
      }
      this._deleteNode(node);
      return children[0];
    }

    const flatChildren: ClientDockNode[] = [];
    const flatSizes: number[] = [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const size = sizes[i];
      // A collapsed or hidden same-axis child stays its own node so its state
      // survives normalization; flattening it would lose the flag.
      if (
        isClientDockSplit(child) &&
        child.axis === node.axis &&
        !child.collapsed &&
        !child.hidden
      ) {
        for (let j = 0; j < child.children.length; j++) {
          flatChildren.push(child.children[j]);
          flatSizes.push(size * child.sizes[j]);
        }
        this._deleteNode(child);
      } else {
        flatChildren.push(child);
        flatSizes.push(size);
      }
    }
    node.setChildren(flatChildren, flatSizes);
    return node;
  }

  private _normalizeTabGroup(
    group: ClientDockTabGroup,
    seen: Set<PanelId>,
  ): ClientDockTabGroup | null {
    const tabs: PanelId[] = [];
    for (const tab of group.tabs) {
      if (!isPanelId(tab) || seen.has(tab)) {
        continue;
      }
      seen.add(tab);
      tabs.push(tab);
    }
    if (tabs.length === 0) {
      this._deleteNode(group);
      return null;
    }
    // The base content panel is a leaf of its own; it never shares a strip.
    const contents = tabs.filter((tab) => tab !== BASE_PANEL_ID);
    if (contents.length === 0) {
      group.tabs.replace([BASE_PANEL_ID]);
      group.activeTabId = BASE_PANEL_ID;
      return group;
    }
    const activeTabId = contents.includes(group.activeTabId) ? group.activeTabId : contents[0];
    if (
      group.tabs.length !== contents.length ||
      group.tabs.some((tab, index) => tab !== contents[index])
    ) {
      group.tabs.replace(contents);
    }
    group.activeTabId = activeTabId;
    return group;
  }

  private _isSplitReferencedByClosedPanel(splitId: string): boolean {
    for (const state of this.panelStateRegistry.values()) {
      if (!state.open && state.lastPlacement?.containerId === splitId) {
        return true;
      }
    }
    return false;
  }

  private _clearCollapsedOnContent(node: ClientDockNode): void {
    for (const walked of this._walkNodes(node)) {
      if ((walked.collapsed || walked.hidden) && this._containsPanel(walked, BASE_PANEL_ID)) {
        walked.collapsed = false;
        walked.hidden = false;
      }
    }
  }

  private _sanitizeFloatingPanels(root: ClientDockNode): void {
    const seen = new Set<PanelId>(this._collectPanelIds(root));
    const next: FloatingPanelState[] = [];
    for (const float of this.floatingPanelList) {
      const panelIds = float.panelIds.filter(
        (id) => isPanelId(id) && id !== BASE_PANEL_ID && canPanelFloat(id) && !seen.has(id),
      );
      panelIds.forEach((id) => seen.add(id));
      const activePanelId = panelIds.includes(float.activePanelId)
        ? float.activePanelId
        : panelIds[0];
      if (panelIds.length > 0) {
        next.push({
          ...float,
          panelIds,
          activePanelId,
          bounds: this._clampFloatBounds(float, float.bounds),
        });
      }
    }
    this.floatingPanelList.replace(next);
  }

  private _syncPanelStates(root: ClientDockNode): void {
    const present = new Set<PanelId>(this._collectPanelIds(root));
    for (const float of this.floatingPanelList) {
      float.panelIds.forEach((id) => present.add(id));
    }
    for (const id of PanelIds) {
      const previous = this.panelStateRegistry.get(id) ?? defaultPanelState(id);
      this.panelStateRegistry.set(id, {
        ...previous,
        open: id === BASE_PANEL_ID ? true : present.has(id),
      });
    }
  }

  private _deleteNode(node: ClientDockNode): void {
    this.nodeRegistry.delete(node.id);
    node.dispose();
  }

  private _unregisterSubtree(node: ClientDockNode): void {
    if (isClientDockSplit(node)) {
      for (const child of node.children) {
        this._unregisterSubtree(child);
      }
    }
    this._deleteNode(node);
  }

  private _assertIntegrity(): void {
    const root = this._root;
    if (!root) {
      throw new Error('LayoutStore integrity: root is missing');
    }
    if (root.parent) {
      throw new Error('LayoutStore integrity: root has a parent');
    }
    const visited = new Set<string>();
    const panels = new Set<PanelId>();
    const visit = (node: ClientDockNode): void => {
      if (visited.has(node.id)) {
        throw new Error(`LayoutStore integrity: duplicate node id ${node.id}`);
      }
      visited.add(node.id);
      if (this.nodeRegistry.get(node.id) !== node) {
        throw new Error(`LayoutStore integrity: node ${node.id} is not registered`);
      }
      if (isClientDockSplit(node)) {
        if (node.children.length === 0) {
          throw new Error(`LayoutStore integrity: empty split ${node.id}`);
        }
        if (node.children.length !== node.sizes.length) {
          throw new Error(`LayoutStore integrity: sizes misaligned in ${node.id}`);
        }
        const total = node.sizes.reduce((sum, size) => sum + size, 0);
        if (Math.abs(total - 1) > 1e-6) {
          throw new Error(`LayoutStore integrity: sizes of ${node.id} sum to ${total}`);
        }
        for (const child of node.children) {
          if (child.parent !== node) {
            throw new Error(`LayoutStore integrity: parent link broken in ${node.id}`);
          }
          visit(child);
        }
        return;
      }
      if (!isClientDockTabGroup(node)) {
        return;
      }
      if (node.tabs.length === 0) {
        throw new Error(`LayoutStore integrity: empty tab group ${node.id}`);
      }
      if (!node.tabs.includes(node.activeTabId)) {
        throw new Error(`LayoutStore integrity: active tab missing in ${node.id}`);
      }
      for (const tab of node.tabs) {
        if (panels.has(tab)) {
          throw new Error(`LayoutStore integrity: duplicate panel ${tab}`);
        }
        panels.add(tab);
      }
    };
    visit(root);
    for (const id of this.nodeRegistry.keys()) {
      if (!visited.has(id)) {
        throw new Error(`LayoutStore integrity: stale node ${id}`);
      }
    }
    if (!panels.has(BASE_PANEL_ID)) {
      throw new Error('LayoutStore integrity: base content panel is missing');
    }
  }
}
