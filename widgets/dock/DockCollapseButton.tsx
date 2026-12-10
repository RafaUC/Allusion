import React, { useCallback } from 'react';
import type { DockCollapseHandle } from '../../src/frontend/layout/types';
import { useDockRenderContext } from './DockRoot';
import { DockCollapseIcon } from './DockCollapseIcon';

interface DockCollapseButtonProps {
  handle: DockCollapseHandle;
  className: string;
}

/**
 * Collapse/expand control shared by panel headers, tab strips and splits.
 *
 * Hover highlighting is pure CSS (`:has()`): the button only renders inside the
 * node it collapses, so hovering it outlines that node without extra state.
 */
export const DockCollapseButton = React.memo(({ handle, className }: DockCollapseButtonProps) => {
  const { layoutStore } = useDockRenderContext();
  const label = handle.collapsed ? `Expand ${handle.label}` : `Collapse ${handle.label}`;

  const handleClick = useCallback(() => {
    layoutStore.setCollapsed(handle.target, !handle.collapsed);
  }, [handle.collapsed, handle.target, layoutStore]);

  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-expanded={!handle.collapsed}
      title={label}
      onClick={handleClick}
    >
      <DockCollapseIcon handle={handle} />
    </button>
  );
});

DockCollapseButton.displayName = 'DockCollapseButton';
