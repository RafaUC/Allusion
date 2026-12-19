/**
 * Style and theme bridge into a float's child document.
 *
 * CSS is not shared between documents (details Appendix A.2): the renderer
 * bundles its styles as `<style>` tags (dev, style-loader) or `<link>` sheets
 * (production, mini-css-extract), and none of them exist in a `window.open`
 * child. The bridge clones every style node into the child `<head>`, copies
 * the theme class/attributes from `#layout-container` (the scope that defines
 * the `--background-color` etc. variables), and keeps both in sync while the
 * float is open, including HMR and live theme switches.
 */
const THEME_CONTAINER_ID = 'layout-container';
/** Marks style nodes cloned into a float document so re-syncs replace them. */
const CLONED_MARKER = 'data-dock-float-clone';

/** Clones the parent document's style/link nodes into the target head. */
export function cloneStyles(source: Document, target: Document): void {
  // Replace previous clones instead of accumulating duplicates on re-sync.
  for (const node of Array.from(target.head.querySelectorAll(`[${CLONED_MARKER}]`))) {
    node.remove();
  }
  for (const node of Array.from(source.head.children)) {
    const tag = node.tagName;
    if (tag !== 'STYLE' && tag !== 'LINK') {
      continue;
    }
    const clone = target.importNode(node, true) as HTMLElement;
    clone.setAttribute(CLONED_MARKER, '');
    target.head.appendChild(clone);
  }
}

/**
 * Theme classes/attributes the bridge applied to a target root.
 *
 * Remembering what was copied lets the next sync remove theme state the source
 * no longer has (switching dark -> light and back kept stale classes before)
 * without touching unrelated classes on the child `<html>`.
 */
export interface ThemeMirror {
  classes: Set<string>;
  attributes: Set<string>;
}

/** Per-root mirror state, so repeated syncs of one float document stay exact. */
const themeMirrors = new WeakMap<Element, ThemeMirror>();

/** Returns the mirror state for a target root, creating it on first use. */
export function getThemeMirror(root: Element): ThemeMirror {
  let mirror = themeMirrors.get(root);
  if (mirror === undefined) {
    mirror = { classes: new Set<string>(), attributes: new Set<string>() };
    themeMirrors.set(root, mirror);
  }
  return mirror;
}

/** Mirrors the source container's classes and attributes onto the target root. */
export function mirrorTheme(container: Element, root: Element, mirror: ThemeMirror): void {
  const classes = new Set(Array.from(container.classList));
  for (const name of Array.from(mirror.classes)) {
    if (!classes.has(name)) {
      root.classList.remove(name);
    }
  }
  for (const name of classes) {
    if (!root.classList.contains(name)) {
      root.classList.add(name);
    }
  }
  mirror.classes = classes;

  const attributes = new Map<string, string>();
  for (const attribute of Array.from(container.attributes)) {
    if (attribute.name !== 'id' && attribute.name !== 'class') {
      attributes.set(attribute.name, attribute.value);
    }
  }
  for (const name of Array.from(mirror.attributes)) {
    if (!attributes.has(name)) {
      root.removeAttribute(name);
    }
  }
  for (const [name, value] of attributes) {
    if (root.getAttribute(name) !== value) {
      root.setAttribute(name, value);
    }
  }
  mirror.attributes = new Set(attributes.keys());
}

/** Copies the theme classes/attributes from `#layout-container` to the target root. */
export function syncTheme(source: Document, targetDocument: Document): void {
  const container = source.getElementById(THEME_CONTAINER_ID);
  if (container === null) {
    return;
  }
  const root = targetDocument.documentElement;
  mirrorTheme(container, root, getThemeMirror(root));
}

/**
 * Keeps a float document in sync until `dispose` is called: style/theme
 * mutations in the parent (HMR, custom theme load, dark/light switch) are
 * re-cloned. Theme changes are cheap attribute mirrors; style node changes are
 * rare enough to re-clone wholesale.
 */
export function createStyleSync(source: Document, target: Document): () => void {
  cloneStyles(source, target);
  syncTheme(source, target);

  const container = source.getElementById(THEME_CONTAINER_ID);
  const headObserver = new MutationObserver(() => cloneStyles(source, target));
  headObserver.observe(source.head, { childList: true, subtree: true, attributes: true });
  if (container === null) {
    return () => headObserver.disconnect();
  }
  // Theme and scrollbar flags live on the container; mirror every attribute.
  const themeObserver = new MutationObserver(() => syncTheme(source, target));
  themeObserver.observe(container, { attributes: true });
  return () => {
    headObserver.disconnect();
    themeObserver.disconnect();
  };
}
