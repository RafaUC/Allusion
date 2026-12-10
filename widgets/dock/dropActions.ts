/**
 * Pure drop-policy resolution for the dock widget.
 *
 * Maps a resolved anchor and the active drag onto one controller action. The
 * widget applies the action; this module only decides it, so the policy can be
 * read and tested without React, MobX or a DOM.
 */
import { LAYOUT_ROOT_CONTAINER_ID, type AnchorHit } from './anchors';
import type { DockDragSession, DockDropMode } from './types';

/** The node(s) a drag moves: a single panel or a whole tab group. */
export type DockDragSubject =
  | { kind: 'group'; groupId: string; panelIds: string[] }
  | { kind: 'panel'; panelId: string };

/** Action the consumer controller must apply to commit a drop. */
export type DockDropAction =
  | { type: 'none' }
  | { type: 'float'; subject: DockDragSubject }
  | { type: 'dockToLayoutEdge'; subject: DockDragSubject; mode: DockDropMode }
  | { type: 'mergeGroups'; sourceGroupId: string; targetGroupId: string; index?: number }
  | { type: 'absorbPanelIntoGroup'; panelId: string; groupId: string; index: number }
  | { type: 'moveGroupToPanel'; groupId: string; panelId: string; mode: DockDropMode }
  | { type: 'insertPanelIntoTabs'; panelId: string; groupId: string; index: number }
  | { type: 'movePanel'; panelId: string; targetPanelId: string; mode: DockDropMode };

/** Drag fields the policy needs; a full `DockDragSession` is assignable. */
export type DockDragInput = Pick<DockDragSession, 'panelId' | 'groupId' | 'groupPanelIds'>;

function getSubject(drag: DockDragInput): DockDragSubject {
  return drag.groupId
    ? { kind: 'group', groupId: drag.groupId, panelIds: drag.groupPanelIds ?? [drag.panelId] }
    : { kind: 'panel', panelId: drag.panelId };
}

/**
 * Resolves what a committed drop should do.
 *
 * A `null` anchor means "no target under the cursor": the caller floats unless
 * the pointer sits on a splitter. A group drop on its own group/panel resolves
 * to `none`, matching the previous inline ladder.
 */
export function resolveDropAction(hit: AnchorHit | null, drag: DockDragInput): DockDropAction {
  const subject = getSubject(drag);

  if (!hit) {
    return { type: 'float', subject };
  }

  // Outer layout edge: wrap the whole layout around the dragged node.
  if (hit.containerId === LAYOUT_ROOT_CONTAINER_ID) {
    return { type: 'dockToLayoutEdge', subject, mode: hit.mode };
  }

  if (subject.kind === 'group') {
    const { groupId, panelIds } = subject;
    if (hit.mode === 'tab' && hit.groupId && hit.groupId !== groupId) {
      // Drop a whole group on/in another group: merge its tabs.
      return {
        type: 'mergeGroups',
        sourceGroupId: groupId,
        targetGroupId: hit.groupId,
        index: hit.tabIndex,
      };
    }
    if (hit.mode === 'tab' && hit.panelId && !panelIds.includes(hit.panelId)) {
      // Drop a whole group on a plain panel: absorb that panel as a tab.
      return {
        type: 'absorbPanelIntoGroup',
        panelId: hit.panelId,
        groupId,
        index: panelIds.length,
      };
    }
    if (hit.mode !== 'tab' && hit.panelId && !panelIds.includes(hit.panelId)) {
      // Drop a whole group on a split anchor: move the group as one node.
      return { type: 'moveGroupToPanel', groupId, panelId: hit.panelId, mode: hit.mode };
    }
    // Own group/panel, or a strip without an insertion slot: nothing to do.
    return { type: 'none' };
  }

  if (hit.mode === 'tab' && hit.groupId && hit.tabIndex !== undefined) {
    // Granular tab-strip drop: insert at the resolved slot.
    return {
      type: 'insertPanelIntoTabs',
      panelId: drag.panelId,
      groupId: hit.groupId,
      index: hit.tabIndex,
    };
  }
  if (hit.panelId) {
    return { type: 'movePanel', panelId: drag.panelId, targetPanelId: hit.panelId, mode: hit.mode };
  }
  return { type: 'none' };
}
