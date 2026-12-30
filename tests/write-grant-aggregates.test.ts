import Database from 'better-sqlite3';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import { OrderDirection } from '../src/api/data-storage-search';
import { ExtraPropertyType } from '../src/api/extraProperty';
import { FileDTO } from '../src/api/file';
import { LocationDTO } from '../src/api/location';
import { TagDTO } from '../src/api/tag';
import Backend from '../src/backend/backend';
import { appOwner } from '../src/backend/writeProtocol';

const APP_OWNER = appOwner('aggregate-a');
const SECOND_OWNER = appOwner('aggregate-b');
const GRANT_TTL_MS = 30_000;

function createTag(id: string): TagDTO {
  return {
    id,
    name: id,
    dateAdded: new Date(0),
    color: '',
    subTags: [],
    impliedTags: [],
    isHidden: false,
    isVisibleInherited: false,
    isHeader: false,
    aliases: [],
    description: '',
    fileCount: 0,
    isFileCountDirty: false,
  };
}

function createLocation(id: string): LocationDTO {
  return {
    id,
    path: `/images/${id}`,
    dateAdded: new Date(0),
    subLocations: [],
    tags: [],
    index: 0,
    isWatchingFiles: false,
  };
}

function createFile(id: string, locationId: string, tags: string[]): FileDTO {
  return {
    id,
    ino: `ino-${id}`,
    locationId,
    relativePath: `${id}.jpg`,
    absolutePath: `/images/${locationId}/${id}.jpg`,
    tags,
    tagSorting: 'insertion',
    extraProperties: {},
    dateAdded: new Date(0),
    dateModified: new Date(0),
    dateModifiedOS: new Date(0),
    dateLastIndexed: new Date(0),
    name: `${id}.jpg`,
    extension: 'jpg',
    size: 0,
    width: 0,
    height: 0,
    dateCreated: new Date(0),
  };
}

describe('backend cross-connection aggregates', () => {
  let tempDir: string;
  let externalDb: Database.Database;

  beforeEach(() => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allusion-write-grant-aggregates-'));
  });

  afterEach(() => {
    externalDb.close();
    jest.restoreAllMocks();
    // Both backend connections stay open until the process exits, so on Windows
    // removing the temp directory is best-effort.
    try {
      fs.removeSync(tempDir);
    } catch {
      // Leave the temporary directory behind.
    }
  });

  function setGrant(owner: string): void {
    externalDb
      .prepare(
        'UPDATE write_grant SET owner = ?, owner_kind = ?, heartbeat_at = ?, ttl_ms = ? WHERE id = 1',
      )
      .run(owner, 'app', Date.now(), GRANT_TTL_MS);
  }

  it('should rebuild file aggregates after another connection commits a tag change', async () => {
    const dbPath = path.join(tempDir, 'library.db');
    const backendA = new Backend();
    await backendA.init(
      dbPath,
      undefined,
      () => {},
      async () => {},
      'default',
      {
        actor: 'app',
        owner: APP_OWNER,
      },
    );
    const backendB = new Backend();
    await backendB.init(
      dbPath,
      undefined,
      () => {},
      async () => {},
      'default',
      {
        actor: 'app',
        owner: SECOND_OWNER,
      },
    );
    externalDb = new Database(dbPath, { timeout: 50_000 });
    setGrant(APP_OWNER);

    await backendA.upsertTag(createTag('tag-1'));
    await backendA.upsertTag(createTag('tag-2'));
    await backendA.upsertLocation(createLocation('loc-1'));
    await backendA.saveFiles([createFile('file-1', 'loc-1', ['tag-1'])]);

    const firstRead = await backendB.fetchFilesByID(['file-1']);
    expect(firstRead).toHaveLength(1);
    expect(firstRead[0].tags).toEqual(['tag-1', 'loc-1']);

    const cachedRead = await backendB.fetchFiles('dateAdded', OrderDirection.Asc, false);
    expect(cachedRead).toHaveLength(1);
    expect(cachedRead[0].tags).toEqual(['tag-1', 'loc-1']);

    externalDb
      .prepare('UPDATE file_tags SET tag_id = ? WHERE file_id = ? AND tag_id = ?')
      .run('tag-2', 'file-1', 'tag-1');

    const refreshed = await backendB.fetchFilesByID(['file-1']);
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0].tags).toEqual(['tag-2', 'loc-1']);

    const allFiles = await backendB.fetchFiles('dateAdded', OrderDirection.Asc, false);
    expect(allFiles).toHaveLength(1);
    expect(allFiles[0].tags).toEqual(['tag-2', 'loc-1']);
  });

  it('should enrich every file when the page exceeds the SQLite variable limit', async () => {
    const dbPath = path.join(tempDir, 'library.db');
    const backend = new Backend();
    await backend.init(
      dbPath,
      undefined,
      () => {},
      async () => {},
      'default',
      {
        actor: 'app',
        owner: APP_OWNER,
      },
    );
    externalDb = new Database(dbPath, { timeout: 50_000 });
    setGrant(APP_OWNER);

    await backend.upsertTag(createTag('tag-1'));
    await backend.upsertLocation(createLocation('loc-1'));
    await backend.saveExtraProperty({
      id: 'ep-1',
      type: ExtraPropertyType.number,
      name: 'ep-1',
      dateAdded: new Date(0),
    });
    const files: FileDTO[] = Array.from({ length: 5 }, (_, index) => ({
      ...createFile(`file-${index}`, 'loc-1', ['tag-1']),
      extraProperties: { 'ep-1': index + 1 },
    }));
    await backend.saveFiles(files);

    // Simulate a user-configured page size above SQLITE_MAX_VARIABLE_NUMBER
    // so each ID batch can hold at most two file ids.
    (backend as any).MAX_VARS = 2;

    const fetched = await backend.fetchFiles('dateAdded', OrderDirection.Asc, false);
    expect(fetched).toHaveLength(files.length);
    const byId = new Map(fetched.map((file) => [file.id, file]));
    for (let index = 0; index < files.length; index++) {
      const file = byId.get(`file-${index}`);
      expect(file?.tags).toEqual(['tag-1', 'loc-1']);
      expect(file?.extraProperties).toEqual({ 'ep-1': index + 1 });
    }
  });
});
