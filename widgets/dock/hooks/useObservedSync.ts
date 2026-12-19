import { useCallback, useEffect, useRef } from 'react';
import type { AnchorCandidate } from '../anchors';

export interface ObservedSyncOptions {
  /** Also re-run the sync when the first target scrolls. */
  scroll?: boolean;
  /** Called once when the subscription is torn down. */
  onCleanup?: () => void;
}

/**
 * Runs `sync` immediately and again whenever any subscribed element resizes,
 * the window resizes, or (with `scroll`) the first target scrolls.
 *
 * `getTargets` is read on every (re)subscription so element lists can be
 * queried from the DOM at that moment. Re-subscription is driven by the
 * `sync` identity: callers wrap their sync in `useCallback` with the deps
 * that make re-measuring necessary (element set or published data changes).
 * `onCleanup` is kept in a ref so an inline teardown callback does not churn
 * the subscription.
 */
export function useObservedSync(
  sync: () => void,
  getTargets: () => readonly (Element | null | undefined)[],
  options: ObservedSyncOptions = {},
): void {
  const { scroll = false, onCleanup } = options;
  const getTargetsRef = useRef(getTargets);
  getTargetsRef.current = getTargets;
  const onCleanupRef = useRef(onCleanup);
  onCleanupRef.current = onCleanup;

  useEffect(() => {
    const targets = getTargetsRef.current().filter((target): target is Element => !!target);
    if (targets.length === 0) {
      return;
    }
    sync();
    // Floats portal their dock into a child document: measure and listen in
    // that window, because observers from the main realm are not reliably
    // notified for elements of another document.
    const view = targets[0].ownerDocument.defaultView ?? window;
    const observer = new view.ResizeObserver(sync);
    targets.forEach((target) => observer.observe(target));
    view.addEventListener('resize', sync);
    const primary = targets[0];
    if (scroll) {
      primary.addEventListener('scroll', sync, { passive: true });
    }
    return () => {
      observer.disconnect();
      view.removeEventListener('resize', sync);
      if (scroll) {
        primary.removeEventListener('scroll', sync);
      }
      onCleanupRef.current?.();
    };
  }, [sync, scroll]);
}

/**
 * Registers a dock anchor candidate for an element subtree: `sync` publishes
 * the candidate, resizes/window resizes/scrolls re-publish it, and teardown
 * unregisters it.
 */
export function useDockAnchorCandidate<P extends string = string>(
  key: string,
  sync: () => void,
  getTargets: () => readonly (Element | null | undefined)[],
  registerCandidate: (candidateKey: string, candidate: AnchorCandidate<P> | null) => void,
  options: { scroll?: boolean } = {},
): void {
  const { scroll = false } = options;
  const unregister = useCallback(() => registerCandidate(key, null), [key, registerCandidate]);
  useObservedSync(sync, getTargets, { scroll, onCleanup: unregister });
}
