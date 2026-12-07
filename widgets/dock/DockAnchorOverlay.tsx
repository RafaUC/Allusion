import React from 'react';
import type { AnchorHit } from '../../src/frontend/layout/anchors';

interface DockAnchorOverlayProps {
  anchor: AnchorHit;
}

/** Returns the class name for an anchor marker, including its active state. */
function getAnchorClassName(
  position: 'center' | 'left' | 'right' | 'top' | 'bottom',
  active: boolean,
): string {
  return ['dock-anchor', `dock-anchor--${position}`, active ? 'is-active' : '']
    .filter(Boolean)
    .join(' ');
}

/**
 * Renders the dock anchor markers for the active drop candidate.
 * The parent drag layer positions this overlay over the target panel bounds.
 */
export const DockAnchorOverlay = React.memo(({ anchor }: DockAnchorOverlayProps) => {
  return (
    <div
      className="dock-anchor-overlay"
      style={{
        left: anchor.rect.left,
        top: anchor.rect.top,
        width: anchor.rect.width,
        height: anchor.rect.height,
      }}
    >
      <div className={getAnchorClassName('center', anchor.mode === 'tab')} />
      <div className={getAnchorClassName('left', anchor.mode === 'split-left')} />
      <div className={getAnchorClassName('right', anchor.mode === 'split-right')} />
      <div className={getAnchorClassName('top', anchor.mode === 'split-top')} />
      <div className={getAnchorClassName('bottom', anchor.mode === 'split-bottom')} />
    </div>
  );
});

DockAnchorOverlay.displayName = 'DockAnchorOverlay';
