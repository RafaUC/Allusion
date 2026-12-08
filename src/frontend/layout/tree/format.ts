/**
 * Compact, human-readable summaries of dock layouts for debug logging.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import type { DockNode, LayoutModel } from '../types';
import { isTabGroup } from './primitives';

/**
 * Summary of a dock layout tree.
 * Format: splitH(id)[a=0.50,b=0.50] / tab(id)<a|*b|c>.
 * A trailing `!` marks a collapsed node.
 */
export function formatLayoutNode(node: DockNode): string {
  if (isTabGroup(node)) {
    const tabs = node.tabs
      .map((tabId) => (tabId === node.activeTabId ? `*${tabId}` : tabId))
      .join('|');
    return `tab(${node.id})<${tabs}>${node.collapsed ? '!' : ''}`;
  }
  const axis = node.axis === 'horizontal' ? 'H' : 'V';
  const children = node.children
    .map((child, index) => {
      const size = node.sizes[index];
      const ratio = typeof size === 'number' && Number.isFinite(size) ? size.toFixed(2) : '?';
      return `${formatLayoutNode(child)}@${ratio}`;
    })
    .join(', ');
  return `split${axis}(${node.id})[${children}]${node.collapsed ? '!' : ''}`;
}

/** Compact one-line summary of the full layout model for debug logging. */
export function formatLayoutSummary(layout: LayoutModel): string {
  const root = formatLayoutNode(layout.root);
  const floats =
    layout.floatingPanels.length > 0
      ? ` floats=[${layout.floatingPanels
          .map((fp) => `${fp.id}:${fp.activePanelId}<${fp.panelIds.join('|')}>`)
          .join(', ')}]`
      : '';
  const focused = layout.focusedPanelId ? ` focused=${layout.focusedPanelId}` : '';
  return `root=${root}${floats}${focused}`;
}
