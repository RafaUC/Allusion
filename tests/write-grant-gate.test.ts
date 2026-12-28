import Database from 'better-sqlite3';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import { FileDTO } from '../src/api/file';
import { LocationDTO } from '../src/api/location';
import { TagDTO } from '../src/api/tag';
import Backend from '../src/backend/backend';
import { appOwner, externalOwner } from '../src/backend/writeProtocol';

const APP_OWNER = appOwner('test');
const EXT_OWNER = externalOwner('run-1');
const GRANT_TTL_MS = 30_000;

function createTag(id: string, name: string = id): TagDTO {
  return {
    id,
    name,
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

function createFile(id: string, locationId: string, tags: string[] = []): FileDTO {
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

describe('backend write gate', () => {
  let tempDir: string;
  let dbPath: string;
  let backend: Backend;
  let externalDb: Database.Database;
  let notifyChange: jest.Mock;
  let restoreEmpty: jest.Mock;
  let onWriteRefused: jest.Mock;

  function setGrant(
    owner: string | null,
    options: { ownerKind?: string; heartbeatAt?: number } = {},
  ) {
    externalDb
      .prepare(
        'UPDATE write_grant SET owner = ?, owner_kind = ?, heartbeat_at = ?, ttl_ms = ? WHERE id = 1',
      )
      .run(
        owner,
        options.ownerKind ?? (owner === EXT_OWNER ? 'external' : 'app'),
        options.heartbeatAt ?? (owner === null ? null : Date.now()),
        GRANT_TTL_MS,
      );
  }

  function count(table: string): number {
    const row = externalDb.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
      count: number;
    };
    return row.count;
  }

  function tagExists(id: string): boolean {
    return externalDb.prepare('SELECT 1 FROM tags WHERE id = ?').get(id) !== undefined;
  }

  beforeEach(async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allusion-write-gate-'));
    dbPath = path.join(tempDir, 'test.db');
    notifyChange = jest.fn();
    restoreEmpty = jest.fn(async () => {});
    onWriteRefused = jest.fn();
    backend = new Backend();
    await backend.init(
      dbPath,
      undefined,
      notifyChange,
      restoreEmpty,
      'default',
      { actor: 'app', owner: APP_OWNER },
      onWriteRefused,
    );
    externalDb = new Database(dbPath, { timeout: 50_000 });
    setGrant(APP_OWNER);
  });

  afterEach(() => {
    externalDb.close();
    jest.restoreAllMocks();
    // The backend keeps its connection open for its whole lifetime; on Windows
    // an in-use database file cannot be removed, so cleanup is best-effort.
    try {
      fs.removeSync(tempDir);
    } catch {
      // Leave the temporary directory behind.
    }
  });

  it('allows writes for the matching owner and fires no refusal', async () => {
    await backend.upsertTag(createTag('tag-1'));

    expect(tagExists('tag-1')).toBe(true);
    expect(notifyChange).toHaveBeenCalledTimes(1);
    expect(onWriteRefused).not.toHaveBeenCalled();
  });

  it('allows the matching owner regardless of owner_kind metadata', async () => {
    externalDb.prepare('UPDATE write_grant SET owner_kind = ? WHERE id = 1').run('external');

    await backend.upsertTag(createTag('tag-1'));

    expect(tagExists('tag-1')).toBe(true);
    expect(onWriteRefused).not.toHaveBeenCalled();
  });

  it('refuses writes from another fresh owner and reports the descriptor', async () => {
    await backend.upsertLocation(createLocation('loc-1'));
    await backend.saveFiles([createFile('file-1', 'loc-1')]);
    await backend.upsertTag(createTag('tag-1'));
    notifyChange.mockClear();
    setGrant(EXT_OWNER);

    await backend.upsertTag(createTag('tag-2'));
    expect(tagExists('tag-2')).toBe(false);
    expect(notifyChange).not.toHaveBeenCalled();
    expect(onWriteRefused).toHaveBeenLastCalledWith({
      operation: 'upsertTag',
      entity: 'tags',
      ids: ['tag-2'],
      count: 1,
      reason: 'grant-other',
    });

    await backend.addTagsToFiles(['tag-1']);
    expect(count('file_tags')).toBe(0);
    expect(onWriteRefused).toHaveBeenLastCalledWith({
      operation: 'addTagsToFiles',
      entity: 'file_tags',
      ids: ['tag-1'],
      count: 1,
      reason: 'grant-other',
    });

    await backend.removeFiles(['file-1']);
    expect(count('files')).toBe(1);
    expect(onWriteRefused).toHaveBeenLastCalledWith({
      operation: 'removeFiles',
      entity: 'files',
      ids: ['file-1'],
      count: 1,
      reason: 'grant-other',
    });

    await backend.saveFiles([createFile('file-1', 'loc-1', ['tag-1'])]);
    expect(count('files')).toBe(1);
    expect(count('file_tags')).toBe(0);
    expect(onWriteRefused).toHaveBeenLastCalledWith({
      operation: 'saveFiles',
      entity: 'files',
      ids: ['file-1'],
      count: 1,
      reason: 'grant-other',
    });

    await backend.clear();
    expect(restoreEmpty).not.toHaveBeenCalled();
    expect(onWriteRefused).toHaveBeenLastCalledWith({
      operation: 'clear',
      entity: 'database',
      ids: [],
      count: 0,
      reason: 'grant-other',
    });
    expect(onWriteRefused).toHaveBeenCalledTimes(5);
    expect(notifyChange).not.toHaveBeenCalled();
  });

  it('reads the grant on every write and allows a reacquired grant on the next call', async () => {
    setGrant(EXT_OWNER);
    await backend.upsertTag(createTag('tag-refused'));
    expect(tagExists('tag-refused')).toBe(false);
    expect(onWriteRefused).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: 'grant-other' }),
    );

    setGrant(APP_OWNER);
    await backend.upsertTag(createTag('tag-allowed'));
    expect(tagExists('tag-allowed')).toBe(true);
    expect(onWriteRefused).toHaveBeenCalledTimes(1);
  });

  it('refuses a stale grant held by the configured owner', async () => {
    setGrant(APP_OWNER, { heartbeatAt: Date.now() - 10 * GRANT_TTL_MS });

    await backend.upsertTag(createTag('tag-1'));

    expect(tagExists('tag-1')).toBe(false);
    expect(onWriteRefused).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'upsertTag', reason: 'grant-stale' }),
    );
  });

  it('refuses writes when the grant row is missing', async () => {
    externalDb.prepare('DELETE FROM write_grant WHERE id = 1').run();

    await backend.upsertTag(createTag('tag-1'));

    expect(tagExists('tag-1')).toBe(false);
    expect(onWriteRefused).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'upsertTag', reason: 'grant-missing' }),
    );
  });

  it('does not reject or write when the refusal callback throws', async () => {
    setGrant(EXT_OWNER);
    onWriteRefused.mockImplementation(() => {
      throw new Error('callback failure');
    });

    await expect(backend.upsertTag(createTag('tag-1'))).resolves.toBeUndefined();

    expect(tagExists('tag-1')).toBe(false);
    expect(onWriteRefused).toHaveBeenCalledTimes(1);
  });

  it('keeps a legacy database without write_grant writable', async () => {
    externalDb.exec('DROP TABLE write_grant');

    await backend.upsertTag(createTag('tag-1'));

    expect(tagExists('tag-1')).toBe(true);
    expect(notifyChange).toHaveBeenCalledTimes(1);
    expect(onWriteRefused).not.toHaveBeenCalled();
  });

  it('leaves reads unrestricted while an external owner holds the grant', async () => {
    await backend.upsertLocation(createLocation('loc-1'));
    await backend.saveFiles([createFile('file-1', 'loc-1')]);
    await backend.upsertTag(createTag('tag-1', 'Tag One'));
    setGrant(EXT_OWNER);

    const tags = await backend.fetchTags();
    const [fileCount] = await backend.countFiles({ files: true });

    expect(tags.find((tag) => tag.id === 'tag-1')?.name).toBe('Tag One');
    expect(fileCount).toBe(1);
    expect(onWriteRefused).not.toHaveBeenCalled();
  });

  it('refuses delegating wrappers once with the target operation name', async () => {
    setGrant(EXT_OWNER);

    await backend.createTag(createTag('tag-1'));
    expect(onWriteRefused).toHaveBeenCalledTimes(1);
    expect(onWriteRefused).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'upsertTag', entity: 'tags', ids: ['tag-1'] }),
    );

    await backend.saveTag(createTag('tag-1'));
    expect(onWriteRefused).toHaveBeenCalledTimes(2);
    expect(onWriteRefused).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'upsertTag', entity: 'tags', ids: ['tag-1'] }),
    );
    expect(tagExists('tag-1')).toBe(false);
    expect(notifyChange).not.toHaveBeenCalled();
  });

  it('exposes app intent request and clear operations on the backend', async () => {
    try {
      await backend.claimProtocolGrant();
      await backend.requestProtocolIntent();

      expect(await backend.getProtocolSnapshot()).toMatchObject({
        owner: APP_OWNER,
        intent: 'request-write',
        intentBy: APP_OWNER,
      });

      await backend.clearProtocolIntent();
      expect(await backend.getProtocolSnapshot()).toMatchObject({
        owner: APP_OWNER,
        intent: null,
        intentBy: null,
      });

      await backend.requestProtocolIntent();
      await backend.closeProtocol();
      const snapshot = externalDb
        .prepare('SELECT owner, owner_kind, intent, intent_by FROM write_grant WHERE id = 1')
        .get() as {
        owner: string | null;
        owner_kind: string;
        intent: string | null;
        intent_by: string | null;
      };
      expect(snapshot).toEqual({
        owner: null,
        owner_kind: 'app',
        intent: null,
        intent_by: null,
      });
    } finally {
      await backend.closeProtocol();
    }
  });
});
