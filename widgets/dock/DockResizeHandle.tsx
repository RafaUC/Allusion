import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { DockAxis } from '../../src/frontend/layout/types';

interface DockResizeHandleProps {
  axis: DockAxis;
  /** Cumulative pixel delta from the drag start position (or a fixed step for keyboard). */
  onResize: (deltaPx: number) => void;
  /** Called once when a pointer drag starts (use to capture base sizes). */
  onResizeStart?: () => void;
  /** Called when a pointer drag ends/cancels. */
  onResizeEnd?: () => void;
}

interface ResizeDragState {
  pointerId: number;
  start: number;
  lastDelta: number;
}

/**
 * Drag handle between split panes.
 * Pointer drags emit a cumulative pixel delta from the drag start so the split
 * tracks the cursor exactly (no incremental drift across renders). Keyboard
 * arrows resize in fixed steps.
 */
export const DockResizeHandle = React.memo(
  ({ axis, onResize, onResizeStart, onResizeEnd }: DockResizeHandleProps) => {
    const dragRef = useRef<ResizeDragState | null>(null);
    const [isActive, setIsActive] = useState(false);

    const getAxisPosition = useCallback(
      (clientX: number, clientY: number): number => {
        return axis === 'horizontal' ? clientX : clientY;
      },
      [axis],
    );

    const handlePointerDown = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
          pointerId: event.pointerId,
          start: getAxisPosition(event.clientX, event.clientY),
          lastDelta: 0,
        };
        setIsActive(true);
        onResizeStart?.();
      },
      [getAxisPosition, onResizeStart],
    );

    const handlePointerMove = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
          return;
        }
        // Missed pointerup (window blur / released outside): end the gesture.
        if (event.buttons === 0) {
          dragRef.current = null;
          setIsActive(false);
          onResizeEnd?.();
          return;
        }
        const delta = getAxisPosition(event.clientX, event.clientY) - drag.start;
        if (delta === drag.lastDelta) {
          return;
        }
        drag.lastDelta = delta;
        onResize(delta);
      },
      [getAxisPosition, onResize, onResizeEnd],
    );

    const handlePointerEnd = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (dragRef.current?.pointerId === event.pointerId) {
          dragRef.current = null;
          setIsActive(false);
          onResizeEnd?.();
        }
      },
      [onResizeEnd],
    );

    const handleLostPointerCapture = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        // Capture can be lost without a pointerup (window blur, element
        // removal). Do not leave the handle stuck in its active state.
        if (dragRef.current?.pointerId === event.pointerId) {
          dragRef.current = null;
          setIsActive(false);
          onResizeEnd?.();
        }
      },
      [onResizeEnd],
    );

    const handleKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        const step = 16;
        if (axis === 'horizontal' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          onResize(event.key === 'ArrowRight' ? step : -step);
        }
        if (axis === 'vertical' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          onResize(event.key === 'ArrowDown' ? step : -step);
        }
      },
      [axis, onResize],
    );

    useEffect(() => {
      const handleWindowBlur = () => {
        if (dragRef.current) {
          dragRef.current = null;
          setIsActive(false);
          onResizeEnd?.();
        }
      };
      window.addEventListener('blur', handleWindowBlur);
      return () => {
        window.removeEventListener('blur', handleWindowBlur);
        dragRef.current = null;
      };
    }, [onResizeEnd]);

    // Match the app's existing split separator semantics: aria-orientation is the
    // separator's orientation (perpendicular to the split axis).
    const ariaOrientation = axis === 'horizontal' ? 'vertical' : 'horizontal';

    return (
      <div
        className={['dock-resize-handle', `dock-resize-handle--${axis}`, isActive ? 'active' : '']
          .filter(Boolean)
          .join(' ')}
        role="separator"
        aria-orientation={ariaOrientation}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handleLostPointerCapture}
        onKeyDown={handleKeyDown}
        data-dock-resize-handle
      />
    );
  },
);

DockResizeHandle.displayName = 'DockResizeHandle';
