/**
 * Pure tree operations for the dock layout model.
 *
 * No React, no MobX, no DOM. All functions return new objects; inputs are not mutated.
 */
import {
  BASE_PANEL_ID,
  canPanelFloat,
  canPanelTab,
  isPanelId,
  PanelIds,
  type PanelId,
} from './panelIds';
import type {
  DockAxis,
  DockCollapseDirection,
  DockCollapseHandle,
  DockCollapseTarget,
  DockDropMode,
  DockNode,
  DockPanelNode,
  DockSplitNode,
  DockTabGroupNode,
  FloatingPanelState,
  LastPlacement,
  LayoutModel,
  PanelState,
} from './types';
import { LAYOUT_SCHEMA_VERSION } from './types';

export interface LayoutIssue {
  level: 'error' | 'warning';
  message: string;
}

export interface OperationResult {
  layout: LayoutModel;
  issues: LayoutIssue[];
  changed: boolean;
}

function cloneLayout(layout: LayoutModel): LayoutModel {
  // Layout is JSON-safe by contract; structured clone keeps this pure and simple.
  return JSON.parse(JSON.stringify(layout)) as LayoutModel;
}

function panelNode(panelId: PanelId, collapsed = false): DockPanelNode {
  return collapsed ? { kind: 'panel', panelId, collapsed: true } : { kind: 'panel', panelId };
}

function makeId(prefix: string, seed: number): string {
  return `${prefix}-${seed}`;
}

function isSplit(node: DockNode): node is DockSplitNode {
  return node.kind === 'split';
}

function isTabGroup(node: DockNode): node is DockTabGroupNode {
  return node.kind === 'tab-group';
}

function isPanel(node: DockNode): node is DockPanelNode {
  return node.kind === 'panel';
}

export function getPanelIdsFromNode(node: DockNode): PanelId[] {
  if (isPanel(node)) {
    return [node.panelId];
  }
  if (isTabGroup(node)) {
    return [...node.tabs];
  }
  return node.children.flatMap(getPanelIdsFromNode);
}

export function containsPanel(node: DockNode, panelId: PanelId): boolean {
  return getPanelIdsFromNode(node).includes(panelId);
}

function getFirstLeafLabel(node: DockNode): string {
  if (isPanel(node)) {
    return node.panelId;
  }
  if (isTabGroup(node)) {
    return node.tabs.includes(node.activeTabId) ? node.activeTabId : node.tabs[0] ?? '';
  }
  for (const child of node.children) {
    const label = getFirstLeafLabel(child);
    if (label) {
      return label;
    }
  }
  return '';
}

function getCollapseTarget(node: DockNode): DockCollapseTarget {
  return isPanel(node)
    ? { kind: 'panel', panelId: node.panelId }
    : { kind: 'container', id: node.id };
}

function getCollapseKey(node: DockNode): string {
  if (isPanel(node)) {
    return `panel:${node.panelId}`;
  }
  if (isTabGroup(node)) {
    return `group:${node.id}`;
  }
  return `split:${node.id}`;
}

function getCollapseLabel(node: DockNode): string {
  if (isPanel(node)) {
    return node.panelId;
  }
  if (isTabGroup(node)) {
    return node.tabs.includes(node.activeTabId) ? node.activeTabId : node.tabs[0] ?? '';
  }
  return getFirstLeafLabel(node);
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
      label: getCollapseLabel(node),
    });
  };

  const visit = (
    node: DockNode,
    parentAxis: DockAxis | null,
    index: number,
    count: number,
    depth: number,
  ) => {
    if (parentAxis && !containsPanel(node, BASE_PANEL_ID)) {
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

/** Clears `collapsed` on any node that contains the base content panel. */
function clearCollapsedOnContentBranches(node: DockNode): DockNode {
  if (isPanel(node)) {
    return node.collapsed && node.panelId === BASE_PANEL_ID ? { ...node, collapsed: false } : node;
  }
  if (isTabGroup(node)) {
    return node.collapsed && node.tabs.includes(BASE_PANEL_ID)
      ? { ...node, collapsed: false }
      : node;
  }
  const children = node.children.map(clearCollapsedOnContentBranches);
  const childrenChanged = children.some((child, index) => child !== node.children[index]);
  const clearSelf = !!node.collapsed && containsPanel(node, BASE_PANEL_ID);
  if (!childrenChanged && !clearSelf) {
    return node;
  }
  return { ...node, children, ...(clearSelf ? { collapsed: false } : {}) };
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
  const update = (node: DockNode): DockNode => {
    const isTarget =
      target.kind === 'panel'
        ? isPanel(node) && node.panelId === target.panelId
        : (isSplit(node) || isTabGroup(node)) && node.id === target.id;
    if (isTarget) {
      if (!!node.collapsed === collapsed) {
        return node;
      }
      return { ...node, collapsed };
    }
    if (!isSplit(node)) {
      return node;
    }
    const children = node.children.map(update);
    const changed = children.some((child, index) => child !== node.children[index]);
    return changed ? { ...node, children } : node;
  };
  next.root = update(next.root);
  return normalizeLayout(next).layout;
}

export function findPanelPath(
  node: DockNode,
  panelId: PanelId,
  path: number[] = [],
): number[] | undefined {
  if (isPanel(node)) {
    return node.panelId === panelId ? path : undefined;
  }
  if (isTabGroup(node)) {
    return node.tabs.includes(panelId) ? path : undefined;
  }
  for (let i = 0; i < node.children.length; i++) {
    const found = findPanelPath(node.children[i], panelId, [...path, i]);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function findOwningTabGroup(
  node: DockNode,
  panelId: PanelId,
): { group: DockTabGroupNode; index: number } | undefined {
  if (isTabGroup(node)) {
    const index = node.tabs.indexOf(panelId);
    return index >= 0 ? { group: node, index } : undefined;
  }
  if (isSplit(node)) {
    for (const child of node.children) {
      const found = findOwningTabGroup(child, panelId);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function normalizeSizes(sizes: number[], count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const safe = Array.from({ length: count }, (_, i) => {
    const value = sizes[i];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;
  });
  const total = safe.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return Array.from({ length: count }, () => 1 / count);
  }
  return safe.map((value) => value / total);
}

function normalizeSplit(node: DockSplitNode): DockNode | null {
  const children: DockNode[] = [];
  const sizes: number[] = [];
  for (let i = 0; i < node.children.length; i++) {
    const child = normalizeNode(node.children[i]);
    if (child) {
      children.push(child);
      sizes.push(node.sizes[i] ?? 1);
    }
  }
  if (children.length === 0) {
    return null;
  }
  if (children.length === 1) {
    return children[0];
  }
  // Flatten same-axis splits for a simpler tree.
  const flatChildren: DockNode[] = [];
  const flatSizes: number[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const size = sizes[i];
    // A collapsed same-axis child is kept as its own node so its collapse
    // state survives normalization; flattening it would lose the flag.
    if (isSplit(child) && child.axis === node.axis && !child.collapsed) {
      for (let j = 0; j < child.children.length; j++) {
        flatChildren.push(child.children[j]);
        flatSizes.push(size * (child.sizes[j] ?? 1 / child.children.length));
      }
    } else {
      flatChildren.push(child);
      flatSizes.push(size);
    }
  }
  return {
    kind: 'split',
    id: node.id,
    axis: node.axis,
    children: flatChildren,
    sizes: normalizeSizes(flatSizes, flatChildren.length),
    ...(node.collapsed ? { collapsed: true as const } : {}),
  };
}

function normalizeTabGroup(node: DockTabGroupNode): DockNode | null {
  const seen = new Set<PanelId>();
  const tabs: PanelId[] = [];
  for (const tab of node.tabs) {
    if (!isPanelId(tab) || tab === BASE_PANEL_ID || seen.has(tab)) {
      continue;
    }
    seen.add(tab);
    tabs.push(tab);
  }
  if (tabs.length === 0) {
    return null;
  }
  if (tabs.length === 1) {
    return panelNode(tabs[0], node.collapsed);
  }
  const activeTabId = tabs.includes(node.activeTabId) ? node.activeTabId : tabs[0];
  return {
    kind: 'tab-group',
    id: node.id,
    tabs,
    activeTabId,
    ...(node.collapsed ? { collapsed: true as const } : {}),
  };
}

export function normalizeNode(node: DockNode): DockNode | null {
  if (isPanel(node)) {
    return isPanelId(node.panelId) ? panelNode(node.panelId, node.collapsed) : null;
  }
  if (isTabGroup(node)) {
    return normalizeTabGroup(node);
  }
  if (isSplit(node)) {
    return normalizeSplit(node);
  }
  return null;
}

function collectPanelIds(node: DockNode, out: PanelId[] = []): PanelId[] {
  if (isPanel(node)) {
    out.push(node.panelId);
    return out;
  }
  if (isTabGroup(node)) {
    out.push(...node.tabs);
    return out;
  }
  for (const child of node.children) {
    collectPanelIds(child, out);
  }
  return out;
}

export function collectDuplicatePanelIds(node: DockNode): PanelId[] {
  const seen = new Set<PanelId>();
  const dupes = new Set<PanelId>();
  for (const id of collectPanelIds(node)) {
    if (seen.has(id)) {
      dupes.add(id);
    } else {
      seen.add(id);
    }
  }
  return [...dupes];
}

function removePanelFromNode(node: DockNode, panelId: PanelId): DockNode | null {
  if (isPanel(node)) {
    return node.panelId === panelId ? null : node;
  }
  if (isTabGroup(node)) {
    if (!node.tabs.includes(panelId)) {
      return node;
    }
    const tabs = node.tabs.filter((tab) => tab !== panelId);
    if (tabs.length === 0) {
      return null;
    }
    if (tabs.length === 1) {
      return panelNode(tabs[0], node.collapsed);
    }
    const activeTabId = node.activeTabId === panelId ? tabs[0] : node.activeTabId;
    return { ...node, tabs, activeTabId };
  }
  if (isSplit(node)) {
    const children: DockNode[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < node.children.length; i++) {
      const next = removePanelFromNode(node.children[i], panelId);
      if (next) {
        children.push(next);
        sizes.push(node.sizes[i] ?? 1);
      }
    }
    return normalizeSplit({ ...node, children, sizes });
  }
  return node;
}

function insertPanelIntoTabGroup(
  node: DockTabGroupNode,
  panelId: PanelId,
  index?: number,
): DockTabGroupNode {
  if (node.tabs.includes(panelId)) {
    return { ...node, activeTabId: panelId };
  }
  const tabs = node.tabs.slice();
  const insertAt = index === undefined ? tabs.length : Math.max(0, Math.min(index, tabs.length));
  tabs.splice(insertAt, 0, panelId);
  return { ...node, tabs, activeTabId: panelId };
}

function findTabGroupById(node: DockNode, groupId: string): DockTabGroupNode | undefined {
  if (isTabGroup(node)) {
    return node.id === groupId ? node : undefined;
  }
  if (isSplit(node)) {
    for (const child of node.children) {
      const found = findTabGroupById(child, groupId);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** Removes a split/tab-group subtree by id, collapsing emptied containers. */
function removeNodeById(node: DockNode, id: string): DockNode | null {
  if ((isSplit(node) || isTabGroup(node)) && node.id === id) {
    return null;
  }
  if (!isSplit(node)) {
    return node;
  }
  const children: DockNode[] = [];
  const sizes: number[] = [];
  let changed = false;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    const next = removeNodeById(child, id);
    if (next === null) {
      changed = true;
      continue;
    }
    if (next !== child) {
      changed = true;
    }
    children.push(next);
    sizes.push(node.sizes[i] ?? 1);
  }
  if (!changed) {
    return node;
  }
  return normalizeSplit({ ...node, children, sizes });
}

/** Inserts a panel into the tab group with `groupId` at `index`. */
function insertPanelIntoGroupById(
  node: DockNode,
  groupId: string,
  panelId: PanelId,
  index?: number,
): DockNode {
  if (isTabGroup(node) && node.id === groupId) {
    return insertPanelIntoTabGroup(node, panelId, index);
  }
  if (!isSplit(node)) {
    return node;
  }
  let changed = false;
  const children: DockNode[] = [];
  for (const child of node.children) {
    const next = insertPanelIntoGroupById(child, groupId, panelId, index);
    if (next !== child) {
      changed = true;
    }
    children.push(next);
  }
  return changed ? { ...node, children } : node;
}

function setTabGroupActiveById(node: DockNode, groupId: string, panelId: PanelId): DockNode {
  if (isTabGroup(node) && node.id === groupId && node.tabs.includes(panelId)) {
    return node.activeTabId === panelId ? node : { ...node, activeTabId: panelId };
  }
  if (!isSplit(node)) {
    return node;
  }
  let changed = false;
  const children: DockNode[] = [];
  for (const child of node.children) {
    const next = setTabGroupActiveById(child, groupId, panelId);
    if (next !== child) {
      changed = true;
    }
    children.push(next);
  }
  return changed ? { ...node, children } : node;
}

/**
 * Places an arbitrary node (used for whole tab groups) beside
 * `targetPanelId` according to a split mode. Tab mode is handled elsewhere
 * (group merge) and is a no-op here.
 */
function insertNodeAtTarget(
  node: DockNode,
  targetPanelId: PanelId,
  inserted: DockNode,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  const axis = axisForMode(mode);
  if (!axis) {
    return node;
  }
  if (isPanel(node) || isTabGroup(node)) {
    const matches = isPanel(node)
      ? node.panelId === targetPanelId
      : node.tabs.includes(targetPanelId);
    if (!matches) {
      return node;
    }
    const first = isBefore(mode) ? inserted : node;
    const second = isBefore(mode) ? node : inserted;
    return {
      kind: 'split',
      id: makeId('split', idSeed),
      axis,
      children: [first, second],
      sizes: [0.5, 0.5],
    };
  }
  if (!isSplit(node)) {
    return node;
  }
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    const isDirectTarget = isPanel(child)
      ? child.panelId === targetPanelId
      : isTabGroup(child)
      ? child.tabs.includes(targetPanelId)
      : false;
    if (isDirectTarget) {
      if (node.axis === axis) {
        const children = node.children.slice();
        const sizes = node.sizes.slice();
        const insertAt = isBefore(mode) ? i : i + 1;
        children.splice(insertAt, 0, inserted);
        const existingSize = sizes[i] ?? 1 / node.children.length;
        sizes[i] = existingSize / 2;
        sizes.splice(insertAt, 0, existingSize / 2);
        return normalizeSplit({ ...node, children, sizes });
      }
      const first = isBefore(mode) ? inserted : child;
      const second = isBefore(mode) ? child : inserted;
      const children = node.children.slice();
      children[i] = {
        kind: 'split',
        id: makeId('split', idSeed),
        axis,
        children: [first, second],
        sizes: [0.5, 0.5],
      };
      return { ...node, children };
    }
    if (containsPanel(child, targetPanelId)) {
      const next = insertNodeAtTarget(child, targetPanelId, inserted, mode, idSeed);
      if (!next || next === child) {
        return node;
      }
      const children = node.children.slice();
      children[i] = next;
      return { ...node, children };
    }
  }
  return node;
}

function axisForMode(mode: DockDropMode): DockAxis | null {
  if (mode === 'split-left' || mode === 'split-right') {
    return 'horizontal';
  }
  if (mode === 'split-top' || mode === 'split-bottom') {
    return 'vertical';
  }
  return null;
}

function isBefore(mode: DockDropMode): boolean {
  return mode === 'split-left' || mode === 'split-top';
}

function insertAtTarget(
  node: DockNode,
  targetPanelId: PanelId,
  panelId: PanelId,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  if (isPanel(node)) {
    if (node.panelId !== targetPanelId) {
      return node;
    }
    if (mode === 'tab') {
      if (node.panelId === BASE_PANEL_ID || panelId === BASE_PANEL_ID || !canPanelTab(panelId)) {
        return node;
      }
      return {
        kind: 'tab-group',
        id: makeId('tabgroup', idSeed),
        tabs: [node.panelId, panelId],
        activeTabId: panelId,
      };
    }
    const axis = axisForMode(mode);
    if (!axis) {
      return node;
    }
    const newPanel = panelNode(panelId);
    const first = isBefore(mode) ? newPanel : node;
    const second = isBefore(mode) ? node : newPanel;
    return {
      kind: 'split',
      id: makeId('split', idSeed),
      axis,
      children: [first, second],
      sizes: [0.5, 0.5],
    };
  }

  if (isTabGroup(node)) {
    if (!node.tabs.includes(targetPanelId)) {
      return node;
    }
    if (mode === 'tab') {
      if (node.tabs.includes(BASE_PANEL_ID) || panelId === BASE_PANEL_ID || !canPanelTab(panelId)) {
        return node;
      }
      const targetIndex = node.tabs.indexOf(targetPanelId);
      return insertPanelIntoTabGroup(node, panelId, targetIndex + 1);
    }
    const axis = axisForMode(mode);
    if (!axis) {
      return node;
    }
    const newPanel = panelNode(panelId);
    const first = isBefore(mode) ? newPanel : node;
    const second = isBefore(mode) ? node : newPanel;
    return {
      kind: 'split',
      id: makeId('split', idSeed),
      axis,
      children: [first, second],
      sizes: [0.5, 0.5],
    };
  }

  if (isSplit(node)) {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (isPanel(child) && child.panelId === targetPanelId) {
        if (mode === 'tab') {
          if (
            targetPanelId === BASE_PANEL_ID ||
            panelId === BASE_PANEL_ID ||
            !canPanelTab(panelId)
          ) {
            return node;
          }
          const children = node.children.slice();
          children[i] = {
            kind: 'tab-group',
            id: makeId('tabgroup', idSeed),
            tabs: [targetPanelId, panelId],
            activeTabId: panelId,
          };
          return { ...node, children };
        }
        const axis = axisForMode(mode);
        if (!axis) {
          return node;
        }
        if (node.axis === axis) {
          const children = node.children.slice();
          const sizes = node.sizes.slice();
          const insertAt = isBefore(mode) ? i : i + 1;
          children.splice(insertAt, 0, panelNode(panelId));
          const existingSize = sizes[i] ?? 1 / node.children.length;
          sizes[i] = existingSize / 2;
          sizes.splice(insertAt, 0, existingSize / 2);
          return normalizeSplit({ ...node, children, sizes });
        }
        const newPanel = panelNode(panelId);
        const first = isBefore(mode) ? newPanel : child;
        const second = isBefore(mode) ? child : newPanel;
        const children = node.children.slice();
        children[i] = {
          kind: 'split',
          id: makeId('split', idSeed),
          axis,
          children: [first, second],
          sizes: [0.5, 0.5],
        };
        return { ...node, children };
      }
      if (containsPanel(child, targetPanelId)) {
        const next = insertAtTarget(child, targetPanelId, panelId, mode, idSeed);
        if (next === child) {
          return node;
        }
        const children = node.children.slice();
        children[i] = next as DockNode;
        return { ...node, children };
      }
    }
  }
  return node;
}

function getFallbackTargetPanelId(root: DockNode): PanelId {
  if (containsPanel(root, BASE_PANEL_ID)) {
    return BASE_PANEL_ID;
  }
  const ids = collectPanelIds(root);
  return ids[0] ?? BASE_PANEL_ID;
}

export function createDefaultPanelState(open: boolean, lastPlacement?: LastPlacement): PanelState {
  return lastPlacement ? { open, lastPlacement } : { open };
}

export function createDefaultLayout(): LayoutModel {
  const content = panelNode(BASE_PANEL_ID);
  const locations = panelNode('locations');
  const tags = panelNode('tags');
  const savedSearches = panelNode('saved-searches');
  const inspector = panelNode('inspector');
  const fileTagsEditor = panelNode('file-tags-editor');
  const fileExtraPropertiesEditor = panelNode('file-extra-properties-editor');
  const fileInfo = panelNode('file-info');

  const leftOutliner: DockSplitNode = {
    kind: 'split',
    id: 'split-outliner',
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

export function setPanelOpenState(
  panelState: Record<PanelId, PanelState>,
  panelId: PanelId,
  open: boolean,
  lastPlacement?: LastPlacement,
): Record<PanelId, PanelState> {
  const next = { ...panelState };
  const prev = next[panelId] ?? createDefaultPanelState(open);
  next[panelId] = {
    open,
    lastPlacement: lastPlacement ?? prev.lastPlacement,
  };
  return next;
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
  const targetPanelId = getFallbackTargetPanelId(next.root);
  next.root =
    (insertAtTarget(next.root, targetPanelId, panelId, 'tab', idSeed) as DockNode | null) ??
    next.root;
  // If insertion as tab failed because target was base panel in a split leaf, fall back to split-right.
  if (!containsPanel(next.root, panelId)) {
    next.root =
      (insertAtTarget(
        next.root,
        targetPanelId,
        panelId,
        'split-right',
        idSeed,
      ) as DockNode | null) ?? next.root;
  }
  next.panelState = setPanelOpenState(next.panelState, panelId, true, state.lastPlacement);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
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
  const path = findPanelPath(next.root, panelId);
  const owning = findOwningTabGroup(next.root, panelId);
  const lastPlacement: LastPlacement | undefined = owning
    ? { containerId: owning.group.id, index: owning.index, mode: 'tab' }
    : path
    ? { containerId: 'root', index: path[path.length - 1] ?? 0, mode: 'replace' }
    : next.panelState[panelId].lastPlacement;
  next.root = (removePanelFromNode(next.root, panelId) as DockNode | null) ?? next.root;
  next.floatingPanels = next.floatingPanels
    .map((float) => {
      if (!float.panelIds.includes(panelId)) {
        return float;
      }
      const panelIds = float.panelIds.filter((id) => id !== panelId);
      return {
        ...float,
        panelIds,
        activePanelId:
          float.activePanelId === panelId
            ? panelIds[0] ?? float.activePanelId
            : float.activePanelId,
      };
    })
    .filter((float) => float.panelIds.length > 0);
  next.panelState = setPanelOpenState(next.panelState, panelId, false, lastPlacement);
  if (next.focusedPanelId === panelId) {
    next.focusedPanelId = BASE_PANEL_ID;
  }
  return normalizeLayout(next).layout;
}

export function togglePanelInLayout(
  layout: LayoutModel,
  panelId: PanelId,
  idSeed = 1,
): LayoutModel {
  const isOpen = layout.panelState[panelId].open ?? containsPanel(layout.root, panelId);
  return isOpen ? closePanelInLayout(layout, panelId) : openPanelInLayout(layout, panelId, idSeed);
}

export function dockPanel(
  layout: LayoutModel,
  panelId: PanelId,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = (removePanelFromNode(next.root, panelId) as DockNode | null) ?? next.root;
  next.floatingPanels = next.floatingPanels
    .map((f) => ({ ...f, panelIds: f.panelIds.filter((id) => id !== panelId) }))
    .filter((f) => f.panelIds.length > 0);
  const target = containsPanel(next.root, targetPanelId)
    ? targetPanelId
    : getFallbackTargetPanelId(next.root);
  next.root =
    (insertAtTarget(next.root, target, panelId, mode, idSeed) as DockNode | null) ?? next.root;
  if (!containsPanel(next.root, panelId)) {
    next.root =
      (insertAtTarget(
        next.root,
        getFallbackTargetPanelId(next.root),
        panelId,
        'split-right',
        idSeed,
      ) as DockNode | null) ?? next.root;
  }
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
}

export function undockPanel(
  layout: LayoutModel,
  panelId: PanelId,
  bounds: FloatingPanelState['bounds'],
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID || !canPanelFloat(panelId)) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = (removePanelFromNode(next.root, panelId) as DockNode | null) ?? next.root;
  next.floatingPanels = next.floatingPanels.filter((f) => !f.panelIds.includes(panelId));
  next.floatingPanels.push({
    id: makeId('float', idSeed),
    panelIds: [panelId],
    activePanelId: panelId,
    bounds,
    zIndex: 1,
  });
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
}

export function movePanel(
  layout: LayoutModel,
  panelId: PanelId,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  if (panelId === targetPanelId) {
    // A panel dropped on its own split anchor cannot be duplicated. When that
    // panel is a tab, detach it from its group and split it against the rest of
    // the group instead of ignoring the drop.
    const owner = findOwningTabGroup(layout.root, panelId);
    if (!owner || mode === 'tab') {
      return layout;
    }
    const sibling = owner.group.tabs.find((id) => id !== panelId);
    if (!sibling) {
      return layout;
    }
    return dockPanel(layout, panelId, sibling, mode, idSeed);
  }
  return dockPanel(layout, panelId, targetPanelId, mode, idSeed);
}

/**
 * Moves a single panel into a tab group at a specific tab index.
 * Handles both cross-group moves and reordering inside the same group.
 */
export function movePanelToTabGroup(
  layout: LayoutModel,
  panelId: PanelId,
  targetGroupId: string,
  index: number,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  if (!findTabGroupById(layout.root, targetGroupId)) {
    return layout;
  }
  const owner = findOwningTabGroup(layout.root, panelId);
  if (owner && owner.group.id === targetGroupId) {
    // Reorder inside the same group: the insertion slot was measured against
    // the current tab order, so compensate when removing the tab.
    let insertAt = Math.max(0, Math.min(index, owner.group.tabs.length));
    if (owner.index < insertAt) {
      insertAt -= 1;
    }
    return reorderTab(layout, targetGroupId, panelId, insertAt);
  }
  const next = cloneLayout(layout);
  next.root = (removePanelFromNode(next.root, panelId) as DockNode | null) ?? next.root;
  next.floatingPanels = next.floatingPanels
    .map((f) => ({ ...f, panelIds: f.panelIds.filter((id) => id !== panelId) }))
    .filter((f) => f.panelIds.length > 0);
  const updated = insertPanelIntoGroupById(next.root, targetGroupId, panelId, index);
  if (updated === next.root) {
    return layout;
  }
  next.root = updated;
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
}

/**
 * Merges every tab of `sourceGroupId` into `targetGroupId` (optionally at a
 * tab index) and removes the now-empty source group from the tree.
 */
export function mergeTabGroups(
  layout: LayoutModel,
  sourceGroupId: string,
  targetGroupId: string,
  index?: number,
): LayoutModel {
  if (sourceGroupId === targetGroupId) {
    return layout;
  }
  const source = findTabGroupById(layout.root, sourceGroupId);
  const target = findTabGroupById(layout.root, targetGroupId);
  if (!source || !target) {
    return layout;
  }
  const movingTabs = source.tabs.filter((id) => id !== BASE_PANEL_ID);
  if (movingTabs.length === 0) {
    return layout;
  }
  const next = cloneLayout(layout);
  const withoutSource = removeNodeById(next.root, sourceGroupId);
  if (!withoutSource || !findTabGroupById(withoutSource, targetGroupId)) {
    return layout;
  }
  let insertAt =
    index === undefined ? target.tabs.length : Math.max(0, Math.min(index, target.tabs.length));
  let root = withoutSource;
  for (const tabId of movingTabs) {
    root = insertPanelIntoGroupById(root, targetGroupId, tabId, insertAt);
    insertAt += 1;
  }
  next.root = setTabGroupActiveById(root, targetGroupId, movingTabs[0]);
  for (const tabId of movingTabs) {
    next.panelState = setPanelOpenState(next.panelState, tabId, true);
  }
  next.focusedPanelId = movingTabs[0];
  return normalizeLayout(next).layout;
}

/**
 * Moves a whole tab group (all its tabs) beside a target panel, keeping the
 * group as a single node. Used when a group is dropped on a split anchor.
 */
export function moveTabGroup(
  layout: LayoutModel,
  groupId: string,
  targetPanelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (mode === 'tab') {
    return layout;
  }
  const group = findTabGroupById(layout.root, groupId);
  if (!group || group.tabs.includes(targetPanelId) || !containsPanel(layout.root, targetPanelId)) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup || !containsPanel(withoutGroup, targetPanelId)) {
    return layout;
  }
  const movedNode: DockTabGroupNode = {
    kind: 'tab-group',
    id: group.id,
    tabs: group.tabs.slice(),
    activeTabId: group.activeTabId,
  };
  const nextRoot = insertNodeAtTarget(withoutGroup, targetPanelId, movedNode, mode, idSeed);
  if (!nextRoot || nextRoot === withoutGroup) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = nextRoot;
  next.focusedPanelId = group.activeTabId;
  return normalizeLayout(next).layout;
}

/** Default ratio used when docking a panel/group to an outer layout edge. */
const LAYOUT_EDGE_SIZE = 0.25;

/** Wraps the whole layout root in an extra split with `inserted` on one side. */
function wrapRootAtEdge(
  root: DockNode,
  inserted: DockNode,
  mode: DockDropMode,
  idSeed: number,
): DockNode | null {
  const axis = axisForMode(mode);
  if (!axis) {
    return null;
  }
  const before = isBefore(mode);
  const children = before ? [inserted, root] : [root, inserted];
  const sizes = before
    ? [LAYOUT_EDGE_SIZE, 1 - LAYOUT_EDGE_SIZE]
    : [1 - LAYOUT_EDGE_SIZE, LAYOUT_EDGE_SIZE];
  return normalizeNode({
    kind: 'split',
    id: makeId('split', idSeed),
    axis,
    children,
    sizes,
  });
}

/**
 * Docks a single panel to an outer edge of the layout, spanning the full
 * height (left/right) or full width (top/bottom).
 */
export function dockPanelToLayoutEdge(
  layout: LayoutModel,
  panelId: PanelId,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (panelId === BASE_PANEL_ID || mode === 'tab') {
    return layout;
  }
  const withoutPanel = removePanelFromNode(layout.root, panelId);
  if (!withoutPanel) {
    return layout;
  }
  const wrapped = wrapRootAtEdge(withoutPanel, panelNode(panelId), mode, idSeed);
  if (!wrapped) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = wrapped;
  next.floatingPanels = next.floatingPanels
    .map((f) => ({ ...f, panelIds: f.panelIds.filter((id) => id !== panelId) }))
    .filter((f) => f.panelIds.length > 0);
  next.panelState = setPanelOpenState(next.panelState, panelId, true);
  next.focusedPanelId = panelId;
  return normalizeLayout(next).layout;
}

/** Docks a whole tab group to an outer edge of the layout. */
export function dockTabGroupToLayoutEdge(
  layout: LayoutModel,
  groupId: string,
  mode: DockDropMode,
  idSeed = 1,
): LayoutModel {
  if (mode === 'tab') {
    return layout;
  }
  const group = findTabGroupById(layout.root, groupId);
  if (!group) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup) {
    return layout;
  }
  const movedNode: DockTabGroupNode = {
    kind: 'tab-group',
    id: group.id,
    tabs: group.tabs.slice(),
    activeTabId: group.activeTabId,
  };
  const wrapped = wrapRootAtEdge(withoutGroup, movedNode, mode, idSeed);
  if (!wrapped) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.root = wrapped;
  next.focusedPanelId = group.activeTabId;
  return normalizeLayout(next).layout;
}

/**
 * Undocks every tab of a group into a single floating panel. Used when a group
 * is dropped without a valid anchor.
 */
export function undockTabGroup(
  layout: LayoutModel,
  groupId: string,
  bounds: FloatingPanelState['bounds'],
  idSeed = 1,
): LayoutModel {
  const group = findTabGroupById(layout.root, groupId);
  if (!group) {
    return layout;
  }
  const panelIds = group.tabs.filter((id) => id !== BASE_PANEL_ID && canPanelFloat(id));
  if (panelIds.length === 0) {
    return layout;
  }
  const withoutGroup = removeNodeById(layout.root, groupId);
  if (!withoutGroup) {
    return layout;
  }
  const activePanelId = panelIds.includes(group.activeTabId) ? group.activeTabId : panelIds[0];
  const next = cloneLayout(layout);
  next.root = withoutGroup;
  next.floatingPanels = next.floatingPanels.filter(
    (f) => !f.panelIds.some((id) => panelIds.includes(id)),
  );
  next.floatingPanels.push({
    id: makeId('float', idSeed),
    panelIds,
    activePanelId,
    bounds,
    zIndex: 1,
  });
  for (const id of panelIds) {
    next.panelState = setPanelOpenState(next.panelState, id, true);
  }
  next.focusedPanelId = activePanelId;
  return normalizeLayout(next).layout;
}

export function resizeSplit(layout: LayoutModel, splitId: string, sizes: number[]): LayoutModel {
  const next = cloneLayout(layout);
  const update = (node: DockNode): DockNode => {
    if (isSplit(node)) {
      if (node.id === splitId && sizes.length === node.children.length) {
        return { ...node, sizes: normalizeSizes(sizes, sizes.length) };
      }
      return { ...node, children: node.children.map(update) };
    }
    return node;
  };
  next.root = update(next.root);
  return next;
}

export function activateTab(layout: LayoutModel, groupId: string, panelId: PanelId): LayoutModel {
  const next = cloneLayout(layout);
  const update = (node: DockNode): DockNode => {
    if (isTabGroup(node) && node.id === groupId && node.tabs.includes(panelId)) {
      return { ...node, activeTabId: panelId };
    }
    if (isSplit(node)) {
      return { ...node, children: node.children.map(update) };
    }
    return node;
  };
  next.root = update(next.root);
  next.focusedPanelId = panelId;
  return next;
}

export function closeTab(layout: LayoutModel, panelId: PanelId): LayoutModel {
  return closePanelInLayout(layout, panelId);
}

export function focusPanel(layout: LayoutModel, panelId: PanelId): LayoutModel {
  if (!isPanelId(panelId)) {
    return layout;
  }
  const next = cloneLayout(layout);
  next.focusedPanelId = panelId;
  return next;
}

function ensurePanelState(layout: LayoutModel): LayoutModel {
  const panelState = { ...layout.panelState } as Record<PanelId, PanelState>;
  for (const id of PanelIds) {
    if (!panelState[id]) {
      panelState[id] = createDefaultPanelState(containsPanel(layout.root, id));
    }
  }
  // content must always be open
  panelState[BASE_PANEL_ID] = {
    open: true,
    lastPlacement: panelState[BASE_PANEL_ID].lastPlacement,
  };
  return { ...layout, panelState };
}

export function normalizeLayout(layout: LayoutModel): OperationResult {
  const issues: LayoutIssue[] = [];
  const next = ensurePanelState(cloneLayout(layout));

  const dupes = collectDuplicatePanelIds(next.root);
  if (dupes.length > 0) {
    issues.push({ level: 'error', message: `Duplicate panels in tree: ${dupes.join(', ')}` });
    // Remove duplicates by keeping first occurrence.
    const seen = new Set<PanelId>();
    const stripDupes = (node: DockNode): DockNode | null => {
      if (isPanel(node)) {
        if (seen.has(node.panelId)) {
          return null;
        }
        seen.add(node.panelId);
        return node;
      }
      if (isTabGroup(node)) {
        const tabs = node.tabs.filter((t) => {
          if (seen.has(t)) {
            return false;
          }
          seen.add(t);
          return true;
        });
        return normalizeTabGroup({ ...node, tabs });
      }
      if (isSplit(node)) {
        const children: DockNode[] = [];
        const sizes: number[] = [];
        node.children.forEach((child, i) => {
          const nextChild = stripDupes(child);
          if (nextChild) {
            children.push(nextChild);
            sizes.push(node.sizes[i] ?? 1);
          }
        });
        return normalizeSplit({ ...node, children, sizes });
      }
      return node;
    };
    next.root = (stripDupes(next.root) as DockNode | null) ?? panelNode(BASE_PANEL_ID);
  }

  const normalizedRoot = normalizeNode(next.root) ?? panelNode(BASE_PANEL_ID);
  next.root = clearCollapsedOnContentBranches(normalizedRoot);

  // Content must exist and must not be in a float or tab group as non-base placement.
  if (!containsPanel(next.root, BASE_PANEL_ID)) {
    issues.push({ level: 'error', message: 'Missing base content panel; restored.' });
    next.root = {
      kind: 'split',
      id: 'split-main',
      axis: 'horizontal',
      children: [panelNode(BASE_PANEL_ID), next.root],
      sizes: [0.7, 0.3],
    };
    next.root = (normalizeNode(next.root) as DockNode) ?? panelNode(BASE_PANEL_ID);
  }

  // Ensure content is not inside a tab group.
  const contentInTab = findOwningTabGroup(next.root, BASE_PANEL_ID);
  if (contentInTab) {
    issues.push({ level: 'error', message: 'Content panel cannot be tabbed; extracted.' });
    next.root =
      (removePanelFromNode(next.root, BASE_PANEL_ID) as DockNode | null) ??
      panelNode(BASE_PANEL_ID);
    next.root = {
      kind: 'split',
      id: 'split-main',
      axis: 'horizontal',
      children: [next.root, panelNode(BASE_PANEL_ID)],
      sizes: [0.75, 0.25],
    };
    next.root = (normalizeNode(next.root) as DockNode) ?? panelNode(BASE_PANEL_ID);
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

  return {
    layout: next,
    issues,
    changed: JSON.stringify(next) !== JSON.stringify(layout),
  };
}

export function resetLayout(): LayoutModel {
  return createDefaultLayout();
}

/**
 * Compact, human-readable summary of a dock layout tree for debug logging.
 * Format: splitH(id)[a=0.50,b=0.50] / tab(id)<a|*b|c> / panel(id).
 * A trailing `!` marks a collapsed node.
 */
export function formatLayoutNode(node: DockNode): string {
  if (isPanel(node)) {
    return `${node.panelId}${node.collapsed ? '!' : ''}`;
  }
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

export function reorderTab(
  layout: LayoutModel,
  groupId: string,
  panelId: PanelId,
  targetIndex: number,
): LayoutModel {
  if (panelId === BASE_PANEL_ID) {
    return layout;
  }
  const next = cloneLayout(layout);
  let changed = false;
  const update = (node: DockNode): DockNode => {
    if (isTabGroup(node) && node.id === groupId && node.tabs.includes(panelId)) {
      const tabs = node.tabs.filter((id) => id !== panelId);
      const index = Math.max(0, Math.min(tabs.length, Math.round(targetIndex)));
      tabs.splice(index, 0, panelId);
      if (tabs.join('|') !== node.tabs.join('|')) {
        changed = true;
      }
      return { ...node, tabs };
    }
    if (isSplit(node)) {
      return { ...node, children: node.children.map(update) };
    }
    return node;
  };
  next.root = update(next.root);
  return changed ? normalizeLayout(next).layout : layout;
}
