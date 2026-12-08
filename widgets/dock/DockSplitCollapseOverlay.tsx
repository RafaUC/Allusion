import React from 'react';
import type { DockCollapseHandle } from '../../src/frontend/layout/types';
import { DockCollapseButton } from './DockCollapseButton';

/**
 * Invisible overlay that hosts a split's collapse control at its top-right
 * corner. It consumes no layout space and lets pointer events through; only
 * the button itself is interactive.
 */
export const DockSplitCollapseOverlay = React.memo(
  ({ handle, right }: { handle: DockCollapseHandle | undefined; right?: string }) => {
    if (!handle) {
      return null;
    }
    const headerStyle = {
      ...(right ? { '--dock-split-collapse-right': right } : {}),
    } as React.CSSProperties;
    return (
      <div className="dock-split__header" style={headerStyle}>
        <DockCollapseButton handle={handle} className="dock-split__collapse" />
      </div>
    );
  },
);

DockSplitCollapseOverlay.displayName = 'DockSplitCollapseOverlay';
