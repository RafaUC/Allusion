/**
 * Pure default-layout factory and persisted-layout parsing for the dock layout.
 *
 * No React, no MobX, no DOM.
 *
 * Legacy UiStore layout fields are intentionally not migrated: when there is no
 * saved layout payload (or it is invalid), the default layout is used and users
 * can rearrange panels after the update.
 */
import { closePanelInLayout, createDefaultLayout } from './tree';
import { parseLayoutPayload } from './validation';
import type { LayoutModel, LayoutMigrationResult } from './types';

/**
 * Panels that the pre-dock app kept hidden until the user asked for them. The
 * default dock layout starts with the outliner and content visible and these
 * panels closed; they stay in `panelState` so they can be reopened.
 */
const INITIALLY_CLOSED_PANELS = [
  'inspector',
  'file-tags-editor',
  'file-extra-properties-editor',
  'file-info',
] as const;

/**
 * Production default. `createDefaultLayout` keeps every panel placed for the
 * pure tests; the application starts from the same arrangement but with the
 * inspector and editors detached, matching the legacy shell's defaults.
 */
export function createInitialLayout(): LayoutModel {
  return INITIALLY_CLOSED_PANELS.reduce(
    (layout, panelId) => closePanelInLayout(layout, panelId),
    createDefaultLayout(),
  );
}

export function parsePersistedLayout(value: unknown): LayoutMigrationResult {
  const result = parseLayoutPayload(value);
  if (result.usedFallback) {
    return { layout: result.layout, source: 'unknown', usedFallback: true };
  }
  return { layout: result.layout, source: 'v1', usedFallback: false };
}
