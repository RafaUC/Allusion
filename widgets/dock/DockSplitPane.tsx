import React, { useCallback, useMemo } from 'react';
import { DockResizeHandle } from './DockResizeHandle';
import type { DockAxis, DockNode } from './types';

interface DockSplitPaneProps {
  node: DockNode;
  /** Collapsed flag of this pane, resolved by the consumer's node view. */
  collapsed: boolean;
  /** Hidden panes take no layout space and render nothing. */
  hidden?: boolean;
  axis: DockAxis;
  /**
   * Share of the space left after collapsed siblings, normalized to 1 across
   * the rendered panes (see `DockSplit`). Flexbox only distributes a fraction of
   * the free space when the grow factors sum to less than one, so this must add
   * up to 1 or the sibling of a collapsed pane leaves a gap.
   */
  grow: number;
  index: number;
  isLast: boolean;
  /**
   * Split collapse overlays sharing this leaf's top-right corner. A collapsed
   * rail widens by that many header slots so the overlays keep their corner
   * positions instead of floating beside the rail.
   */
  headerSplitSlots: number;
  onResizePane: (index: number, deltaPx: number) => void;
  onResizePaneStart: (index: number) => void;
  onResizePaneEnd: (index: number) => void;
  /** Renders the pane's own subtree; supplied by the consumer to avoid a cycle. */
  renderNode: (node: DockNode) => React.ReactNode;
}

/**
 * One pane of a split. Renders its subtree through the consumer's node renderer
 * and inserts a resize handle before the next sibling.
 */
export const DockSplitPane = React.memo(
  ({
    node,
    collapsed,
    hidden = false,
    axis,
    grow,
    index,
    isLast,
    headerSplitSlots,
    onResizePane,
    onResizePaneStart,
    onResizePaneEnd,
    renderNode,
  }: DockSplitPaneProps) => {
    // Collapsed panes are sized by CSS along the split axis; an inline ratio
    // would fight the fixed rail/bar thickness. Non-collapsed panes expose their
    // normalized ratio as a custom property; CSS turns it into a grow factor
    // over a zero basis so the space freed by a collapsed sibling is reclaimed.
    // A collapsed pane publishes its split-overlay slot count instead so the
    // rail width rule can reserve room for the overlays at its corner.
    const style = collapsed
      ? ({ '--dock-header-split-slots': headerSplitSlots } as React.CSSProperties)
      : ({ '--dock-pane-grow': grow } as React.CSSProperties);

    const paneClassName = ['dock-split__pane', collapsed ? 'dock-split__pane--collapsed' : '']
      .filter(Boolean)
      .join(' ');

    const handleResize = useCallback(
      (deltaPx: number) => {
        onResizePane(index, deltaPx);
      },
      [index, onResizePane],
    );

    const handleResizeStart = useCallback(() => {
      onResizePaneStart(index);
    }, [index, onResizePaneStart]);

    const handleResizeEnd = useCallback(() => {
      onResizePaneEnd(index);
    }, [index, onResizePaneEnd]);

    // Keep the child element stable across grow-factor updates so resizing a
    // split does not recreate the pane's subtree element on every frame.
    const paneContent = useMemo(() => renderNode(node), [node, renderNode]);

    if (hidden) {
      return null;
    }

    return (
      <>
        <div className={paneClassName} style={style}>
          {paneContent}
        </div>
        {!isLast ? (
          <DockResizeHandle
            axis={axis}
            onResize={handleResize}
            onResizeStart={handleResizeStart}
            onResizeEnd={handleResizeEnd}
          />
        ) : null}
      </>
    );
  },
);

DockSplitPane.displayName = 'DockSplitPane';
