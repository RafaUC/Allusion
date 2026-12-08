import React from 'react';
import type { DockDropMode } from '../../src/frontend/layout/types';
import type { AnchorHit } from '../../src/frontend/layout/anchors';
import { cx } from 'widgets/utility';

/** Anchor marker positions; the center marker is the tab (merge) target. */
const ANCHOR_POSITIONS = ['center', 'left', 'right', 'top', 'bottom'] as const;
type AnchorPosition = (typeof ANCHOR_POSITIONS)[number];

/** Drop mode that activates each marker (center = tab mode). */
const ACTIVE_MODE: Record<AnchorPosition, DockDropMode | null> = {
  center: 'tab',
  left: 'split-left',
  right: 'split-right',
  top: 'split-top',
  bottom: 'split-bottom',
};

interface DockAnchorOverlayProps {
  anchor: AnchorHit;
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
      {ANCHOR_POSITIONS.map((position) => (
        <div
          key={position}
          className={cx(
            'dock-anchor',
            `dock-anchor--${position}`,
            ACTIVE_MODE[position] === anchor.mode && 'is-active',
          )}
        />
      ))}
    </div>
  );
});

DockAnchorOverlay.displayName = 'DockAnchorOverlay';
