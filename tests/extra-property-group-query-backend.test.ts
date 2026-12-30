import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import Backend from '../src/backend/backend';
import { ExtraPropertyDTO, ExtraPropertyType } from '../src/api/extraProperty';
import { FileDTO } from '../src/api/file';
import { LocationDTO } from '../src/api/location';
import { ClientExtraPropertySearchCriteria } from '../src/frontend/entities/SearchCriteria';

function createLocation(): LocationDTO {
  return {
    id: 'location-1',
    path: 'C:/images',
    dateAdded: new Date(1),
    subLocations: [],
    tags: [],
    index: 0,
    isWatchingFiles: false,
  };
}

function createFile(id: string, rank: number | undefined): FileDTO {
  const now = new Date(1);
  return {
    id,
    ino: `ino-${id}`,
    locationId: 'location-1',
    relativePath: `${id}.jpg`,
    absolutePath: `C:/images/${id}.jpg`,
    tags: [],
    tagSorting: 'insertion',
    extraProperties: rank === undefined ? {} : { 'group-1': rank },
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

describe('Extra Property group backend pagination', () => {
  let tempDir: string;
  let backend: Backend;

  beforeEach(async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allusion-group-query-'));
    backend = new Backend();
    await backend.init(path.join(tempDir, 'test.db'), undefined, jest.fn(), async () => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should return rank-zero and equal-rank files deterministically across pages', async () => {
    await backend.createLocation(createLocation());
    const group: ExtraPropertyDTO = {
      id: 'group-1',
      type: ExtraPropertyType.number,
      name: 'Comic references',
      dateAdded: new Date(1),
      isGroup: true,
    };
    await backend.createExtraProperty(group);

    await backend.createFilesFromPath('C:/images', [
      createFile('file-a', 0),
      createFile('file-b', 0),
      createFile('file-c', 1.5),
      createFile('file-d', undefined),
    ]);
    await backend.saveFiles([
      createFile('file-a', 0),
      createFile('file-b', 0),
      createFile('file-c', 1.5),
      createFile('file-d', undefined),
    ]);

    const presence = new ClientExtraPropertySearchCriteria(
      undefined,
      'extraProperties',
      ['group-1', 0],
      'existsInFile',
    ).toCondition();
    const membership = {
      conjunction: 'and' as const,
      children: [
        {
          key: presence.key,
          valueType: presence.valueType,
          operator: presence.operator,
          value: presence.value,
        },
      ],
    };

    const firstPage = await backend.searchFiles(
      membership,
      'extraProperties',
      0,
      false,
      2,
      'after',
      undefined,
      'group-1',
    );

    expect(firstPage.map((file) => file.id)).toEqual(['file-a', 'file-b']);

    const last = firstPage.at(-1);
    if (last === undefined) {
      throw new Error('Expected a last file in the first group page');
    }
    const secondPage = await backend.searchFiles(
      membership,
      'extraProperties',
      0,
      false,
      2,
      'after',
      { id: last.id, orderValue: last.extraProperties['group-1'] },
      'group-1',
    );

    expect(secondPage.map((file) => file.id)).toEqual(['file-c']);
    console.log('GROUP_QUERY_BACKEND_VERIFY=PASS');
  });
});
