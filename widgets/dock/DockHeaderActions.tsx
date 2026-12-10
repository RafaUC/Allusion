import React from 'react';
import type { DockCollapseHandle } from '../../src/frontend/layout/types';
import { DockCollapseButton } from './DockCollapseButton';
import { headerSlotStyle } from './splitSlots';

interface DockHeaderActionsProps {
  /** Host class: `dock-split__header` (overlay) or `dock-tabs__actions` (rail). */
  className: string;
  /** Collapse control to render; omitted when the node exposes no handle. */
  handle?: DockCollapseHandle;
  /** Class for the collapse control button. */
  buttonClassName: string;
  /**
   * Header slots reserved for split collapse overlays sharing this corner (0
   * = none). Publishes `--dock-header-split-slots` so styles can widen rails.
   */
  splitSlots?: number;
  /** Custom `right` offset of the control (split overlay slot positioning). */
  right?: string;
}

/**
 * Host row for dock header controls (the split's corner overlay and the tab
 * strip's action rail share this shape): an optional collapse button plus an
 * optional slot reservation so split overlays and leaf actions stay aligned.
 * Renders nothing when there is neither a handle nor a reservation.
 */
export const DockHeaderActions = React.memo(
  ({ className, handle, buttonClassName, splitSlots = 0, right }: DockHeaderActionsProps) => {
    if (!handle && splitSlots <= 0) {
      return null;
    }
    const style = {
      ...(splitSlots > 0 ? headerSlotStyle(splitSlots) : {}),
      ...(right ? { '--dock-split-collapse-right': right } : {}),
    } as React.CSSProperties;
    return (
      <div className={className} style={style}>
        {handle && <DockCollapseButton handle={handle} className={buttonClassName} />}
      </div>
    );
  },
);

DockHeaderActions.displayName = 'DockHeaderActions';
