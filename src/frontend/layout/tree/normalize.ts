/**
 * Layout-level normalization: repairs structurally invalid trees, keeps the
 * base content panel mounted, and syncs `panelState` with actual placement.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, canPanelFloat, isPanelId, PanelIds, type PanelId } from '../panelIds';
import type {
  DockNode,
  FloatingPanelState,
  LayoutIssue,
  LayoutModel,
  OperationResult,
} from '../types';
import { LAYOUT_SCHEMA_VERSION } from '../types';
import { normalizeNode, normalizeTabGroup } from './nodeNormalize';
import { cloneLayout, isTabGroup, leafNode } from './nodes';
import { createDefaultPanelState, ensurePanelState } from './panelState';
import { collectDuplicatePanelIds, collectPanelIds, containsPanel, mapTree } from './traversal';

/** Clears `collapsed` on any node that contains the base content panel. */
function clearCollapsedOnContentBranches(node: DockNode): DockNode {
  return (
    mapTree(node, (walked) => {
      const holdsContent = isTabGroup(walked)
        ? walked.tabs.includes(BASE_PANEL_ID)
        : containsPanel(walked, BASE_PANEL_ID);
      return walked.collapsed && holdsContent ? { ...walked, collapsed: false } : walked;
    }) ?? node
  );
}

/**
 * Clones the layout, then normalizes the clone. Use this at trust boundaries
 * (persisted payloads, public `setLayout`) where the input must not be touched.
 */
export function normalizeLayout(layout: LayoutModel): OperationResult {
  return normalizeLayoutInPlace(cloneLayout(layout));
}

/**
 * Normalizes a layout without cloning the tree first. Callers must own `draft`
 * (every operation builds a fresh clone before calling this), so this removes
 * one deep clone from the mutation hot path. `ensurePanelState` returns a new
 * top-level object and all tree rebuilds are pure, so `draft` is not mutated.
 */
export function normalizeLayoutInPlace(draft: LayoutModel): OperationResult {
  const issues: LayoutIssue[] = [];
  const next = ensurePanelState(draft);

  const dupes = collectDuplicatePanelIds(next.root);
  if (dupes.length > 0) {
    issues.push({ level: 'error', message: `Duplicate panels in tree: ${dupes.join(', ')}` });
    // Remove duplicates by keeping first occurrence.
    const seen = new Set<PanelId>();
    next.root =
      mapTree(next.root, (walked) => {
        if (!isTabGroup(walked)) {
          return walked;
        }
        const tabs = walked.tabs.filter((tab) => {
          if (seen.has(tab)) {
            return false;
          }
          seen.add(tab);
          return true;
        });
        return normalizeTabGroup({ ...walked, tabs });
      }) ?? leafNode(BASE_PANEL_ID);
  }

  const normalizedRoot = normalizeNode(next.root) ?? leafNode(BASE_PANEL_ID);
  next.root = clearCollapsedOnContentBranches(normalizedRoot);

  // Content must exist. It always sits alone in its own leaf.
  if (!containsPanel(next.root, BASE_PANEL_ID)) {
    issues.push({ level: 'error', message: 'Missing base content panel; restored.' });
    const restored = normalizeNode({
      kind: 'split',
      id: 'split-main',
      axis: 'horizontal',
      children: [leafNode(BASE_PANEL_ID), next.root],
      sizes: [0.7, 0.3],
    });
    next.root = restored ?? leafNode(BASE_PANEL_ID);
  }

  // Floating panels: remove invalid/base/duplicates.
  const seenFloating = new Set<PanelId>(collectPanelIds(next.root));
  next.floatingPanels = next.floatingPanels
    .map((fp) => {
      const panelIds = fp.panelIds.filter(
        (id) => isPanelId(id) && id !== BASE_PANEL_ID && canPanelFloat(id) && !seenFloating.has(id),
      );
      panelIds.forEach((id) => seenFloating.add(id));
      return {
        ...fp,
        panelIds,
        activePanelId: panelIds.includes(fp.activePanelId) ? fp.activePanelId : panelIds[0],
      };
    })
    .filter((fp): fp is FloatingPanelState => fp.panelIds.length > 0 && !!fp.activePanelId);

  // Sync panelState.open with actual presence.
  for (const id of PanelIds) {
    const present =
      containsPanel(next.root, id) || next.floatingPanels.some((f) => f.panelIds.includes(id));
    const prev = next.panelState[id] ?? createDefaultPanelState(false);
    next.panelState[id] = { ...prev, open: present };
  }
  next.panelState[BASE_PANEL_ID] = { ...next.panelState[BASE_PANEL_ID], open: true };

  if (!next.focusedPanelId || !isPanelId(next.focusedPanelId)) {
    next.focusedPanelId = BASE_PANEL_ID;
  }

  // Ensure version
  next.version = LAYOUT_SCHEMA_VERSION;

  return { layout: next, issues };
}

/**
 * Clones `layout`, lets `mutate` edit the draft, then normalizes the result.
 * This centralizes the guard/clone/normalize prologue shared by the mutation
 * operations. Return `false` from `mutate` to discard the draft and keep the
 * original layout untouched (for operations that bail out after inspecting
 * state); returning `true` or nothing commits and normalizes.
 */
export function withLayout(
  layout: LayoutModel,
  mutate: (draft: LayoutModel) => boolean | void,
): LayoutModel {
  const draft = cloneLayout(layout);
  if (mutate(draft) === false) {
    return layout;
  }
  return normalizeLayoutInPlace(draft).layout;
}
