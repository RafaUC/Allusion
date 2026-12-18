/**
 * Presentation-generic collapse enumeration for the dock widget: one handle
 * per collapsible node. The consumer supplies the policy that says which
 * panels are "base" content and must therefore never collapse.
 *
 * No React, no MobX, no DOM.
 */
import { getFirstLeafLabel } from './treeQueries';
import type {
  DockAxis,
  DockCollapseDirection,
  DockCollapseHandle,
  DockCollapseTarget,
  DockNode,
} from './types';

export interface DockCollapsePolicy<P = string> {
  /** Whether `panelId` is the base content panel that must stay mounted. */
  isBase(panelId: P): boolean;
}

function getCollapseTarget(node: DockNode<string>): DockCollapseTarget {
  return { kind: 'container', id: node.id };
}

function getCollapseKey(node: DockNode<string>): string {
  return node.kind === 'tab-group' ? `group:${node.id}` : `split:${node.id}`;
}

/** Edge the node shrinks toward: the nearer side of its parent split. */
function getCollapseDirection(axis: DockAxis, index: number, count: number): DockCollapseDirection {
  const atStart = index <= (count - 1) / 2;
  if (axis === 'horizontal') {
    return atStart ? 'left' : 'right';
  }
  return atStart ? 'up' : 'down';
}

/**
 * Collects one collapse handle per collapsible dock node.
 *
 * Every split that lives inside another split and does not contain the base
 * content panel is collapsible, as is every non-base leaf. The root split and
 * any branch containing the base panel get no handle, but their siblings do.
 * Nodes inside a collapsed split are not rendered, so they expose no handles;
 * the collapsed split itself keeps its own handle so it can be expanded.
 */
export function getCollapseHandles<P extends string = string>(
  root: DockNode<P>,
  policy: DockCollapsePolicy<P>,
): Map<string, DockCollapseHandle> {
  const handles = new Map<string, DockCollapseHandle>();

  // One bottom-up pass marks which subtrees hold the base panel, so the
  // handle test below is O(1) per node instead of a full subtree scan.
  const holdsBase = new Map<DockNode<P>, boolean>();
  const markHoldsBase = (node: DockNode<P>): boolean => {
    const result =
      node.kind === 'tab-group'
        ? node.tabs.some((panelId) => policy.isBase(panelId))
        : node.children.some(markHoldsBase);
    holdsBase.set(node, result);
    return result;
  };
  markHoldsBase(root);

  const addHandle = (
    node: DockNode<P>,
    axis: DockAxis,
    index: number,
    count: number,
    depth: number,
  ) => {
    const key = getCollapseKey(node);
    handles.set(key, {
      key,
      target: getCollapseTarget(node),
      depth,
      axis,
      direction: getCollapseDirection(axis, index, count),
      collapsed: !!node.collapsed,
      label: getFirstLeafLabel(node),
    });
  };

  const visit = (
    node: DockNode<P>,
    parentAxis: DockAxis | null,
    index: number,
    count: number,
    depth: number,
  ) => {
    if (node.hidden) {
      return;
    }
    if (parentAxis && !holdsBase.get(node)) {
      addHandle(node, parentAxis, index, count, depth);
    }
    if (node.kind !== 'split' || node.collapsed) {
      return;
    }
    node.children.forEach((child, childIndex) => {
      visit(child, node.axis, childIndex, node.children.length, depth + 1);
    });
  };

  visit(root, null, 0, 1, 0);
  return handles;
}
