import React, { useCallback } from 'react';
import type { DockAxis } from '../../src/frontend/layout/types';
import { usePointerGesture, type PointerGestureState } from './usePointerGesture';
import { cx } from 'widgets/utility';

interface DockResizeHandleProps {
  axis: DockAxis;
  /** Cumulative pixel delta from the drag start position (or a fixed step for keyboard). */
  onResize: (deltaPx: number) => void;
  /** Called once when a pointer drag starts (use to capture base sizes). */
  onResizeStart?: () => void;
  /** Called when a pointer drag ends/cancels. */
  onResizeEnd?: () => void;
}

/** Drag bookkeeping: pointer axis start position and the last emitted delta. */
interface ResizeDragState extends PointerGestureState {
  start: number;
  lastDelta: number;
}

/** Keyboard resize step, in px. */
const KEYBOARD_STEP = 16;

/**
 * Drag handle between split panes.
 * Pointer drags emit a cumulative pixel delta from the drag start so the split
 * tracks the cursor exactly (no incremental drift across renders). Keyboard
 * arrows resize in fixed steps. The gesture lifecycle (capture, missed-up
 * recovery, blur/lost-capture teardown) lives in `usePointerGesture`.
 */
export const DockResizeHandle = React.memo(
  ({ axis, onResize, onResizeStart, onResizeEnd }: DockResizeHandleProps) => {
    const getAxisPosition = useCallback(
      (clientX: number, clientY: number): number => {
        return axis === 'horizontal' ? clientX : clientY;
      },
      [axis],
    );

    const { start, isActive } = usePointerGesture<ResizeDragState>({
      onActivate: useCallback(() => {
        onResizeStart?.();
      }, [onResizeStart]),
      onMove: useCallback(
        (state: ResizeDragState, event: PointerEvent) => {
          const delta = getAxisPosition(event.clientX, event.clientY) - state.start;
          if (delta === state.lastDelta) {
            return;
          }
          state.lastDelta = delta;
          onResize(delta);
        },
        [getAxisPosition, onResize],
      ),
      onEnd: useCallback(() => {
        onResizeEnd?.();
      }, [onResizeEnd]),
    });

    const handlePointerDown = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        start(event, {
          pointerId: event.pointerId,
          start: getAxisPosition(event.clientX, event.clientY),
          lastDelta: 0,
        });
      },
      [getAxisPosition, start],
    );

    const handleKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (axis === 'horizontal' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          onResize(event.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP);
        }
        if (axis === 'vertical' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          onResize(event.key === 'ArrowDown' ? KEYBOARD_STEP : -KEYBOARD_STEP);
        }
      },
      [axis, onResize],
    );

    // Match the app's existing split separator semantics: aria-orientation is the
    // separator's orientation (perpendicular to the split axis).
    const ariaOrientation = axis === 'horizontal' ? 'vertical' : 'horizontal';

    return (
      <div
        className={cx('dock-resize-handle', `dock-resize-handle--${axis}`, isActive && 'active')}
        role="separator"
        aria-orientation={ariaOrientation}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        data-dock-resize-handle
      />
    );
  },
);

DockResizeHandle.displayName = 'DockResizeHandle';
