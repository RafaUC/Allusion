import React from 'react';
import type { DockCollapseHandle } from './types';
import { DockCollapseButton } from './DockCollapseButton';

interface DockHeaderActionsProps {
  /** Host class: `dock-split__header` (overlay) or `dock-tabs__actions` (rail). */
  className: string;
  /** Collapse control to render; omitted when the node exposes no handle. */
  handle?: DockCollapseHandle;
  /** Class for the collapse control button. */
  buttonClassName: string;
  /**
   * Header slots reserved for split collapse overlays sharing this corner (0
   * = none). Publishes `--dock-header-split-slots` so styles can widen rails
   * and offset the split overlay.
   */
  splitSlots?: number;
}

/** CSS custom property reserving `slots` header slots in an action row. */
function headerSlotStyle(slots: number): React.CSSProperties {
  return { '--dock-header-split-slots': slots } as React.CSSProperties;
}

/**
 * Host row for dock header controls (the split's corner overlay and the tab
 * strip's action rail share this shape): an optional collapse button plus an
 * optional slot reservation so split overlays and leaf actions stay aligned.
 * Renders nothing when there is neither a handle nor a reservation.
 */
export const DockHeaderActions = React.memo(
  ({ className, handle, buttonClassName, splitSlots = 0 }: DockHeaderActionsProps) => {
    if (!handle && splitSlots <= 0) {
      return null;
    }
    const style = (splitSlots > 0 ? headerSlotStyle(splitSlots) : {}) as React.CSSProperties;
    return (
      <div className={className} style={style}>
        {handle && <DockCollapseButton handle={handle} className={buttonClassName} />}
      </div>
    );
  },
);

DockHeaderActions.displayName = 'DockHeaderActions';
