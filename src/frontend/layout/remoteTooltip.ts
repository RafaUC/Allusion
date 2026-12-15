import { observable, runInAction } from 'mobx';
import type { TooltipType } from 'widgets/utility';

/**
 * Main-window fallback for a markdown tooltip that does not fit inside a
 * floating panel's small document.
 *
 * The float's `TooltipLayer` keeps lifecycle ownership and only emits the
 * content + anchor mapped into main-window CSS coordinates. The main window's
 * `RemoteMarkdownTooltip` renders it in the main overlay layer, and reports
 * pointer hover / Escape / "Open full view" back through this plain module
 * state (the observable box only drives the remote surface's render).
 */
export interface RemoteTooltipAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RemoteMarkdownTooltipState {
  id: number;
  content: string;
  kind: TooltipType;
  title: string;
  ownerToken: string;
  /** Floating-panel window rect in main-window client CSS coordinates. */
  panelRect: RemoteTooltipAnchor | null;
}

export const remoteTooltipState = observable.box<RemoteMarkdownTooltipState | null>(null, {
  deep: false,
});

let current: RemoteMarkdownTooltipState | null = null;
let sequence = 0;
let hoveredId: number | null = null;
const leaveWaiters = new Map<number, () => void>();
const closeHandlers = new Map<number, () => void>();

export function showRemoteTooltip(input: Omit<RemoteMarkdownTooltipState, 'id'>): number {
  sequence += 1;
  const id = sequence;
  current = { ...input, id };
  hoveredId = null;
  runInAction(() => remoteTooltipState.set(current));
  return id;
}

export function updateRemoteTooltip(
  id: number,
  patch: Partial<Omit<RemoteMarkdownTooltipState, 'id'>>,
): void {
  if (current === null || current.id !== id) {
    return;
  }
  current = { ...current, ...patch };
  runInAction(() => remoteTooltipState.set(current));
}

export function hideRemoteTooltip(id?: number): void {
  if (current === null || (id !== undefined && current.id !== id)) {
    return;
  }
  const hiddenId = current.id;
  current = null;
  if (hoveredId === hiddenId) {
    hoveredId = null;
  }
  leaveWaiters.delete(hiddenId);
  closeHandlers.delete(hiddenId);
  runInAction(() => remoteTooltipState.set(null));
}

export function setRemoteTooltipHovered(id: number, hovered: boolean): void {
  if (current === null || current.id !== id) {
    return;
  }
  if (hovered) {
    hoveredId = id;
    return;
  }
  if (hoveredId !== id) {
    return;
  }
  hoveredId = null;
  const waiter = leaveWaiters.get(id);
  if (waiter !== undefined) {
    leaveWaiters.delete(id);
    waiter();
  }
}

export function isRemoteTooltipHovered(id: number): boolean {
  return hoveredId === id;
}

/**
 * Calls `onLeave` once the cursor leaves the main-window fallback tooltip (or
 * immediately when it is not hovered). Returns a canceller used by the float's
 * tooltip lifecycle when a new anchor hover takes over.
 */
export function waitForRemoteTooltipLeave(id: number, onLeave: () => void): (() => void) | null {
  if (hoveredId !== id) {
    onLeave();
    return null;
  }
  let cancelled = false;
  const waiter = () => {
    if (!cancelled) {
      onLeave();
    }
  };
  leaveWaiters.set(id, waiter);
  return () => {
    cancelled = true;
    if (leaveWaiters.get(id) === waiter) {
      leaveWaiters.delete(id);
    }
  };
}

export function setRemoteTooltipCloseHandler(id: number, handler: (() => void) | null): void {
  if (handler === null) {
    closeHandlers.delete(id);
  } else {
    closeHandlers.set(id, handler);
  }
}

export function requestRemoteTooltipClose(id: number): void {
  closeHandlers.get(id)?.();
}
