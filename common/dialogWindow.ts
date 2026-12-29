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
  'group-file-removal',
  'file-removal',
  'move-files-to-trash',
  'many-open-external',
  'markdown-detail',
] as const;

export type DialogKey = (typeof DIALOG_KEYS)[number];

/** Screen-space rectangle in DIP coordinates. */
export interface DialogOverlayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Intersects the owner window content bounds with its display work area so the
 * transparent dialog overlay and the popovers inside it stay on-screen.
 * Returns null when the rectangles do not overlap.
 */
export function getDialogOverlayBounds(
  ownerBounds: DialogOverlayBounds,
  workArea: DialogOverlayBounds,
): DialogOverlayBounds | null {
  const x = Math.max(ownerBounds.x, workArea.x);
  const y = Math.max(ownerBounds.y, workArea.y);
  const right = Math.min(ownerBounds.x + ownerBounds.width, workArea.x + workArea.width);
  const bottom = Math.min(ownerBounds.y + ownerBounds.height, workArea.y + workArea.height);
  const width = right - x;
  const height = bottom - y;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { x, y, width, height };
}
