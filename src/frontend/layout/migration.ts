/**
 * Pure default-layout factory and persisted-layout parsing for the dock layout.
 *
 * No React, no MobX, no DOM.
 *
 * Legacy UiStore layout fields are intentionally not migrated: when there is no
 * saved layout payload (or it is invalid), the default layout is used and users
 * can rearrange panels after the update.
 */
import { createDefaultLayout } from './tree';
import { parseLayoutPayload } from './validation';
import type { LayoutModel, LayoutMigrationResult } from './types';

export function createInitialLayout(): LayoutModel {
  return createDefaultLayout();
}

export function parsePersistedLayout(value: unknown): LayoutMigrationResult {
  const result = parseLayoutPayload(value);
  if (result.usedFallback) {
    return { layout: result.layout, source: 'unknown', usedFallback: true };
  }
  return { layout: result.layout, source: 'v1', usedFallback: false };
}
