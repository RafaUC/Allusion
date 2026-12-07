import React from 'react';
import type { AnchorHit } from '../../src/frontend/layout/anchors';

export const DockAnchorOverlay: React.FC<{ anchor: AnchorHit }> = ({ anchor }) => (
  <div
    className="dock-anchor-overlay"
    style={{
      left: anchor.rect.left,
      top: anchor.rect.top,
      width: anchor.rect.width,
      height: anchor.rect.height,
    }}
  >
    <div
      className={`dock-anchor dock-anchor--center ${anchor.mode === 'tab' ? 'is-active' : ''}`}
    />
    <div
      className={`dock-anchor dock-anchor--left ${anchor.mode === 'split-left' ? 'is-active' : ''}`}
    />
    <div
      className={`dock-anchor dock-anchor--right ${
        anchor.mode === 'split-right' ? 'is-active' : ''
      }`}
    />
    <div
      className={`dock-anchor dock-anchor--top ${anchor.mode === 'split-top' ? 'is-active' : ''}`}
    />
    <div
      className={`dock-anchor dock-anchor--bottom ${
        anchor.mode === 'split-bottom' ? 'is-active' : ''
      }`}
    />
  </div>
);
