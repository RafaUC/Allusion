import React from 'react';
import { DockHeaderActions } from './DockHeaderActions';
import { DockTabGroup, type DockTabGroupView } from './DockTabGroup';
import type { DockCollapseHandle } from './types';

interface DockCollapsedSplitProps {
  /** Split node id. */
  splitId: string;
  /** Collapse handle of the split (supplied by the consumer's derived handles). */
  handle?: DockCollapseHandle;
  /** First leaf of the collapsed subtree, resolved by the consumer. */
  leaf: DockTabGroupView;
}

/**
 * A collapsed split renders as a single bar showing its first leaf, with the
 * split's expand control in an absolute overlay.
 */
export const DockCollapsedSplit = React.memo(
  ({ splitId, handle, leaf }: DockCollapsedSplitProps) => (
    <div
      className="dock-collapsed-node"
      data-dock-container-id={splitId}
      data-dock-kind="split"
      data-dock-collapsed="true"
      data-dock-collapse-axis={handle?.axis}
    >
      <DockHeaderActions
        className="dock-split__header"
        handle={handle}
        buttonClassName="dock-split__collapse"
      />
      {/* The leaf's own expand control is suppressed; the split owns it. */}
      <DockTabGroup {...leaf} collapsed hideCollapse />
    </div>
  ),
);

DockCollapsedSplit.displayName = 'DockCollapsedSplit';
