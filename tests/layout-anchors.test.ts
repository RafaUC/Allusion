import {
  LAYOUT_ROOT_CONTAINER_ID,
  resolveDropAnchor,
  type AnchorCandidate,
} from '../src/frontend/layout/anchors';
import type { Rect } from '../src/frontend/layout/geometry';

const layoutRect: Rect = { left: 0, top: 0, width: 1000, height: 800 };

const basePanelCandidate: AnchorCandidate = {
  containerId: 'content',
  panelId: 'content',
  rect: layoutRect,
  canTab: false,
};

const layoutCandidate: AnchorCandidate = {
  containerId: LAYOUT_ROOT_CONTAINER_ID,
  kind: 'layout',
  rect: layoutRect,
  canTab: false,
};

describe('dock drop anchors', () => {
  test('base panel center has no anchor (drop floats)', () => {
    expect(resolveDropAnchor(500, 400, [basePanelCandidate], 'tags')).toBeNull();
  });

  test('base panel keeps anchors near its borders only', () => {
    expect(resolveDropAnchor(30, 400, [basePanelCandidate], 'tags')?.mode).toBe('split-left');
    expect(resolveDropAnchor(970, 400, [basePanelCandidate], 'tags')?.mode).toBe('split-right');
    expect(resolveDropAnchor(500, 30, [basePanelCandidate], 'tags')?.mode).toBe('split-top');
    expect(resolveDropAnchor(500, 770, [basePanelCandidate], 'tags')?.mode).toBe('split-bottom');
    // 100px away from the closest edge is outside the active band.
    expect(resolveDropAnchor(120, 400, [basePanelCandidate], 'tags')).toBeNull();
  });

  test('layout edge band targets the whole layout root', () => {
    const hit = resolveDropAnchor(5, 400, [basePanelCandidate, layoutCandidate], 'tags');
    expect(hit?.containerId).toBe(LAYOUT_ROOT_CONTAINER_ID);
    expect(hit?.mode).toBe('split-left');
  });

  test('layout edge band yields to the base panel past the outer strip', () => {
    const hit = resolveDropAnchor(30, 400, [basePanelCandidate, layoutCandidate], 'tags');
    expect(hit?.containerId).toBe('content');
    expect(hit?.mode).toBe('split-left');
  });
});
