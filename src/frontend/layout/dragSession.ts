import type { PanelId } from './panelIds';
import type { DockAnchorTarget } from './types';

export interface DragSessionState {
  panelId: PanelId;
  source: 'dock' | 'float' | 'panel-command';
  startX: number;
  startY: number;
  pointerId: number;
}

export interface DragController {
  session: DragSessionState | null;
  hovered: DockAnchorTarget | null;
}

export function startSession(
  panelId: PanelId,
  source: DragSessionState['source'],
  startX: number,
  startY: number,
  pointerId: number,
): DragSessionState {
  return { panelId, source, startX, startY, pointerId };
}

export function isDragging(session: DragSessionState | null): session is DragSessionState {
  return session !== null;
}
