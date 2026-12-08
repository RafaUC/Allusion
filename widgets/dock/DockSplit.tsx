import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DockNode, DockSplitNode } from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockSplitCollapseOverlay } from './DockSplitCollapseOverlay';
import { DockSplitPane } from './DockSplitPane';
import {
  MIN_SPLIT_RATIO,
  normalizePaneGrow,
  normalizeSizes,
} from '../../src/frontend/layout/geometry';

// Mirrors the dock header metrics in dock.scss (`--dock-action-size`,
// `--dock-action-gap`, `--dock-header-padding`).
// Split collapse overlays that share a corner stack leftwards in header slots so
// their controls stay beside the leaf's actions. The offset is independent of
// the leaf's collapsed state: a collapsed leaf keeps its action rail with the
// same slot reservation (a horizontal rail widens by the reserved slots, see
// `dock.scss`), so the overlays stay at the leaf's top-right corner in the same
// order as when the leaf is expanded.
const HEADER_ACTION_SIZE = 1;
const HEADER_ACTION_GAP = 0.0625;
const HEADER_PADDING = 0.25;

/** Right offset of a split collapse overlay in its leaf's header slot. */
function getSplitCollapseRight(slot: number): string {
  const offset = HEADER_PADDING + slot * (HEADER_ACTION_SIZE + HEADER_ACTION_GAP);
  return `${offset}rem`;
}

interface DockSplitProps {
  node: DockSplitNode;
  /** Renders a child subtree; supplied by the router to avoid an import cycle. */
  renderNode: (node: DockNode) => React.ReactNode;
}

/**
 * Renders a split node and translates resize-handle deltas into normalized sizes.
 */
export const DockSplit = React.memo(({ node, renderNode }: DockSplitProps) => {
  const { layoutStore, collapseHandles, splitSlotByNode, splitSlotsByLeaf } =
    useDockRenderContext();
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
    rectSizeRef.current = node.axis === 'horizontal' ? rect.width : rect.height;
  }, [node.axis]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    updateRectSize();
    const resizeObserver = new ResizeObserver(updateRectSize);
    resizeObserver.observe(element);

    return () => {
      resizeObserver.disconnect();
    };
  }, [updateRectSize]);

  const sizes = useMemo(
    () =>
      normalizeSizes(
        node.sizes.length === node.children.length
          ? node.sizes
          : node.children.map(() => 1 / node.children.length),
      ),
    [node.children, node.sizes],
  );
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;

  // Flexbox only distributes a fraction of the free space equal to the sum of
  // the grow factors. Normalize the remaining panes to 1 so a collapsed
  // sibling's space is fully reclaimed by the others instead of leaving a gap.
  const paneGrow = normalizePaneGrow(
    node.children.map((child) => !!child.collapsed),
    sizes,
  );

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
      layoutStore.resizeSplit(node.id, nextSizes);
    },
    [layoutStore, node.id],
  );

  const collapseHandle = collapseHandles.get(`split:${node.id}`);
  const collapseSlot = splitSlotByNode.get(node.id);
  const collapseRight = collapseHandle ? getSplitCollapseRight(collapseSlot?.slot ?? 0) : undefined;

  return (
    <div
      ref={containerRef}
      className={['dock-split', `dock-split--${node.axis}`].join(' ')}
      data-dock-container-id={node.id}
      data-dock-kind="split"
      style={{ flexDirection: node.axis === 'horizontal' ? 'row' : 'column' }}
    >
      <DockSplitCollapseOverlay handle={collapseHandle} right={collapseRight} />
      {node.children.map((child, index) => {
        const grow = paneGrow[index] ?? 0;
        const key = child.id;
        // Slot reservation of a collapsed leaf rail: the rail widens by this so
        // the split overlays sharing its corner keep their header slots (see
        // the rail width rule in dock.scss).
        const headerSplitSlots =
          child.kind === 'tab-group' ? splitSlotsByLeaf.get(`group:${child.id}`) ?? 0 : 0;
        return (
          <DockSplitPane
            key={key}
            node={child}
            axis={node.axis}
            grow={grow}
            index={index}
            isLast={index === node.children.length - 1}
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
