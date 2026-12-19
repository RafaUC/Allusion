/**
 * Frame-name and owner helpers shared by the main process and the renderer for
 * dialogs hosted in their own borderless child window.
 *
 * Dialogs are always hosted by the main window: the app has one dialog window,
 * reused by every dialog that opens. This module is dependency-free on purpose:
 * the main process, the IPC message definitions and `UiStore` all need these
 * names, and importing any of them from another would create a cycle.
 */

/** Frame name of the main window's dialog child window; anything else is denied. */
export const DIALOG_WINDOW_FRAME_NAME = 'dock-dialog';

/** Window token used for the main window (panel identity, not dialog ownership). */
export const DIALOG_MAIN_OWNER = 'main';

/** Every dialog the app can host in a dialog window. */
export const DIALOG_KEYS = [
  'advanced-search',
  'saved-search-editor',
  'saved-search-removal',
  'tag-properties-editor',
  'tag-merge',
  'tags-move-to',
  'tag-palette-editor',
  'tag-removal',
  'location-recovery',
  'location-creation',
  'location-removal',
  'sub-location-exclusion',
  'location-properties-editor',
  'extra-property-removal',
  'extra-property-unassign',
  'extra-property-overwrite',
  'file-removal',
  'move-files-to-trash',
  'many-open-external',
  'markdown-detail',
] as const;

export type DialogKey = (typeof DIALOG_KEYS)[number];
