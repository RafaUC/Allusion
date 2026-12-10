import {
  isPanelOpen,
  openPanelIds,
  panelVisibilityEntries,
} from '../src/frontend/layout/selectors';
import {
  closePanelInLayout,
  createDefaultLayout,
  openPanelInLayout,
} from '../src/frontend/layout/tree';
import { createInitialLayout, parsePersistedLayout } from '../src/frontend/layout/migration';
import { LAYOUT_SCHEMA_VERSION } from '../src/frontend/layout/types';

describe('layout visibility (B.1)', () => {
  test('open/close/toggle is idempotent and content cannot be closed', () => {
    let layout = createDefaultLayout();
    layout = closePanelInLayout(layout, 'tags');
    expect(isPanelOpen(layout, 'tags')).toBe(false);

    const closedAgain = closePanelInLayout(layout, 'tags');
    expect(closedAgain).toEqual(layout);

    const opened = openPanelInLayout(layout, 'tags', 10);
    expect(isPanelOpen(opened, 'tags')).toBe(true);
    expect(openPanelInLayout(opened, 'tags', 11)).toEqual(opened);

    const contentClosed = closePanelInLayout(opened, 'content');
    expect(isPanelOpen(contentClosed, 'content')).toBe(true);
  });

  test('close then open restores presence and default layout has all panels open', () => {
    const layout = createDefaultLayout();
    expect(openPanelIds(layout)).toEqual(expect.arrayContaining(['content', 'locations', 'tags']));

    const closed = closePanelInLayout(layout, 'inspector');
    expect(isPanelOpen(closed, 'inspector')).toBe(false);
    const reopened = openPanelInLayout(closed, 'inspector', 3);
    expect(isPanelOpen(reopened, 'inspector')).toBe(true);
  });

  test('panel visibility entries exclude content and report open state', () => {
    let layout = createDefaultLayout();
    layout = closePanelInLayout(layout, 'saved-searches');
    const entries = panelVisibilityEntries(layout);
    expect(entries.find((e) => e.id === 'content')).toBeUndefined();
    expect(entries.find((e) => e.id === 'saved-searches')).toEqual({
      id: 'saved-searches',
      open: false,
    });
  });

  test('persisted layout parse round-trips valid payload and falls back safely', () => {
    const layout = closePanelInLayout(createDefaultLayout(), 'locations');
    const payload = { version: LAYOUT_SCHEMA_VERSION, layout };
    const parsed = parsePersistedLayout(payload);
    expect(parsed.usedFallback).toBe(false);
    expect(isPanelOpen(parsed.layout, 'locations')).toBe(false);

    const invalid = parsePersistedLayout({ nope: true });
    expect(invalid.usedFallback).toBe(true);
    expect(isPanelOpen(invalid.layout, 'content')).toBe(true);
    expect(createInitialLayout().version).toBe(LAYOUT_SCHEMA_VERSION);
  });
});
