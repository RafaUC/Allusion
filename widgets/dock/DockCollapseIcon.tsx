import React from 'react';
import { IconSet } from 'widgets/icons';
import type { DockCollapseDirection, DockCollapseHandle } from '../../src/frontend/layout/types';

const ROTATION: Record<DockCollapseDirection, number> = {
  right: 0,
  down: 90,
  left: 180,
  up: 270,
};

const OPPOSITE: Record<DockCollapseDirection, DockCollapseDirection> = {
  right: 'left',
  left: 'right',
  down: 'up',
  up: 'down',
};

/** Chevron pointing along the collapse axis; it flips when the node collapses. */
export const DockCollapseIcon = React.memo(({ handle }: { handle: DockCollapseHandle }) => {
  const direction = handle.collapsed ? OPPOSITE[handle.direction] : handle.direction;
  return (
    <span
      className="dock-collapse__icon"
      style={{ transform: `rotate(${ROTATION[direction]}deg)` }}
      aria-hidden="true"
    >
      {IconSet.SMALL_ARROW_RIGHT}
    </span>
  );
});

DockCollapseIcon.displayName = 'DockCollapseIcon';
