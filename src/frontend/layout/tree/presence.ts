/**
 * Panel presence operations: the default layout factory and the open/close/
 * toggle of registered panels with last-placement bookkeeping.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, canPanelTab, PanelIds, type PanelId } from '../panelIds';
import type {
  DockAxis,
  DockDropMode,
  DockNode,
  DockSplitNode,
  LastPlacement,
  LayoutModel,
  PanelState,
} from '../types';
import { LAYOUT_SCHEMA_VERSION } from '../types';
import { MIN_SPLIT_RATIO, splitSpecForMode } from '../geometry';
import { createDefaultPanelState, setPanelOpenState } from './panelState';
import { normalizeLayoutInPlace } from './normalize';
import { cloneLayout, isSplit, leafNode, makeId } from './nodes';
import {
  collectPanelIds,
  containsPanel,
  findNodeById,
  findOwningTabGroup,
  findPanelPath,
  findTabGroupById,
  getFallbackTargetPanelId,
  getNodeAtPath,
} from './traversal';
import {
  detachPanel,
  insertAtTarget,
  insertPanelIntoGroupById,
  replaceNodeById,
} from './nodeMutations';

export const OUTLINER_SPLIT_ID = 'split-outliner';

export function createDefaultLayout(): LayoutModel {
  const content = leafNode(BASE_PANEL_ID);
  const locations = leafNode('locations');
  const tags = leafNode('tags');
  const savedSearches = leafNode('saved-searches');
  const inspector = leafNode('inspector');
  const fileTagsEditor = leafNode('file-tags-editor');
  const fileExtraPropertiesEditor = leafNode('file-extra-properties-editor');
  const fileInfo = leafNode('file-info');

  const leftOutliner: DockSplitNode = {
    kind: 'split',
    id: OUTLINER_SPLIT_ID,
    axis: 'vertical',
    children: [locations, tags, savedSearches],
    sizes: [1 / 3, 1 / 3, 1 / 3],
  };

  const rightInspector: DockSplitNode = {
    kind: 'split',
    id: 'split-inspector',
    axis: 'vertical',
    children: [inspector, fileTagsEditor, fileExtraPropertiesEditor, fileInfo],
    sizes: [0.4, 0.2, 0.2, 0.2],
  };

  const root: DockSplitNode = {
    kind: 'split',
    id: 'split-main',
    axis: 'horizontal',
    children: [leftOutliner, content, rightInspector],
    sizes: [0.2, 0.6, 0.2],
  };

  const panelState = {} as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    panelState[id] = createDefaultPanelState(true);
  }

  return {
    version: LAYOUT_SCHEMA_VERSION,
    root,
    floatingPanels: [],
    panelState,
    focusedPanelId: BASE_PANEL_ID,
  };
}

export function resetLayout(): LayoutModel {
  return createDefaultLayout();
}

/** Insertion mode that places a leaf at `index` in a split with `axis`. */
function splitModeForPosition(axis: DockAxis, index: number, count: number): DockDropMode {
  const last = index >= count - 1;
  if (axis === 'horizontal') {
    return last ? 'split-right' : 'split-left';
  }
  return last ? 'split-bottom' : 'split-top';
}

/**
 * Records where an open panel lives. A panel sharing a tab group records its
 * tab slot; a solo leaf records its parent split, index, share and donor so
 * closing and reopening it trades the exact same space with the same panel.
 */
function describePlacement(
  root: DockNode,
  panelId: PanelId,
  donorPanelId?: PanelId,
): LastPlacement | undefined {
  const owning = findOwningTabGroup(root, panelId);
  if (!owning) {
    return undefined;
  }
  if (owning.group.tabs.length > 1) {
    return { containerId: owning.group.id, index: owning.index, mode: 'tab', donorPanelId };
  }
  const path = findPanelPath(root, panelId);
  const parentPath = path?.slice(0, -1);
  const parent = parentPath ? getNodeAtPath(root, parentPath) : undefined;
  const index = path?.[path.length - 1] ?? 0;
  if (!path || !parent || !isSplit(parent)) {
    return { containerId: owning.group.id, index: owning.index, mode: 'tab', donorPanelId };
  }
  return {
    containerId: parent.id,
    index,
    mode: splitModeForPosition(parent.axis, index, parent.children.length),
    share: parent.sizes[index],
    donorPanelId,
  };
}

/** First panel of the sibling that receives the space freed at `placement`. */
function siblingDonorForPlacement(root: DockNode, placement: LastPlacement): PanelId | undefined {
  if (placement.mode === 'tab' || placement.mode === 'replace') {
    return undefined;
  }
  const container = findNodeById(root, placement.containerId);
  if (!container || !isSplit(container) || container.children.length < 2) {
    return undefined;
  }
  const donorIndex = Math.min(
    placement.index > 0 ? placement.index - 1 : 1,
    container.children.length - 1,
  );
  return collectPanelIds(container.children[donorIndex])[0];
}

interface RestoredPlacement {
  root: DockNode;
  /** Live panel that lent the space to the restored pane, when known. */
  donorPanelId?: PanelId;
}

/**
 * Splits the pane of a live panel to make room for `panelId`. `share` is the
 * share the panel had in the container it was closed in; reusing it as the
 * fraction of the anchor's pane makes a two-pane split reopen with its original
 * ratio instead of a forced 50/50.
 */
function insertLeafBesidePanel(
  root: DockNode,
  anchorPanelId: PanelId,
  panelId: PanelId,
  mode: DockDropMode,
  share: number | undefined,
  idSeed: number,
): DockNode | null {
  const spec = splitSpecForMode(mode);
  const anchor = findOwningTabGroup(root, anchorPanelId);
  if (!spec || !anchor) {
    return null;
  }
  const ratio =
    share && share > 0 && share < 1
      ? Math.min(Math.max(share, MIN_SPLIT_RATIO), 1 - MIN_SPLIT_RATIO)
      : 0.5;
  const leaf = leafNode(panelId);
  const split: DockSplitNode = {
    kind: 'split',
    id: makeId('split', idSeed),
    axis: spec.axis,
    children: spec.before ? [leaf, anchor.group] : [anchor.group, leaf],
    sizes: spec.before ? [ratio, 1 - ratio] : [1 - ratio, ratio],
  };
  return replaceNodeById(root, anchor.group.id, split);
}

/**
 * Fallback for a placement whose recorded container no longer exists: closing
 * a panel can dissolve the two-pane split it lived in, leaving `containerId`
 * stale. Rebuilds the spot beside the recorded donor; when the donor is gone
 * too, its own last placement describes the last viable spot, so the chain is
 * followed (donor of the donor, and so on) until a live pane or container is
 * found.
 */
function restoreBesideDonor(
  root: DockNode,
  panelId: PanelId,
  placement: LastPlacement,
  panelState: Record<PanelId, PanelState>,
  idSeed: number,
  visited: Set<PanelId>,
): RestoredPlacement | null {
  const donorPanelId = placement.donorPanelId;
  if (!donorPanelId || donorPanelId === panelId || visited.has(donorPanelId)) {
    return null;
  }
  visited.add(donorPanelId);
  const donor = findOwningTabGroup(root, donorPanelId);
  if (donor) {
    if (
      placement.mode === 'tab' &&
      !donor.group.tabs.includes(BASE_PANEL_ID) &&
      canPanelTab(panelId)
    ) {
      return {
        root: insertPanelIntoGroupById(root, donor.group.id, panelId, donor.index + 1),
        donorPanelId,
      };
    }
    const mode =
      placement.mode === 'tab' || placement.mode === 'replace' ? 'split-right' : placement.mode;
    const beside = insertLeafBesidePanel(
      root,
      donorPanelId,
      panelId,
      mode,
      placement.share,
      idSeed,
    );
    return beside ? { root: beside, donorPanelId } : null;
  }
  const donorState = panelState[donorPanelId] as PanelState | undefined;
  const donorPlacement = donorState?.lastPlacement;
  return donorPlacement
    ? restorePanelPlacement(root, panelId, donorPlacement, panelState, idSeed, visited)
    : null;
}

/**
 * Reinserts a panel at its recorded placement. Reopening beside a split takes
 * the recorded share back from the recorded donor, so the size of every other
 * pane stays untouched. When the recorded container was dissolved by a previous
 * close, the donor chain is used to rebuild the last spot that still fits.
 */
function restorePanelPlacement(
  root: DockNode,
  panelId: PanelId,
  placement: LastPlacement | undefined,
  panelState: Record<PanelId, PanelState>,
  idSeed: number,
  visited: Set<PanelId> = new Set(),
): RestoredPlacement | null {
  if (!placement) {
    return null;
  }
  if (placement.mode === 'tab') {
    const group = findTabGroupById(root, placement.containerId);
    if (group && !group.tabs.includes(BASE_PANEL_ID) && canPanelTab(panelId)) {
      return {
        root: insertPanelIntoGroupById(root, placement.containerId, panelId, placement.index),
        donorPanelId: placement.donorPanelId,
      };
    }
    return restoreBesideDonor(root, panelId, placement, panelState, idSeed, visited);
  }
  if (placement.mode === 'replace') {
    return null;
  }
  const container = findNodeById(root, placement.containerId);
  if (!container || !isSplit(container)) {
    return restoreBesideDonor(root, panelId, placement, panelState, idSeed, visited);
  }
  const spec = splitSpecForMode(placement.mode);
  if (!spec || spec.axis !== container.axis) {
    return restoreBesideDonor(root, panelId, placement, panelState, idSeed, visited);
  }
  const index = Math.min(Math.max(placement.index, 0), container.children.length);
  const share =
    placement.share && placement.share > 0 ? placement.share : 1 / (container.children.length + 1);
  const sizes = container.sizes.slice();
  const donorPanelId = placement.donorPanelId;
  const donorIndex = donorPanelId
    ? container.children.findIndex((child) => containsPanel(child, donorPanelId))
    : -1;
  if (donorIndex >= 0 && (sizes[donorIndex] ?? 0) > share) {
    sizes[donorIndex] = (sizes[donorIndex] ?? 0) - share;
  } else {
    // No recorded donor left: take a proportional bite from every sibling.
    for (let i = 0; i < sizes.length; i++) {
      sizes[i] = (sizes[i] ?? 0) * (1 - share);
    }
  }
  sizes.splice(index, 0, share);
  const children = container.children.slice();
  children.splice(index, 0, leafNode(panelId));
  return {
    root: replaceNodeById(root, container.id, { ...container, children, sizes }),
    donorPanelId,
  };
}

export function openPanelInLayout(layout: LayoutModel, panelId: PanelId, idSeed = 1): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  const state = next.panelState[panelId] ?? createDefaultPanelState(false);
  if (
    state.open &&
    (containsPanel(next.root, panelId) ||
      next.floatingPanels.some((f) => f.panelIds.includes(panelId)))
  ) {
    return next;
  }

  let donorPanelId: PanelId | undefined;
  const restored = restorePanelPlacement(
    next.root,
    panelId,
    state.lastPlacement,
    next.panelState,
    idSeed,
  );
  if (restored && containsPanel(restored.root, panelId)) {
    next.root = restored.root;
    donorPanelId = restored.donorPanelId;
  } else {
    const targetPanelId = getFallbackTargetPanelId(next.root);
    const asTab = insertAtTarget(
      next.root,
      targetPanelId,
      panelId,
      'tab',
      idSeed,
    ) as DockNode | null;
    if (asTab && containsPanel(asTab, panelId)) {
      next.root = asTab;
    } else {
      // The fallback target is usually the base content panel, which cannot
      // host tabs: split beside it and remember it as the space donor.
      const split = insertAtTarget(
        next.root,
        targetPanelId,
        panelId,
        'split-right',
        idSeed,
      ) as DockNode | null;
      if (split && containsPanel(split, panelId)) {
        next.root = split;
        donorPanelId = targetPanelId;
      }
    }
  }

  next.panelState = setPanelOpenState(
    next.panelState,
    panelId,
    true,
    describePlacement(next.root, panelId, donorPanelId) ?? state.lastPlacement,
  );
  next.focusedPanelId = panelId;
  return normalizeLayoutInPlace(next).layout;
}

export function closePanelInLayout(layout: LayoutModel, panelId: PanelId): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  const wasOpen = next.panelState[panelId].open ?? containsPanel(next.root, panelId);
  if (!wasOpen && !containsPanel(next.root, panelId)) {
    return next;
  }
  // Describe the placement before detaching: the parent split, index and size
  // are needed to put the panel back and to return its space to the donor.
  const stored = next.panelState[panelId].lastPlacement;
  const placement = describePlacement(next.root, panelId, stored?.donorPanelId);
  const donorPanelId =
    stored?.donorPanelId ??
    (placement ? siblingDonorForPlacement(next.root, placement) : undefined);
  const nextPlacement = placement ? { ...placement, donorPanelId } : stored;
  detachPanel(next, panelId, donorPanelId);
  next.panelState = setPanelOpenState(
    next.panelState,
    panelId,
    false,
    nextPlacement ?? next.panelState[panelId].lastPlacement,
  );
  if (next.focusedPanelId === panelId) {
    next.focusedPanelId = BASE_PANEL_ID;
  }
  return normalizeLayoutInPlace(next).layout;
}

export function togglePanelInLayout(
  layout: LayoutModel,
  panelId: PanelId,
  idSeed = 1,
): LayoutModel {
  const isOpen = layout.panelState[panelId].open ?? containsPanel(layout.root, panelId);
  return isOpen ? closePanelInLayout(layout, panelId) : openPanelInLayout(layout, panelId, idSeed);
}
