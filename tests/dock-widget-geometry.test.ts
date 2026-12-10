import {
  DEFAULT_FLOAT_SIZE,
  getFloatingBounds,
  normalizePaneGrow,
  normalizeSizes,
  splitSpecForMode,
} from '../widgets/dock/geometry';

describe('unit', () => {
  describe('dock widget geometry', () => {
    it('should map every split mode to its axis and side', () => {
      expect(splitSpecForMode('split-left')).toEqual({ axis: 'horizontal', before: true });
      expect(splitSpecForMode('split-right')).toEqual({ axis: 'horizontal', before: false });
      expect(splitSpecForMode('split-top')).toEqual({ axis: 'vertical', before: true });
      expect(splitSpecForMode('split-bottom')).toEqual({ axis: 'vertical', before: false });
    });

    it('should not produce a split spec for tab or unknown modes', () => {
      expect(splitSpecForMode('tab')).toBeNull();
      expect(splitSpecForMode('unknown' as never)).toBeNull();
    });

    it('should return the input array unchanged when there are no sizes', () => {
      const sizes: number[] = [];
      expect(normalizeSizes(sizes)).toBe(sizes);
    });

    it('should normalize proportions so they sum to one', () => {
      expect(normalizeSizes([1, 3])).toEqual([0.25, 0.75]);
      const thirds = normalizeSizes([2, 2, 4]);
      expect(thirds[0]).toBeCloseTo(0.25);
      expect(thirds[1]).toBeCloseTo(0.25);
      expect(thirds[2]).toBeCloseTo(0.5);
    });

    it('should repair non-finite sizes to zero', () => {
      expect(normalizeSizes([Number.NaN, 1])).toEqual([0, 1]);
      expect(normalizeSizes([Infinity, 1])).toEqual([0, 1]);
    });

    it('should distribute equal shares when every size is zero', () => {
      expect(normalizeSizes([0, 0])).toEqual([0.5, 0.5]);
    });

    it('should respect minimum sizes when normalizing', () => {
      const [first, second] = normalizeSizes([0.1, 0.9], [0.4, 0]);
      expect(first).toBeCloseTo(0.4);
      expect(second).toBeCloseTo(0.6);
      // Minimums already exceed one unit: they are scaled down proportionally.
      expect(normalizeSizes([0, 0], [0.6, 0.6])).toEqual([0.5, 0.5]);
    });

    it('should renormalize grow factors after collapsing panes', () => {
      expect(normalizePaneGrow([false, false], [0.3, 0.7])).toEqual([0.3, 0.7]);
      expect(normalizePaneGrow([true, false], [0.3, 0.7])).toEqual([0, 1]);
      expect(normalizePaneGrow([false, true], [0.3, 0.7])).toEqual([1, 0]);
      expect(normalizePaneGrow([false, false], [0, 0])).toEqual([0, 0]);
    });

    it('should center floating bounds on the drop point', () => {
      expect(getFloatingBounds(500, 400, 1000, 800)).toEqual({
        x: 320,
        y: 160,
        ...DEFAULT_FLOAT_SIZE,
      });
    });

    it('should clamp floating bounds to the viewport', () => {
      expect(getFloatingBounds(0, 0, 1000, 800)).toEqual({ x: 0, y: 0, ...DEFAULT_FLOAT_SIZE });
      expect(getFloatingBounds(1000, 800, 1000, 800)).toEqual({
        x: 640,
        y: 320,
        ...DEFAULT_FLOAT_SIZE,
      });
    });
  });
});
