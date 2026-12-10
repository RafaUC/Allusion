/**
 * Deterministic stacking vocabulary for the dock framework.
 *
 * These are the only z-index tokens the dock engine and dock Sass may use. The
 * existing local z-index values in `resources/style/` are mapped onto these
 * layers in Task 4.2; until then the arrays below document which selectors are
 * expected to belong to each layer.
 */
export const DockLayers = [
  'dock-base',
  'dock-leaf',
  'dock-drag-preview',
  'dock-anchor',
  'dock-float',
  'dock-context-menu',
  'dock-popover',
  'dock-dialog',
  'dock-toast',
] as const;

export type DockLayer = (typeof DockLayers)[number];

/** Attribute namespace for dock layers; the native DnD `data-*` names are untouched. */
export const DOCK_LAYER_ATTRIBUTE = 'data-dock-layer';

export const DOCK_LAYER_Z_INDEX: Readonly<Record<DockLayer, number>> = {
  'dock-base': 0,
  'dock-leaf': 10,
  'dock-drag-preview': 20,
  'dock-anchor': 30,
  'dock-float': 40,
  'dock-context-menu': 50,
  'dock-popover': 60,
  'dock-dialog': 70,
  'dock-toast': 80,
};

/**
 * DOM selectors owned by each layer.
 *
 * `dock-base` and `dock-leaf` point at existing ids. Dialog, context menu and
 * popover selectors are the current `widgets/popovers` containers; the dock
 * `dock-*` classes are introduced by Tasks 2.1-4.2. `FloatingPanel` still uses
 * `data-popover` and moves to the `dock-float` layer in Task 4.1.
 */
export const DOCK_LAYER_SELECTORS: Readonly<Record<DockLayer, readonly string[]>> = {
  'dock-base': ['#main', '#content-view', '#gallery-content', '#list'],
  'dock-leaf': ['#outliner', '#inspector', '.dock-tab-group'],
  'dock-drag-preview': ['.dock-drag-preview'],
  'dock-anchor': ['.dock-anchor', '.dock-anchor-region'],
  'dock-float': ['.dock-float'],
  'dock-context-menu': ['[data-contextmenu]'],
  'dock-popover': ['[data-popover]:not([data-contextmenu]):not([role="dialog"])'],
  'dock-dialog': ['[data-popover][role="dialog"]'],
  'dock-toast': ['#toast-container', '.toast'],
};

export function getDockLayerZIndex(layer: DockLayer): number {
  return DOCK_LAYER_Z_INDEX[layer];
}

/** Inline style helper so portal roots do not invent their own z-index values. */
export function getDockLayerStyle(layer: DockLayer): { zIndex: number } {
  return { zIndex: DOCK_LAYER_Z_INDEX[layer] };
}

export function dockLayerSelector(layer: DockLayer): string {
  return `[${DOCK_LAYER_ATTRIBUTE}="${layer}"]`;
}

/** Layers that must be portalled above floating panels and dock content. */
export function isOverlayLayer(layer: DockLayer): boolean {
  return (
    layer === 'dock-context-menu' ||
    layer === 'dock-popover' ||
    layer === 'dock-dialog' ||
    layer === 'dock-toast'
  );
}

export function isDockLayer(value: unknown): value is DockLayer {
  return typeof value === 'string' && (DockLayers as readonly string[]).includes(value);
}
