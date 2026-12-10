/**
 * App specialization of the dock widget's drop-anchor resolution.
 *
 * The widget owns the hit-testing geometry; this module injects the app panel
 * policy (`isBasePanel`/`canPanelTab`) and keeps the historical
 * `layout/anchors` import path and `PanelId` typing stable.
 */
import { canPanelTab, isBasePanel, type PanelId } from './panelIds';
import {
  resolveDropAnchor as resolveDropAnchorGeneric,
  type AnchorCandidate as GenericAnchorCandidate,
  type AnchorHit as GenericAnchorHit,
  type DockDropPolicy,
  type TabAnchorRect as GenericTabAnchorRect,
} from '../../../widgets/dock/anchors';

export { LAYOUT_ROOT_CONTAINER_ID, type AnchorKind } from '../../../widgets/dock/anchors';

export type TabAnchorRect = GenericTabAnchorRect<PanelId>;
export type AnchorHit = GenericAnchorHit<PanelId>;
export type AnchorCandidate = GenericAnchorCandidate<PanelId>;

const PANEL_DROP_POLICY: DockDropPolicy<PanelId> = {
  isBase: isBasePanel,
  canTab: canPanelTab,
};

export function resolveDropAnchor(
  x: number,
  y: number,
  candidates: AnchorCandidate[],
  draggingPanelId: PanelId,
): AnchorHit | null {
  return resolveDropAnchorGeneric(x, y, candidates, draggingPanelId, PANEL_DROP_POLICY);
}
