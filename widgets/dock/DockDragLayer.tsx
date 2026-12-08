import React from 'react';
import { LAYOUT_ROOT_CONTAINER_ID, type AnchorHit } from '../../src/frontend/layout/anchors';
import { splitSpecForMode } from '../../src/frontend/layout/geometry';
import { DockAnchorOverlay } from './DockAnchorOverlay';

interface DockDragLayerProps {
  anchor: AnchorHit | null;
  dragPos: { x: number; y: number } | null;
  label: string | null;
}

/** Ratio of the preview occupied by a layout-edge drop (matches tree.ts). */
const LAYOUT_EDGE_PREVIEW_RATIO = 0.25;

/**
 * Returns the drop preview rectangle for the current anchor.
 * The preview mirrors the split/tab region that will receive the dragged panel.
 */
function getPreviewRect(anchor: AnchorHit): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const rect = anchor.rect;
  const ratio = anchor.containerId === LAYOUT_ROOT_CONTAINER_ID ? LAYOUT_EDGE_PREVIEW_RATIO : 0.5;
  const spec = splitSpecForMode(anchor.mode);
  if (!spec) {
    // Tab (and unknown) modes highlight the whole container.
    return rect;
  }
  if (spec.axis === 'horizontal') {
    return spec.before
      ? { left: rect.left, top: rect.top, width: rect.width * ratio, height: rect.height }
      : {
          left: rect.left + rect.width * (1 - ratio),
          top: rect.top,
          width: rect.width * ratio,
          height: rect.height,
        };
  }
  return spec.before
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height * ratio }
    : {
        left: rect.left,
        top: rect.top + rect.height * (1 - ratio),
        width: rect.width,
        height: rect.height * ratio,
      };
}

/**
 * Visual overlay shown while a dock panel/group drag is active.
 * It renders the candidate anchors, drop preview and a small pointer label.
 * Tab-strip hits render their own insertion indicator inside the strip, so the
 * overlay only shows the pointer label for them.
 */
export const DockDragLayer = React.memo(({ anchor, dragPos, label }: DockDragLayerProps) => {
  if (!label || !dragPos) {
    return null;
  }

  const isTabSlot = anchor?.tabIndex !== undefined;
  const previewStyle = anchor && !isTabSlot ? getPreviewRect(anchor) : undefined;
  const dragPreviewStyle = { left: dragPos.x + 12, top: dragPos.y + 12 };

  return (
    <div className="dock-drag-layer" aria-hidden="true">
      {previewStyle && <div className="dock-drop-preview" style={previewStyle} />}
      {anchor && !isTabSlot && <DockAnchorOverlay anchor={anchor} />}
      <div className="dock-drag-preview" style={dragPreviewStyle}>
        {label}
      </div>
    </div>
  );
});

DockDragLayer.displayName = 'DockDragLayer';
