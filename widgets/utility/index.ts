let ID_COUNTER = 0;

export function generateWidgetId(prefix: string): string {
  const id = `${prefix}-${ID_COUNTER}`;
  ID_COUNTER += 1;
  return id;
}

/** Joins truthy class-name parts into one class attribute value. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export type Intent = 'info' | 'success' | 'warning' | 'danger';
export type TooltipType = 'text' | 'markdown' | 'markdown-minimal';
