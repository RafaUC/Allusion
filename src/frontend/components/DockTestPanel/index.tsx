import { action, makeObservable, observable } from 'mobx';
import { observer } from 'mobx-react-lite';
import React, { useMemo, useState } from 'react';

import { IconSet } from 'widgets';
import { Button } from 'widgets/button';
import { Dialog } from 'widgets/popovers';
import { DockRoot, type DockPanelRenderProps } from 'widgets/dock';

import type { PanelId } from '../../layout/panelIds';
import type {
  DockAnchorTarget,
  DockDragSession,
  DockDropMode,
  DockNode,
  FloatingPanelState,
  LayoutModel,
} from '../../layout/types';
import { LAYOUT_SCHEMA_VERSION } from '../../layout/types';
import {
  activateTab as activateTabInLayout,
  closeTab as closeTabInLayout,
  dockPanel as dockPanelInLayout,
  movePanel as movePanelInLayout,
  openPanelInLayout,
  reorderTab as reorderTabInLayout,
  resizeSplit as resizeSplitInLayout,
  undockPanel as undockPanelInLayout,
} from '../../layout/tree';

const TEST_PANEL_IDS: PanelId[] = [
  'locations',
  'tags',
  'saved-searches',
  'inspector',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
];

const PANEL_TITLES: Record<string, string> = {
  locations: 'Alpha (Locations)',
  tags: 'Beta (Tags)',
  'saved-searches': 'Gamma (Saved Searches)',
  inspector: 'Delta (Inspector)',
  'file-tags-editor': 'Epsilon (File Tags Editor)',
  'file-extra-properties-editor': 'Zeta (Extra Properties Editor)',
  'file-info': 'Eta (File Info)',
};

class DockTestUiStore {
  @observable isOpen = true;

  constructor() {
    makeObservable(this);
  }

  @action.bound open(): void {
    this.isOpen = true;
  }

  @action.bound close(): void {
    this.isOpen = false;
  }

  @action.bound toggle(): void {
    this.isOpen = !this.isOpen;
  }
}

function createInitialTestLayout(): LayoutModel {
  const panelState = {} as LayoutModel['panelState'];
  // Mark all known app panels as closed by default, then open test panels.
  for (const id of [
    'content',
    'locations',
    'tags',
    'saved-searches',
    'inspector',
    'file-tags-editor',
    'file-extra-properties-editor',
    'file-info',
  ] as PanelId[]) {
    panelState[id] = { open: TEST_PANEL_IDS.includes(id) };
  }

  const root: DockNode = {
    kind: 'split',
    id: 'test-split-main',
    axis: 'horizontal',
    children: [
      {
        kind: 'split',
        id: 'test-split-left',
        axis: 'vertical',
        children: [
          { kind: 'panel', panelId: 'locations' },
          {
            kind: 'tab-group',
            id: 'test-tabs-left',
            tabs: ['tags', 'saved-searches'],
            activeTabId: 'tags',
          },
        ],
        sizes: [0.55, 0.45],
      },
      {
        kind: 'split',
        id: 'test-split-right',
        axis: 'vertical',
        children: [
          {
            kind: 'tab-group',
            id: 'test-tabs-right',
            tabs: ['inspector', 'file-tags-editor'],
            activeTabId: 'inspector',
          },
          {
            kind: 'split',
            id: 'test-split-right-bottom',
            axis: 'horizontal',
            children: [
              { kind: 'panel', panelId: 'file-extra-properties-editor' },
              { kind: 'panel', panelId: 'file-info' },
            ],
            sizes: [0.5, 0.5],
          },
        ],
        sizes: [0.6, 0.4],
      },
    ],
    sizes: [0.42, 0.58],
  };

  return {
    version: LAYOUT_SCHEMA_VERSION,
    root,
    floatingPanels: [],
    panelState,
    focusedPanelId: 'locations',
  };
}

class DockTestLayoutStore {
  @observable.ref layout: LayoutModel = createInitialTestLayout();
  @observable.ref activeDragSession: DockDragSession | null = null;
  @observable.ref hoveredAnchor: DockAnchorTarget | null = null;
  private idSeed = 1;

  constructor() {
    makeObservable(this);
  }

  private nextIdSeed(): number {
    this.idSeed += 1;
    return this.idSeed;
  }

  @action.bound setLayout(layout: LayoutModel): void {
    this.layout = layout;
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

  @action.bound reorderTab(groupId: string, panelId: PanelId, targetIndex: number): void {
    this.setLayout(reorderTabInLayout(this.layout, groupId, panelId, targetIndex));
  }

  @action.bound closeTab(panelId: PanelId): void {
    this.setLayout(closeTabInLayout(this.layout, panelId));
  }

  @action.bound closePanel(panelId: PanelId): void {
    this.setLayout(closeTabInLayout(this.layout, panelId));
  }

  @action.bound openPanel(panelId: PanelId): void {
    this.setLayout(openPanelInLayout(this.layout, panelId, this.nextIdSeed()));
  }

  @action.bound togglePanel(panelId: PanelId): void {
    if (this.isPanelOpen(panelId)) {
      this.closePanel(panelId);
    } else {
      this.openPanel(panelId);
    }
  }

  @action.bound focusPanel(panelId: PanelId): void {
    this.layout = { ...this.layout, focusedPanelId: panelId };
  }

  @action.bound resetLayout(): void {
    this.layout = createInitialTestLayout();
    this.activeDragSession = null;
    this.hoveredAnchor = null;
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

  isPanelOpen(panelId: PanelId): boolean {
    return this.layout.panelState[panelId].open === true;
  }

  getOpenPanelIds(): PanelId[] {
    return TEST_PANEL_IDS.filter((id) => this.isPanelOpen(id));
  }
}

const PlaceholderPanelContent = observer(
  ({
    panelId,
    isActive,
    layoutStore,
  }: {
    panelId: PanelId;
    isActive: boolean;
    layoutStore: DockTestLayoutStore;
  }) => {
    const [count, setCount] = useState(0);
    const [text, setText] = useState('');

    return (
      <div
        style={{
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          width: '100%',
          height: '100%',
          minWidth: 0,
          minHeight: 0,
          overflow: 'auto',
          boxSizing: 'border-box',
          background: isActive ? 'var(--background-color)' : 'var(--background-color-alt)',
          color: 'var(--text-color)',
        }}
      >
        <div>
          <strong>{PANEL_TITLES[panelId]}</strong>
          <div style={{ opacity: 0.8, fontSize: '12px' }}>{panelId}</div>
        </div>

        <p style={{ margin: 0 }}>
          Placeholder panel for manual dock testing. Drag the header, dock into anchors, switch
          tabs, resize splits, close/reopen, and float.
        </p>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Button
            text={`Clicks: ${count}`}
            styling="outlined"
            onClick={() => setCount((c) => c + 1)}
          />
          <Button
            text={isActive ? 'Active' : 'Focus panel'}
            styling={isActive ? 'filled' : 'outlined'}
            onClick={() => layoutStore.focusPanel(panelId)}
          />
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '12px', opacity: 0.8 }}>Local state input</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type here to test local state"
            style={{ width: '100%' }}
          />
        </label>

        <div style={{ fontSize: '12px', opacity: 0.85 }}>
          <div>Active: {String(isActive)}</div>
          <div>Open: {String(layoutStore.isPanelOpen(panelId))}</div>
          <div>Focused: {layoutStore.layout.focusedPanelId ?? '(none)'}</div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: 'auto' }}>
          <Button text="Close" styling="outlined" onClick={() => layoutStore.closePanel(panelId)} />
          <Button
            text="Float"
            styling="outlined"
            onClick={() =>
              layoutStore.undockPanel(panelId, {
                x: 120 + Math.round(Math.random() * 160),
                y: 100 + Math.round(Math.random() * 120),
                width: 420,
                height: 280,
              })
            }
          />
        </div>
      </div>
    );
  },
);

const DockTestControls = observer(({ layoutStore }: { layoutStore: DockTestLayoutStore }) => {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '8px',
        borderBottom: '1px solid var(--border-color)',
        background: 'var(--background-color-alt)',
        flex: '0 0 auto',
      }}
    >
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <strong>Dock Framework Test Harness</strong>
        <span style={{ fontSize: '12px', opacity: 0.8 }}>
          Temporary manual test panel (isolated store)
        </span>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <Button text="Reset layout" styling="outlined" onClick={layoutStore.resetLayout} />
        <Button
          text="Open all"
          styling="outlined"
          onClick={() => {
            for (const id of TEST_PANEL_IDS) {
              layoutStore.openPanel(id);
            }
          }}
        />
        {TEST_PANEL_IDS.map((id) => {
          const isOpen = layoutStore.isPanelOpen(id);
          return (
            <Button
              key={id}
              text={`${isOpen ? 'Hide' : 'Show'} ${id}`}
              styling={isOpen ? 'filled' : 'outlined'}
              onClick={() => layoutStore.togglePanel(id)}
            />
          );
        })}
      </div>

      <div style={{ fontSize: '12px', opacity: 0.85 }}>
        Open: {layoutStore.getOpenPanelIds().join(', ') || '(none)'}
        {' | '}Focused: {layoutStore.layout.focusedPanelId ?? '(none)'}
        {' | '}Dragging: {layoutStore.activeDragSession?.panelId ?? '(none)'}
        {' | '}Anchor: {layoutStore.hoveredAnchor?.mode ?? '(none)'}
      </div>
    </div>
  );
});

export const DockTestPanel = observer(() => {
  const [ui] = useState(() => new DockTestUiStore());
  const [layoutStore] = useState(() => new DockTestLayoutStore());

  const renderPanel = useMemo(() => {
    const RenderPanel = ({ panelId, isActive }: DockPanelRenderProps) => (
      <PlaceholderPanelContent panelId={panelId} isActive={isActive} layoutStore={layoutStore} />
    );
    return RenderPanel;
  }, [layoutStore]);

  return (
    <>
      <button
        type="button"
        className="btn toolbar-button"
        aria-label="Open dock test panel"
        title="Open dock test panel"
        onClick={ui.toggle}
        style={{
          position: 'fixed',
          right: '12px',
          bottom: '12px',
          zIndex: 60,
          opacity: 0.9,
        }}
      >
        Dock Test
      </button>

      <Dialog
        open={ui.isOpen}
        title="Dock Test Panel"
        icon={IconSet.CHROME_DEVTOOLS}
        onCancel={ui.close}
        className="dock-test-dialog"
      >
        <div
          style={{
            width: '100%',
            maxWidth: '100%',
            height: 'min(980px, calc(92vh - 5rem))',
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <DockTestControls layoutStore={layoutStore} />
          <div
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              overflow: 'hidden',
              display: 'flex',
            }}
          >
            <DockRoot
              root={layoutStore.layout.root}
              layoutStore={layoutStore as any}
              renderPanel={renderPanel}
            />
          </div>
        </div>
      </Dialog>
    </>
  );
});

export default DockTestPanel;
