/**
 * Stacking tokens for one document's layers.
 *
 * Every window (main window, float, dialog and popup) owns its own document and
 * applies these tokens to its root element. Portal layers are rendered through
 * `DockLayer` / the per-window `Overlay` root in deterministic order:
 *
 *   dock content < drag/anchor preview < float content
 *     < popovers < context menus < tooltips < dialogs < toasts
 *
 * Native `Menu.popup` is the only command-surface escape hatch for menus that
 * must cover a float or leave the window; it is OS-painted and text-only.
 * Rich menus, popovers and tooltips never try to beat a native window with a
 * parent-document z-index.
 */
export const LAYER_ORDER = [
  'dockContent',
  'dragPreview',
  'floatContent',
  'popover',
  'contextMenu',
  'tooltip',
  'dialog',
  'toast',
] as const;

export type LayerName = (typeof LAYER_ORDER)[number];

/** Reserved z-index ranges, low layer first. Keep in sync with the CSS vars. */
export const LAYER_Z_INDEX: Record<LayerName, number> = {
  dockContent: 0,
  dragPreview: 1000,
  floatContent: 1100,
  popover: 2000,
  contextMenu: 2010,
  tooltip: 2020,
  dialog: 3000,
  toast: 4000,
};

/** CSS custom property name exposed by `applyLayerTokens` for each layer. */
export const LAYER_CSS_VARIABLES: Record<LayerName, string> = {
  dockContent: '--layer-dock-content',
  dragPreview: '--layer-drag-preview',
  floatContent: '--layer-float-content',
  popover: '--layer-popover',
  contextMenu: '--layer-context-menu',
  tooltip: '--layer-tooltip',
  dialog: '--layer-dialog',
  toast: '--layer-toast',
};

/**
 * Applies every layer token to a document root. Each window calls this so CSS
 * in cloned child documents resolves the same scale as the main window.
 */
export function applyLayerTokens(document: Document): void {
  const root = document.documentElement;
  for (const layer of LAYER_ORDER) {
    root.style.setProperty(LAYER_CSS_VARIABLES[layer], String(LAYER_Z_INDEX[layer]));
  }
}
