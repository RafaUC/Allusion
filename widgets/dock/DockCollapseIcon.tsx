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
  // The arrow glyph is not centered in its viewBox: its bounding box sits
  // ~0.7/13 of the box to the right of center. Nudge it back along its own
  // axis; the translate composes after the rotate, so the same correction
  // holds rotated and unrotated.
  const GLYPH_CENTERING_OFFSET = -5.4;
  return (
    <span
      className="dock-collapse__icon"
      style={{
        transform: `rotate(${ROTATION[direction]}deg) translateX(${GLYPH_CENTERING_OFFSET}%)`,
      }}
      aria-hidden="true"
    >
      {IconSet.SMALL_ARROW_RIGHT}
    </span>
  );
});

DockCollapseIcon.displayName = 'DockCollapseIcon';
