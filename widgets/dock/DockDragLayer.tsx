import React from 'react';
import type { PanelId } from '../../src/frontend/layout/panelIds';
import type { AnchorHit } from '../../src/frontend/layout/anchors';
import { DockAnchorOverlay } from './DockAnchorOverlay';

interface Props {
  anchor: AnchorHit | null;
  dragPos: { x: number; y: number } | null;
  panelId: PanelId | null;
}

function previewRect(anchor: AnchorHit): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const r = anchor.rect;
  switch (anchor.mode) {
    case 'split-left':
      return { left: r.left, top: r.top, width: r.width / 2, height: r.height };
    case 'split-right':
      return { left: r.left + r.width / 2, top: r.top, width: r.width / 2, height: r.height };
    case 'split-top':
      return { left: r.left, top: r.top, width: r.width, height: r.height / 2 };
    case 'split-bottom':
      return { left: r.left, top: r.top + r.height / 2, width: r.width, height: r.height / 2 };
    case 'tab':
    default:
      return r;
  }
}

export const DockDragLayer: React.FC<Props> = ({ anchor, dragPos, panelId }) => {
  if (!panelId || !dragPos) {
    return null;
  }
  const preview = anchor ? previewRect(anchor) : null;
  return (
    <div className="dock-drag-layer" aria-hidden="true">
      {preview && <div className="dock-drop-preview" style={preview} />}
      {anchor && <DockAnchorOverlay anchor={anchor} />}
      <div className="dock-drag-preview" style={{ left: dragPos.x + 12, top: dragPos.y + 12 }}>
        {panelId}
      </div>
    </div>
  );
};
