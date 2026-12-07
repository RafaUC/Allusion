import { action, makeObservable, observable } from 'mobx';

import type { PanelId } from '../layout/panelIds';
import { PanelIds } from '../layout/panelIds';
import {
  activateTab as activateTabInLayout,
  closePanelInLayout,
  closeTab as closeTabInLayout,
  createDefaultLayout,
  dockPanel as dockPanelInLayout,
  focusPanel as focusPanelInLayout,
  movePanel as movePanelInLayout,
  normalizeLayout,
  openPanelInLayout,
  resizeSplit as resizeSplitInLayout,
  togglePanelInLayout,
  undockPanel as undockPanelInLayout,
} from '../layout/tree';
import { createInitialLayout, parsePersistedLayout } from '../layout/migration';
import { isPanelOpen, openPanelIds } from '../layout/selectors';
import type {
  DockAnchorTarget,
  DockDragSession,
  DockDropMode,
  FloatingPanelState,
  LayoutModel,
  LayoutPersistencePayload,
} from '../layout/types';
import { LAYOUT_SCHEMA_VERSION } from '../layout/types';
import type RootStore from './RootStore';

export const LAYOUT_STORAGE_KEY = 'layout';

export default class LayoutStore {
  private readonly rootStore: RootStore;

  layout: LayoutModel = createDefaultLayout();
  activeDragSession: DockDragSession | null = null;
  hoveredAnchor: DockAnchorTarget | null = null;
  /** Monotonic seed for generated ids inside pure operations. */
  private idSeed = 1;

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this, {
      layout: observable.ref,
      activeDragSession: observable.ref,
      hoveredAnchor: observable.ref,
      setLayout: action.bound,
      dockPanel: action.bound,
      undockPanel: action.bound,
      movePanel: action.bound,
      resizeSplit: action.bound,
      activateTab: action.bound,
      closeTab: action.bound,
      focusPanel: action.bound,
      resetLayout: action.bound,
      openPanel: action.bound,
      closePanel: action.bound,
      togglePanel: action.bound,
      setPanelOpen: action.bound,
      setPanelsOpen: action.bound,
      openAllPanels: action.bound,
      resetPanelVisibility: action.bound,
      startDragSession: action.bound,
      setHoveredAnchor: action.bound,
      clearDragSession: action.bound,
      recoverPersistentPreferences: action.bound,
    });
  }

  private nextIdSeed(): number {
    this.idSeed += 1;
    return this.idSeed;
  }

  @action.bound setLayout(layout: LayoutModel): void {
    this.layout = normalizeLayout(layout).layout;
  }

  @action.bound dockPanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    this.setLayout(dockPanelInLayout(this.layout, panelId, targetPanelId, mode, this.nextIdSeed()));
  }

  @action.bound undockPanel(panelId: PanelId, bounds: FloatingPanelState['bounds']): void {
    this.setLayout(undockPanelInLayout(this.layout, panelId, bounds, this.nextIdSeed()));
  }

  @action.bound movePanel(panelId: PanelId, targetPanelId: PanelId, mode: DockDropMode): void {
    this.setLayout(movePanelInLayout(this.layout, panelId, targetPanelId, mode, this.nextIdSeed()));
  }

  @action.bound resizeSplit(splitId: string, sizes: number[]): void {
    this.setLayout(resizeSplitInLayout(this.layout, splitId, sizes));
  }

  @action.bound activateTab(groupId: string, panelId: PanelId): void {
    this.setLayout(activateTabInLayout(this.layout, groupId, panelId));
  }

  @action.bound closeTab(panelId: PanelId): void {
    this.setLayout(closeTabInLayout(this.layout, panelId));
  }

  @action.bound focusPanel(panelId: PanelId): void {
    this.setLayout(focusPanelInLayout(this.layout, panelId));
  }

  @action.bound resetLayout(): void {
    this.layout = createDefaultLayout();
    this.activeDragSession = null;
    this.hoveredAnchor = null;
  }

  // Task 1.5 presence actions (minimal now; full semantics completed in Task 1.5).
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
    if (open) {
      this.openPanel(panelId);
    } else {
      this.closePanel(panelId);
    }
  }

  @action.bound setPanelsOpen(panelIds: PanelId[], open: boolean): void {
    for (const panelId of panelIds) {
      this.setPanelOpen(panelId, open);
    }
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
    this.activeDragSession = session;
  }

  @action.bound setHoveredAnchor(anchor: DockAnchorTarget | null): void {
    this.hoveredAnchor = anchor;
  }

  @action.bound clearDragSession(): void {
    this.activeDragSession = null;
    this.hoveredAnchor = null;
  }

  @action.bound recoverPersistentPreferences(): void {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) {
      // No saved layout: start from defaults. Legacy UiStore layout fields are
      // intentionally not migrated.
      this.layout = createInitialLayout();
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      this.layout = parsePersistedLayout(parsed).layout;
    } catch (e) {
      console.error('Cannot parse layout preferences, falling back to default', e);
      this.layout = createDefaultLayout();
    }
  }

  getPersistentPreferences(): LayoutPersistencePayload {
    return {
      version: LAYOUT_SCHEMA_VERSION,
      layout: this.layout,
    };
  }
}
