import Database from 'better-sqlite3';
import fs from 'fs-extra';
import { CamelCasePlugin, Kysely, ParseJSONResultsPlugin, SqliteDialect } from 'kysely';
import os from 'os';
import path from 'path';

import { migrateToLatest } from '../src/backend/config';
import { AllusionDB_SQL } from '../src/backend/schemaTypes';
import {
  appOwner,
  baseProtocolSnapshot,
  externalOwner,
  GRANT_TTL_MS,
  requestGrantIntent,
  WriteGrantRepository,
} from '../src/backend/writeProtocol';

const APP_OWNER = appOwner('test-owner');
const OTHER_APP_OWNER = appOwner('other-owner');
const EXT_OWNER = externalOwner('run-1');

type SqliteDatabase = InstanceType<typeof Database>;

function createDb(dbPath: string, timeout = 50_000) {
  const sqlite = new Database(dbPath, { timeout });
  sqlite.pragma('foreign_keys = ON');
  const db = new Kysely<AllusionDB_SQL>({
    dialect: new SqliteDialect({ database: sqlite }),
    plugins: [new ParseJSONResultsPlugin(), new CamelCasePlugin()],
  });
  return { sqlite, db };
}

describe('WriteGrantRepository', () => {
  let tempDir: string;
  let dbPath: string;
  let sqlite: SqliteDatabase;
  let db: Kysely<AllusionDB_SQL>;
  let repository: WriteGrantRepository;

  function setGrant(
    owner: string | null,
    options: { ownerKind?: string; heartbeatAt?: number } = {},
  ) {
    sqlite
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

  beforeEach(async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'allusion-write-grant-repo-'));
    dbPath = path.join(tempDir, 'test.db');
    ({ sqlite, db } = createDb(dbPath));
    await migrateToLatest(db, { jsonToImport: undefined });
    repository = new WriteGrantRepository(db);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await db.destroy();
    sqlite.close();
    try {
      fs.removeSync(tempDir);
    } catch {
      // Windows keeps files locked while a connection is still unwinding.
    }
  });

  describe('readSnapshot', () => {
    it('should return the seeded protocol fields', async () => {
      const snapshot = await repository.readSnapshot(APP_OWNER);

      expect(snapshot).toEqual({
        appOwner: APP_OWNER,
        owner: null,
        ownerKind: 'app',
        intent: null,
        intentBy: null,
        heartbeatAt: null,
        grantedAt: null,
        ttlMs: GRANT_TTL_MS,
        deniedReason: null,
        protocolVersion: 1,
      });
    });

    it('should return the base snapshot for a legacy database without the protocol schema', async () => {
      const legacyPath = path.join(tempDir, 'legacy.db');
      const legacy = createDb(legacyPath, 0);
      try {
        const legacyRepository = new WriteGrantRepository(legacy.db);

        expect(await legacyRepository.hasSchema()).toBe(false);
        expect(await legacyRepository.readSnapshot(APP_OWNER)).toEqual(
          baseProtocolSnapshot(APP_OWNER),
        );
        expect(await legacyRepository.readSnapshot(APP_OWNER)).toMatchObject({
          protocolVersion: null,
          ttlMs: GRANT_TTL_MS,
        });
        expect(await legacyRepository.claimApp(APP_OWNER)).toBe(false);
        expect(await legacyRepository.grantToExternal(APP_OWNER, EXT_OWNER)).toBe(false);
        await expect(legacyRepository.denyPendingIntent('dirty-editor')).resolves.toBeUndefined();
        expect(await legacyRepository.heartbeat(APP_OWNER)).toBe(false);
        expect(await legacyRepository.releaseOwner(APP_OWNER)).toBe(false);
      } finally {
        await legacy.db.destroy();
        legacy.sqlite.close();
      }
    });
  });

  describe('claimApp', () => {
    it('should claim a free grant', async () => {
      const before = Date.now();

      expect(await repository.claimApp(APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: APP_OWNER,
        ownerKind: 'app',
        intent: null,
        intentBy: null,
        deniedReason: null,
        protocolVersion: 1,
      });
      expect(snapshot.heartbeatAt).toBeGreaterThanOrEqual(before);
      expect(snapshot.grantedAt).toBe(snapshot.heartbeatAt);
    });

    it('should refresh an existing grant owned by the same app', async () => {
      await repository.claimApp(APP_OWNER);
      const oldHeartbeat = Date.now() - GRANT_TTL_MS / 2;
      sqlite.prepare('UPDATE write_grant SET heartbeat_at = ? WHERE id = 1').run(oldHeartbeat);

      expect(await repository.claimApp(APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.owner).toBe(APP_OWNER);
      expect(snapshot.heartbeatAt).toBeGreaterThan(oldHeartbeat);
    });

    it('should take over a stale foreign grant', async () => {
      setGrant(EXT_OWNER, { heartbeatAt: Date.now() - GRANT_TTL_MS - 1_000 });

      expect(await repository.claimApp(APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.owner).toBe(APP_OWNER);
      expect(snapshot.ownerKind).toBe('app');
    });

    it('should refuse a fresh grant held by another participant', async () => {
      setGrant(EXT_OWNER);

      expect(await repository.claimApp(APP_OWNER)).toBe(false);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.owner).toBe(EXT_OWNER);
      expect(snapshot.ownerKind).toBe('external');
    });
  });

  describe('requestIntent and clearIntent', () => {
    it('should request only one fresh app intent and clear only the matching requester', async () => {
      await repository.claimApp(APP_OWNER);

      expect(await repository.requestIntent(OTHER_APP_OWNER)).toBe(true);
      expect(await repository.requestIntent(EXT_OWNER)).toBe(false);

      let snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: APP_OWNER,
        intent: 'request-write',
        intentBy: OTHER_APP_OWNER,
      });

      await repository.clearIntent(EXT_OWNER);
      snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.intentBy).toBe(OTHER_APP_OWNER);

      await repository.clearIntent(OTHER_APP_OWNER);
      snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({ intent: null, intentBy: null });
    });

    it('should ignore intent requests when no fresh app grant exists', async () => {
      expect(await repository.requestIntent(OTHER_APP_OWNER)).toBe(false);

      await repository.claimApp(APP_OWNER);
      setGrant(APP_OWNER, { heartbeatAt: Date.now() - GRANT_TTL_MS - 1_000 });
      expect(await repository.requestIntent(OTHER_APP_OWNER)).toBe(false);
    });
  });

  describe('grantToExternal', () => {
    it('should grant only to the requester that holds a pending intent', async () => {
      await repository.claimApp(APP_OWNER);

      expect(await repository.grantToExternal(APP_OWNER, EXT_OWNER)).toBe(false);
      expect(await requestGrantIntent(db, { intentBy: EXT_OWNER })).toBe(true);
      expect(await repository.grantToExternal(OTHER_APP_OWNER, EXT_OWNER)).toBe(false);
      expect(await repository.grantToExternal(APP_OWNER, externalOwner('other-run'))).toBe(false);

      expect(await repository.grantToExternal(APP_OWNER, EXT_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: EXT_OWNER,
        ownerKind: 'external',
        intent: null,
        intentBy: null,
        deniedReason: null,
      });
      expect(snapshot.heartbeatAt).not.toBeNull();
      expect(await repository.grantToExternal(APP_OWNER, EXT_OWNER)).toBe(false);
    });

    it('should preserve app owner metadata when handing over to another app instance', async () => {
      await repository.claimApp(APP_OWNER);
      expect(await requestGrantIntent(db, { intentBy: OTHER_APP_OWNER })).toBe(true);

      expect(await repository.grantToExternal(APP_OWNER, OTHER_APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: OTHER_APP_OWNER,
        ownerKind: 'app',
        intent: null,
        intentBy: null,
      });
    });
  });

  describe('denyPendingIntent', () => {
    it('should deny the pending intent and record the reason', async () => {
      await repository.claimApp(APP_OWNER);
      await requestGrantIntent(db, { intentBy: EXT_OWNER });

      await repository.denyPendingIntent('drain-failed');

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: APP_OWNER,
        intent: null,
        intentBy: null,
        deniedReason: 'drain-failed',
      });
    });

    it('should do nothing when no intent is pending', async () => {
      await repository.claimApp(APP_OWNER);

      await repository.denyPendingIntent('dirty-editor');

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.deniedReason).toBeNull();
    });
  });

  describe('heartbeat', () => {
    it('should advance the heartbeat of the current owner', async () => {
      await repository.claimApp(APP_OWNER);
      const oldHeartbeat = Date.now() - GRANT_TTL_MS / 2;
      sqlite.prepare('UPDATE write_grant SET heartbeat_at = ? WHERE id = 1').run(oldHeartbeat);

      expect(await repository.heartbeat(APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot.heartbeatAt).not.toBeNull();
      expect(snapshot.heartbeatAt as number).toBeGreaterThan(oldHeartbeat);
    });

    it('should return false for another owner and for a stale own grant', async () => {
      await repository.claimApp(APP_OWNER);
      expect(await repository.heartbeat(OTHER_APP_OWNER)).toBe(false);

      setGrant(APP_OWNER, { heartbeatAt: Date.now() - GRANT_TTL_MS - 1_000 });
      expect(await repository.heartbeat(APP_OWNER)).toBe(false);
    });
  });

  describe('releaseOwner', () => {
    it('should release a grant held by the owner and clear its metadata', async () => {
      await repository.claimApp(APP_OWNER);

      expect(await repository.releaseOwner(APP_OWNER)).toBe(true);

      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect(snapshot).toMatchObject({
        owner: null,
        ownerKind: 'app',
        intent: null,
        intentBy: null,
        heartbeatAt: null,
        grantedAt: null,
        deniedReason: null,
        protocolVersion: 1,
      });
      expect(await repository.releaseOwner(APP_OWNER)).toBe(false);
    });

    it('should refuse to release a fresh grant held by another owner', async () => {
      setGrant(EXT_OWNER);

      expect(await repository.releaseOwner(APP_OWNER)).toBe(false);

      expect((await repository.readSnapshot(APP_OWNER)).owner).toBe(EXT_OWNER);
    });

    it('should release a stale foreign grant', async () => {
      setGrant(EXT_OWNER, { heartbeatAt: Date.now() - GRANT_TTL_MS - 1_000 });

      expect(await repository.releaseOwner(APP_OWNER)).toBe(true);

      expect((await repository.readSnapshot(APP_OWNER)).owner).toBeNull();
    });
  });

  describe('readDataVersion', () => {
    it('should change only after another connection commits', async () => {
      const other = new Database(dbPath, { timeout: 50_000 });
      try {
        const initial = await repository.readDataVersion();
        expect(initial).toBeGreaterThanOrEqual(0);

        await repository.claimApp(APP_OWNER);
        expect(await repository.readDataVersion()).toBe(initial);

        other.prepare('UPDATE write_grant SET heartbeat_at = ? WHERE id = 1').run(Date.now());
        const afterExternalCommit = await repository.readDataVersion();
        expect(afterExternalCommit).not.toBe(initial);

        await repository.heartbeat(APP_OWNER);
        expect(await repository.readDataVersion()).toBe(afterExternalCommit);

        other.prepare('UPDATE write_grant SET owner = ? WHERE id = 1').run(EXT_OWNER);
        expect(await repository.readDataVersion()).not.toBe(afterExternalCommit);
      } finally {
        other.close();
      }
    });
  });

  it('should serialize concurrent grant claims from separate connections', async () => {
    const first = createDb(dbPath, 0);
    const second = createDb(dbPath, 0);
    const ownerA = appOwner('instance-a');
    const ownerB = appOwner('instance-b');
    try {
      const results = await Promise.all([
        new WriteGrantRepository(first.db).claimApp(ownerA),
        new WriteGrantRepository(second.db).claimApp(ownerB),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      const snapshot = await repository.readSnapshot(APP_OWNER);
      expect([ownerA, ownerB]).toContain(snapshot.owner);
    } finally {
      await first.db.destroy();
      first.sqlite.close();
      await second.db.destroy();
      second.sqlite.close();
    }
  });
});
