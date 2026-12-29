import {
  getScrollbarGutterMetrics,
  isPointOnScrollbar,
  type ScrollbarGutterMetrics,
} from '../src/frontend/hooks/useScrollbarDrag';

function createMetrics(overrides: Partial<ScrollbarGutterMetrics> = {}): ScrollbarGutterMetrics {
  return {
    left: 0,
    top: 0,
    right: 500,
    bottom: 300,
    verticalScrollbarWidth: 12,
    horizontalScrollbarHeight: 0,
    direction: 'ltr',
    ...overrides,
  };
}

describe('scrollbar gutter detection', () => {
  it('detects the vertical scrollbar gutter on the right in LTR', () => {
    const metrics = createMetrics();
    expect(isPointOnScrollbar(metrics, 494, 150)).toBe(true);
    expect(isPointOnScrollbar(metrics, 488, 150)).toBe(true);
    expect(isPointOnScrollbar(metrics, 480, 150)).toBe(false);
    expect(isPointOnScrollbar(metrics, 494, 320)).toBe(false);
  });

  it('detects the vertical scrollbar gutter on the left in RTL', () => {
    const metrics = createMetrics({ direction: 'rtl' });
    expect(isPointOnScrollbar(metrics, 6, 150)).toBe(true);
    expect(isPointOnScrollbar(metrics, 0, 150)).toBe(true);
    expect(isPointOnScrollbar(metrics, 494, 150)).toBe(false);
  });

  it('detects the horizontal scrollbar gutter at the bottom', () => {
    const metrics = createMetrics({
      verticalScrollbarWidth: 0,
      horizontalScrollbarHeight: 12,
    });
    expect(isPointOnScrollbar(metrics, 250, 294)).toBe(true);
    expect(isPointOnScrollbar(metrics, 250, 300)).toBe(true);
    expect(isPointOnScrollbar(metrics, 250, 280)).toBe(false);
  });

  it('ignores elements without visible scrollbars', () => {
    const metrics = createMetrics({ verticalScrollbarWidth: 0, horizontalScrollbarHeight: 0 });
    expect(isPointOnScrollbar(metrics, 494, 150)).toBe(false);
  });

  it('derives gutter sizes from borders, offset size and client size', () => {
    const element = {
      offsetWidth: 500,
      offsetHeight: 300,
      clientWidth: 476,
      clientHeight: 288,
      getBoundingClientRect: () => ({
        left: 10,
        top: 20,
        right: 510,
        bottom: 320,
      }),
      ownerDocument: {
        defaultView: {
          getComputedStyle: () => ({
            borderLeftWidth: '1px',
            borderRightWidth: '1px',
            borderTopWidth: '2px',
            borderBottomWidth: '2px',
            direction: 'ltr',
          }),
        },
      },
    } as unknown as HTMLElement;

    expect(getScrollbarGutterMetrics(element)).toEqual({
      left: 11,
      top: 22,
      right: 509,
      bottom: 318,
      verticalScrollbarWidth: 22,
      horizontalScrollbarHeight: 8,
      direction: 'ltr',
    });
  });
});
