import { action, computed, makeObservable, observable } from 'mobx';

import { BASE_PANEL_ID, PanelIds, type PanelId } from '../layout/panelIds';
import {
  activateTab as activateTabInLayout,
  closePanelInLayout,
  closeTab as closeTabInLayout,
  createDefaultLayout,
  dockPanel as dockPanelInLayout,
  dockPanelToLayoutEdge as dockPanelToLayoutEdgeInLayout,
  dockTabGroupToLayoutEdge as dockTabGroupToLayoutEdgeInLayout,
  findNodeById,
  focusPanel as focusPanelInLayout,
  formatLayoutSummary,
  movePanel as movePanelInLayout,
  mergeTabGroups as mergeTabGroupsInLayout,
  movePanelToTabGroup as movePanelToTabGroupInLayout,
  moveTabGroup as moveTabGroupInLayout,
  normalizeLayoutInPlace,
  openPanelInLayout,
  OUTLINER_SPLIT_ID,
  reorderTab as reorderTabInLayout,
  resizeSplit as resizeSplitInLayout,
  setCollapsed as setCollapsedInLayout,
  togglePanelInLayout,
  undockPanel as undockPanelInLayout,
  undockTabGroup as undockTabGroupInLayout,
} from '../layout/tree';
import { createInitialLayout, parsePersistedLayout } from '../layout/migration';
import { isPanelOpen, openPanelIds } from '../layout/selectors';
import {
  createDefaultToolbarVisibility,
  DEFAULT_TOOLBAR_ORDER,
  sanitizeToolbarOrder,
  sanitizeToolbarVisibility,
  type ToggleableToolbarItemId,
  type ToolbarItemId,
  type ToolbarItemVisibility,
} from '../layout/toolbarLayout';
import type {
  DockAnchorTarget,
  DockCollapseTarget,
  DockDragSession,
  DockDropMode,
  FloatingPanelState,
  LayoutModel,
  LayoutPersistencePayload,
} from '../layout/types';
import { LAYOUT_SCHEMA_VERSION } from '../layout/types';
import type RootStore from './RootStore';

export const LAYOUT_STORAGE_KEY = 'layout';
const LOG_SCOPE = '[LayoutStore]';

/**
 * Flip to `true` to trace layout mutations in the console. Off by default:
 * building the before/after summaries is a full recursive walk of the tree and
 * `applyLayout` runs on the continuous resize-drag hot path.
 */
const DEBUG_LAYOUT: boolean = false;

export default class LayoutStore {
  private readonly rootStore: RootStore;

  @observable.ref layout: LayoutModel = createDefaultLayout();
  @observable.ref activeDragSession: DockDragSession | null = null;
  @observable.ref hoveredAnchor: DockAnchorTarget | null = null;
  /** Left-to-right order of the main toolbar items. */
  @observable.ref toolbarOrder: ToolbarItemId[] = [...DEFAULT_TOOLBAR_ORDER];
  /** Which toolbar items are visible. The `more` menu is always visible. */
  @observable.ref toolbarItemVisibility: ToolbarItemVisibility = createDefaultToolbarVisibility();
  /** Monotonic seed for generated ids inside pure operations. */
  private idSeed = 1;

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this);
  }

  private nextIdSeed(): number {
    this.idSeed += 1;
    return this.idSeed;
  }

  private applyLayout(
    reason: string,
    nextLayout: LayoutModel,
    meta?: Record<string, unknown>,
    options?: { normalize?: boolean },
  ): void {
    const { normalize = true } = options ?? {};
    // Ops that already return fully normalized, valid layouts (resizeSplit)
    // skip the normalization pass. When it runs, it works on the owned draft
    // in place, so no extra deep clone happens here.
    const normalized = normalize
      ? normalizeLayoutInPlace(nextLayout)
      : { layout: nextLayout, issues: [] as never[] };

    if (DEBUG_LAYOUT) {
      const before = formatLayoutSummary(this.layout);
      const after = formatLayoutSummary(normalized.layout);
      console.debug(`${LOG_SCOPE} layout:${reason}`, {
        ...(meta ?? {}),
        changed: before !== after,
        issues: normalized.issues,
        before,
        after,
      });
    }

    this.layout = normalized.layout;
  }

  @action.bound setLayout(layout: LayoutModel): void {
    this.applyLayout('setLayout', layout);
  }

  @action.bound dockPanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    this.applyLayout(
      'dockPanel',
      dockPanelInLayout(this.layout, panelId, targetPanelId, mode, this.nextIdSeed()),
      {
        panelId,
        targetPanelId,
        mode,
      },
    );
  }

  @action.bound undockPanel(panelId: PanelId, bounds: FloatingPanelState['bounds']): void {
    this.applyLayout(
      'undockPanel',
      undockPanelInLayout(this.layout, panelId, bounds, this.nextIdSeed()),
      {
        panelId,
        bounds,
      },
    );
  }

  @action.bound movePanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    this.applyLayout(
      'movePanel',
      movePanelInLayout(this.layout, panelId, targetPanelId, mode, this.nextIdSeed()),
      {
        panelId,
        targetPanelId,
        mode,
      },
    );
  }

  @action.bound resizeSplit(splitId: string, sizes: number[]): void {
    this.applyLayout(
      'resizeSplit',
      resizeSplitInLayout(this.layout, splitId, sizes),
      {
        splitId,
        sizes,
      },
      // resizeSplit normalizes its own sizes; normalization would only deep-
      // clone and re-serialize the tree on every step of a resize drag.
      { normalize: false },
    );
  }

  @action.bound setCollapsed(target: DockCollapseTarget, collapsed: boolean): void {
    this.applyLayout('setCollapsed', setCollapsedInLayout(this.layout, target, collapsed), {
      target,
      collapsed,
    });
  }

  @action.bound movePanelToTabGroup(panelId: PanelId, targetGroupId: string, index: number): void {
    this.applyLayout(
      'movePanelToTabGroup',
      movePanelToTabGroupInLayout(this.layout, panelId, targetGroupId, index),
      { panelId, targetGroupId, index },
    );
  }

  @action.bound mergeTabGroups(sourceGroupId: string, targetGroupId: string, index?: number): void {
    this.applyLayout(
      'mergeTabGroups',
      mergeTabGroupsInLayout(this.layout, sourceGroupId, targetGroupId, index),
      { sourceGroupId, targetGroupId, index },
    );
  }

  @action.bound moveTabGroup(groupId: string, targetPanelId: PanelId, mode: DockDropMode): void {
    this.applyLayout(
      'moveTabGroup',
      moveTabGroupInLayout(this.layout, groupId, targetPanelId, mode, this.nextIdSeed()),
      { groupId, targetPanelId, mode },
    );
  }

  @action.bound dockPanelToLayoutEdge(panelId: PanelId, mode: DockDropMode): void {
    this.applyLayout(
      'dockPanelToLayoutEdge',
      dockPanelToLayoutEdgeInLayout(this.layout, panelId, mode, this.nextIdSeed()),
      { panelId, mode },
    );
  }

  @action.bound dockTabGroupToLayoutEdge(groupId: string, mode: DockDropMode): void {
    this.applyLayout(
      'dockTabGroupToLayoutEdge',
      dockTabGroupToLayoutEdgeInLayout(this.layout, groupId, mode, this.nextIdSeed()),
      { groupId, mode },
    );
  }

  @action.bound undockTabGroup(groupId: string, bounds: FloatingPanelState['bounds']): void {
    this.applyLayout(
      'undockTabGroup',
      undockTabGroupInLayout(this.layout, groupId, bounds, this.nextIdSeed()),
      { groupId, bounds },
    );
  }

  @action.bound activateTab(groupId: string, panelId: PanelId): void {
    this.applyLayout('activateTab', activateTabInLayout(this.layout, groupId, panelId), {
      groupId,
      panelId,
    });
  }

  @action.bound reorderTab(groupId: string, panelId: PanelId, targetIndex: number): void {
    this.applyLayout('reorderTab', reorderTabInLayout(this.layout, groupId, panelId, targetIndex), {
      groupId,
      panelId,
      targetIndex,
    });
  }

  @action.bound closeTab(panelId: PanelId): void {
    this.applyLayout('closeTab', closeTabInLayout(this.layout, panelId), { panelId });
  }

  @action.bound focusPanel(panelId: PanelId): void {
    this.applyLayout('focusPanel', focusPanelInLayout(this.layout, panelId), { panelId });
  }

  @action.bound resetLayout(): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} layout:resetLayout`, {
        before: formatLayoutSummary(this.layout),
      });
    }
    this.layout = createInitialLayout();
    this.activeDragSession = null;
    this.hoveredAnchor = null;
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} layout:resetLayout:done`, {
        after: formatLayoutSummary(this.layout),
      });
    }
  }

  @action.bound resetToolbarOrder(): void {
    this.toolbarOrder = [...DEFAULT_TOOLBAR_ORDER];
  }

  @action.bound setToolbarOrder(order: ToolbarItemId[]): void {
    this.toolbarOrder = sanitizeToolbarOrder(order);
  }

  @action.bound setToolbarItemVisible(id: ToggleableToolbarItemId, visible: boolean): void {
    this.toolbarItemVisibility = { ...this.toolbarItemVisibility, [id]: visible };
  }

  @action.bound toggleToolbarItemVisibility(id: ToggleableToolbarItemId): void {
    this.setToolbarItemVisible(id, !this.toolbarItemVisibility[id]);
  }

  @action.bound resetToolbarVisibility(): void {
    this.toolbarItemVisibility = createDefaultToolbarVisibility();
  }

  isToolbarItemVisible(id: ToolbarItemId): boolean {
    return id === 'more' || this.toolbarItemVisibility[id] !== false;
  }

  @action.bound openPanel(panelId: PanelId): void {
    this.setLayout(openPanelInLayout(this.layout, panelId, this.nextIdSeed()));
  }

  @action.bound closePanel(panelId: PanelId): void {
    this.setLayout(closePanelInLayout(this.layout, panelId));
  }

  @action.bound togglePanel(panelId: PanelId): void {
    this.setLayout(togglePanelInLayout(this.layout, panelId, this.nextIdSeed()));
  }

  @action.bound setPanelOpen(panelId: PanelId, open: boolean): void {
    if (panelId === BASE_PANEL_ID || isPanelOpen(this.layout, panelId) === open) {
      return;
    }
    if (open) {
      this.openPanel(panelId);
    } else {
      this.closePanel(panelId);
    }
  }

  /**
   * Applies several presence changes as one layout update. The legacy UiStore
   * toggles the whole outliner at once; batching keeps that a single observer
   * notification and avoids feedback loops with the UiStore adapters.
   */
  @action.bound setPanelsOpen(panelIds: PanelId[], open: boolean): void {
    let next = this.layout;
    let changed = false;
    for (const panelId of panelIds) {
      if (panelId === BASE_PANEL_ID || isPanelOpen(next, panelId) === open) {
        continue;
      }
      next = open
        ? openPanelInLayout(next, panelId, this.nextIdSeed())
        : closePanelInLayout(next, panelId);
      changed = true;
    }
    if (changed) {
      this.applyLayout('setPanelsOpen', next, { panelIds, open });
    }
  }

  /**
   * Legacy outliner toggle adapter. Collapsing the outliner split keeps its
   * panels placed, so expanding restores the original arrangement instead of
   * rebuilding it.
   */
  @action.bound setOutlinerOpen(open: boolean): void {
    const node = findNodeById(this.layout.root, OUTLINER_SPLIT_ID);
    if (!node || node.kind !== 'split' || !!node.collapsed === !open) {
      return;
    }
    this.setCollapsed({ kind: 'container', id: OUTLINER_SPLIT_ID }, !open);
  }

  @action.bound toggleOutliner(): void {
    this.setOutlinerOpen(!this.isOutlinerOpen);
  }

  @action.bound openOutliner(): void {
    this.setOutlinerOpen(true);
  }

  @computed get isOutlinerOpen(): boolean {
    const node = findNodeById(this.layout.root, OUTLINER_SPLIT_ID);
    return node?.kind === 'split' ? !node.collapsed : false;
  }

  /**
   * Mode-neutral inspector presence. Slide and overview mode previously kept
   * separate UiStore flags for the same dock panel; the layout now owns it.
   */
  @action.bound toggleInspector(): void {
    this.togglePanel('inspector');
  }

  @action.bound openInspector(): void {
    this.openPanel('inspector');
  }

  @action.bound closeInspector(): void {
    this.closePanel('inspector');
  }

  @action.bound toggleFileTagsEditor(): void {
    this.togglePanel('file-tags-editor');
    this.rootStore.uiStore.setFocusTagEditor(true);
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
      if (!isPanelOpen(this.layout, panelId)) {
        this.openPanel(panelId);
      }
    }
  }

  @action.bound resetPanelVisibility(): void {
    this.resetLayout();
  }

  isPanelOpen(panelId: PanelId): boolean {
    return isPanelOpen(this.layout, panelId);
  }

  getOpenPanelIds(): PanelId[] {
    return openPanelIds(this.layout);
  }

  clearPersistentPreferences(): void {
    localStorage.removeItem(LAYOUT_STORAGE_KEY);
  }

  @action.bound startDragSession(session: DockDragSession): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} drag:start`, {
        session,
        layout: formatLayoutSummary(this.layout),
      });
    }
    this.activeDragSession = session;
  }

  @action.bound setHoveredAnchor(anchor: DockAnchorTarget | null): void {
    this.hoveredAnchor = anchor;
  }

  @action.bound clearDragSession(): void {
    if (DEBUG_LAYOUT) {
      console.debug(`${LOG_SCOPE} drag:clear`, { layout: formatLayoutSummary(this.layout) });
    }
    this.activeDragSession = null;
    this.hoveredAnchor = null;
  }

  @action.bound recoverPersistentPreferences(): void {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) {
      // No saved layout: start from defaults. Legacy UiStore layout fields are
      // intentionally not migrated.
      this.layout = createInitialLayout();
      this.toolbarOrder = [...DEFAULT_TOOLBAR_ORDER];
      this.toolbarItemVisibility = createDefaultToolbarVisibility();
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      this.layout = parsePersistedLayout(parsed).layout;
      this.toolbarOrder = sanitizeToolbarOrder(
        parsed && typeof parsed === 'object' && 'toolbarOrder' in parsed
          ? (parsed as { toolbarOrder: unknown }).toolbarOrder
          : undefined,
      );
      this.toolbarItemVisibility = sanitizeToolbarVisibility(
        parsed && typeof parsed === 'object' && 'toolbarItemVisibility' in parsed
          ? (parsed as { toolbarItemVisibility: unknown }).toolbarItemVisibility
          : undefined,
      );
    } catch (e) {
      console.error('Cannot parse layout preferences, falling back to default', e);
      this.layout = createDefaultLayout();
      this.toolbarOrder = [...DEFAULT_TOOLBAR_ORDER];
      this.toolbarItemVisibility = createDefaultToolbarVisibility();
    }
  }

  getPersistentPreferences(): LayoutPersistencePayload {
    return {
      version: LAYOUT_SCHEMA_VERSION,
      layout: this.layout,
      toolbarOrder: this.toolbarOrder.slice(),
      toolbarItemVisibility: { ...this.toolbarItemVisibility },
    };
  }
}
