/**
 * Runtime validation and safe fallback for persisted/unknown layout payloads.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, isPanelId, PanelIds, type PanelId } from './panelIds';
import {
  LayoutModes,
  type FloatingPanelState,
  type LastPlacement,
  type LayoutDTO,
  type LayoutMode,
  type LayoutParseResult,
  type PanelState,
} from '../../../api/layout';
import { createDefaultLayout, defaultPanelState } from './defaultLayout';
import { DockNode, LayoutIssue } from './types';

interface ValidationResult extends LayoutParseResult {
  issues: LayoutIssue[];
}

const LAST_PLACEMENT_MODES = [
  'split-left',
  'split-right',
  'split-top',
  'split-bottom',
  'tab',
  'replace',
  'float',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isLastPlacementMode(value: unknown): value is LastPlacement['mode'] {
  return typeof value === 'string' && (LAST_PLACEMENT_MODES as readonly string[]).includes(value);
}

function isDockNode(value: unknown): value is DockNode {
  if (!isRecord(value) || typeof value.kind !== 'string') {
    return false;
  }
  if (value.kind === 'tab-group') {
    return (
      typeof value.id === 'string' &&
      Array.isArray(value.tabs) &&
      value.tabs.length > 0 &&
      value.tabs.every(isPanelId) &&
      isPanelId(value.activeTabId) &&
      (value.collapsed === undefined || typeof value.collapsed === 'boolean') &&
      (value.hidden === undefined || typeof value.hidden === 'boolean')
    );
  }
  if (value.kind === 'split') {
    return (
      typeof value.id === 'string' &&
      (value.axis === 'horizontal' || value.axis === 'vertical') &&
      Array.isArray(value.children) &&
      value.children.every(isDockNode) &&
      Array.isArray(value.sizes) &&
      value.sizes.every(isNumber) &&
      (value.collapsed === undefined || typeof value.collapsed === 'boolean') &&
      (value.hidden === undefined || typeof value.hidden === 'boolean')
    );
  }
  return false;
}

function isFloatingPanel(value: unknown): value is FloatingPanelState {
  if (!isRecord(value)) {
    return false;
  }
  const bounds = value.bounds;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    Array.isArray(value.panelIds) &&
    value.panelIds.length > 0 &&
    value.panelIds.every(isPanelId) &&
    isPanelId(value.activePanelId) &&
    isRecord(bounds) &&
    isNumber(bounds.x) &&
    isNumber(bounds.y) &&
    isNumber(bounds.width) &&
    isNumber(bounds.height) &&
    (value.displayId === undefined || typeof value.displayId === 'number') &&
    (value.collapsed === undefined || typeof value.collapsed === 'boolean') &&
    (value.expandedHeight === undefined ||
      (isNumber(value.expandedHeight) && value.expandedHeight > 0))
  );
}

function sanitizeLastPlacement(value: unknown): LastPlacement | undefined {
  if (
    !isRecord(value) ||
    typeof value.containerId !== 'string' ||
    !isNumber(value.index) ||
    !isLastPlacementMode(value.mode)
  ) {
    return undefined;
  }
  if (value.mode === 'float') {
    const bounds = value.floatBounds;
    if (
      !isRecord(bounds) ||
      !isNumber(bounds.x) ||
      !isNumber(bounds.y) ||
      !isNumber(bounds.width) ||
      !isNumber(bounds.height)
    ) {
      return undefined;
    }
    return {
      containerId: value.containerId,
      index: value.index,
      mode: 'float',
      floatBounds: {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      },
      ...(isNumber(value.displayId) ? { displayId: value.displayId } : {}),
    };
  }
  return {
    containerId: value.containerId,
    index: value.index,
    mode: value.mode,
    ...(isPanelId(value.donorPanelId) ? { donorPanelId: value.donorPanelId } : {}),
    ...(isNumber(value.share) && value.share > 0 ? { share: value.share } : {}),
  };
}

function sanitizePanelState(value: unknown): Record<PanelId, PanelState> {
  const result = {} as Record<PanelId, PanelState>;
  const record = isRecord(value) ? value : {};
  for (const id of PanelIds) {
    const raw = record[id];
    if (!isRecord(raw) || typeof raw.open !== 'boolean') {
      result[id] = defaultPanelState(id);
      continue;
    }
    const lastPlacement = sanitizeLastPlacement(raw.lastPlacement);
    result[id] = lastPlacement ? { open: raw.open, lastPlacement } : { open: raw.open };
  }
  result[BASE_PANEL_ID] = { ...result[BASE_PANEL_ID], open: true };
  return result;
}

/**
 * Turns an unknown value into a layout DTO. Only a missing or unusable root
 * falls back to the default layout; the store repairs the rest when it installs
 * the DTO.
 */
function validateLayoutDTO(value: unknown): ValidationResult {
  const issues: LayoutIssue[] = [];
  if (!isRecord(value)) {
    return {
      layout: createDefaultLayout(),
      issues: [{ level: 'error', message: 'Layout is not an object.' }],
      usedFallback: true,
    };
  }
  if (!isDockNode(value.root)) {
    return {
      layout: createDefaultLayout(),
      issues: [...issues, { level: 'error', message: 'Invalid dock root.' }],
      usedFallback: true,
    };
  }

  const seenFloatIds = new Set<string>();
  const floatingPanels = Array.isArray(value.floatingPanels)
    ? value.floatingPanels.filter((f): f is FloatingPanelState => {
        if (!isFloatingPanel(f)) {
          issues.push({ level: 'warning', message: 'Dropped invalid floating panel record.' });
          return false;
        }
        if (seenFloatIds.has(f.id)) {
          issues.push({
            level: 'warning',
            message: `Dropped duplicate floating panel record "${f.id}".`,
          });
          return false;
        }
        seenFloatIds.add(f.id);
        return true;
      })
    : [];

  const focusedPanelId = isPanelId(value.focusedPanelId) ? value.focusedPanelId : BASE_PANEL_ID;

  // Structural repair happens in `LayoutStore` when the DTO is installed, so
  // validation only rejects an unusable root and sanitizes the loose fields.
  return {
    layout: {
      root: value.root,
      floatingPanels,
      panelState: sanitizePanelState(value.panelState),
      focusedPanelId,
    },
    issues,
    usedFallback: false,
  };
}

export function parsePersistedLayout(value: unknown): LayoutParseResult {
  const { layout, usedFallback } = parseLayoutPayload(value);
  return { layout, usedFallback };
}

/** Extracts and validates the per-mode snapshots from a persisted payload. */
export function parsePersistedLayoutSnapshots(
  value: unknown,
): Partial<Record<LayoutMode, LayoutDTO>> {
  const result: Partial<Record<LayoutMode, LayoutDTO>> = {};
  const record = isRecord(value) ? value : {};
  const snapshots = isRecord(record.layoutSnapshots) ? record.layoutSnapshots : {};

  for (const mode of LayoutModes) {
    const candidate = snapshots[mode];
    if (isRecord(candidate) && isDockNode(candidate.root)) {
      result[mode] = validateLayoutDTO(candidate).layout;
    }
  }

  return result;
}

function parseLayoutPayload(value: unknown): ValidationResult {
  if (isRecord(value) && isRecord(value.layout)) {
    return validateLayoutDTO(value.layout);
  }
  if (isRecord(value) && 'root' in value) {
    return validateLayoutDTO(value);
  }
  return {
    layout: createDefaultLayout(),
    issues: [{ level: 'error', message: 'Missing or invalid layout payload.' }],
    usedFallback: true,
  };
}
