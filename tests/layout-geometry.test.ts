import { resolveDropAnchor, type AnchorCandidate } from '../src/frontend/layout/anchors';
import { normalizePaneGrow, normalizeSizes } from '../src/frontend/layout/geometry';

function candidate(overrides: Partial<AnchorCandidate> = {}): AnchorCandidate {
  return {
    containerId: 'panel:locations',
    panelId: 'locations',
    rect: { left: 100, top: 100, width: 200, height: 200 },
    canTab: true,
    ...overrides,
  };
}

describe('layout geometry and anchors', () => {
  test('normalizeSizes always sums to one and distributes positive values', () => {
    const sizes = normalizeSizes([1, 1, 2]);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(sizes[2]).toBeGreaterThan(sizes[0]);
    const broken = normalizeSizes([0, 0, 0]);
    expect(broken.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });

  test('normalizePaneGrow renormalizes the panes that survive a collapse', () => {
    const sizes = [0.2, 0.6, 0.2];
    expect(normalizePaneGrow([false, false, false], sizes)).toEqual(sizes);

    // A collapsed pane must not leave a gap: flex-grow sums to 1 again and the
    // remaining panes keep their relative ratio.
    const afterFirst = normalizePaneGrow([true, false, false], sizes);
    expect(afterFirst[0]).toBe(0);
    expect(afterFirst[1] + afterFirst[2]).toBeCloseTo(1, 6);
    expect(afterFirst[1] / afterFirst[2]).toBeCloseTo(0.6 / 0.2, 6);

    // Everything collapsed: no grow factors, no division by zero.
    expect(normalizePaneGrow([true, true, true], sizes)).toEqual([0, 0, 0]);
  });

  test('center of a tabbable candidate resolves to a tab anchor', () => {
    const hit = resolveDropAnchor(200, 200, [candidate()], 'tags');
    expect(hit?.mode).toBe('tab');
    expect(hit?.panelId).toBe('locations');
  });

  test('edge of a candidate resolves to a split anchor', () => {
    const hit = resolveDropAnchor(105, 200, [candidate()], 'tags');
    expect(hit?.mode).toBe('split-left');
    expect(resolveDropAnchor(295, 200, [candidate()], 'tags')?.mode).toBe('split-right');
    expect(resolveDropAnchor(200, 105, [candidate()], 'tags')?.mode).toBe('split-top');
    expect(resolveDropAnchor(200, 295, [candidate()], 'tags')?.mode).toBe('split-bottom');
  });

  test('base content is never a tab target and cannot be dragged', () => {
    const baseCandidate = candidate({
      containerId: 'panel:content',
      panelId: 'content',
      canTab: false,
    });
    expect(resolveDropAnchor(200, 200, [baseCandidate], 'tags')?.mode).not.toBe('tab');
    expect(resolveDropAnchor(200, 200, [candidate()], 'content')).toBeNull();
  });

  test('pointer outside every candidate resolves to null', () => {
    expect(resolveDropAnchor(10, 10, [candidate()], 'tags')).toBeNull();
  });
});
