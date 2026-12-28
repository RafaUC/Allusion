import React, { useCallback, useRef } from 'react';
import { useDockChromeContext, useDockRenderContext } from './DockRoot';
import { DockHeaderActions } from './DockHeaderActions';
import { DockSplitPane } from './DockSplitPane';
import { useObservedSync } from './hooks/useObservedSync';
import type { DockAxis, DockNode } from './types';
import { cx } from 'widgets/utility';
import { MIN_SPLIT_RATIO, normalizePaneGrow, normalizeSizes } from './geometry';

// Split collapse overlays that share a leaf's corner stack leftwards in header
// slots so their controls stay beside the leaf's actions. The overlay offset
// itself lives in `dock.scss`, computed from the shared header metrics and the
// published slot count, so TypeScript and Sass cannot drift.

/** One rendered pane of a split, with its resolved layout flags. */
export interface DockSplitPaneView {
  /** Pane node; passed back to `renderNode`. */
  node: DockNode;
  collapsed: boolean;
  /** Hidden panes take no layout space and render nothing. */
  hidden: boolean;
}

interface DockSplitProps {
  /** Split node id. */
  id: string;
  axis: DockAxis;
  /** Pane ratios in `panes` order (repaired/normalized while rendering). */
  sizes: number[];
  /** Child panes supplied by the consumer's node view. */
  panes: DockSplitPaneView[];
  /** Renders a child subtree; supplied by the consumer to avoid an import cycle. */
  renderNode: (node: DockNode) => React.ReactNode;
}

/**
 * Renders a split node and translates resize-handle deltas into normalized sizes.
 */
export const DockSplit = React.memo(({ id, axis, sizes, panes, renderNode }: DockSplitProps) => {
  const { controller } = useDockRenderContext();
  const { collapseHandles, splitSlotByNode, splitSlotsByLeaf } = useDockChromeContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const rectSizeRef = useRef(0);
  // Pointer drags report a cumulative delta from drag start. We capture the
  // base sizes on start so the split tracks the cursor exactly (no incremental
  // drift/lag across renders). Keyboard resizes have no start/end and are
  // treated as incremental steps from the latest sizes.
  const dragBaseSizesRef = useRef<number[] | null>(null);
  const dragIndexRef = useRef<number | null>(null);

  const updateRectSize = useCallback(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    rectSizeRef.current = axis === 'horizontal' ? rect.width : rect.height;
  }, [axis]);

  useObservedSync(updateRectSize, () => [containerRef.current]);

  const normalizedSizes = normalizeSizes(
    sizes.length === panes.length && panes.length > 0
      ? sizes
      : panes.map(() => 1 / Math.max(1, panes.length)),
  );
  const sizesRef = useRef(normalizedSizes);
  sizesRef.current = normalizedSizes;

  // Flexbox only distributes a fraction of the free space equal to the sum of
  // the grow factors. Normalize the remaining panes to 1 so a collapsed or
  // hidden sibling's space is fully reclaimed by the others instead of leaving
  // a gap.
  const paneGrow = normalizePaneGrow(
    panes.map((pane) => pane.collapsed || pane.hidden),
    normalizedSizes,
  );
  let lastVisibleIndex = -1;
  panes.forEach((pane, index) => {
    if (!pane.hidden) {
      lastVisibleIndex = index;
    }
  });

  const handleResizePaneStart = useCallback(
    (index: number) => {
      updateRectSize();
      dragIndexRef.current = index;
      dragBaseSizesRef.current = sizesRef.current.slice();
    },
    [updateRectSize],
  );

  const handleResizePaneEnd = useCallback((index: number) => {
    if (dragIndexRef.current === index) {
      dragIndexRef.current = null;
      dragBaseSizesRef.current = null;
    }
  }, []);

  const handleResizePane = useCallback(
    (index: number, deltaPx: number) => {
      const currentRectSize = rectSizeRef.current;
      if (currentRectSize <= 0) {
        return;
      }
      // Pointer drag => cumulative delta from captured base sizes.
      // Keyboard (no active drag) => incremental step from latest sizes.
      const dragBaseSizes = dragBaseSizesRef.current;
      const isPointerDrag = dragIndexRef.current === index && dragBaseSizes !== null;
      const baseSizes = isPointerDrag ? dragBaseSizes : sizesRef.current;
      const deltaRatio = deltaPx / currentRectSize;
      const nextSizes = baseSizes.slice();
      const minRatio = MIN_SPLIT_RATIO;
      const totalPair = nextSizes[index] + nextSizes[index + 1];
      if (totalPair <= 0) {
        return;
      }
      const clampedLeft = Math.min(
        totalPair - minRatio,
        Math.max(minRatio, nextSizes[index] + deltaRatio),
      );
      nextSizes[index] = clampedLeft;
      nextSizes[index + 1] = totalPair - clampedLeft;
      controller.resizeSplit(id, nextSizes);
    },
    [controller, id],
  );

  const collapseHandle = collapseHandles.get(`split:${id}`);
  const collapseSlot = splitSlotByNode.get(id);
  // Publish the slot count (0 = no handle): styles compute the overlay offset
  // from it so the header metrics stay in one place.
  const collapseSlots = collapseHandle ? (collapseSlot?.slot ?? 0) + 1 : 0;

  return (
    <div
      ref={containerRef}
      className={cx('dock-split', `dock-split--${axis}`)}
      data-dock-container-id={id}
      data-dock-kind="split"
      style={{ flexDirection: axis === 'horizontal' ? 'row' : 'column' }}
    >
      <DockHeaderActions
        className="dock-split__header"
        handle={collapseHandle}
        buttonClassName="dock-split__collapse"
        splitSlots={collapseSlots}
      />
      {panes.map((pane, index) => {
        const grow = paneGrow[index] ?? 0;
        const key = pane.node.id;
        // Slot reservation of a collapsed leaf rail: the rail widens by this so
        // the split overlays sharing its corner keep their header slots (see
        // the rail width rule in dock.scss).
        const headerSplitSlots =
          pane.node.kind === 'tab-group' ? splitSlotsByLeaf.get(`group:${pane.node.id}`) ?? 0 : 0;
        const hidden = pane.hidden;
        const hasNextVisiblePane = index < panes.length - 1 && !panes[index + 1].hidden;
        return (
          <DockSplitPane
            key={key}
            node={pane.node}
            collapsed={pane.collapsed}
            hidden={hidden}
            axis={axis}
            grow={grow}
            index={index}
            isLast={index === lastVisibleIndex || !hasNextVisiblePane}
            headerSplitSlots={headerSplitSlots}
            onResizePane={handleResizePane}
            onResizePaneStart={handleResizePaneStart}
            onResizePaneEnd={handleResizePaneEnd}
            renderNode={renderNode}
          />
        );
      })}
    </div>
  );
});

DockSplit.displayName = 'DockSplit';
