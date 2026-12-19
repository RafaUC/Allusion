import {
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
  type DockDropPolicy,
} from '../widgets/dock/anchors';
import type { Rect } from '../widgets/dock/geometry';

const policy: DockDropPolicy = {
  isBase: (panelId) => panelId === 'content',
  canTab: (panelId) => panelId !== 'content',
};

const noTabPolicy: DockDropPolicy = {
  isBase: () => false,
  canTab: () => false,
};

function rect(left: number, top: number, width: number, height: number): Rect {
  return { left, top, width, height };
}

function panel(containerId: string, panelId: string, bounds: Rect): AnchorCandidate {
  return { containerId, panelId, groupId: containerId, rect: bounds };
}

describe('unit', () => {
  describe('dock widget drop anchors', () => {
    it('should not resolve an anchor when the base panel is dragged', () => {
      expect(resolveDropAnchor(10, 10, [], 'content', policy)).toBeNull();
    });

    it('should resolve the layout edge only inside the outer band', () => {
      const candidates: AnchorCandidate[] = [
        { containerId: 'root', kind: 'layout', rect: rect(0, 0, 1000, 800), canTab: false },
        panel('leaf-a', 'a', rect(0, 0, 400, 400)),
      ];

      expect(resolveDropAnchor(5, 400, candidates, 'a', policy)).toMatchObject({
        containerId: LAYOUT_ROOT_CONTAINER_ID,
        mode: 'split-left',
      });
      // Outside the band the panel anchor wins instead.
      expect(resolveDropAnchor(100, 400, candidates, 'a', policy)).toMatchObject({
        containerId: 'leaf-a',
        mode: 'split-bottom',
      });
    });

    it('should resolve a tab insertion slot inside a tab strip', () => {
      const candidates: AnchorCandidate[] = [
        {
          containerId: 'group-1',
          groupId: 'group-1',
          rect: rect(0, 0, 300, 30),
          canTab: true,
          tabRects: [
            { panelId: 'a', rect: rect(0, 0, 100, 30) },
            { panelId: 'b', rect: rect(100, 0, 100, 30) },
          ],
        },
      ];

      expect(resolveDropAnchor(40, 15, candidates, 'x', policy)).toMatchObject({
        containerId: 'group-1',
        groupId: 'group-1',
        mode: 'tab',
        tabIndex: 0,
      });
      expect(resolveDropAnchor(120, 15, candidates, 'x', policy)).toMatchObject({ tabIndex: 1 });
      expect(resolveDropAnchor(250, 15, candidates, 'x', policy)).toMatchObject({ tabIndex: 2 });
    });

    it('should split near the base panel edges but float at its center', () => {
      const candidates: AnchorCandidate[] = [
        panel('leaf-content', 'content', rect(0, 0, 400, 400)),
      ];

      expect(resolveDropAnchor(200, 200, candidates, 'a', policy)).toBeNull();
      expect(resolveDropAnchor(10, 200, candidates, 'a', policy)).toMatchObject({
        containerId: 'leaf-content',
        panelId: 'content',
        mode: 'split-left',
      });
    });

    it('should tab into the center when the target accepts tabs', () => {
      const candidates: AnchorCandidate[] = [panel('leaf-a', 'a', rect(0, 0, 400, 400))];

      expect(resolveDropAnchor(200, 200, candidates, 'b', policy)).toMatchObject({
        containerId: 'leaf-a',
        panelId: 'a',
        mode: 'tab',
      });
    });

    it('should split instead of tabbing when the target rejects tabs', () => {
      const candidates: AnchorCandidate[] = [panel('leaf-a', 'a', rect(0, 0, 400, 400))];

      expect(resolveDropAnchor(200, 150, candidates, 'b', noTabPolicy)).toMatchObject({
        mode: 'split-top',
      });
    });

    it('should use the candidate canTab flag when present', () => {
      const candidates: AnchorCandidate[] = [
        { ...panel('leaf-a', 'a', rect(0, 0, 400, 400)), canTab: false },
      ];

      expect(resolveDropAnchor(200, 200, candidates, 'b', policy)).toMatchObject({
        mode: 'split-right',
      });
    });
  });
});
