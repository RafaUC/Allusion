/**
 * Runtime validation and safe fallback for persisted/unknown layout payloads.
 *
 * Pure module: no React, no MobX, no DOM.
 */
import { BASE_PANEL_ID, isPanelId, PanelIds, type PanelId } from './panelIds';
import { createDefaultLayout, normalizeLayout, type LayoutIssue } from './tree';
import type {
  FloatingPanelState,
  LayoutDTO,
  LayoutParseResult,
  LayoutPersistencePayload,
  PanelState,
} from '../../api/layout';
import type { DockNode } from './types';

export interface ValidationResult extends LayoutParseResult {
  issues: LayoutIssue[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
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
      isPanelId(value.activeTabId)
    );
  }
  if (value.kind === 'split') {
    return (
      typeof value.id === 'string' &&
      (value.axis === 'horizontal' || value.axis === 'vertical') &&
      Array.isArray(value.children) &&
      value.children.every(isDockNode) &&
      Array.isArray(value.sizes) &&
      value.sizes.every(isNumber)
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
    Array.isArray(value.panelIds) &&
    value.panelIds.every(isPanelId) &&
    isPanelId(value.activePanelId) &&
    isRecord(bounds) &&
    isNumber(bounds.x) &&
    isNumber(bounds.y) &&
    isNumber(bounds.width) &&
    isNumber(bounds.height) &&
    isNumber(value.zIndex) &&
    (value.windowId === undefined || typeof value.windowId === 'string')
  );
}

function sanitizePanelState(value: unknown): Record<PanelId, PanelState> {
  const result = {} as Record<PanelId, PanelState>;
  const record = isRecord(value) ? value : {};
  for (const id of PanelIds) {
    const raw = record[id];
    if (isRecord(raw) && typeof raw.open === 'boolean') {
      const lastPlacement =
        isRecord(raw.lastPlacement) &&
        typeof raw.lastPlacement.containerId === 'string' &&
        isNumber(raw.lastPlacement.index) &&
        typeof raw.lastPlacement.mode === 'string'
          ? {
              containerId: raw.lastPlacement.containerId,
              index: raw.lastPlacement.index,
              mode: raw.lastPlacement.mode as PanelState['lastPlacement'] extends infer P
                ? P extends { mode: infer M }
                  ? M
                  : never
                : never,
              ...(isPanelId(raw.lastPlacement.donorPanelId)
                ? { donorPanelId: raw.lastPlacement.donorPanelId }
                : {}),
              ...(isNumber(raw.lastPlacement.share) && raw.lastPlacement.share > 0
                ? { share: raw.lastPlacement.share }
                : {}),
            }
          : undefined;
      result[id] = lastPlacement ? { open: raw.open, lastPlacement } : { open: raw.open };
    } else {
      result[id] = { open: id === BASE_PANEL_ID };
    }
  }
  result[BASE_PANEL_ID] = { ...result[BASE_PANEL_ID], open: true };
  return result;
}

/**
 * Turns an unknown value into a valid layout DTO. Structural problems are
 * repaired by normalization; only a missing or unusable root falls back to the
 * default layout.
 */
export function validateLayoutDTO(value: unknown): ValidationResult {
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

  const floatingPanels = Array.isArray(value.floatingPanels)
    ? value.floatingPanels.filter((f): f is FloatingPanelState => {
        const ok = isFloatingPanel(f);
        if (!ok) {
          issues.push({ level: 'warning', message: 'Dropped invalid floating panel record.' });
        }
        return ok;
      })
    : [];

  const focusedPanelId = isPanelId(value.focusedPanelId) ? value.focusedPanelId : BASE_PANEL_ID;

  const candidate: LayoutDTO = {
    root: value.root,
    floatingPanels,
    panelState: sanitizePanelState(value.panelState),
    focusedPanelId,
  };

  const normalized = normalizeLayout(candidate);
  issues.push(...normalized.issues);

  // Normalization already repaired structural problems; only an unusable root
  // falls back entirely (handled above).
  return { layout: normalized.layout, issues, usedFallback: false };
}

export function isLayoutPersistencePayload(value: unknown): value is LayoutPersistencePayload {
  return isRecord(value) && isRecord(value.layout);
}

export function parseLayoutPayload(value: unknown): ValidationResult {
  if (isLayoutPersistencePayload(value)) {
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
