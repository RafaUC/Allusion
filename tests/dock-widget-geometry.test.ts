import {
  clampFloatingBounds,
  collapseFloatingBounds,
  cursorSampleMatchesPointer,
  DEFAULT_FLOAT_SIZE,
  expandFloatingBounds,
  FLOAT_COLLAPSED_HEIGHT,
  floatingBoundsEqual,
  getFloatingBoundsAt,
  MIN_FLOAT_HEIGHT,
  MIN_FLOAT_WIDTH,
  normalizePaneGrow,
  normalizeSizes,
  resizeFloatingBounds,
  splitSpecForMode,
  translateFloatingBounds,
  type FloatingResizeEdge,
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

    it('should center floating bounds on the desktop point', () => {
      const primary = { x: 0, y: 0, width: 1920, height: 1080 };
      expect(getFloatingBoundsAt(500, 400, [primary])).toEqual({
        x: 320,
        y: 160,
        ...DEFAULT_FLOAT_SIZE,
      });
    });

    it('should clamp floating bounds into the containing work area', () => {
      const primary = { x: 0, y: 0, width: 1920, height: 1080 };
      expect(getFloatingBoundsAt(0, 0, [primary])).toEqual({ x: 0, y: 0, ...DEFAULT_FLOAT_SIZE });
      expect(getFloatingBoundsAt(1920, 1080, [primary])).toEqual({
        x: 1920 - DEFAULT_FLOAT_SIZE.width,
        y: 1080 - DEFAULT_FLOAT_SIZE.height,
        ...DEFAULT_FLOAT_SIZE,
      });
    });

    it('should support negative coordinates for displays left/above the primary', () => {
      const left = { x: -1920, y: 0, width: 1920, height: 1080 };
      expect(getFloatingBoundsAt(-1920, 0, [left]).x).toBe(-1920);
      expect(getFloatingBoundsAt(-1920, 0, [left]).y).toBe(0);
    });

    it('should keep the float reachable when the work area is smaller than the minimum', () => {
      const tiny = { x: 100, y: 100, width: 100, height: 80 };
      expect(clampFloatingBounds({ x: 0, y: 0, width: 800, height: 600 }, [tiny])).toEqual({
        x: 100,
        y: 100,
        width: 100,
        height: 80,
      });
    });

    it('should move a float to the nearest work area when its display is gone', () => {
      const primary = { x: 0, y: 0, width: 1920, height: 1080 };
      const right = { x: 1920, y: 0, width: 1920, height: 1080 };
      // Saved partially below both displays (e.g. the bottom display was
      // unplugged): the right display is the nearest, so the float clamps into
      // it and keeps its size.
      const bounds = clampFloatingBounds({ x: 2100, y: 1200, width: 500, height: 400 }, [
        primary,
        right,
      ]);
      expect(bounds).toEqual({ x: 2100, y: 680, width: 500, height: 400 });
    });

    it('should normalize size without moving the float when no work areas are known', () => {
      expect(clampFloatingBounds({ x: 30.4, y: -5, width: 100, height: 50 }, [])).toEqual({
        x: 30,
        y: -5,
        width: MIN_FLOAT_WIDTH,
        height: MIN_FLOAT_HEIGHT,
      });
    });

    it('should translate bounds by the pointer delta', () => {
      expect(translateFloatingBounds({ x: 10, y: 20, width: 300, height: 200 }, 15, -5)).toEqual({
        x: 25,
        y: 15,
        width: 300,
        height: 200,
      });
    });

    it('should resize from an edge while anchoring the opposite edge', () => {
      const base = { x: 100, y: 100, width: 400, height: 300 };
      expect(resizeFloatingBounds(base, 'se', 50, 40)).toEqual({
        x: 100,
        y: 100,
        width: 450,
        height: 340,
      });
      expect(resizeFloatingBounds(base, 'nw', -30, -20)).toEqual({
        x: 70,
        y: 80,
        width: 430,
        height: 320,
      });
    });

    it('should clamp a resize to the work area without moving the anchored edge', () => {
      const area = { x: 0, y: 0, width: 1000, height: 800 };
      const base = { x: 100, y: 100, width: 400, height: 300 };
      // West/north drags past the work-area origin keep the right/bottom edge
      // fixed instead of growing the opposite side.
      expect(resizeFloatingBounds(base, 'w', -400, 0, [area])).toEqual({
        x: 0,
        y: 100,
        width: 500,
        height: 300,
      });
      expect(resizeFloatingBounds(base, 'n', 0, -400, [area])).toEqual({
        x: 100,
        y: 0,
        width: 400,
        height: 400,
      });
      // East/south drags stop at the far border and leave the origin anchored.
      expect(resizeFloatingBounds(base, 'e', 2000, 0, [area])).toEqual({
        x: 100,
        y: 100,
        width: 900,
        height: 300,
      });
      expect(resizeFloatingBounds(base, 's', 0, 2000, [area])).toEqual({
        x: 100,
        y: 100,
        width: 400,
        height: 700,
      });
      // A corner resize clamps both axes independently.
      expect(resizeFloatingBounds(base, 'nw', -400, -400, [area])).toEqual({
        x: 0,
        y: 0,
        width: 500,
        height: 400,
      });
    });

    it('should keep the starting work area as the resize reference', () => {
      const left = { x: 0, y: 0, width: 1000, height: 800 };
      const right = { x: 1000, y: 0, width: 1000, height: 800 };
      const base = { x: 100, y: 100, width: 400, height: 300 };
      // Dragging the east edge past the seam stops at the starting display
      // instead of jumping to the second one mid-gesture.
      expect(resizeFloatingBounds(base, 'e', 2000, 0, [left, right])).toEqual({
        x: 100,
        y: 100,
        width: 900,
        height: 300,
      });
    });

    it('should keep a resize inside a work area smaller than the minimum float', () => {
      const tiny = { x: 100, y: 100, width: 100, height: 80 };
      const base = clampFloatingBounds({ x: 100, y: 100, width: 800, height: 600 }, [tiny]);
      expect(base).toEqual({ x: 100, y: 100, width: 100, height: 80 });
      expect(resizeFloatingBounds(base, 'e', 50, 0, [tiny])).toEqual({
        x: 100,
        y: 100,
        width: 100,
        height: 80,
      });
      expect(resizeFloatingBounds(base, 'w', -50, 0, [tiny])).toEqual({
        x: 100,
        y: 100,
        width: 100,
        height: 80,
      });
    });

    it('should check whether a native cursor sample matches the pointer', () => {
      expect(cursorSampleMatchesPointer({ x: 100, y: 100 }, 100, 100)).toBe(true);
      expect(cursorSampleMatchesPointer({ x: 100, y: 100 }, 120, 120)).toBe(true);
      expect(cursorSampleMatchesPointer({ x: 0, y: 0 }, 100, 100)).toBe(false);
      expect(cursorSampleMatchesPointer({ x: Number.NaN, y: 100 }, 100, 100)).toBe(false);
    });

    it('should stop at the minimum size instead of inverting the float', () => {
      const base = { x: 100, y: 100, width: 260, height: 200 };
      const west: FloatingResizeEdge = 'w';
      expect(resizeFloatingBounds(base, west, 400, 0)).toEqual({
        x: 100 + 260 - MIN_FLOAT_WIDTH,
        y: 100,
        width: MIN_FLOAT_WIDTH,
        height: 200,
      });
      const north: FloatingResizeEdge = 'n';
      expect(resizeFloatingBounds(base, north, 0, 400)).toEqual({
        x: 100,
        y: 100 + 200 - MIN_FLOAT_HEIGHT,
        width: 260,
        height: MIN_FLOAT_HEIGHT,
      });
    });

    it('should collapse a float vertically into its horizontal header bar', () => {
      const primary = { x: 0, y: 0, width: 1920, height: 1080 };
      const bounds = { x: 500, y: 300, width: 360, height: 480 };
      expect(collapseFloatingBounds(bounds, [primary])).toEqual({
        x: 500,
        y: 300,
        width: 360,
        height: FLOAT_COLLAPSED_HEIGHT,
      });
      // A bar near the bottom edge is clamped so it stays fully visible.
      expect(collapseFloatingBounds({ ...bounds, y: 1070 }, [primary]).y).toBe(
        1080 - FLOAT_COLLAPSED_HEIGHT,
      );
    });

    it('should expand a collapsed float to its saved height or the default', () => {
      const primary = { x: 0, y: 0, width: 1920, height: 1080 };
      const bar = { x: 500, y: 300, width: 360, height: FLOAT_COLLAPSED_HEIGHT };
      expect(expandFloatingBounds(bar, 520, [primary])).toEqual({
        x: 500,
        y: 300,
        width: 360,
        height: 520,
      });
      expect(expandFloatingBounds(bar, undefined, [primary]).height).toBe(
        DEFAULT_FLOAT_SIZE.height,
      );
    });

    it('should compare bounds by integer value', () => {
      expect(
        floatingBoundsEqual(
          { x: 1, y: 2, width: 3, height: 4 },
          { x: 1, y: 2, width: 3, height: 4 },
        ),
      ).toBe(true);
      expect(
        floatingBoundsEqual(
          { x: 1, y: 2, width: 3, height: 4 },
          { x: 2, y: 2, width: 3, height: 4 },
        ),
      ).toBe(false);
    });
  });
});
