import Database from 'better-sqlite3';
import { CamelCasePlugin, Kysely, ParseJSONResultsPlugin, SqliteDialect, sql } from 'kysely';

import { ExtraPropertyType } from '../src/api/extraProperty';
import { migrateToLatest } from '../src/backend/config';
import { AllusionDB_SQL } from '../src/backend/schemaTypes';
import {
  CHANGE_DOMAINS,
  ChangeDomain,
  appOwner,
  checkWriteAccess,
  claimGrant,
  clearGrantIntent,
  denyGrantRequest,
  externalOwner,
  grantWriteAccess,
  GRANT_TTL_MS,
  hasWriteProtocolSchema,
  heartbeatGrant,
  readChangeVersions,
  readDomainVersion,
  readGrant,
  readMaxTagModifiedAt,
  readProtocolVersion,
  releaseGrant,
  requestGrantIntent,
} from '../src/backend/writeProtocol';

function createDb(): Kysely<AllusionDB_SQL> {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  return new Kysely<AllusionDB_SQL>({
    dialect: new SqliteDialect({ database: sqlite }),
    plugins: [new ParseJSONResultsPlugin(), new CamelCasePlugin()],
  });
}

describe('write grant protocol', () => {
  let db: Kysely<AllusionDB_SQL>;

  beforeEach(async () => {
    db = createDb();
    await migrateToLatest(db, { jsonToImport: undefined });
  });

  afterEach(async () => {
    await db.destroy();
  });

  async function tagModifiedAt(id: string): Promise<number> {
    const row = await db
      .selectFrom('tags')
      .select('modifiedAt')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    return row.modifiedAt;
  }

  async function versionMap(): Promise<Record<string, number>> {
    const rows = await db.selectFrom('changeVersions').select(['domain', 'version']).execute();
    return Object.fromEntries(rows.map((row) => [row.domain, row.version]));
  }

  function createTagRow(id: string) {
    return {
      id,
      name: id,
      dateAdded: Date.now(),
      color: '',
      isHidden: 0,
      isVisibleInherited: 1,
      isHeader: 0,
      description: '',
      fileCount: 0,
      isFileCountDirty: 1,
    };
  }

  function createFileRow(id: string) {
    return {
      id,
      ino: `ino-${id}`,
      locationId: 'ln1',
      relativePath: `${id}.jpg`,
      absolutePath: `/images/${id}.jpg`,
      tagSorting: 'insertion' as const,
      dateAdded: Date.now(),
      dateModified: 0,
      dateModifiedOs: 0,
      dateLastIndexed: 0,
      name: `${id}.jpg`,
      extension: 'jpg' as const,
      size: 0,
      width: 0,
      height: 0,
      dateCreated: 0,
    };
  }

  async function createTagFixtures(ids: string[]): Promise<void> {
    for (const id of ids) {
      await db.insertInto('tags').values(createTagRow(id)).execute();
    }
  }

  async function createBaseData(): Promise<void> {
    await db.insertInto('tags').values(createTagRow('tag1')).execute();
    await db.insertInto('tags').values(createTagRow('tag2')).execute();
    await db
      .insertInto('locationNodes')
      .values({ id: 'ln1', parentId: null, path: '/images' })
      .execute();
    await db
      .insertInto('locations')
      .values({ nodeId: 'ln1', dateAdded: Date.now(), idx: 0, isWatchingFiles: 0 })
      .execute();
    await db.insertInto('files').values(createFileRow('file1')).execute();
    await db
      .insertInto('extraProperties')
      .values({
        id: 'ep1',
        type: ExtraPropertyType.text,
        name: 'ep1',
        dateAdded: Date.now(),
      })
      .execute();
    await db
      .insertInto('tagPalettes')
      .values({ id: 'palette1', name: 'palette1', idx: 0 })
      .execute();
    await db
      .insertInto('savedSearches')
      .values({ id: 'search1', name: 'search1', idx: 0 })
      .execute();
    await db
      .insertInto('searchGroups')
      .values({
        id: 'group1',
        name: 'group1',
        savedSearchId: 'search1',
        parentGroupId: null,
        idx: 0,
        conjunction: 'and',
      })
      .execute();
  }

  describe('migration', () => {
    it('should seed the single write grant row', async () => {
      const grant = await readGrant(db);
      expect(grant).toMatchObject({
        id: 1,
        version: 1,
        owner: null,
        ownerKind: 'app',
        intent: null,
        ttlMs: GRANT_TTL_MS,
        deniedReason: null,
      });
    });

    it('should seed every change domain at version 0', async () => {
      const versions = await readChangeVersions(db);
      expect(Object.keys(versions).sort()).toEqual([...CHANGE_DOMAINS].sort());
      expect(Object.values(versions).every((version) => version === 0)).toBe(true);
    });

    it('should create tags.modified_at with its index', async () => {
      const columns = await sql<{ name: string; dfltValue: string | null }>`
        PRAGMA table_info(tags)
      `.execute(db);
      const modifiedAt = columns.rows.find((column) => column.name === 'modified_at');
      expect(modifiedAt).toBeTruthy();
      expect(modifiedAt?.dfltValue).toBe('0');

      const index = await sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_tags_modified_at'
      `.execute(db);
      expect(index.rows).toHaveLength(1);
    });

    it('should create every expected trigger', async () => {
      const triggers = await sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'trigger'
      `.execute(db);
      expect(triggers.rows).toHaveLength(52);
      const names = triggers.rows.map((row) => row.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'trg_tags_modified_at_insert',
          'trg_tags_modified_at_update',
          'trg_tags_modified_at_before_delete',
          'trg_tags_delete_domains',
          'trg_sub_tags_modified_at_insert',
          'trg_tag_implications_modified_at_delete',
          'trg_tag_aliases_modified_at_update',
          'trg_change_versions_file_tags_insert',
          'trg_change_versions_search_criteria_delete',
        ]),
      );
    });
  });

  describe('tag timestamps', () => {
    it('should assign strictly increasing timestamps on insert', async () => {
      for (let i = 0; i < 5; i++) {
        await db
          .insertInto('tags')
          .values(createTagRow(`tag${i}`))
          .execute();
      }
      const rows = await db.selectFrom('tags').select(['id', 'modifiedAt']).orderBy('id').execute();
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].modifiedAt).toBeGreaterThan(rows[i - 1].modifiedAt);
      }
    });

    it('should bump on update but not recurse on a direct modified_at write', async () => {
      await db.insertInto('tags').values(createTagRow('tag1')).execute();
      const inserted = await tagModifiedAt('tag1');

      await db.updateTable('tags').set({ name: 'renamed' }).where('id', '=', 'tag1').execute();
      const updated = await tagModifiedAt('tag1');
      expect(updated).toBeGreaterThan(inserted);

      // A direct modified_at write must not be overwritten by the update trigger.
      await sql`UPDATE tags SET modified_at = 9999999999999 WHERE id = 'tag1'`.execute(db);
      expect(await tagModifiedAt('tag1')).toBe(9999999999999);
    });

    it('should bump the owning tag from sub_tags writes', async () => {
      await createTagFixtures(['tag1', 'tag2', 'tag3']);
      let before = await tagModifiedAt('tag1');
      await db.insertInto('subTags').values({ tagId: 'tag1', subTagId: 'tag2', idx: 0 }).execute();
      let after = await tagModifiedAt('tag1');
      expect(after).toBeGreaterThan(before);

      before = after;
      await db
        .updateTable('subTags')
        .set({ subTagId: 'tag3' })
        .where('tagId', '=', 'tag1')
        .execute();
      after = await tagModifiedAt('tag1');
      expect(after).toBeGreaterThan(before);

      before = after;
      await db.deleteFrom('subTags').where('tagId', '=', 'tag1').execute();
      after = await tagModifiedAt('tag1');
      expect(after).toBeGreaterThan(before);
    });

    it('should bump the owning tag from tag_implications and tag_aliases writes', async () => {
      await createTagFixtures(['tag1', 'tag2']);
      let before = await tagModifiedAt('tag1');
      await db
        .insertInto('tagImplications')
        .values({ tagId: 'tag1', impliedTagId: 'tag2' })
        .execute();
      expect(await tagModifiedAt('tag1')).toBeGreaterThan(before);

      before = await tagModifiedAt('tag1');
      await db.deleteFrom('tagImplications').where('tagId', '=', 'tag1').execute();
      expect(await tagModifiedAt('tag1')).toBeGreaterThan(before);

      before = await tagModifiedAt('tag1');
      await db.insertInto('tagAliases').values({ tagId: 'tag1', alias: 'alias1' }).execute();
      expect(await tagModifiedAt('tag1')).toBeGreaterThan(before);

      before = await tagModifiedAt('tag1');
      await db.deleteFrom('tagAliases').where('tagId', '=', 'tag1').execute();
      expect(await tagModifiedAt('tag1')).toBeGreaterThan(before);
    });

    it('should bump parents and referrers and compensate domains on tag delete', async () => {
      await createBaseData();
      await db.insertInto('tags').values(createTagRow('tag3')).execute();
      await db.insertInto('subTags').values({ tagId: 'tag1', subTagId: 'tag2', idx: 0 }).execute();
      await db
        .insertInto('tagImplications')
        .values({ tagId: 'tag3', impliedTagId: 'tag2' })
        .execute();
      await db.insertInto('fileTags').values({ fileId: 'file1', tagId: 'tag2' }).execute();
      await db.insertInto('locationTags').values({ nodeId: 'ln1', tagId: 'tag2' }).execute();

      const parentBefore = await tagModifiedAt('tag1');
      const referrerBefore = await tagModifiedAt('tag3');
      const versionsBefore = await versionMap();

      await db.deleteFrom('tags').where('id', '=', 'tag2').execute();

      expect(await tagModifiedAt('tag1')).toBeGreaterThan(parentBefore);
      expect(await tagModifiedAt('tag3')).toBeGreaterThan(referrerBefore);
      const versionsAfter = await versionMap();
      expect(versionsAfter.file_tags).toBeGreaterThan(versionsBefore.file_tags);
      expect(versionsAfter.location_tags).toBeGreaterThan(versionsBefore.location_tags);
    });
  });

  describe('domain versions', () => {
    const fixtures: Record<
      ChangeDomain,
      {
        prepare?: () => Promise<unknown>;
        insert: () => Promise<unknown>;
        update: () => Promise<unknown>;
        remove: () => Promise<unknown>;
      }
    > = {
      files: {
        insert: () => db.insertInto('files').values(createFileRow('file2')).execute(),
        update: () =>
          db.updateTable('files').set({ name: 'renamed.jpg' }).where('id', '=', 'file2').execute(),
        remove: () => db.deleteFrom('files').where('id', '=', 'file2').execute(),
      },
      file_tags: {
        insert: () =>
          db.insertInto('fileTags').values({ fileId: 'file1', tagId: 'tag1' }).execute(),
        update: () =>
          db.updateTable('fileTags').set({ tagId: 'tag2' }).where('fileId', '=', 'file1').execute(),
        remove: () => db.deleteFrom('fileTags').where('fileId', '=', 'file1').execute(),
      },
      ep_values: {
        insert: () =>
          db
            .insertInto('epValues')
            .values({
              fileId: 'file1',
              epId: 'ep1',
              textValue: 'a',
              numberValue: null,
              timestampValue: null,
            })
            .execute(),
        update: () =>
          db
            .updateTable('epValues')
            .set({ textValue: 'b' })
            .where('fileId', '=', 'file1')
            .execute(),
        remove: () => db.deleteFrom('epValues').where('fileId', '=', 'file1').execute(),
      },
      extra_properties: {
        insert: () =>
          db
            .insertInto('extraProperties')
            .values({
              id: 'ep2',
              type: ExtraPropertyType.text,
              name: 'ep2',
              dateAdded: Date.now(),
            })
            .execute(),
        update: () =>
          db
            .updateTable('extraProperties')
            .set({ name: 'renamed' })
            .where('id', '=', 'ep2')
            .execute(),
        remove: () => db.deleteFrom('extraProperties').where('id', '=', 'ep2').execute(),
      },
      tag_palettes: {
        insert: () =>
          db
            .insertInto('tagPalettes')
            .values({ id: 'palette2', name: 'palette2', idx: 0 })
            .execute(),
        update: () =>
          db
            .updateTable('tagPalettes')
            .set({ name: 'renamed' })
            .where('id', '=', 'palette2')
            .execute(),
        remove: () => db.deleteFrom('tagPalettes').where('id', '=', 'palette2').execute(),
      },
      tag_palette_items: {
        insert: () =>
          db
            .insertInto('tagPaletteItems')
            .values({ paletteId: 'palette1', tagId: 'tag1', idx: 0 })
            .execute(),
        update: () =>
          db
            .updateTable('tagPaletteItems')
            .set({ idx: 1 })
            .where('paletteId', '=', 'palette1')
            .execute(),
        remove: () =>
          db.deleteFrom('tagPaletteItems').where('paletteId', '=', 'palette1').execute(),
      },
      locations: {
        prepare: () =>
          db
            .insertInto('locationNodes')
            .values({ id: 'ln2', parentId: null, path: '/other' })
            .execute(),
        insert: () =>
          db
            .insertInto('locations')
            .values({ nodeId: 'ln2', dateAdded: Date.now(), idx: 0, isWatchingFiles: 0 })
            .execute(),
        update: () =>
          db.updateTable('locations').set({ idx: 1 }).where('nodeId', '=', 'ln2').execute(),
        remove: () => db.deleteFrom('locations').where('nodeId', '=', 'ln2').execute(),
      },
      location_nodes: {
        insert: () =>
          db
            .insertInto('locationNodes')
            .values({ id: 'ln3', parentId: null, path: '/third' })
            .execute(),
        update: () =>
          db
            .updateTable('locationNodes')
            .set({ path: '/third-renamed' })
            .where('id', '=', 'ln3')
            .execute(),
        remove: () => db.deleteFrom('locationNodes').where('id', '=', 'ln3').execute(),
      },
      sub_locations: {
        prepare: () =>
          db
            .insertInto('locationNodes')
            .values({ id: 'ln4', parentId: null, path: '/fourth' })
            .execute(),
        insert: () =>
          db.insertInto('subLocations').values({ nodeId: 'ln4', isExcluded: 0 }).execute(),
        update: () =>
          db
            .updateTable('subLocations')
            .set({ isExcluded: 1 })
            .where('nodeId', '=', 'ln4')
            .execute(),
        remove: () => db.deleteFrom('subLocations').where('nodeId', '=', 'ln4').execute(),
      },
      location_tags: {
        insert: () =>
          db.insertInto('locationTags').values({ nodeId: 'ln1', tagId: 'tag1' }).execute(),
        update: () =>
          db
            .updateTable('locationTags')
            .set({ tagId: 'tag2' })
            .where('nodeId', '=', 'ln1')
            .execute(),
        remove: () => db.deleteFrom('locationTags').where('nodeId', '=', 'ln1').execute(),
      },
      saved_searches: {
        insert: () =>
          db
            .insertInto('savedSearches')
            .values({ id: 'search2', name: 'search2', idx: 1 })
            .execute(),
        update: () =>
          db
            .updateTable('savedSearches')
            .set({ name: 'renamed' })
            .where('id', '=', 'search2')
            .execute(),
        remove: () => db.deleteFrom('savedSearches').where('id', '=', 'search2').execute(),
      },
      search_groups: {
        insert: () =>
          db
            .insertInto('searchGroups')
            .values({
              id: 'group2',
              name: 'group2',
              savedSearchId: 'search1',
              parentGroupId: null,
              idx: 1,
              conjunction: 'and',
            })
            .execute(),
        update: () =>
          db
            .updateTable('searchGroups')
            .set({ name: 'renamed' })
            .where('id', '=', 'group2')
            .execute(),
        remove: () => db.deleteFrom('searchGroups').where('id', '=', 'group2').execute(),
      },
      search_criteria: {
        insert: () =>
          db
            .insertInto('searchCriteria')
            .values({
              id: 'criterion1',
              groupId: 'group1',
              idx: 0,
              key: 'name',
              valueType: 'string',
              operator: 'equals',
              jsonValue: '""',
            })
            .execute(),
        update: () =>
          db.updateTable('searchCriteria').set({ idx: 1 }).where('id', '=', 'criterion1').execute(),
        remove: () => db.deleteFrom('searchCriteria').where('id', '=', 'criterion1').execute(),
      },
    };

    for (const domain of CHANGE_DOMAINS) {
      it(`should increment only the ${domain} version for its writes`, async () => {
        await createBaseData();
        const fixture = fixtures[domain];
        if (fixture.prepare) {
          await fixture.prepare();
        }
        for (const mutate of [fixture.insert, fixture.update, fixture.remove]) {
          const before = await versionMap();
          await mutate();
          const after = await versionMap();
          for (const other of CHANGE_DOMAINS) {
            const expected = before[other] + (other === domain ? 1 : 0);
            expect({ domain: other, version: after[other] }).toEqual({
              domain: other,
              version: expected,
            });
          }
        }
      });
    }
  });

  describe('checkWriteAccess', () => {
    it('should allow the matching owner even with external owner_kind metadata', async () => {
      await claimGrant(db, { owner: appOwner('test'), ownerKind: 'app' });
      await db
        .updateTable('writeGrant')
        .set({ ownerKind: 'external' })
        .where('id', '=', 1)
        .execute();
      const access = await checkWriteAccess(db, appOwner('test'));
      expect(access).toEqual({ allowed: true, legacy: false, owner: appOwner('test') });
    });

    it('should refuse another fresh owner', async () => {
      await claimGrant(db, { owner: appOwner('test'), ownerKind: 'app' });
      const access = await checkWriteAccess(db, externalOwner('other'));
      expect(access).toMatchObject({ allowed: false, reason: 'grant-other' });
    });

    it('should refuse an expired owner as stale', async () => {
      await claimGrant(db, { owner: appOwner('test'), ownerKind: 'app' });
      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      const access = await checkWriteAccess(db, appOwner('test'));
      expect(access).toMatchObject({ allowed: false, reason: 'grant-stale' });
    });

    it('should refuse a free grant as stale', async () => {
      const access = await checkWriteAccess(db, appOwner('test'));
      expect(access).toMatchObject({ allowed: false, reason: 'grant-stale' });
    });

    it('should refuse a missing grant row', async () => {
      await db.deleteFrom('writeGrant').where('id', '=', 1).execute();
      const access = await checkWriteAccess(db, appOwner('test'));
      expect(access).toMatchObject({ allowed: false, reason: 'grant-missing' });
    });

    it('should stay writable on a legacy database without the protocol schema', async () => {
      const legacyDb = createDb();
      try {
        expect(await hasWriteProtocolSchema(legacyDb)).toBe(false);
        const access = await checkWriteAccess(legacyDb, appOwner('test'));
        expect(access).toEqual({ allowed: true, legacy: true, owner: null });
        expect(await readProtocolVersion(legacyDb)).toBeNull();
      } finally {
        await legacyDb.destroy();
      }
    });

    it('should report protocol-unavailable instead of throwing on a query failure', async () => {
      const brokenDb = {
        executeQuery: async () => {
          throw new Error('query failed');
        },
      } as unknown as Kysely<AllusionDB_SQL>;
      const access = await checkWriteAccess(brokenDb, appOwner('test'));
      expect(access).toMatchObject({ allowed: false, reason: 'protocol-unavailable' });
    });
  });

  describe('read helpers', () => {
    it('should read seeded and incremented domain versions', async () => {
      expect(await readDomainVersion(db, 'files')).toBe(0);
      await createBaseData();
      expect(await readDomainVersion(db, 'files')).toBe(1);
      const versions = await readChangeVersions(db);
      expect(versions.files).toBe(1);
      expect(versions.locations).toBe(1);
    });

    it('should read the maximum tag modified_at', async () => {
      expect(await readMaxTagModifiedAt(db)).toBe(0);
      await db.insertInto('tags').values(createTagRow('tag1')).execute();
      await db.insertInto('tags').values(createTagRow('tag2')).execute();
      const max = await db
        .selectFrom('tags')
        .select((eb) => eb.fn.max('modifiedAt').as('max'))
        .executeTakeFirstOrThrow();
      expect(await readMaxTagModifiedAt(db)).toBe(Number(max.max));
    });

    it('should read the protocol version', async () => {
      expect(await readProtocolVersion(db)).toBe(1);
    });
  });

  describe('grant CAS operations', () => {
    const APP = appOwner('app1');
    const EXT = externalOwner('run1');

    it('should claim a free grant, the same owner, stale takeovers and reject fresh owners', async () => {
      expect(await claimGrant(db, { owner: APP, ownerKind: 'app' })).toBe(true);
      expect(await claimGrant(db, { owner: APP, ownerKind: 'app' })).toBe(true);
      expect(await claimGrant(db, { owner: EXT, ownerKind: 'external' })).toBe(false);

      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      expect(await claimGrant(db, { owner: EXT, ownerKind: 'external' })).toBe(true);

      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      expect(await claimGrant(db, { owner: APP, ownerKind: 'app', allowTakeover: false })).toBe(
        false,
      );
    });

    it('should request intent only from a fresh app-owned grant', async () => {
      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      expect(await requestGrantIntent(db, { intentBy: EXT })).toBe(true);
      expect(await requestGrantIntent(db, { intentBy: EXT })).toBe(true);
      expect(await requestGrantIntent(db, { intentBy: externalOwner('run2') })).toBe(false);

      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      expect(await requestGrantIntent(db, { intentBy: EXT })).toBe(false);

      await claimGrant(db, { owner: EXT, ownerKind: 'external' });
      expect(await requestGrantIntent(db, { intentBy: externalOwner('run2') })).toBe(false);
    });

    it('should clear and deny only the matching intent', async () => {
      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      await requestGrantIntent(db, { intentBy: EXT });

      await clearGrantIntent(db, { intentBy: externalOwner('other') });
      expect((await readGrant(db))?.intentBy).toBe(EXT);

      await clearGrantIntent(db, { intentBy: EXT });
      expect((await readGrant(db))?.intent).toBeNull();

      await requestGrantIntent(db, { intentBy: EXT });
      await denyGrantRequest(db, { intentBy: externalOwner('other'), reason: 'ignored' });
      expect((await readGrant(db))?.deniedReason).toBeNull();

      await denyGrantRequest(db, { intentBy: EXT, reason: 'dirty-editor' });
      const denied = await readGrant(db);
      expect(denied?.intent).toBeNull();
      expect(denied?.deniedReason).toBe('dirty-editor');
    });

    it('should grant write access only through the matching intent CAS', async () => {
      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      expect(await grantWriteAccess(db, { fromOwner: APP, toOwner: EXT, toKind: 'external' })).toBe(
        false,
      );

      await requestGrantIntent(db, { intentBy: EXT });
      expect(
        await grantWriteAccess(db, {
          fromOwner: APP,
          toOwner: externalOwner('run2'),
          toKind: 'external',
        }),
      ).toBe(false);
      expect(await grantWriteAccess(db, { fromOwner: APP, toOwner: EXT, toKind: 'external' })).toBe(
        true,
      );
      expect((await readGrant(db))?.owner).toBe(EXT);
      expect(await grantWriteAccess(db, { fromOwner: APP, toOwner: EXT, toKind: 'external' })).toBe(
        false,
      );
    });

    it('should heartbeat only a fresh matching owner', async () => {
      expect(await heartbeatGrant(db, { owner: APP })).toBe(false);
      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      expect(await heartbeatGrant(db, { owner: APP })).toBe(true);
      expect(await heartbeatGrant(db, { owner: EXT })).toBe(false);

      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      expect(await heartbeatGrant(db, { owner: APP })).toBe(false);
    });

    it('should release the owner or a stale grant only', async () => {
      expect(await releaseGrant(db, { owner: APP })).toBe(false);

      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      expect(await releaseGrant(db, { owner: EXT })).toBe(false);
      expect(await releaseGrant(db, { owner: APP })).toBe(true);
      expect((await readGrant(db))?.owner).toBeNull();

      await claimGrant(db, { owner: APP, ownerKind: 'app' });
      await db.updateTable('writeGrant').set({ heartbeatAt: 0 }).where('id', '=', 1).execute();
      expect(await releaseGrant(db, { owner: EXT })).toBe(true);
      expect((await readGrant(db))?.owner).toBeNull();
    });
  });
});
