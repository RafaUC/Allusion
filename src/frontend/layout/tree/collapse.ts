/**
 * Collapse machinery: per-node collapse handles derived from the tree, and the
 * collapse/expand operation.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID } from '../panelIds';
import type {
  DockAxis,
  DockCollapseDirection,
  DockCollapseHandle,
  DockCollapseTarget,
  DockNode,
  LayoutModel,
} from '../types';
import { cloneLayout, isSplit, isTabGroup } from './nodes';
import { normalizeLayoutInPlace } from './normalize';
import { getFirstLeafLabel, mapTree } from './traversal';

function getCollapseTarget(node: DockNode): DockCollapseTarget {
  return { kind: 'container', id: node.id };
}

function getCollapseKey(node: DockNode): string {
  return isTabGroup(node) ? `group:${node.id}` : `split:${node.id}`;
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
 * any branch containing `content` get no handle, but their siblings do. Nodes
 * inside a collapsed split are not rendered, so they expose no handles; the
 * collapsed split itself keeps its own handle so it can be expanded.
 */
export function getCollapseHandles(root: DockNode): Map<string, DockCollapseHandle> {
  const handles = new Map<string, DockCollapseHandle>();

  // One bottom-up pass marks which subtrees hold the base panel, so the
  // handle test below is O(1) per node instead of a full subtree scan.
  const holdsBase = new Map<DockNode, boolean>();
  const markHoldsBase = (node: DockNode): boolean => {
    const result = isTabGroup(node)
      ? node.tabs.includes(BASE_PANEL_ID)
      : node.children.some(markHoldsBase);
    holdsBase.set(node, result);
    return result;
  };
  markHoldsBase(root);

  const addHandle = (
    node: DockNode,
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
    node: DockNode,
    parentAxis: DockAxis | null,
    index: number,
    count: number,
    depth: number,
  ) => {
    if (parentAxis && !holdsBase.get(node)) {
      addHandle(node, parentAxis, index, count, depth);
    }
    if (!isSplit(node) || node.collapsed) {
      return;
    }
    node.children.forEach((child, childIndex) => {
      visit(child, node.axis, childIndex, node.children.length, depth + 1);
    });
  };

  visit(root, null, 0, 1, 0);
  return handles;
}

/**
 * Collapses/expands the bar identified by `target`.
 * Content-containing bars (and the base content panel itself) never collapse.
 */
export function setCollapsed(
  layout: LayoutModel,
  target: DockCollapseTarget,
  collapsed: boolean,
): LayoutModel {
  const next = cloneLayout(layout);
  next.root =
    mapTree(next.root, (node) => {
      if ((isSplit(node) || isTabGroup(node)) && node.id === target.id) {
        if (!!node.collapsed === collapsed) {
          return node;
        }
        return { ...node, collapsed };
      }
      return node;
    }) ?? next.root;
  return normalizeLayoutInPlace(next).layout;
}
