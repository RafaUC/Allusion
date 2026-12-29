import type { FileDTO } from 'src/api/file';
import type { ID } from 'src/api/id';
import {
  getCenteredGroupPageCounts,
  normalizeGroupPageSize,
} from 'src/frontend/stores/ExtraPropertyStore';

export type GroupsPanelOrientation = 'vertical' | 'horizontal';
export type GroupPageMergeDirection = 'before' | 'after' | 'replace';
export type GroupDropPosition = 'before' | 'after';

// Keep the existing key so previously saved Gallery synchronization settings persist.
export const GROUPS_PANEL_GALLERY_SYNC_STORAGE_KEY = 'groups-panel-recenter-active-file';
export const GROUPS_PANEL_MIN_THUMBNAIL_SIZE = 40;
export const GROUPS_PANEL_ITEM_PADDING_TOTAL = 8;
export const GROUPS_PANEL_ITEM_GAP = 2;
export const GROUPS_PANEL_META_HEIGHT = 28;
export const GROUPS_PANEL_HORIZONTAL_SCROLLBAR_CHROME = 12;
export const GROUPS_PANEL_VERTICAL_CHROME =
  GROUPS_PANEL_ITEM_PADDING_TOTAL + GROUPS_PANEL_ITEM_GAP + GROUPS_PANEL_META_HEIGHT;
export const GROUPS_PANEL_HORIZONTAL_CHROME =
  GROUPS_PANEL_VERTICAL_CHROME + GROUPS_PANEL_HORIZONTAL_SCROLLBAR_CHROME;
export const GROUPS_PANEL_PAGING_THRESHOLD = 4;

export interface GroupsPanelLayout {
  orientation: GroupsPanelOrientation;
  thumbnailSize: number;
  itemSize: number;
}

export interface MergedGroupFiles {
  files: FileDTO[];
  /** Number of incoming files that were added at the requested edge. */
  addedCount: number;
}

export interface InitialGroupPageHasMore {
  before: boolean;
  after: boolean;
}

export interface GroupNeighborLoadRequests {
  before: boolean;
  after: boolean;
}

export type GroupListScrollTarget =
  | { kind: 'item'; index: number }
  | { kind: 'offset'; offset: number };

/**
 * Picks the virtualization axis with more available panel space.
 */
export function getGroupsPanelOrientation(width: number, height: number): GroupsPanelOrientation {
  return width > height ? 'horizontal' : 'vertical';
}

/**
 * Sizes square thumbnails from the panel dimension perpendicular to the scroll
 * axis and derives the scroll-axis item size so the square plus its metadata
 * fill the cross axis without a growing unused band.
 */
export function getGroupsPanelLayout(width: number, height: number): GroupsPanelLayout {
  const orientation = getGroupsPanelOrientation(width, height);
  if (orientation === 'horizontal') {
    // Horizontal scrolling: rows fill the panel height; metadata sits below the thumbnail.
    const thumbnailSize = Math.max(
      GROUPS_PANEL_MIN_THUMBNAIL_SIZE,
      Math.round(height - GROUPS_PANEL_HORIZONTAL_CHROME),
    );
    return {
      orientation,
      thumbnailSize,
      itemSize: thumbnailSize + GROUPS_PANEL_ITEM_PADDING_TOTAL,
    };
  }

  // Vertical scrolling: rows fill the panel width; metadata sits below the thumbnail.
  const thumbnailSize = Math.max(
    GROUPS_PANEL_MIN_THUMBNAIL_SIZE,
    Math.round(width - GROUPS_PANEL_ITEM_PADDING_TOTAL),
  );
  return {
    orientation,
    thumbnailSize,
    itemSize: thumbnailSize + GROUPS_PANEL_VERTICAL_CHROME,
  };
}

export function getGroupFileRank(file: FileDTO, groupId: ID): number | undefined {
  const rank = file.extraProperties[groupId];
  return typeof rank === 'number' && Number.isFinite(rank) ? rank : undefined;
}

export function formatGroupFileRank(rank: number | undefined): string {
  return rank === undefined ? '-' : String(rank);
}

export interface GroupRowSelectionState {
  isActive: boolean;
  isSelected: boolean;
}

export function getSelectedGroupFileIds(files: Iterable<{ id: ID }>): Set<ID> {
  return new Set(Array.from(files, (file) => file.id));
}

export function getGroupRowSelectionState(
  fileId: ID,
  activeFileId: ID | undefined,
  selectedFileIds: ReadonlySet<ID>,
): GroupRowSelectionState {
  return {
    isActive: activeFileId === fileId,
    isSelected: selectedFileIds.has(fileId),
  };
}

export interface ActiveGroupResolution {
  firstGroupId: ID | undefined;
  hasActiveGroup: boolean;
}

export function resolveActiveGroupForFile(
  fileGroupIds: readonly ID[],
  activeGroupId: ID | undefined,
): ActiveGroupResolution {
  const firstGroupId = fileGroupIds[0];
  return {
    firstGroupId,
    hasActiveGroup:
      activeGroupId !== undefined && fileGroupIds.some((groupId) => groupId === activeGroupId),
  };
}

export interface GroupDropPointer {
  clientX: number;
  clientY: number;
}

export interface GroupDropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function getGroupDropPosition(
  orientation: GroupsPanelOrientation,
  pointer: GroupDropPointer,
  rect: GroupDropRect,
): GroupDropPosition {
  if (orientation === 'horizontal') {
    return pointer.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
  }
  return pointer.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

export interface OptimisticGroupUpdate {
  files: FileDTO[];
  rank: number;
}

export function moveGroupFileOptimistically(
  files: readonly FileDTO[],
  groupId: ID,
  draggedFileId: ID,
  targetFileId: ID,
  position: GroupDropPosition,
): OptimisticGroupUpdate | undefined {
  if (draggedFileId === targetFileId) {
    return undefined;
  }
  const draggedFile = files.find((file) => file.id === draggedFileId);
  if (draggedFile === undefined) {
    return undefined;
  }
  const nextFiles = [...files];
  const draggedIndex = nextFiles.findIndex((file) => file.id === draggedFileId);
  nextFiles.splice(draggedIndex, 1);
  const targetIndex = nextFiles.findIndex((file) => file.id === targetFileId);
  if (targetIndex < 0) {
    return undefined;
  }
  const insertIndex = targetIndex + (position === 'after' ? 1 : 0);
  const destinationFile = nextFiles.at(insertIndex);
  const destinationRank =
    destinationFile !== undefined ? getGroupFileRank(destinationFile, groupId) : undefined;
  let rank = destinationRank ?? getGroupFileRank(draggedFile, groupId) ?? 1;
  if (destinationFile === undefined) {
    const lastFile = nextFiles.at(-1);
    const lastRank = lastFile !== undefined ? getGroupFileRank(lastFile, groupId) : undefined;
    if (lastRank !== undefined) {
      const afterLastRank = lastRank + 1;
      if (Number.isFinite(afterLastRank) && afterLastRank > lastRank) {
        rank = afterLastRank;
      }
    }
  }
  nextFiles.splice(insertIndex, 0, {
    ...draggedFile,
    extraProperties: { ...draggedFile.extraProperties, [groupId]: rank },
  });
  return { files: nextFiles, rank };
}

export interface ExternalGroupRankUpdate {
  fileId: ID;
  rank: number;
}

export function getExternalGroupRankUpdates(
  files: readonly FileDTO[],
  groupId: ID,
  draggedFileIds: readonly ID[],
  targetFileId: ID | undefined,
  position: GroupDropPosition,
): ExternalGroupRankUpdate[] {
  const uniqueDraggedIds = Array.from(new Set(draggedFileIds));
  if (uniqueDraggedIds.length === 0) {
    return [];
  }

  const targetIndex =
    targetFileId === undefined ? -1 : files.findIndex((file) => file.id === targetFileId);
  if (targetFileId !== undefined && targetIndex < 0) {
    return [];
  }

  let beforeRank: number | undefined;
  let targetRank: number | undefined;
  let afterRank: number | undefined;
  if (targetIndex >= 0) {
    targetRank = getGroupFileRank(files[targetIndex], groupId);
    beforeRank = targetIndex > 0 ? getGroupFileRank(files[targetIndex - 1], groupId) : undefined;
    afterRank =
      targetIndex + 1 < files.length
        ? getGroupFileRank(files[targetIndex + 1], groupId)
        : undefined;
  } else {
    const lastFile = files.at(-1);
    beforeRank = lastFile !== undefined ? getGroupFileRank(lastFile, groupId) : undefined;
  }

  const updates: ExternalGroupRankUpdate[] = [];
  if (targetIndex >= 0 && position === 'before') {
    const start = beforeRank ?? (targetRank ?? targetIndex + 1) - 1;
    const end = targetRank ?? targetIndex + 1;
    for (let index = 0; index < uniqueDraggedIds.length; index++) {
      const fraction = (index + 1) / (uniqueDraggedIds.length + 1);
      updates.push({
        fileId: uniqueDraggedIds[index],
        rank: start + (end - start) * fraction,
      });
    }
  } else if (targetIndex >= 0 && position === 'after') {
    const start = targetRank ?? targetIndex + 1;
    const end = afterRank ?? start + 1;
    for (let index = 0; index < uniqueDraggedIds.length; index++) {
      const fraction = (index + 1) / (uniqueDraggedIds.length + 1);
      updates.push({
        fileId: uniqueDraggedIds[index],
        rank: start + (end - start) * fraction,
      });
    }
  } else {
    const firstRank = beforeRank ?? files.length;
    for (let index = 0; index < uniqueDraggedIds.length; index++) {
      updates.push({ fileId: uniqueDraggedIds[index], rank: firstRank + index + 1 });
    }
  }
  return updates;
}

export function setGroupFileRankOptimistically(
  files: readonly FileDTO[],
  groupId: ID,
  fileId: ID,
  rank: number,
): OptimisticGroupUpdate | undefined {
  const fileIndex = files.findIndex((file) => file.id === fileId);
  if (fileIndex < 0) {
    return undefined;
  }
  const file = files.at(fileIndex);
  if (file === undefined) {
    return undefined;
  }
  const nextFiles = [...files];
  nextFiles.splice(fileIndex, 1);
  let insertIndex = nextFiles.findIndex((other) => {
    const otherRank = getGroupFileRank(other, groupId);
    return otherRank === undefined || otherRank > rank;
  });
  if (insertIndex < 0) {
    insertIndex = nextFiles.length;
  }
  nextFiles.splice(insertIndex, 0, {
    ...file,
    extraProperties: { ...file.extraProperties, [groupId]: rank },
  });
  return { files: nextFiles, rank };
}

/**
 * Reads the persisted Gallery synchronization preference. Missing or malformed
 * values fall back to the enabled default.
 */
export function parseGallerySyncPreference(raw: string | null): boolean {
  if (raw === null) {
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'boolean' ? parsed : true;
  } catch {
    return true;
  }
}

function uniqueFilesById(files: readonly FileDTO[]): FileDTO[] {
  const seen = new Set<ID>();
  const unique: FileDTO[] = [];
  for (const file of files) {
    if (!seen.has(file.id)) {
      seen.add(file.id);
      unique.push(file);
    }
  }
  return unique;
}

/**
 * Merges a cursor page into the panel-local DTO list while preserving backend order
 * and removing duplicates across page boundaries.
 */
export function mergeGroupFiles(
  existing: readonly FileDTO[],
  incoming: readonly FileDTO[],
  direction: GroupPageMergeDirection,
): MergedGroupFiles {
  if (direction === 'replace') {
    const files = uniqueFilesById(incoming);
    return { files, addedCount: files.length };
  }

  const existingIds = new Set(existing.map((file) => file.id));
  const newFiles = uniqueFilesById(incoming).filter((file) => !existingIds.has(file.id));
  if (direction === 'before') {
    return { files: [...newFiles, ...existing], addedCount: newFiles.length };
  }
  return { files: [...existing, ...newFiles], addedCount: newFiles.length };
}

/**
 * Infers which edges of an initial page may continue past the page limit.
 *
 * An uncentered page starts at the first member, so only its tail can continue.
 * A centered page can continue only on a side that filled its requested slots;
 * comparing the total count alone would miss continuation when the active file
 * sits near one end of the group.
 */
export function getInitialGroupPageHasMore(
  files: readonly FileDTO[],
  requestedActiveFileId: ID | undefined,
  limit: number,
): InitialGroupPageHasMore {
  const pageSize = normalizeGroupPageSize(limit);
  if (files.length === 0) {
    return { before: false, after: false };
  }

  const activeIndex =
    requestedActiveFileId === undefined
      ? -1
      : files.findIndex((file) => file.id === requestedActiveFileId);
  if (activeIndex < 0) {
    return { before: false, after: files.length >= pageSize };
  }

  const counts = getCenteredGroupPageCounts(pageSize);
  const receivedBefore = activeIndex;
  const receivedAfter = files.length - 1 - activeIndex;
  return {
    before: counts.before > 0 && receivedBefore >= counts.before,
    after: counts.after > 0 && receivedAfter >= counts.after,
  };
}

export function getInitialGroupScrollTarget(
  files: readonly FileDTO[],
  activeFileId: ID | undefined,
): GroupListScrollTarget {
  if (activeFileId !== undefined) {
    const index = files.findIndex((file) => file.id === activeFileId);
    if (index >= 0) {
      return { kind: 'item', index };
    }
  }
  return { kind: 'offset', offset: 0 };
}

export function getGroupNeighborLoadRequests(
  visibleStartIndex: number,
  visibleStopIndex: number,
  itemCount: number,
  threshold = GROUPS_PANEL_PAGING_THRESHOLD,
): GroupNeighborLoadRequests {
  if (itemCount <= 0) {
    return { before: false, after: false };
  }
  return {
    before: visibleStartIndex <= threshold,
    after: visibleStopIndex >= itemCount - 1 - threshold,
  };
}

/**
 * Computes the scroll offset that centers the target row while staying within
 * the list bounds, so the first render already starts at the active member.
 */
export function getCenteredGroupScrollOffset(
  index: number,
  itemCount: number,
  itemSize: number,
  viewportSize: number,
): number {
  if (itemCount <= 0 || itemSize <= 0 || viewportSize <= 0) {
    return 0;
  }
  const safeIndex = Math.min(Math.max(0, index), itemCount - 1);
  const desiredOffset = safeIndex * itemSize + itemSize / 2 - viewportSize / 2;
  const maxOffset = Math.max(0, itemCount * itemSize - viewportSize);
  return Math.max(0, Math.min(maxOffset, Math.round(desiredOffset)));
}

export function computePrependScrollOffset(
  previousOffset: number,
  addedBeforeCount: number,
  itemSize: number,
): number {
  return Math.max(0, previousOffset + addedBeforeCount * itemSize);
}
