import type { FileDTO } from '../src/api/file';
import {
  computePrependScrollOffset,
  formatGroupFileRank,
  getCenteredGroupScrollOffset,
  getDroppedFilePaths,
  getGroupDropPosition,
  getGroupFileRank,
  getExternalGroupRankUpdates,
  getGroupNeighborLoadRequests,
  getGroupsPanelLayout,
  getGroupsPanelOrientation,
  getGroupRowSelectionState,
  getInitialGroupPageHasMore,
  getInitialGroupScrollTarget,
  getSelectedGroupFileIds,
  isGroupDropInsideList,
  matchesGroupDragPointer,
  mergeGroupFiles,
  moveGroupFileOptimistically,
  parseGallerySyncPreference,
  resolveActiveGroupForFile,
  setGroupFileRankOptimistically,
} from '../src/frontend/containers/Panels/GroupsPanel/groupPanelModel';
import {
  getCenteredGroupPageCounts,
  normalizeGroupPageSize,
} from '../src/frontend/stores/ExtraPropertyStore';

function createFile(id: string, extraProperties: Record<string, number> = {}): FileDTO {
  const now = new Date(1);
  return {
    id,
    ino: `ino-${id}`,
    locationId: 'location-1',
    relativePath: `${id}.jpg`,
    absolutePath: `C:/images/${id}.jpg`,
    tags: [],
    tagSorting: 'insertion',
    extraProperties,
    dateAdded: now,
    dateModified: now,
    dateModifiedOS: now,
    dateLastIndexed: now,
    name: `${id}.jpg`,
    extension: 'jpg',
    size: 10,
    width: 100,
    height: 100,
    dateCreated: now,
  };
}

describe('Groups panel paging model', () => {
  it('splits centered page slots around the active file within the page limit', () => {
    expect(normalizeGroupPageSize(0)).toBe(1);
    expect(normalizeGroupPageSize(-5)).toBe(1);
    expect(normalizeGroupPageSize(2.9)).toBe(2);
    expect(normalizeGroupPageSize(Number.NaN)).toBe(1);
    expect(getCenteredGroupPageCounts(1)).toEqual({ before: 0, after: 0 });
    expect(getCenteredGroupPageCounts(2)).toEqual({ before: 0, after: 1 });
    expect(getCenteredGroupPageCounts(3)).toEqual({ before: 1, after: 1 });
    expect(getCenteredGroupPageCounts(5)).toEqual({ before: 2, after: 2 });
    expect(getCenteredGroupPageCounts(4)).toEqual({ before: 1, after: 2 });
    expect(getCenteredGroupPageCounts(250)).toEqual({ before: 124, after: 125 });
  });

  it('chooses the virtualization axis from the larger panel dimension', () => {
    expect(getGroupsPanelOrientation(600, 400)).toBe('horizontal');
    expect(getGroupsPanelOrientation(400, 600)).toBe('vertical');
    expect(getGroupsPanelOrientation(400, 400)).toBe('vertical');
    expect(getGroupsPanelOrientation(0, 0)).toBe('vertical');
  });

  it('scales square thumbnails and rows to fill the cross-axis panel dimension', () => {
    expect(getGroupsPanelLayout(600, 400)).toEqual({
      orientation: 'horizontal',
      thumbnailSize: 350,
      itemSize: 358,
    });
    expect(getGroupsPanelLayout(400, 600)).toEqual({
      orientation: 'vertical',
      thumbnailSize: 392,
      itemSize: 430,
    });
    expect(getGroupsPanelLayout(0, 0)).toEqual({
      orientation: 'vertical',
      thumbnailSize: 40,
      itemSize: 78,
    });
    expect(getGroupsPanelLayout(600, 800).thumbnailSize).toBeGreaterThan(
      getGroupsPanelLayout(400, 600).thumbnailSize,
    );
    expect(getGroupsPanelLayout(1000, 800).thumbnailSize).toBeGreaterThan(
      getGroupsPanelLayout(1000, 500).thumbnailSize,
    );
    expect(getGroupsPanelLayout(2000, 600)).toEqual({
      orientation: 'horizontal',
      thumbnailSize: 550,
      itemSize: 558,
    });
    expect(getGroupsPanelLayout(200, 100)).toEqual({
      orientation: 'horizontal',
      thumbnailSize: 50,
      itemSize: 58,
    });
  });

  it('parses the persisted Gallery sync preference with an enabled default', () => {
    expect(parseGallerySyncPreference(null)).toBe(true);
    expect(parseGallerySyncPreference('true')).toBe(true);
    expect(parseGallerySyncPreference('false')).toBe(false);
    expect(parseGallerySyncPreference('not-json')).toBe(true);
    expect(parseGallerySyncPreference('"false"')).toBe(true);
    expect(parseGallerySyncPreference('null')).toBe(true);
  });

  it('formats numeric group ranks including zero and missing values', () => {
    const file = createFile('file-a', { 'group-1': 0 });
    expect(getGroupFileRank(file, 'group-1')).toBe(0);
    expect(getGroupFileRank(file, 'group-2')).toBeUndefined();
    expect(formatGroupFileRank(0)).toBe('0');
    expect(formatGroupFileRank(-1.5)).toBe('-1.5');
    expect(formatGroupFileRank(undefined)).toBe('-');
    expect(
      getGroupFileRank(createFile('file-b', { 'group-1': Number.NaN }), 'group-1'),
    ).toBeUndefined();
    expect(
      getGroupFileRank(createFile('file-c', { 'group-1': Number.POSITIVE_INFINITY }), 'group-1'),
    ).toBeUndefined();
  });

  it('merges paged files in order and removes duplicates across page boundaries', () => {
    const a = createFile('a');
    const b = createFile('b');
    const c = createFile('c');
    const d = createFile('d');
    const x = createFile('x');
    const y = createFile('y');

    const appended = mergeGroupFiles([a, b], [b, c, c, d], 'after');
    expect(appended.files.map((file) => file.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(appended.addedCount).toBe(2);

    const prepended = mergeGroupFiles([a, b], [x, y, b], 'before');
    expect(prepended.files.map((file) => file.id)).toEqual(['x', 'y', 'a', 'b']);
    expect(prepended.addedCount).toBe(2);

    const replaced = mergeGroupFiles([a, b], [c, c, d], 'replace');
    expect(replaced.files.map((file) => file.id)).toEqual(['c', 'd']);
    expect(replaced.addedCount).toBe(2);
  });

  it('infers continuation edges for centered and uncentered initial pages', () => {
    const files = ['a', 'b', 'c', 'd', 'e'].map((id) => createFile(id));

    expect(getInitialGroupPageHasMore([], 'c', 5)).toEqual({ before: false, after: false });
    expect(getInitialGroupPageHasMore(files, undefined, 5)).toEqual({
      before: false,
      after: true,
    });
    expect(getInitialGroupPageHasMore(files, 'outside', 5)).toEqual({
      before: false,
      after: true,
    });
    expect(getInitialGroupPageHasMore(files.slice(0, 3), undefined, 5)).toEqual({
      before: false,
      after: false,
    });
    expect(getInitialGroupPageHasMore(files, 'c', 5)).toEqual({ before: true, after: true });

    const atStart = [createFile('a'), createFile('b'), createFile('c')];
    expect(getInitialGroupPageHasMore(atStart, 'a', 5)).toEqual({ before: false, after: true });

    const atEnd = [createFile('a'), createFile('b'), createFile('c')];
    expect(getInitialGroupPageHasMore(atEnd, 'c', 5)).toEqual({ before: true, after: false });

    const activeFirstWithLimitTwo = [createFile('a'), createFile('b')];
    expect(getInitialGroupPageHasMore(activeFirstWithLimitTwo, 'a', 2)).toEqual({
      before: false,
      after: true,
    });
    const activeLastWithLimitTwo = [createFile('a'), createFile('b')];
    expect(getInitialGroupPageHasMore(activeLastWithLimitTwo, 'b', 2)).toEqual({
      before: false,
      after: false,
    });
    expect(getInitialGroupPageHasMore([createFile('a')], 'a', 1)).toEqual({
      before: false,
      after: false,
    });
  });

  it('returns the active member index or the first item as the initial scroll target', () => {
    const files = ['a', 'b', 'c'].map((id) => createFile(id));
    expect(getInitialGroupScrollTarget(files, 'b')).toEqual({ kind: 'item', index: 1 });
    expect(getInitialGroupScrollTarget(files, 'missing')).toEqual({ kind: 'offset', offset: 0 });
    expect(getInitialGroupScrollTarget(files, undefined)).toEqual({ kind: 'offset', offset: 0 });
  });

  it('requests neighbor pages only near loaded edges', () => {
    expect(getGroupNeighborLoadRequests(0, 5, 0)).toEqual({ before: false, after: false });
    expect(getGroupNeighborLoadRequests(4, 10, 20)).toEqual({ before: true, after: false });
    expect(getGroupNeighborLoadRequests(5, 10, 20)).toEqual({ before: false, after: false });
    expect(getGroupNeighborLoadRequests(10, 15, 20)).toEqual({ before: false, after: true });
    expect(getGroupNeighborLoadRequests(0, 2, 3)).toEqual({ before: true, after: true });
    expect(getGroupNeighborLoadRequests(3, 10, 20, 0)).toEqual({ before: false, after: false });
    expect(getGroupNeighborLoadRequests(0, 19, 20, 0)).toEqual({ before: true, after: true });
  });

  it('centers the initial render near the target row without scrolling past edges', () => {
    expect(getCenteredGroupScrollOffset(0, 10, 52, 400)).toBe(0);
    expect(getCenteredGroupScrollOffset(2, 10, 52, 400)).toBe(0);
    expect(getCenteredGroupScrollOffset(9, 10, 52, 400)).toBe(120);
    expect(getCenteredGroupScrollOffset(124, 250, 52, 400)).toBe(6274);
    expect(getCenteredGroupScrollOffset(2, 4, 128, 480)).toBe(32);
    expect(getCenteredGroupScrollOffset(5, 10, 128, 500)).toBe(454);
    expect(getCenteredGroupScrollOffset(1, 0, 52, 400)).toBe(0);
    expect(getCenteredGroupScrollOffset(1, 10, 0, 400)).toBe(0);
    expect(getCenteredGroupScrollOffset(1, 10, 52, 0)).toBe(0);
  });

  it('compensates scroll position when prepending pages', () => {
    expect(computePrependScrollOffset(100, 2, 52)).toBe(204);
    expect(computePrependScrollOffset(0, 1, 128)).toBe(128);
    expect(computePrependScrollOffset(0, 0, 52)).toBe(0);
    expect(computePrependScrollOffset(-100, 1, 52)).toBe(0);
  });

  it('resolves the active file group with no active group and with a mismatched group', () => {
    expect(resolveActiveGroupForFile(['group-a', 'group-b'], undefined)).toEqual({
      firstGroupId: 'group-a',
      hasActiveGroup: false,
    });
    expect(resolveActiveGroupForFile(['group-a', 'group-b'], 'group-b')).toEqual({
      firstGroupId: 'group-a',
      hasActiveGroup: true,
    });
    expect(resolveActiveGroupForFile([], 'group-a')).toEqual({
      firstGroupId: undefined,
      hasActiveGroup: false,
    });
  });

  it('uses the destination rank for Gallery drops and preserves dropped-file order', () => {
    const files = [
      createFile('a', { 'group-a': 0.5 }),
      createFile('b', { 'group-a': 3.2 }),
      createFile('c', { 'group-a': 8.7 }),
    ];

    expect(getExternalGroupRankUpdates(files, 'group-a', ['y', 'x', 'y'], 'b', 'before')).toEqual([
      { fileId: 'y', rank: 3.2 },
      { fileId: 'x', rank: 3.2 },
    ]);
    expect(getExternalGroupRankUpdates(files, 'group-a', ['x'], 'b', 'after')).toEqual([
      { fileId: 'x', rank: 8.7 },
    ]);
    expect(getExternalGroupRankUpdates(files, 'group-a', ['x', 'y'], 'c', 'after')).toEqual([
      { fileId: 'x', rank: 9.7 },
      { fileId: 'y', rank: 9.7 },
    ]);
    expect(getExternalGroupRankUpdates(files, 'group-a', ['x'], undefined, 'after')).toEqual([
      { fileId: 'x', rank: 9.7 },
    ]);
    expect(getExternalGroupRankUpdates([], 'group-a', ['x', 'y'], undefined, 'after')).toEqual([
      { fileId: 'x', rank: 1 },
      { fileId: 'y', rank: 1 },
    ]);
  });

  it('excludes existing dragged members when finding the Gallery drop destination', () => {
    const files = [
      createFile('a', { 'group-a': 10 }),
      createFile('b', { 'group-a': 20 }),
      createFile('c', { 'group-a': 30 }),
      createFile('d', { 'group-a': 40 }),
    ];

    expect(getExternalGroupRankUpdates(files, 'group-a', ['b', 'c'], 'b', 'before')).toEqual([
      { fileId: 'b', rank: 40 },
      { fileId: 'c', rank: 40 },
    ]);
    expect(getExternalGroupRankUpdates(files, 'group-a', ['a', 'd'], 'c', 'after')).toEqual([
      { fileId: 'a', rank: 31 },
      { fileId: 'd', rank: 31 },
    ]);
    expect(
      getExternalGroupRankUpdates(files, 'group-a', ['d', 'c', 'b', 'a'], 'b', 'after'),
    ).toEqual([
      { fileId: 'd', rank: 41 },
      { fileId: 'c', rank: 41 },
      { fileId: 'b', rank: 41 },
      { fileId: 'a', rank: 41 },
    ]);
    expect(getExternalGroupRankUpdates(files, 'group-a', ['x'], 'missing', 'before')).toEqual([]);
    expect(getExternalGroupRankUpdates(files, 'group-a', [], 'a', 'before')).toEqual([]);
    expect(
      getExternalGroupRankUpdates(
        [createFile('a', { 'group-a': 1e20 })],
        'group-a',
        ['x'],
        'a',
        'after',
      ),
    ).toEqual([]);
  });

  it('derives active and selected row state from stable file IDs', () => {
    const selectedIds = getSelectedGroupFileIds([{ id: 'a' }, { id: 'b' }]);
    expect(selectedIds).toEqual(new Set(['a', 'b']));
    expect(getGroupRowSelectionState('a', 'a', selectedIds)).toEqual({
      isActive: true,
      isSelected: true,
    });
    expect(getGroupRowSelectionState('c', 'a', selectedIds)).toEqual({
      isActive: false,
      isSelected: false,
    });
    expect(getGroupRowSelectionState('b', undefined, selectedIds)).toEqual({
      isActive: false,
      isSelected: true,
    });
  });

  it('resolves dropped file paths through the provided path reader and filters empty results', () => {
    const files = [{ name: 'a.jpg' }, { name: 'browser-image' }, { name: 'b.jpg' }] as File[];
    const getPath = jest.fn((file: File) => {
      if (file.name === 'a.jpg') {
        return 'C:\\images\\a.jpg';
      }
      return file.name === 'b.jpg' ? 'C:\\images\\b.jpg' : '';
    });

    expect(getDroppedFilePaths(files, getPath)).toEqual(['C:\\images\\a.jpg', 'C:\\images\\b.jpg']);
    expect(getPath).toHaveBeenCalledTimes(3);
    expect(getDroppedFilePaths(null, getPath)).toEqual([]);
  });

  it('accepts external drops only over the group list in its owning document', () => {
    const inside = {} as Element;
    const outside = {} as Element;
    const elementFromPoint = jest.fn<Element | null, [number, number]>();
    const contains = jest.fn((element: Element | null) => element === inside);
    const list = { ownerDocument: { elementFromPoint }, contains } as unknown as HTMLElement;
    const pointer = { clientX: 30, clientY: 40 };

    elementFromPoint.mockReturnValue(inside);
    expect(isGroupDropInsideList(list, pointer)).toBe(true);
    expect(elementFromPoint).toHaveBeenCalledWith(30, 40);
    elementFromPoint.mockReturnValue(outside);
    expect(isGroupDropInsideList(list, pointer)).toBe(false);
    elementFromPoint.mockReturnValue(null);
    expect(isGroupDropInsideList(list, pointer)).toBe(false);
    expect(isGroupDropInsideList(null, pointer)).toBe(false);
  });

  it('maps pointer positions to before/after drop positions by orientation', () => {
    const rect = { left: 10, top: 20, width: 100, height: 40 };
    expect(getGroupDropPosition('vertical', { clientX: 0, clientY: 30 }, rect)).toBe('before');
    expect(getGroupDropPosition('vertical', { clientX: 0, clientY: 45 }, rect)).toBe('after');
    expect(getGroupDropPosition('horizontal', { clientX: 50, clientY: 0 }, rect)).toBe('before');
    expect(getGroupDropPosition('horizontal', { clientX: 70, clientY: 0 }, rect)).toBe('after');
  });

  it('accepts changing mouse pointer ids during a drag but keeps touch ids isolated', () => {
    const mouseDrag = { pointerId: 1, pointerType: 'mouse' };
    expect(matchesGroupDragPointer(mouseDrag, { pointerId: 2, pointerType: 'mouse' })).toBe(true);
    expect(matchesGroupDragPointer(mouseDrag, { pointerId: 2, pointerType: 'pen' })).toBe(true);
    expect(matchesGroupDragPointer(mouseDrag, { pointerId: 1, pointerType: 'touch' })).toBe(false);

    const touchDrag = { pointerId: 5, pointerType: 'touch' };
    expect(matchesGroupDragPointer(touchDrag, { pointerId: 5, pointerType: 'touch' })).toBe(true);
    expect(matchesGroupDragPointer(touchDrag, { pointerId: 6, pointerType: 'touch' })).toBe(false);
  });

  it('moves a dropped row optimistically with splice and the destination member rank', () => {
    const files = [
      createFile('a', { 'group-1': 10 }),
      createFile('b', { 'group-1': 20 }),
      createFile('c', { 'group-1': 30 }),
    ];
    const movedAfter = moveGroupFileOptimistically(files, 'group-1', 'a', 'c', 'after');
    expect(movedAfter?.rank).toBe(31);
    expect(movedAfter?.files.map((file) => [file.id, file.extraProperties['group-1']])).toEqual([
      ['b', 20],
      ['c', 30],
      ['a', 31],
    ]);

    const movedBefore = moveGroupFileOptimistically(files, 'group-1', 'c', 'a', 'before');
    expect(movedBefore?.rank).toBe(10);
    expect(movedBefore?.files.map((file) => [file.id, file.extraProperties['group-1']])).toEqual([
      ['c', 10],
      ['a', 10],
      ['b', 20],
    ]);

    const movedMiddle = moveGroupFileOptimistically(files, 'group-1', 'a', 'b', 'after');
    expect(movedMiddle?.rank).toBe(30);
    expect(movedMiddle?.files.map((file) => [file.id, file.extraProperties['group-1']])).toEqual([
      ['b', 20],
      ['a', 30],
      ['c', 30],
    ]);

    expect(moveGroupFileOptimistically(files, 'group-1', 'a', 'a', 'before')).toBeUndefined();
    expect(moveGroupFileOptimistically(files, 'group-1', 'a', 'missing', 'after')).toBeUndefined();
  });

  it('applies a direct rank optimistically by splicing into value order without sorting', () => {
    const files = [
      createFile('a', { 'group-1': 1 }),
      createFile('b', { 'group-1': 2 }),
      createFile('c', { 'group-1': 3 }),
    ];
    expect(setGroupFileRankOptimistically(files, 'group-1', 'a', 2.5)?.files).toEqual([
      files[1],
      { ...files[0], extraProperties: { 'group-1': 2.5 } },
      files[2],
    ]);
    expect(setGroupFileRankOptimistically(files, 'group-1', 'a', 5)?.files).toEqual([
      files[1],
      files[2],
      { ...files[0], extraProperties: { 'group-1': 5 } },
    ]);
    expect(setGroupFileRankOptimistically(files, 'group-1', 'c', 0)?.files).toEqual([
      { ...files[2], extraProperties: { 'group-1': 0 } },
      files[0],
      files[1],
    ]);
    expect(setGroupFileRankOptimistically(files, 'group-1', 'missing', 2)).toBeUndefined();
  });
});
