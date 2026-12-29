import Backend from '../src/backend/backend';
import { ExtraPropertyDTO, ExtraPropertyType } from '../src/api/extraProperty';
import { FileDTO } from '../src/api/file';
import { LocationDTO } from '../src/api/location';
import { TagDTO } from '../src/api/tag';

function createFile(id: string, tags: string[], extraProperties: Record<string, number>): FileDTO {
  const now = new Date(1);
  return {
    id,
    ino: `ino-${id}`,
    locationId: 'location-1',
    relativePath: `${id}.jpg`,
    absolutePath: `C:/images/${id}.jpg`,
    tags,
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

function createTag(id: string): TagDTO {
  return {
    id,
    name: id,
    dateAdded: new Date(1),
    color: '',
    subTags: [],
    impliedTags: [],
    isHidden: false,
    isVisibleInherited: true,
    isHeader: false,
    aliases: [],
    description: '',
    fileCount: 0,
    isFileCountDirty: true,
  };
}

function createExtraProperty(id: string, type: ExtraPropertyType): ExtraPropertyDTO {
  return { id, type, name: id, dateAdded: new Date(1) };
}

describe('group file rank writes', () => {
  it('should update only one numeric property and preserve other file data', async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'debug').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const notifyChange = jest.fn();
    const backend = new Backend();
    await backend.init(':memory:', undefined, notifyChange, async () => {});

    const location: LocationDTO = {
      id: 'location-1',
      path: 'C:/images',
      dateAdded: new Date(1),
      subLocations: [],
      tags: [],
      index: 0,
      isWatchingFiles: false,
    };
    await backend.createLocation(location);
    await backend.createTag(createTag('tag-1'));
    await backend.createTag(createTag('tag-2'));
    await backend.createExtraProperty(createExtraProperty('group-1', ExtraPropertyType.number));
    await backend.createExtraProperty(createExtraProperty('other-1', ExtraPropertyType.number));
    await backend.createExtraProperty(createExtraProperty('text-1', ExtraPropertyType.text));

    const files = [
      createFile('file-1', ['tag-1'], { 'group-1': 1, 'other-1': 42 }),
      createFile('file-2', ['tag-2'], { 'group-1': 2, 'other-1': 84 }),
    ];
    await backend.createFilesFromPath(location.path, files);
    await backend.saveFiles(files);
    notifyChange.mockClear();

    await backend.updateGroupFileRanks('group-1', [
      { fileId: 'file-1', rank: 0.5 },
      { fileId: 'file-2', rank: null },
    ]);

    const updatedFiles = await backend.fetchFilesByID(['file-1', 'file-2']);
    const updatedById = new Map(updatedFiles.map((file) => [file.id, file]));
    expect(updatedById.get('file-1')).toMatchObject({
      extraProperties: { 'group-1': 0.5, 'other-1': 42 },
    });
    expect(updatedById.get('file-1')?.tags).toContain('tag-1');
    expect(updatedById.get('file-2')).toMatchObject({
      extraProperties: { 'other-1': 84 },
    });
    expect(updatedById.get('file-2')?.tags).toContain('tag-2');
    expect(notifyChange).toHaveBeenCalledTimes(1);

    await expect(
      backend.updateGroupFileRanks('text-1', [{ fileId: 'file-1', rank: 5 }]),
    ).rejects.toThrow('Group rank updates require a numeric Extra Property');
    await expect(
      backend.updateGroupFileRanks('group-1', [{ fileId: 'file-1', rank: Number.NaN }]),
    ).rejects.toThrow('Group ranks must be finite numbers or null');
    await expect(
      backend.updateGroupFileRanks('group-1', [
        { fileId: 'file-1', rank: 1 },
        { fileId: 'file-1', rank: 2 },
      ]),
    ).rejects.toThrow('Group rank updates cannot contain duplicate file IDs');

    await backend.updateGroupFileRanks('group-1', [{ fileId: 'file-1', rank: 1 }]);

    jest.restoreAllMocks();
  });

  it('should normalize same-value updates uniquely with the updated file first and remove duplicates', async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'debug').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const backend = new Backend();
    await backend.init(':memory:', undefined, jest.fn(), async () => {});
    const location: LocationDTO = {
      id: 'location-1',
      path: 'C:/images',
      dateAdded: new Date(1),
      subLocations: [],
      tags: [],
      index: 0,
      isWatchingFiles: false,
    };
    await backend.createLocation(location);
    await backend.createExtraProperty(createExtraProperty('group-1', ExtraPropertyType.number));
    await backend.createExtraProperty(createExtraProperty('group-2', ExtraPropertyType.number));

    await backend.createFilesFromPath(location.path, [
      createFile('file-a', [], { 'group-1': 1, 'group-2': 0.5 }),
      createFile('file-b', [], { 'group-1': 2, 'group-2': 0.5 }),
      createFile('file-c', [], { 'group-1': 3, 'group-2': 1.5 }),
      createFile('file-d', [], { 'group-1': 4 }),
    ]);
    await backend.saveFiles([
      createFile('file-a', [], { 'group-1': 1, 'group-2': 0.5 }),
      createFile('file-b', [], { 'group-1': 2, 'group-2': 0.5 }),
      createFile('file-c', [], { 'group-1': 3, 'group-2': 1.5 }),
      createFile('file-d', [], { 'group-1': 4 }),
    ]);

    for (let repeat = 0; repeat < 5; repeat++) {
      await backend.updateGroupFileRanks('group-1', [{ fileId: 'file-d', rank: 2 }]);
    }
    const group1Files = await backend.fetchFilesByID(['file-a', 'file-b', 'file-c', 'file-d']);
    const group1Ranks = new Map(
      group1Files.map((file) => [file.id, file.extraProperties['group-1']]),
    );
    expect(group1Ranks.get('file-a')).toBe(1);
    expect(group1Ranks.get('file-d')).toBe(2);
    expect(group1Ranks.get('file-b')).toBe(3);
    expect(group1Ranks.get('file-c')).toBe(4);

    await backend.updateGroupFileRanks('group-2', [{ fileId: 'file-a', rank: 0.5 }]);
    const group2Files = await backend.fetchFilesByID(['file-a', 'file-b', 'file-c']);
    const group2Ranks = group2Files.map((file) => file.extraProperties['group-2'] as number);
    expect(group2Ranks.sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(new Set(group2Ranks).size).toBe(3);

    jest.restoreAllMocks();
  });
});
