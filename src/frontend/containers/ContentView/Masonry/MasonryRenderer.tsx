import { action } from 'mobx';
import { observer } from 'mobx-react-lite';
import React, { useEffect, useRef, useState } from 'react';
import { useStore } from 'src/frontend/contexts/StoreContext';
import FocusManager from 'src/frontend/FocusManager';
import { ViewMethod } from 'src/frontend/stores/UiStore';
import { debounce, throttle } from 'common/timeout';
import { MasonryType } from 'wasm/packages/masonry';
import { GalleryProps, getThumbnailSize, isTextFieldEvent } from '../utils';
import { MasonryWorkerAdapter } from './MasonryWorkerAdapter';
import VirtualizedRenderer from './VirtualizedRenderer';
import { subscribeWindowKeyDown } from '../../../windows/documentBridge';

type SupportedViewMethod =
  | ViewMethod.MasonryVertical
  | ViewMethod.MasonryHorizontal
  | ViewMethod.Grid;

const ViewMethodLayoutDict: Record<SupportedViewMethod, MasonryType> = {
  [ViewMethod.MasonryVertical]: MasonryType.Vertical,
  [ViewMethod.MasonryHorizontal]: MasonryType.Horizontal,
  [ViewMethod.Grid]: MasonryType.Grid,
};

const SCROLL_BAR_WIDTH = 8;
const MASONRY_PADDING = 8; // Note: keep in sync with .masonry class padding

/**
 * Identity of one masonry layout computation: every input the worker reads.
 * The content panel stays mounted across layout modes, so the worker keeps its
 * layout through a mode switch. A switch alone therefore must not recompute;
 * only a real change in this signature (a window resize while slide mode was
 * open, a new thumbnail size or view method) does.
 */
function getMasonryEnvironmentKey(
  containerWidth: number,
  thumbnailSize: number,
  masonryItemPadding: number,
  viewMethod: SupportedViewMethod,
): string {
  return `${containerWidth}|${thumbnailSize}|${masonryItemPadding}|${viewMethod}`;
}

const worker = new MasonryWorkerAdapter();

const MasonryRenderer = observer(({ contentRect, select, lastSelectionIndex }: GalleryProps) => {
  const { fileStore, uiStore, layoutStore } = useStore();
  const [containerHeight, setContainerHeight] = useState<number>();
  // The timestamp from when the layout was last updated
  const [layoutTimestamp, setLayoutTimestamp] = useState<Date>(new Date());
  // Needed in order to re-render forcefully when the layout updates
  // Doesn't seem to be necessary anymore - might cause overlapping thumbnails, but could not reproduce
  const [forceRerenderObj, setForceRerenderObj] = useState<Date>(new Date());
  const thumbnailSize = getThumbnailSize(uiStore.thumbnailSize);
  const masonryItemPadding = uiStore.masonryItemPadding;
  const containerWidth =
    contentRect.width - SCROLL_BAR_WIDTH - MASONRY_PADDING + masonryItemPadding;

  const viewMethod = uiStore.method as SupportedViewMethod;
  const numImages = fileStore.fileDimensions.length;
  const isSlideMode = uiStore.isSlideMode;
  // Snapshot of the file list version: the item-order effect runs after commit,
  // where reading the observable again would be an untracked read. The render
  // read above is the tracked one; the effect only compares against this copy.
  const lastRefetch = fileStore.fileListLastRefetch;
  const environmentKey = getMasonryEnvironmentKey(
    containerWidth,
    thumbnailSize,
    masonryItemPadding,
    viewMethod,
  );
  /** Environment of the layout the worker currently holds. */
  const computedEnvironment = useRef('');
  /**
   * Latest committed slide-mode state. Updated by the resize effect so the
   * debounced resize callback (which runs outside React) can check it without
   * reading the store outside a reactive context. It also detects the exit run.
   */
  const slideModeRef = useRef(isSlideMode);
  // Latest render's file-list version for async layout callbacks to mark ready.
  const currentRefetchRef = useRef(lastRefetch);
  currentRefetchRef.current = lastRefetch;
  /** File-list version the worker's layout has finished computing for. */
  const [layoutReadyRefetch, setLayoutReadyRefetch] = useState(lastRefetch);
  /**
   * File list the worker layout was last computed for. The item-order effect
   * also re-runs on a slide-mode toggle; comparing against this tells that case
   * apart from a real item change. Seeded on mount, where the mount effect
   * already computes the first layout.
   */
  const computedItemOrder = useRef({ numImages, lastRefetch });

  // Vertical keyboard navigation with lastSelectionIndex
  // note: horizontal keyboard navigation is handled elsewhere: LayoutSwitcher
  useEffect(() => {
    const onKeyDown = action((e: KeyboardEvent) => {
      // Home/End jump to the first/last file, also when nothing is selected
      if ((e.key === 'Home' || e.key === 'End') && !isTextFieldEvent(e) && !uiStore.isSlideMode) {
        e.preventDefault();
        if (e.key === 'Home') {
          fileStore.jumpToFirst();
        } else {
          fileStore.jumpToLast();
        }
        return;
      }
      let index = lastSelectionIndex.current;
      if (index === undefined) {
        return;
      }
      // Find the image that's below/above the center of the current image
      const curTransform = worker.getTransform(index);
      const curTransformCenter = curTransform[3] + curTransform[0] / 2;
      const maxLookAhead = 100;
      const numFiles = fileStore.fileDimensions.length;

      if (e.key === 'ArrowUp') {
        for (let i = index - 1; i > Math.max(0, i - maxLookAhead); i--) {
          const [tWidth, , , tLeft] = worker.getTransform(i);
          if (tLeft < curTransformCenter && tLeft + tWidth > curTransformCenter) {
            index = i;
            break;
          }
        }
      } else if (e.key === 'ArrowDown' && index < numFiles - 1) {
        for (let i = index + 1; i < Math.min(i + maxLookAhead, numFiles); i++) {
          const [tWidth, , , tLeft] = worker.getTransform(i);
          if (tLeft < curTransformCenter && tLeft + tWidth > curTransformCenter) {
            index = i;
            break;
          }
        }
      } else if (e.key === 'PageUp') {
        uiStore.setFirstItem(0);
        setLayoutTimestamp(new Date()); // Force scroll with a new layout timestamp
        return;
      } else if (e.key === 'PageDown') {
        uiStore.setFirstItem(numFiles - 1);
        setLayoutTimestamp(new Date()); // Force scroll with a new layout timestamp
        return;
      } else {
        return;
      }
      e.preventDefault();
      select(fileStore.fileList[index], e.ctrlKey || e.metaKey, e.shiftKey);

      // Don't change focus when TagEditor overlay is open: is closes onBlur
      if (!layoutStore.isPanelOpen('file-tags-editor')) {
        FocusManager.focusGallery();
      }
    });

    const throttledKeyDown = throttle(onKeyDown, 50);
    return subscribeWindowKeyDown(throttledKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After a jump to the first/last file (Home/End or the context menu), scroll to it once the new page has loaded
  const lastJump = fileStore.lastJump;
  const handledJump = useRef(lastJump);
  useEffect(() => {
    if (!lastJump || lastJump === handledJump.current) {
      return;
    }
    handledJump.current = lastJump;
    const timeout = setTimeout(
      action(() => {
        uiStore.setFirstItem(
          lastJump.position === 'first' ? 0 : fileStore.fileDimensions.length - 1,
        );
        setLayoutTimestamp(new Date());
      }),
      200,
    );
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastJump]);

  // Handle keyboard Control thumbnail size here since this componente renders masonry view
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        // (e.deltaY > 0 = down, < 0 = up)
        if (e.deltaY < 0) {
          uiStore.setThumbnailSize((prev) => {
            if (typeof prev !== 'number') {
              return 368; // reset to medium
            }
            return prev + 20;
          });
        } else {
          uiStore.setThumbnailSize((prev) => {
            if (typeof prev !== 'number') {
              return 368; // reset to medium
            }
            return prev - 20;
          });
        }
      }
    };

    const throttledHandleWheel = throttle(handleWheel, 50);
    window.addEventListener('wheel', throttledHandleWheel, { passive: false });
    return () => window.removeEventListener('wheel', throttledHandleWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Initialize on mount
  useEffect(() => {
    (async function onMount() {
      try {
        await worker.initialize(numImages);
        const containerHeight = await worker.compute(
          fileStore.fileDimensions,
          numImages,
          containerWidth,
          {
            thumbSize: thumbnailSize,
            type: ViewMethodLayoutDict[viewMethod],
            padding: masonryItemPadding,
          },
        );
        setContainerHeight(containerHeight);
        setLayoutTimestamp(new Date());
        setLayoutReadyRefetch(lastRefetch);
        setForceRerenderObj(new Date());
        computedEnvironment.current = environmentKey;
      } catch (e) {
        console.error(e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compute new layout when content changes (new fileList, e.g. sorting, searching).
  // Paused in slide mode, and `isSlideMode` is a dependency so a change made while
  // the overlay was open is picked up on exit. A plain mode toggle leaves the file
  // list untouched and is skipped, so exiting slide mode does not recompute.
  useEffect(() => {
    if (isSlideMode || containerHeight === undefined || containerWidth <= 100) {
      return undefined;
    }
    const previous = computedItemOrder.current;
    if (previous.numImages === numImages && previous.lastRefetch === lastRefetch) {
      return undefined;
    }
    computedItemOrder.current = { numImages, lastRefetch };
    // todo: could debounce if needed. Or only recompute in increments?
    console.debug('Masonry: Items changed. Computing new layout!');
    (async function onItemOrderChange() {
      try {
        const containerHeight = await worker.compute(
          fileStore.fileDimensions,
          numImages,
          containerWidth,
          {
            thumbSize: thumbnailSize,
            type: ViewMethodLayoutDict[viewMethod],
            padding: masonryItemPadding,
          },
        );
        setContainerHeight(containerHeight);
        setLayoutTimestamp(new Date());
        setLayoutReadyRefetch(lastRefetch);
        computedEnvironment.current = environmentKey;
        // setForceRerenderObj(new Date()); // doesn't seem necessary anymore, which is nice, because it caused flickering when refetching
      } catch (e) {
        console.error(e);
      }
    })();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numImages, lastRefetch, isSlideMode]);

  const handleResize = useRef(
    (() => {
      async function onResize(
        containerWidth: number,
        thumbnailSize: number,
        masonryItemPadding: number,
        viewMethod: SupportedViewMethod,
      ) {
        // A debounced recompute scheduled just before entering slide mode must
        // not run behind the slide overlay. Read the committed React state copy
        // instead of the store: this callback runs outside a reactive context.
        if (slideModeRef.current) {
          return;
        }
        console.debug('Masonry: Environment changed. Recomputing layout!');
        try {
          const containerHeight = await worker.recompute(containerWidth, {
            thumbSize: thumbnailSize,
            type: ViewMethodLayoutDict[viewMethod],
            padding: masonryItemPadding,
          });
          setContainerHeight(containerHeight);
          setLayoutTimestamp(new Date());
          setLayoutReadyRefetch(currentRefetchRef.current);
          computedEnvironment.current = getMasonryEnvironmentKey(
            containerWidth,
            thumbnailSize,
            masonryItemPadding,
            viewMethod,
          );
          // no need for force rerender: causes flickering. Rerender already happening due to container height update anyways
        } catch (e) {
          console.error(e);
        }
      }

      // Debounce is not needed due to performance, but images are
      // sometimes repeatedly swapping columns every recomputation, which looks awful
      return debounce(onResize, 150);
    })(),
  );

  // Re-compute when the environment changes (container width, thumbnail size, view method).
  // The worker keeps its layout across layout-mode switches (the content panel stays
  // mounted), and leaving slide mode restores the panel widths it had on entry, so
  // its signature is usually unchanged: skip the recompute in that case and only
  // run it when the environment really differs.
  useEffect(() => {
    const justLeftSlideMode = slideModeRef.current && !isSlideMode;
    slideModeRef.current = isSlideMode;
    if (isSlideMode || containerHeight === undefined || containerWidth <= 100) {
      return undefined;
    }
    // The first run after leaving slide mode can still see the wider slide-mode
    // container because the resize observer has not reported the restored width
    // yet. Scheduling a recompute here would lay the gallery out for a width it no
    // longer has (and that stale call would then win over the settled run), so
    // ignore this run: the settled width is handled by the signature check below.
    if (justLeftSlideMode) {
      return undefined;
    }
    if (computedEnvironment.current === environmentKey) {
      return undefined;
    }
    handleResize.current(containerWidth, thumbnailSize, masonryItemPadding, viewMethod);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerWidth, handleResize, thumbnailSize, masonryItemPadding, viewMethod, isSlideMode]);

  return !containerHeight ? (
    <></>
  ) : (
    <VirtualizedRenderer
      className="masonry"
      // Force a complete re-render when the layout has been changed
      key={forceRerenderObj.getTime()}
      containerWidth={containerWidth}
      containerHeight={containerHeight}
      images={fileStore.fileList}
      layout={worker}
      overscan={thumbnailSize * 3}
      lastSelectionIndex={lastSelectionIndex}
      layoutUpdateDate={layoutTimestamp}
      layoutReadyRefetch={layoutReadyRefetch}
      padding={MASONRY_PADDING}
    />
  );
});

MasonryRenderer.displayName = 'MasonryRenderer';

export default MasonryRenderer;
