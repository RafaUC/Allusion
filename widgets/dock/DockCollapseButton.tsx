import React, { useCallback } from 'react';
import { IconSet } from 'widgets/icons';
import type { DockCollapseDirection, DockCollapseHandle } from './types';
import { useDockRenderContext } from './DockRoot';

interface DockCollapseButtonProps {
  handle: DockCollapseHandle;
  className: string;
}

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

// The arrow glyph is not centered in its viewBox: its bounding box sits
// ~0.7/13 of the box to the right of center. Nudge it back along its own axis;
// the translate composes after the rotate, so the same correction holds rotated
// and unrotated.
const GLYPH_CENTERING_OFFSET = -5.4;

/**
 * Collapse/expand control shared by panel headers, tab strips and splits.
 *
 * Hover highlighting is pure CSS (`:has()`): the button only renders inside the
 * node it collapses, so hovering it outlines that node without extra state. The
 * chevron points along the collapse axis and flips when the node collapses.
 */
export const DockCollapseButton = React.memo(({ handle, className }: DockCollapseButtonProps) => {
  const { controller } = useDockRenderContext();
  const label = handle.collapsed ? `Expand ${handle.label}` : `Collapse ${handle.label}`;
  const direction = handle.collapsed ? OPPOSITE[handle.direction] : handle.direction;

  const handleClick = useCallback(() => {
    controller.setCollapsed(handle.target, !handle.collapsed);
  }, [controller, handle.collapsed, handle.target]);

  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-expanded={!handle.collapsed}
      title={label}
      onClick={handleClick}
    >
      <span
        className="dock-collapse__icon"
        style={{
          transform: `rotate(${ROTATION[direction]}deg) translateX(${GLYPH_CENTERING_OFFSET}%)`,
        }}
        aria-hidden="true"
      >
        {IconSet.SMALL_ARROW_RIGHT}
      </span>
    </button>
  );
});

DockCollapseButton.displayName = 'DockCollapseButton';
