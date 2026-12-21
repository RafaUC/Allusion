# Dock layout developer notes

This folder owns the dockable/floating panel layout model, its app-side window
policy and the per-document layer tokens. The presentation primitives live in
`widgets/dock/`, the React shell in `src/frontend/containers/AppLayout/`, and the
native child-window managers in `src/frontend/windows/`.

## Layout schema and persistence

- DTO types are declared in `src/api/layout.ts`:
  - `LayoutDTO` has `root` (a `split` / `tab-group` tree), `floatingPanels`,
    `panelState` (`open` plus optional `lastPlacement` per panel) and
    `focusedPanelId`.
  - `LayoutPersistencePayload` wraps one `LayoutDTO` per mode in
    `layoutSnapshots` (`normal`, `slide`, `all-closed`), plus `toolbarOrder`
    and `toolbarItemVisibility`.
- `LayoutStore` (`src/frontend/stores/LayoutStore.ts`) is the single owner of
  layout state and panel presence. `src/renderer.tsx` writes
  `getPersistentPreferences()` to the `layout` localStorage key through a
  200 ms debounced reaction; `recoverPersistentPreferences()` restores it at
  boot.
- Persisted sizes are normalized ratios, float bounds are desktop DIP
  coordinates (`x`, `y`, `width`, `height`) with an optional `displayId` hint
  and optional collapse state (`collapsed`, `expandedHeight`).
- Closed panels keep a `panelState` entry with `lastPlacement` (tab, split
  side/share, or float bounds), which reopening uses to return the panel to
  where it was closed. `content` is forced open and cannot leave the tree.

### Validation, compatibility and fallback

- There is no schema version and no migration step. Loading validates the
  payload and reconciles it against the default layout:
  - `parsePersistedLayout` / `parsePersistedLayoutSnapshots`
    (`src/frontend/containers/AppLayout/layoutUtils.ts`) reject unusable roots,
    drop invalid or duplicate floating records, sanitize panel state and last
    placements, and default invalid focus to `content`.
  - `LayoutStore._installLayoutDTO` and `_normalizeGraph` repair the installed
    graph: base content is reinserted/kept in its own leaf inside the main
    split, duplicate tabs are dropped, floating records are clamped and panel
    presence is synchronized.
- Legacy `UiStore` layout fields in the old `preferences` key are intentionally
  not migrated; a missing or old payload starts from the default arrangement.
- Missing, corrupt, partial and unknown/future fields are tolerated: a broken
  mode snapshot falls back independently while valid modes are kept, and
  unknown fields are ignored. Coverage lives in `tests/layout-migration.test.ts`
  and `tests/layout-utils.test.ts`.
- Extra fields added by a newer build do not break older parsing, but a future
  change to existing field meanings should either keep the tolerant merge or
  introduce an explicit compatibility path at that time.

### Rollback and reset

- There is no runtime feature flag: the legacy `Split`/`MultiSplit` shell and
  the outliner concept were removed in Phase 7, so there is no legacy UI to
  fall back to. Rollback is data-level:
  - Settings -> Appearance -> "Reset layout and toolbar" calls
    `layoutStore.resetLayout()`, `resetToolbarOrder()` and
    `resetToolbarVisibility()`, restoring the boot default payload.
  - Clearing the database removes the `layout` key
    (`LayoutStore.clearPersistentPreferences()`).
  - Clearing the `layout` localStorage entry manually has the same effect on
    next boot; an unreadable payload also falls back to defaults automatically.
- All three layout mode snapshots are reset together; the active mode is kept
  and installed from its default (the slide/all-closed defaults are the
  content-only layout).

## Panel catalog and capability flags

`src/frontend/containers/AppLayout/panelIds.ts` is the single catalog for panel
ids (`PanelIds`), capabilities (`PANEL_CAPABILITIES`) and display metadata
(`PANEL_METADATA`). Ids are persisted, so they must not change without a
compatibility plan.

| Panel | isBase | canFloat | canClose | canHide | canTab |
| --- | --- | --- | --- | --- | --- |
| `content` | yes | no | no | no | no |
| `locations` | no | yes | yes | yes | yes |
| `tags` | no | yes | yes | yes | yes |
| `saved-searches` | no | yes | yes | yes | yes |
| `inspector` | no | yes | yes | yes | yes |
| `file-tags-editor` | no | yes | yes | yes | yes |
| `file-extra-properties-editor` | no | yes | yes | yes | yes |
| `file-info` | no | yes | yes | yes | yes |

`canClose` unmounts a panel from the dock while `canHide` only removes its
presence; both are enforced through `LayoutStore` presence actions. The base
`content` panel stays mounted, measurable and non-closable.

## Floating windows and dialogs

- Floats are frameless `window.open` children in the same renderer process,
  owned by the main renderer and reconciled by
  `src/frontend/windows/DockWindowManager.ts`. Each child document receives
  cloned styles/theme through `styleBridge.ts` and the layout layer tokens via
  `applyLayerTokens`.
- `src/frontend/layout/floating.ts` maps Electron displays to work areas and
  applies the float clamp/`displayId` repair policy; pure geometry lives in
  `widgets/dock/geometry.ts`.
- `src/frontend/layout/floatDrag.ts` (with `floatDragProvisional.ts`) is the
  single drag/resize/re-dock coordinator shared by the dock and float windows.
- Dialogs and alerts are hosted in one reused owned borderless, transparent
  modal child window per owner (`DialogWindowManager.ts` /
  `DialogWindowHost.tsx`), with main-window ownership used for all dialogs. The
  child window covers the main window content bounds intersected with the
  display work area, so popovers, menus and tooltips inside a dialog can span
  the owner viewport instead of being clipped to the dialog box.

## Layer order and overlays

`src/frontend/layout/layers.ts` is the single stacking vocabulary. Every
document (main, float, dialog, popup) applies the CSS variables through
`applyLayerTokens(document)`; `DockLayer` and the per-window `Overlay` render
into deterministic layers:

| Order | Layer | z-index | CSS variable |
| --- | --- | --- | --- |
| 1 | `dockContent` | 0 | `--layer-dock-content` |
| 2 | `dragPreview` | 1000 | `--layer-drag-preview` |
| 3 | `floatContent` | 1100 | `--layer-float-content` |
| 4 | `popover` | 2000 | `--layer-popover` |
| 5 | `contextMenu` | 2010 | `--layer-context-menu` |
| 6 | `tooltip` | 2020 | `--layer-tooltip` |
| 7 | `dialog` | 3000 | `--layer-dialog` |
| 8 | `toast` | 4000 | `--layer-toast` |

- Each window renders its own context-menu and overlay roots; rich content
  never crosses a native window boundary.
- Native Electron `Menu.popup` is the documented command-only, text-only escape
  hatch for menus that must cover a float or leave the window. Rich DOM menus
  stay DOM.
- Oversized markdown tooltips stay in an internal scroll area and promote to
  the owning window's `markdown-detail` dialog only by explicit user action.

## Keyboard commands

Current panel-related shortcuts come from `defaultHotkeyMap` in
`src/frontend/stores/UiStore.ts` and are configurable through the persisted
`preferences` hotkey map:

| Action | Default |
| --- | --- |
| `toggleAllPanels` (hide all panels / restore the previous layout) | `1` |
| `toggleInspector` | `2` |
| `openFileTagsEditor` | `3` |
| `toggleEditTagProperties` | `4` |
| `toggleExtraPropertiesEditor` | `5` |
| `toggleLeftFileInfoViewer` | `6` |
| `toggleTagPalettesEditor` | `7` |

The Panels command and toolbar buttons expose the same presence toggles. Focused
panel dock/undock/cycle/resize shortcuts and accessibility announcements
(Phase 5 Tasks 5.1-5.4) are not implemented; panel movement currently uses the
pointer drag sessions.
