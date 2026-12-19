import { useCallback, useState } from 'react';
import type { RefObject } from 'react';

/** Scroll step for the overflow buttons, as a share of the visible strip. */
const SCROLL_STEP_RATIO = 0.6;
const MIN_SCROLL_STEP = 72;

export interface TabStripScrollControls {
  /** Whether the tabs overflow and need the scroll buttons at all. */
  isOverflowing: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
  scrollLeft: () => void;
  scrollRight: () => void;
  /** Re-measures the overflow state; wired into the strip's observed sync. */
  sync: () => void;
}

/**
 * Overflow state for the dock tab strip: when the tabs do not fit, a hidden
 * scrollbar is replaced by narrow scroll buttons. The viewport ref is shared
 * with the strip's anchor-candidate subscription, which calls `sync` on
 * resize/scroll so no second observer set is needed.
 */
export function useTabStripScroll(viewportRef: RefObject<HTMLDivElement>): TabStripScrollControls {
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const sync = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const grace = viewport.querySelector<HTMLElement>('[data-dock-tab-grace]');
    const graceWidth = grace?.getBoundingClientRect().width ?? 0;
    // The trailing grab area extends the scroll range, but must not by itself
    // make a strip whose tabs fit look like it overflows.
    const contentMaxScrollLeft = Math.max(
      0,
      viewport.scrollWidth - graceWidth - viewport.clientWidth,
    );
    // Sub-pixel widths make exact comparisons unreliable at fractional scale.
    const overflowing = contentMaxScrollLeft > 1;
    const maxScrollLeft = overflowing ? contentMaxScrollLeft + graceWidth : 0;
    setIsOverflowing(overflowing);
    setCanScrollLeft(overflowing && viewport.scrollLeft > 1);
    setCanScrollRight(overflowing && viewport.scrollLeft < maxScrollLeft - 1);
  }, [viewportRef]);

  const scrollTabs = useCallback(
    (direction: -1 | 1) => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const step = Math.max(MIN_SCROLL_STEP, Math.round(viewport.clientWidth * SCROLL_STEP_RATIO));
      viewport.scrollBy({ left: direction * step, behavior: 'smooth' });
    },
    [viewportRef],
  );

  const scrollLeft = useCallback(() => scrollTabs(-1), [scrollTabs]);
  const scrollRight = useCallback(() => scrollTabs(1), [scrollTabs]);

  return { isOverflowing, canScrollLeft, canScrollRight, scrollLeft, scrollRight, sync };
}
