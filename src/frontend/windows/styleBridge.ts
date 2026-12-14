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

/** Copies the theme classes/attributes from `#layout-container` to the target root. */
export function syncTheme(source: Document, targetDocument: Document): void {
  const container = source.getElementById(THEME_CONTAINER_ID);
  if (container === null) {
    return;
  }
  const root = targetDocument.documentElement;
  for (const name of Array.from(container.classList)) {
    root.classList.add(name);
  }
  for (const attribute of Array.from(container.attributes)) {
    if (attribute.name !== 'id' && attribute.name !== 'class') {
      root.setAttribute(attribute.name, attribute.value);
    }
  }
}

/**
 * Keeps a float document in sync until `dispose` is called: style/theme
 * mutations in the parent (HMR, custom theme load, dark/light switch) are
 * re-cloned. Theme class changes are cheap attribute copies; style node
 * changes are rare enough to re-clone wholesale.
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
  const themeObserver = new MutationObserver(() => syncTheme(source, target));
  themeObserver.observe(container, { attributes: true, attributeFilter: ['class'] });
  return () => {
    headObserver.disconnect();
    themeObserver.disconnect();
  };
}
