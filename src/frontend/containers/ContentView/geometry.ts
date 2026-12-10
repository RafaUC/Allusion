/** Width available to gallery content after accounting for a legacy embedded inspector. */
export function getContentWidth(
  width: number,
  inspectorWidth: number,
  isInspectorOpen: boolean,
  dockMode: boolean,
): number {
  return width - (!dockMode && isInspectorOpen ? inspectorWidth : 0);
}
