import { createDefaultLayout, containsPanel } from '../src/frontend/layout/tree';
import { parsePersistedLayout } from '../src/frontend/layout/migration';
import { LAYOUT_SCHEMA_VERSION } from '../src/frontend/layout/types';

describe('layout migration/persistence (defaults-only)', () => {
  test('missing payload falls back to default layout', () => {
    const result = parsePersistedLayout(undefined);
    expect(result.usedFallback).toBe(true);
    expect(result.source).toBe('unknown');
    expect(result.layout.version).toBe(LAYOUT_SCHEMA_VERSION);
    expect(containsPanel(result.layout.root, 'content')).toBe(true);
  });

  test('corrupt/future payload falls back safely', () => {
    const corrupt = parsePersistedLayout({ version: 999, layout: { root: { kind: 'nope' } } });
    expect(corrupt.usedFallback).toBe(true);
    expect(containsPanel(corrupt.layout.root, 'content')).toBe(true);
  });

  test('valid v1 payload is parsed', () => {
    const layout = createDefaultLayout();
    const parsed = parsePersistedLayout({ version: LAYOUT_SCHEMA_VERSION, layout });
    expect(parsed.usedFallback).toBe(false);
    expect(parsed.source).toBe('v1');
    expect(parsed.layout.version).toBe(LAYOUT_SCHEMA_VERSION);
  });
});
