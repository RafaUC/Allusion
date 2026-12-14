import React from 'react';
import { LAYOUT_ROOT_CONTAINER_ID, type AnchorHit } from './anchors';
import { splitSpecForMode } from './geometry';

interface DockDragLayerProps {
  anchor: AnchorHit | null;
  dragPos: { x: number; y: number } | null;
  label: string | null;
}

/** Thickness in px of the preview strip shown for a layout-edge drop. */
const LAYOUT_EDGE_PREVIEW_PX = 28;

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
  const isLayoutEdge = anchor.containerId === LAYOUT_ROOT_CONTAINER_ID;
  const spec = splitSpecForMode(anchor.mode);
  if (!spec) {
    // Tab (and unknown) modes highlight the whole container. Copy the rect so
    // React never freezes an object owned by another reactive layer.
    return { ...rect };
  }
  if (spec.axis === 'horizontal') {
    const width = isLayoutEdge ? LAYOUT_EDGE_PREVIEW_PX : rect.width * 0.5;
    return {
      left: spec.before ? rect.left : rect.left + rect.width - width,
      top: rect.top,
      width,
      height: rect.height,
    };
  }
  const height = isLayoutEdge ? LAYOUT_EDGE_PREVIEW_PX : rect.height * 0.5;
  return {
    left: rect.left,
    top: spec.before ? rect.top : rect.top + rect.height - height,
    width: rect.width,
    height,
  };
}

/**
 * Visual overlay shown while a dock panel/group drag is active.
 * It renders the drop preview and a small pointer label.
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
      <div className="dock-drag-preview" style={dragPreviewStyle}>
        {label}
      </div>
    </div>
  );
});

DockDragLayer.displayName = 'DockDragLayer';
