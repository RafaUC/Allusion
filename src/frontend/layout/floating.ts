/**
 * App-side floating-panel policy.
 *
 * Pure geometry lives in `widgets/dock/geometry.ts` because it is presentation
 * generic; this module is the seam where Electron display information enters
 * the layout model. It maps `Display` objects to plain work areas and applies
 * the persisted-record policy: clamp saved bounds into the current display set
 * and repair a `displayId` that no longer matches any display. Keeping this
 * outside `LayoutStore` keeps the store free of Electron types and lets Node
 * tests run the policy with fabricated work areas.
 */
import type { FloatingPanelState } from '../../api/layout';
import type { FloatingPanelBounds } from '../../../widgets/dock/types';
import {
  clampFloatingBounds,
  collapseFloatingBounds,
  FLOAT_COLLAPSED_HEIGHT,
  getFloatingBoundsAt,
  nearestWorkArea,
  type FloatArea,
} from '../../../widgets/dock/geometry';

/** A display work area in DIP screen coordinates. */
export type WorkArea = FloatArea & { id: number };

interface DisplayLike {
  id: number;
  workArea: { x: number; y: number; width: number; height: number };
}

/** Maps an Electron `Display` to the plain work-area shape used by the model. */
export function workAreaFromDisplay(display: DisplayLike): WorkArea {
  const { x, y, width, height } = display.workArea;
  return { id: display.id, x, y, width, height };
}

/**
 * Clamps every float record into the current work areas and repairs
 * `displayId` to the area the float actually landed in. Called before a float
 * window is opened and after display-set changes; bounds stay untouched when
 * no work areas are known yet.
 */
export function sanitizeFloatingRecords(
  records: readonly FloatingPanelState[],
  workAreas: readonly WorkArea[],
): FloatingPanelState[] {
  return records.map((record) => {
    const collapsed = !!record.collapsed;
    const bounds = collapsed
      ? collapseFloatingBounds(record.bounds, workAreas)
      : clampFloatingBounds(record.bounds, workAreas);
    const area = nearestWorkArea(bounds, workAreas);
    const displayId = area ? workAreas.find((candidate) => candidate === area)?.id : undefined;
    if (
      displayId === record.displayId &&
      bounds.x === record.bounds.x &&
      bounds.y === record.bounds.y &&
      bounds.width === record.bounds.width &&
      bounds.height === record.bounds.height
    ) {
      return record;
    }
    return { ...record, bounds, displayId };
  });
}

/**
 * Plain deep copy of a float record. Non-reactive consumers (window manager,
 * drag coordinator) keep these snapshots so they never read observables from
 * pointer handlers or effects, which MobX reports as reads outside a reaction.
 */
export function copyFloatingRecord(record: FloatingPanelState): FloatingPanelState {
  return {
    id: record.id,
    panelIds: record.panelIds.slice(),
    activePanelId: record.activePanelId,
    bounds: { ...record.bounds },
    displayId: record.displayId,
    ...(record.collapsed !== undefined ? { collapsed: record.collapsed } : {}),
    ...(record.expandedHeight !== undefined ? { expandedHeight: record.expandedHeight } : {}),
  };
}

/**
 * Topmost float whose whole desktop rect contains the point, in DIP screen
 * coordinates. Floats are ordered back-to-front, so the last match wins.
 */
export function findFloatAtScreenPoint(
  records: readonly FloatingPanelState[],
  screenX: number,
  screenY: number,
  excludeFloatId?: string | null,
): string | null {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const float = records[index];
    if (float.id === excludeFloatId) {
      continue;
    }
    const bounds = float.bounds;
    if (
      screenX >= bounds.x &&
      screenX <= bounds.x + bounds.width &&
      screenY >= bounds.y &&
      screenY <= bounds.y + bounds.height
    ) {
      return float.id;
    }
  }
  return null;
}

/** True when float bounds describe a collapsed header bar. */
export function isCollapsedFloatBounds(bounds: FloatingPanelBounds): boolean {
  return Math.round(bounds.height) <= FLOAT_COLLAPSED_HEIGHT;
}

/**
 * Initial bounds for a float opened at a desktop point, using the source
 * panel's current pixel size when the caller has one. Screen coordinates are
 * DIP, so this works on any display.
 */
export function floatBoundsFromScreenPoint(
  screenX: number,
  screenY: number,
  workAreas: readonly WorkArea[],
  size?: { width: number; height: number },
): FloatingPanelBounds {
  return getFloatingBoundsAt(screenX, screenY, workAreas, size);
}
