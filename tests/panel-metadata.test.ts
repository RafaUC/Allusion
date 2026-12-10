import { PANEL_METADATA } from '../src/frontend/layout/panelMetadata';
import { PANEL_CAPABILITIES, PanelIds } from '../src/frontend/layout/panelIds';
import { createDefaultLayout } from '../src/frontend/layout/tree';
import type { DockNode } from '../src/frontend/layout/types';

describe('panel metadata', () => {
  it('should describe each panel and its default layout location', () => {
    const root = createDefaultLayout().root;
    expect(Object.keys(PANEL_METADATA).sort()).toEqual([...PanelIds].sort());

    for (const id of PanelIds) {
      const metadata = PANEL_METADATA[id];
      expect(metadata.title).toBeTruthy();
      expect(metadata.icon).toBeTruthy();
      expect(metadata.capabilities).toBe(PANEL_CAPABILITIES[id]);

      let node: DockNode | undefined = root;
      for (let index = 0; index < metadata.defaultLocation.length; index++) {
        expect(node?.id).toBe(metadata.defaultLocation[index]);
        if (node?.kind === 'split') {
          const nextId = metadata.defaultLocation[index + 1];
          node = node.children.find((child) => child.id === nextId);
        }
      }
      expect(node?.kind).toBe('tab-group');
      if (node?.kind === 'tab-group') {
        expect(node.tabs).toContain(id);
      }
    }
  });
});
