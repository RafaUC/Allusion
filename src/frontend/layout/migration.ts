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
import type { LayoutDTO, LayoutParseResult } from '../../api/layout';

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
export function createInitialLayout(): LayoutDTO {
  return INITIALLY_CLOSED_PANELS.reduce(
    (layout, panelId) => closePanelInLayout(layout, panelId),
    createDefaultLayout(),
  );
}

/**
 * Validates a stored payload (or a bare layout) and repairs it. There is no
 * schema version to check: the result is always reconciled against the default
 * layout, so unknown or missing fields simply fall back to their defaults.
 */
export function parsePersistedLayout(value: unknown): LayoutParseResult {
  const { layout, usedFallback } = parseLayoutPayload(value);
  return { layout, usedFallback };
}
