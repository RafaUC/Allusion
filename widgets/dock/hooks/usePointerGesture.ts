import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';

const LOST_CAPTURE_RELEASE_GRACE_MS = 100;

/** Minimal state every gesture carries; `pointerId` identifies the pointer. */
export interface PointerGestureState {
  pointerId: number;
}

export interface PointerGestureOptions<T extends PointerGestureState> {
  /**
   * Distance in px the pointer must travel before the gesture activates.
   * 0 (the default) activates immediately on pointerdown.
   */
  threshold?: number;
  /** Called once when the gesture passes the threshold and becomes active. */
  onActivate?: (state: T) => void;
  /** Called for every pointer move while the gesture is active. */
  onMove: (state: T, event: PointerEvent) => void;
  /**
   * Called when the gesture ends. `committed` is true only for a pointerup;
   * every cancel path (pointercancel, lost pointer capture, window blur, a
   * missed pointerup, or an explicit `cancel()`) passes false. `event` carries
   * the ending pointer event when one exists.
   */
  onEnd: (state: T, event: PointerEvent | null, committed: boolean) => void;
  /**
   * Optional guard for focus-loss cancellations (window blur / lost pointer
   * capture caused by that blur). A gesture that opens an owned child window
   * (the provisional float) can blur the origin window on compositors that
   * still activate the new surface despite `showInactive` (notably Wayland).
   * That blur belongs to the drag itself, so returning true keeps the gesture
   * alive until the pointerup/pointercancel arrives. Consumers should bound
   * how long they return true so an unrelated later focus loss still cancels.
   */
  shouldIgnoreFocusLoss?: (state: T) => boolean;
}

export interface PointerGestureControls<T extends PointerGestureState> {
  /** Begins a gesture from a pointerdown event; captures the pointer. */
  start: (event: React.PointerEvent<HTMLElement>, state: T) => void;
  /** Force-ends a pending or active gesture (e.g. the Escape key). */
  cancel: () => void;
  /** Whether a gesture is pending or active; guards teardown paths. */
  hasGesture: () => boolean;
  /** True while the gesture is active (past the threshold). */
  isActive: boolean;
}

interface ActiveGesture<T> {
  state: T;
  /** Element holding pointer capture for this gesture. */
  captureTarget: HTMLElement;
  /** Pointer family at start; some Linux/XWayland streams change mouse pointerId on moves. */
  pointerType: string;
}

interface PendingGesture<T> extends ActiveGesture<T> {
  startX: number;
  startY: number;
}

/**
 * A changing mouse pointerId must not drop moves from an active gesture.
 * Touch keeps exact pointerId matching so simultaneous touches stay isolated.
 */
function matchesGesturePointer<T extends PointerGestureState>(
  gesture: ActiveGesture<T>,
  event: PointerEvent,
): boolean {
  if (gesture.pointerType === 'touch') {
    return event.pointerId === gesture.state.pointerId;
  }
  return event.pointerType !== 'touch';
}

/**
 * Shared pointer-gesture lifecycle for dock drag interactions.
 *
 * Owns the robustness contract both drag sources need: pointer capture on
 * start, an optional pending→active distance threshold (so clicks do not
 * become drags), missed-pointerup recovery while hovering moves report no
 * buttons, and teardown on pointercancel, lost pointer capture, window blur
 * and unmount. Callers only implement what the gesture does.
 */
export function usePointerGesture<T extends PointerGestureState>(
  options: PointerGestureOptions<T>,
): PointerGestureControls<T> {
  const threshold = options.threshold ?? 0;
  // Read through refs so consumer callbacks can be inline without churning
  // the window subscriptions below.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const activeRef = useRef<ActiveGesture<T> | null>(null);
  const pendingRef = useRef<PendingGesture<T> | null>(null);
  const lostCaptureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isActive, setIsActive] = useState(false);

  const clearLostCaptureTimer = useCallback(() => {
    if (lostCaptureTimerRef.current !== null) {
      clearTimeout(lostCaptureTimerRef.current);
      lostCaptureTimerRef.current = null;
    }
  }, []);

  const releaseCapture = useCallback((target: HTMLElement | null, pointerId: number) => {
    if (!target) {
      return;
    }
    try {
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
    } catch {
      // The element may have been detached; the browser releases capture then.
    }
  }, []);

  /** Ends the current gesture (pending or active) and notifies the consumer. */
  const teardown = useCallback(
    (event: PointerEvent | null, committed: boolean) => {
      const gesture = activeRef.current ?? pendingRef.current;
      if (!gesture) {
        return;
      }
      clearLostCaptureTimer();
      activeRef.current = null;
      pendingRef.current = null;
      setIsActive(false);
      releaseCapture(gesture.captureTarget, gesture.state.pointerId);
      optionsRef.current.onEnd(gesture.state, event, committed);
    },
    [clearLostCaptureTimer, releaseCapture],
  );

  const start = useCallback(
    (event: React.PointerEvent<HTMLElement>, state: T) => {
      if (event.button !== 0) {
        return;
      }
      clearLostCaptureTimer();
      event.currentTarget.setPointerCapture(event.pointerId);
      if (threshold <= 0) {
        activeRef.current = {
          state,
          captureTarget: event.currentTarget,
          pointerType: event.pointerType,
        };
        setIsActive(true);
        optionsRef.current.onActivate?.(state);
        return;
      }
      // Defer activation until the pointer moves past the threshold so plain
      // clicks (tab activation) never start a drag.
      pendingRef.current = {
        state,
        captureTarget: event.currentTarget,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
      };
    },
    [clearLostCaptureTimer, threshold],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const pending = pendingRef.current;
      if (pending && matchesGesturePointer(pending, event)) {
        if (event.buttons === 0) {
          // Hovering moves report no buttons: the gesture is over.
          teardown(null, false);
          return;
        }
        if (
          Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) < threshold
        ) {
          return;
        }
        activeRef.current = {
          state: pending.state,
          captureTarget: pending.captureTarget,
          pointerType: pending.pointerType,
        };
        pendingRef.current = null;
        setIsActive(true);
        optionsRef.current.onActivate?.(pending.state);
      }

      const active = activeRef.current;
      if (!active || !matchesGesturePointer(active, event)) {
        return;
      }
      if (event.buttons === 0) {
        // Recover from a missed pointerup (release outside the window, focus
        // loss, ...): treat as a cancel instead of a stuck gesture.
        teardown(null, false);
        return;
      }
      optionsRef.current.onMove(active.state, event);
    },
    [teardown, threshold],
  );

  const finish = useCallback(
    (event: PointerEvent, committed: boolean) => {
      clearLostCaptureTimer();
      const pending = pendingRef.current;
      if (pending && matchesGesturePointer(pending, event) && !activeRef.current) {
        // The gesture never activated: just release the capture.
        pendingRef.current = null;
        releaseCapture(pending.captureTarget, pending.state.pointerId);
        return;
      }
      const active = activeRef.current;
      if (!active || !matchesGesturePointer(active, event)) {
        return;
      }
      teardown(event, committed);
    },
    [clearLostCaptureTimer, releaseCapture, teardown],
  );

  const handlePointerUp = useCallback((event: PointerEvent) => finish(event, true), [finish]);
  const handlePointerCancel = useCallback((event: PointerEvent) => finish(event, false), [finish]);

  const handleLostPointerCapture = useCallback(
    (event: PointerEvent) => {
      // Capture can be lost without a pointerup (window blur, element removal).
      // Do not leave the gesture stuck in its active state. When the owning
      // gesture asked us to ignore focus loss (its own provisional window took
      // focus), keep the session alive: the pointerup still arrives through
      // the OS pointer grab, and element removal while focused still cancels.
      const gesture = activeRef.current ?? pendingRef.current;
      if (!gesture || !matchesGesturePointer(gesture, event)) {
        return;
      }
      const focusLost = !gesture.captureTarget.ownerDocument.hasFocus();
      if (focusLost && optionsRef.current.shouldIgnoreFocusLoss?.(gesture.state)) {
        return;
      }
      if (event.buttons === 0) {
        // A release can report lostpointercapture just before pointerup on
        // some Linux/XWayland streams. Give pointerup a moment to commit.
        clearLostCaptureTimer();
        const pointerId = gesture.state.pointerId;
        lostCaptureTimerRef.current = setTimeout(() => {
          lostCaptureTimerRef.current = null;
          const current = activeRef.current ?? pendingRef.current;
          if (!current || current.state.pointerId !== pointerId) {
            return;
          }
          teardown(null, false);
        }, LOST_CAPTURE_RELEASE_GRACE_MS);
        return;
      }
      teardown(null, false);
    },
    [clearLostCaptureTimer, teardown],
  );

  const handleWindowBlur = useCallback(() => {
    const gesture = activeRef.current ?? pendingRef.current;
    if (!gesture) {
      return;
    }
    // Losing window focus usually means pointerup may never arrive. The one
    // exception is a blur caused by our own provisional float coming up on
    // Wayland, which the consumer can identify.
    if (optionsRef.current.shouldIgnoreFocusLoss?.(gesture.state)) {
      return;
    }
    teardown(null, false);
  }, [teardown]);

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('lostpointercapture', handleLostPointerCapture);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('lostpointercapture', handleLostPointerCapture);
      window.removeEventListener('blur', handleWindowBlur);
      // Never leave a captured pointer behind if the consumer unmounts
      // mid-gesture (dialog close, layout switch, ...).
      clearLostCaptureTimer();
      const gesture = activeRef.current ?? pendingRef.current;
      activeRef.current = null;
      pendingRef.current = null;
      if (gesture) {
        releaseCapture(gesture.captureTarget, gesture.state.pointerId);
      }
    };
  }, [
    clearLostCaptureTimer,
    handleLostPointerCapture,
    handlePointerCancel,
    handlePointerMove,
    handlePointerUp,
    handleWindowBlur,
    releaseCapture,
  ]);

  const cancel = useCallback(() => {
    if (activeRef.current || pendingRef.current) {
      teardown(null, false);
    }
  }, [teardown]);

  const hasGesture = useCallback(() => !!(activeRef.current || pendingRef.current), []);

  return useMemo(
    () => ({ start, cancel, hasGesture, isActive }),
    [start, cancel, hasGesture, isActive],
  );
}
