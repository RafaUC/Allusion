import Backend from '../src/backend/backend';
import { ExtraPropertyDTO, ExtraPropertyType } from '../src/api/extraProperty';
import { FileDTO } from '../src/api/file';
import { LocationDTO } from '../src/api/location';
import { TagDTO } from '../src/api/tag';

function createFile(
  id: string,
  tags: string[],
  extraProperties: Record<string, number | string>,
): FileDTO {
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
      createFile('file-1', ['tag-1'], {
        'group-1': 1,
        'other-1': 1 + Number.EPSILON,
        'text-1': '001.50',
      }),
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
      extraProperties: { 'group-1': 0.5, 'other-1': 1 + Number.EPSILON, 'text-1': '001.50' },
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
    const group2Ranks = new Map(
      group2Files.map((file) => [file.id, file.extraProperties['group-2']]),
    );
    expect(group2Ranks.get('file-a')).toBe(0.5);
    expect(group2Ranks.get('file-b')).toBe(1);
    expect(group2Ranks.get('file-c')).toBe(1.5);

    jest.restoreAllMocks();
  });

  it('should prioritize multiple dropped files at integer and fractional destination ranks', async () => {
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
    await backend.createExtraProperty(createExtraProperty('integers', ExtraPropertyType.number));
    await backend.createExtraProperty(createExtraProperty('decimals', ExtraPropertyType.number));
    const files = [
      createFile('a', [], { integers: 1, decimals: 0.1 }),
      createFile('b', [], { integers: 2, decimals: 12.3 }),
      createFile('c', [], { integers: 3, decimals: 49.9 }),
      createFile('x', [], {}),
      createFile('y', [], {}),
    ];
    await backend.createFilesFromPath(location.path, files);
    await backend.saveFiles(files);

    for (const [groupId, rank] of [
      ['integers', 2],
      ['decimals', 12.3],
    ] as const) {
      await backend.updateGroupFileRanks(
        groupId,
        [
          { fileId: 'y', rank },
          { fileId: 'x', rank },
        ],
        { collisionMode: 'insert' },
      );
      const updated = await backend.fetchFilesByID(files.map((file) => file.id));
      const ranks = new Map(
        updated.map((file) => [file.id, file.extraProperties[groupId] as number]),
      );
      if (groupId === 'integers') {
        expect(['a', 'y', 'x', 'b', 'c'].map((id) => ranks.get(id))).toEqual([1, 2, 3, 4, 5]);
      } else {
        expect([ranks.get('a'), ranks.get('b'), ranks.get('c')]).toEqual([0.1, 12.3, 49.9]);
        expect(ranks.get('y')).toBe(4.2);
        expect(ranks.get('x')).toBe(8.2);
      }
    }

    jest.restoreAllMocks();
  });

  it('should infer the domain before updates and rebalance decimal collisions locally', async () => {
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
    for (const id of ['pre-update', 'direct', 'dense', 'limit']) {
      await backend.createExtraProperty(createExtraProperty(id, ExtraPropertyType.number));
    }
    const files = [
      createFile('a', [], { 'pre-update': 0.5, direct: 0.5, dense: 1, limit: -Number.MAX_VALUE }),
      createFile('b', [], { 'pre-update': 2, direct: 2.5, dense: 1 + Number.EPSILON, limit: 0.5 }),
      createFile('c', [], { 'pre-update': 3, direct: 6.5, dense: 2.5 }),
      createFile('x', [], {}),
    ];
    await backend.createFilesFromPath(location.path, files);
    await backend.saveFiles(files);

    await backend.updateGroupFileRanks('pre-update', [{ fileId: 'a', rank: 2 }], {
      collisionMode: 'insert',
    });
    let updated = await backend.fetchFilesByID(files.map((file) => file.id));
    let ranks = new Map(updated.map((file) => [file.id, file.extraProperties['pre-update']]));
    expect(ranks.get('a')).toBe(1.5);
    expect(ranks.get('b')).toBe(2);
    expect(ranks.get('c')).toBe(3);
    await backend.updateGroupFileRanks('pre-update', [{ fileId: 'a', rank: 0 }]);
    updated = await backend.fetchFilesByID(files.map((file) => file.id));
    ranks = new Map(updated.map((file) => [file.id, file.extraProperties['pre-update']]));
    expect([ranks.get('a'), ranks.get('b'), ranks.get('c')]).toEqual([0, 2, 3]);

    await backend.updateGroupFileRanks('direct', [{ fileId: 'x', rank: 2.5 }]);
    updated = await backend.fetchFilesByID(files.map((file) => file.id));
    ranks = new Map(updated.map((file) => [file.id, file.extraProperties.direct]));
    expect(ranks.get('a')).toBe(0.5);
    expect(ranks.get('x')).toBe(2.5);
    expect(ranks.get('b')).toBe(4.5);
    expect(ranks.get('c')).toBe(6.5);
    await backend.updateGroupFileRanks('direct', [{ fileId: 'c', rank: 0.5 }], {
      collisionMode: 'insert',
    });
    updated = await backend.fetchFilesByID(files.map((file) => file.id));
    ranks = new Map(updated.map((file) => [file.id, file.extraProperties.direct]));
    expect([ranks.get('c'), ranks.get('a'), ranks.get('x'), ranks.get('b')]).toEqual([
      0, 0.5, 2.5, 4.5,
    ]);

    await backend.updateGroupFileRanks('dense', [{ fileId: 'x', rank: 1 + Number.EPSILON }], {
      collisionMode: 'insert',
    });
    updated = await backend.fetchFilesByID(files.map((file) => file.id));
    ranks = new Map(updated.map((file) => [file.id, file.extraProperties.dense]));
    expect(ranks.get('a') as number).toBeLessThan(ranks.get('x') as number);
    expect(ranks.get('x') as number).toBeLessThan(ranks.get('b') as number);
    expect(ranks.get('b')).toBe(1 + Number.EPSILON);
    expect(ranks.get('c')).toBe(2.5);

    await expect(
      backend.updateGroupFileRanks('limit', [{ fileId: 'x', rank: -Number.MAX_VALUE }], {
        collisionMode: 'insert',
      }),
    ).rejects.toThrow('Cannot resolve decimal group rank collision within finite numeric range');
    updated = await backend.fetchFilesByID(files.map((file) => file.id));
    ranks = new Map(updated.map((file) => [file.id, file.extraProperties.limit]));
    expect(ranks.get('a')).toBe(-Number.MAX_VALUE);
    expect(ranks.get('b')).toBe(0.5);
    expect(ranks.get('x')).toBeUndefined();

    jest.restoreAllMocks();
  });

  it('should generate decimal collision ranks without floating-point noise', async () => {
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
    await backend.createExtraProperty(createExtraProperty('percent', ExtraPropertyType.number));
    const files = [
      createFile('a', [], { percent: 17.95 }),
      createFile('b', [], { percent: 18 }),
      createFile('x', [], {}),
      createFile('y', [], {}),
    ];
    await backend.createFilesFromPath(location.path, files);
    await backend.saveFiles(files);

    await backend.updateGroupFileRanks(
      'percent',
      [
        { fileId: 'y', rank: 18 },
        { fileId: 'x', rank: 18 },
      ],
      { collisionMode: 'insert' },
    );
    const updated = await backend.fetchFilesByID(files.map((file) => file.id));
    const ranks = updated
      .map((file) => file.extraProperties.percent as number)
      .sort((left, right) => left - right);
    expect(ranks).toEqual([17.95, 17.97, 17.98, 18]);
    expect(ranks.every((rank) => Number(rank.toFixed(2)) === rank)).toBe(true);

    jest.restoreAllMocks();
  });
});
