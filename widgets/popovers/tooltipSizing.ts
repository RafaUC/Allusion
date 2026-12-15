/**
 * Markdown tooltip maximum-size limits.
 *
 * The CSS variables in `resources/style/markdown.scss` are the single source of
 * truth (e.g. `min(70vw, 1100px)` / `min(80vh, 800px)`). JS reads and parses the
 * same variables so changing them adjusts both the CSS fallback and the
 * floating-ui/remote max-size logic, including the absolute pixel cap in `min()`.
 */
export const MARKDOWN_TOOLTIP_MAX_WIDTH_VAR = '--tooltip-markdown-max-width';
export const MARKDOWN_TOOLTIP_MAX_HEIGHT_VAR = '--tooltip-markdown-max-height';

export const DEFAULT_MARKDOWN_TOOLTIP_MAX_WIDTH_FACTOR = 0.7;
export const DEFAULT_MARKDOWN_TOOLTIP_MAX_HEIGHT_FACTOR = 0.8;
export const DEFAULT_MARKDOWN_TOOLTIP_MAX_WIDTH_PX = 1100;
export const DEFAULT_MARKDOWN_TOOLTIP_MAX_HEIGHT_PX = 800;

export interface MarkdownTooltipLimit {
  /** Viewport fraction, e.g. 0.7 for 70vw / 0.8 for 80vh. */
  factor: number;
  /** Optional absolute cap in CSS pixels (from `min(..., Npx)`). */
  maxPx: number;
}

export interface MarkdownTooltipLimits {
  width: MarkdownTooltipLimit;
  height: MarkdownTooltipLimit;
}

function parseLimit(
  raw: string,
  fallbackFactor: number,
  fallbackMaxPx: number,
): MarkdownTooltipLimit {
  const trimmed = raw.trim();
  const minMatch = /^min\((.*)\)$/i.exec(trimmed);
  const parts = (minMatch ? minMatch[1].split(',') : [trimmed])
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  let factor = fallbackFactor;
  let maxPx = fallbackMaxPx;
  let foundFactor = false;
  let foundMaxPx = false;
  for (const part of parts) {
    const value = parseFloat(part);
    if (!Number.isFinite(value) || value <= 0) {
      continue;
    }
    if (part.endsWith('vw') || part.endsWith('vh') || part.endsWith('%')) {
      factor = value / 100;
      foundFactor = true;
    } else if (part.endsWith('px')) {
      maxPx = value;
      foundMaxPx = true;
    } else {
      // Unitless values are fractions (0.7) unless someone wrote 70.
      factor = value > 1 ? value / 100 : value;
      foundFactor = true;
    }
  }
  return {
    factor: foundFactor ? factor : fallbackFactor,
    maxPx: foundMaxPx ? maxPx : fallbackMaxPx,
  };
}

export function getMarkdownTooltipLimits(document: Document): MarkdownTooltipLimits {
  const view = document.defaultView ?? window;
  const style = view.getComputedStyle(document.documentElement);
  return {
    width: parseLimit(
      style.getPropertyValue(MARKDOWN_TOOLTIP_MAX_WIDTH_VAR),
      DEFAULT_MARKDOWN_TOOLTIP_MAX_WIDTH_FACTOR,
      DEFAULT_MARKDOWN_TOOLTIP_MAX_WIDTH_PX,
    ),
    height: parseLimit(
      style.getPropertyValue(MARKDOWN_TOOLTIP_MAX_HEIGHT_VAR),
      DEFAULT_MARKDOWN_TOOLTIP_MAX_HEIGHT_FACTOR,
      DEFAULT_MARKDOWN_TOOLTIP_MAX_HEIGHT_PX,
    ),
  };
}
