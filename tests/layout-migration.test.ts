import { createDefaultLayout, containsPanel } from '../src/frontend/layout/tree';
import { parsePersistedLayout } from '../src/frontend/layout/migration';

describe('layout persistence (defaults-only)', () => {
  test('missing payload falls back to default layout', () => {
    const result = parsePersistedLayout(undefined);
    expect(result.usedFallback).toBe(true);
    expect(containsPanel(result.layout.root, 'content')).toBe(true);
  });

  test('corrupt payload falls back safely', () => {
    const corrupt = parsePersistedLayout({ layout: { root: { kind: 'nope' } } });
    expect(corrupt.usedFallback).toBe(true);
    expect(containsPanel(corrupt.layout.root, 'content')).toBe(true);
  });

  test('payload with an unknown version is still parsed', () => {
    const layout = createDefaultLayout();
    const parsed = parsePersistedLayout({ version: 999, layout });
    expect(parsed.usedFallback).toBe(false);
    expect(containsPanel(parsed.layout.root, 'content')).toBe(true);
  });
});
