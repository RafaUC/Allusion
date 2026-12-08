/**
 * Header-slot assignment for split collapse overlays.
 *
 * Overlays that share a leaf's top-right corner stack leftwards in header
 * slots so their controls stay beside the leaf's own actions. Pure tree math;
 * no React, no DOM.
 */
import type React from 'react';
import type { DockCollapseHandle, DockNode } from '../../src/frontend/layout/types';

/** Header slot assigned to a split's collapse control. */
export interface DockSplitSlot {
  /** Slot index at the leaf's top-right corner (0 = rightmost). */
  slot: number;
}

/** Key of the leaf whose header sits at a node's top-right corner. */
export function getTopRightLeafKey(node: DockNode): string {
  let current = node;
  while (current.kind === 'split') {
    current =
      current.axis === 'horizontal'
        ? current.children[current.children.length - 1]
        : current.children[0];
  }
  return `group:${current.id}`;
}

/**
 * Assigns each split collapse overlay a header slot at the top-right corner of
 * the split. Overlays that share one corner stack from the right edge; the leaf
 * under them reserves one slot per overlay so its own close/collapse controls
 * stay to the left. Slot 0 is the rightmost (shallowest split). The reservation
 * holds while the leaf is collapsed too: its action rail keeps the slots (a
 * collapsed horizontal rail widens for them), so overlays never float beside
 * the leaf's own controls.
 */
export function getSplitCornerSlots(
  root: DockNode,
  collapseHandles: Map<string, DockCollapseHandle>,
): { slotBySplit: Map<string, DockSplitSlot>; slotsByLeaf: Map<string, number> } {
  const byLeaf = new Map<string, Array<{ id: string; depth: number }>>();
  const visit = (node: DockNode) => {
    if (node.kind !== 'split') {
      return;
    }
    const handle = collapseHandles.get(`split:${node.id}`);
    if (handle) {
      const key = getTopRightLeafKey(node);
      const list = byLeaf.get(key) ?? [];
      list.push({ id: node.id, depth: handle.depth });
      byLeaf.set(key, list);
    }
    node.children.forEach(visit);
  };
  visit(root);

  const slotBySplit = new Map<string, DockSplitSlot>();
  const slotsByLeaf = new Map<string, number>();
  byLeaf.forEach((list, leafKey) => {
    const ordered = [...list].sort((a, b) => a.depth - b.depth);
    ordered.forEach((entry, index) => slotBySplit.set(entry.id, { slot: index }));
    slotsByLeaf.set(leafKey, ordered.length);
  });
  return { slotBySplit, slotsByLeaf };
}

/** CSS custom properties reserving header slots in a leaf's action row. */
export function headerSlotStyle(slots: number): React.CSSProperties {
  return { '--dock-header-split-slots': slots } as React.CSSProperties;
}
