/**
 * Collapse machinery for the app layout: the app-specialized collapse handle
 * enumeration (delegated to the dock widget with the panel policy) and the
 * collapse/expand operation.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import {
  getCollapseHandles as getCollapseHandlesGeneric,
  type DockCollapsePolicy,
} from '../../../../widgets/dock/collapseHandles';
import { isBasePanel, type PanelId } from '../panelIds';
import type { DockCollapseHandle, DockCollapseTarget, DockNode, LayoutModel } from '../types';
import { withLayout } from './normalize';
import { mapTree } from './traversal';

const COLLAPSE_POLICY: DockCollapsePolicy<PanelId> = { isBase: isBasePanel };

/** Collects one collapse handle per collapsible dock node. */
export function getCollapseHandles(root: DockNode): Map<string, DockCollapseHandle> {
  return getCollapseHandlesGeneric(root, COLLAPSE_POLICY);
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
  return withLayout(layout, (next) => {
    next.root =
      mapTree(next.root, (node) => {
        if (node.id === target.id) {
          if (!!node.collapsed === collapsed) {
            return node;
          }
          return { ...node, collapsed };
        }
        return node;
      }) ?? next.root;
  });
}
