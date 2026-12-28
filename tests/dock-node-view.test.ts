import { configure, runInAction } from 'mobx';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DockRoot, type DockController } from 'widgets/dock';
import { DOCK_PANEL_CAPABILITIES } from '../src/frontend/containers/AppLayout/DockController';
import { renderDockNode } from '../src/frontend/containers/AppLayout/DockNodeView';
import { ClientDockSplit, ClientDockTabGroup } from '../src/frontend/entities/DockNode';

// Mirror the app configuration (`RootStore`): reading an observable outside a
// reaction or action is reported, so accidental untracked reads fail here.
configure({ observableRequiresReaction: true, reactionRequiresObservable: true });

/** Runs `run` while collecting the MobX warnings it prints. */
function captureMobxWarnings(run: () => void): string[] {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    const message = args.map(String).join(' ');
    if (message.includes('[mobx]')) {
      warnings.push(message);
    }
  };
  try {
    run();
  } finally {
    console.warn = original;
  }
  return warnings;
}

function createTree(): ClientDockSplit {
  const split = new ClientDockSplit('split-root', 'horizontal');
  split.setChildren(
    [
      new ClientDockTabGroup('leaf-content', ['content']),
      new ClientDockTabGroup('leaf-hidden', ['inspector'], 'inspector', false, true),
    ],
    [0.7, 0.3],
  );
  return split;
}

function renderTree(root: ClientDockSplit): string {
  return renderToStaticMarkup(
    React.createElement(DockRoot, {
      root,
      controller: {} as DockController,
      capabilities: DOCK_PANEL_CAPABILITIES,
      activeDragSession: null,
      collapseHandles: new Map(),
      splitSlotsByLeaf: new Map(),
      splitSlotByNode: new Map(),
      renderNode: renderDockNode,
      renderPanel: () => React.createElement('span', null, 'panel'),
    }),
  );
}

describe('DockNodeView', () => {
  it('renders the reactive tree without untracked observable reads', () => {
    const root = createTree();

    // Control: the capture must report a real untracked read, otherwise the
    // assertion below would pass for the wrong reason.
    expect(captureMobxWarnings(() => void root.children[0].hidden)).not.toHaveLength(0);

    const warnings = captureMobxWarnings(() => {
      const html = renderTree(root);
      expect(html).toContain('data-dock-root');
      expect(html).toContain('data-dock-container-id="leaf-content"');
      expect(html).not.toContain('leaf-hidden');

      // Moving a split resizes it repeatedly; each render must resolve the
      // child flags in the observer view rather than inside `DockSplit`.
      runInAction(() => root.setSizes([0.6, 0.4]));
      expect(renderTree(root)).toContain('data-dock-container-id="leaf-content"');
    });

    expect(warnings).toEqual([]);
  });

  it('renders a collapsed split without untracked observable reads', () => {
    const root = createTree();
    runInAction(() => {
      root.collapsed = true;
    });

    const warnings = captureMobxWarnings(() => {
      const html = renderTree(root);
      expect(html).toContain('data-dock-collapsed="true"');
      expect(html).toContain('data-dock-container-id="leaf-content"');
    });

    expect(warnings).toEqual([]);
  });
});
