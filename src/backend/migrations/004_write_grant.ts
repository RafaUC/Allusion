/* eslint-disable prettier/prettier */
import { Kysely, sql } from 'kysely';

/*
Migration to add the external write grant protocol storage: the single-row
write grant, the per-domain change versions, the monotonic tag timestamp and
the triggers that maintain them.
SQL table and column names are in snake_case, which will later be converted
to camelCase by the Kysely camel case plugin.
*/

// Domains tracked by change_versions. Every entry is also the name of the
// table whose writes advance it. tags is intentionally absent: tag changes
// are tracked by tags.modified_at so only changed tags are fetched.
const CHANGE_DOMAINS = [
  'files',
  'file_tags',
  'ep_values',
  'extra_properties',
  'tag_palettes',
  'tag_palette_items',
  'locations',
  'location_nodes',
  'sub_locations',
  'location_tags',
  'saved_searches',
  'search_groups',
  'search_criteria',
];

// Tag child tables whose writes bump the modified_at of the owning tag.
const TAG_CHILD_TABLES = ['sub_tags', 'tag_implications', 'tag_aliases'];

const EVENT_KINDS = ['insert', 'update', 'delete'] as const;

// Strictly increasing tag timestamp: the wall clock in milliseconds, but never
// below the previous maximum plus one, so repeated or backwards clocks and
// writes in the same millisecond still produce distinct values.
const TAG_MODIFIED_AT = sql`MAX(
      CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
      (SELECT COALESCE(MAX(modified_at), 0) + 1 FROM tags)
    )`;

export async function up(db: Kysely<any>): Promise<void> {
  //// WRITE LEASE PROTOCOL TABLES ////
  await db.schema
    .createTable('write_grant')
    .addColumn('id', 'integer', (col) => col.primaryKey().notNull())
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('owner', 'text')
    .addColumn('owner_kind', 'text', (col) => col.notNull().defaultTo('app'))
    .addColumn('intent', 'text')
    .addColumn('intent_by', 'text')
    .addColumn('heartbeat_at', 'integer')
    .addColumn('granted_at', 'integer')
    .addColumn('ttl_ms', 'integer', (col) => col.notNull().defaultTo(10000))
    .addColumn('denied_reason', 'text')
    .addCheckConstraint('ck_write_grant_singleton', sql`id = 1`)
    .addCheckConstraint('ck_write_grant_owner_kind', sql`owner_kind IN ('app', 'external')`)
    .addCheckConstraint('ck_write_grant_intent', sql`intent IS NULL OR intent = 'request-write'`)
    .execute();

  await db.schema
    .createTable('change_versions')
    .addColumn('domain', 'text', (col) => col.primaryKey().notNull())
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();

  //// TAG TIMESTAMP COLUMN ////
  await db.schema
    .alterTable('tags')
    .addColumn('modified_at', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();
  await db.schema.createIndex('idx_tags_modified_at').on('tags').column('modified_at').execute();

  //// SEEDS ////
  // The lease row and every domain row must exist so trigger updates always match.
  await db
    .insertInto('write_grant')
    .values({
      id: 1,
      version: 1,
      owner: null,
      owner_kind: 'app',
      intent: null,
      intent_by: null,
      heartbeat_at: null,
      granted_at: null,
      ttl_ms: 10000,
      denied_reason: null,
    })
    .execute();

  await db
    .insertInto('change_versions')
    .values(CHANGE_DOMAINS.map((domain) => ({ domain, version: 0 })))
    .execute();

  //// TAG TIMESTAMP TRIGGERS ////
  await sql`
    CREATE TRIGGER trg_tags_modified_at_insert
    AFTER INSERT ON tags
    BEGIN
      UPDATE tags
      SET modified_at = ${TAG_MODIFIED_AT}
      WHERE id = NEW.id;
    END;
  `.execute(db);

  // The guard keeps the trigger non-recursive when it writes modified_at itself
  // (also safe when PRAGMA recursive_triggers is ON).
  await sql`
    CREATE TRIGGER trg_tags_modified_at_update
    AFTER UPDATE ON tags
    WHEN NEW.modified_at = OLD.modified_at
    BEGIN
      UPDATE tags
      SET modified_at = ${TAG_MODIFIED_AT}
      WHERE id = NEW.id;
    END;
  `.execute(db);

  // Runs before the foreign key cascades remove sub_tags/tag_implications rows,
  // so surviving parents and tags that implied the deleted tag get bumped.
  await sql`
    CREATE TRIGGER trg_tags_modified_at_before_delete
    BEFORE DELETE ON tags
    BEGIN
      UPDATE tags
      SET modified_at = ${TAG_MODIFIED_AT}
      WHERE id IN (
        SELECT tag_id FROM sub_tags WHERE sub_tag_id = OLD.id
        UNION
        SELECT tag_id FROM tag_implications WHERE implied_tag_id = OLD.id
      );
    END;
  `.execute(db);

  // Compensates the foreign key cascades on file_tags/location_tags, which do
  // not fire their own triggers unless recursive triggers are enabled.
  await sql`
    CREATE TRIGGER trg_tags_delete_domains
    AFTER DELETE ON tags
    BEGIN
      UPDATE change_versions
      SET version = version + 1
      WHERE domain IN ('file_tags', 'location_tags');
    END;
  `.execute(db);

  //// TAG CHILD TABLE TIMESTAMP TRIGGERS ////
  for (const table of TAG_CHILD_TABLES) {
    await sql`
      CREATE TRIGGER ${sql.id(`trg_${table}_modified_at_insert`)}
      AFTER INSERT ON ${sql.table(table)}
      BEGIN
        UPDATE tags
        SET modified_at = ${TAG_MODIFIED_AT}
        WHERE id = NEW.tag_id;
      END;
    `.execute(db);

    await sql`
      CREATE TRIGGER ${sql.id(`trg_${table}_modified_at_update`)}
      AFTER UPDATE ON ${sql.table(table)}
      BEGIN
        UPDATE tags
        SET modified_at = ${TAG_MODIFIED_AT}
        WHERE id IN (NEW.tag_id, OLD.tag_id);
      END;
    `.execute(db);

    await sql`
      CREATE TRIGGER ${sql.id(`trg_${table}_modified_at_delete`)}
      AFTER DELETE ON ${sql.table(table)}
      BEGIN
        UPDATE tags
        SET modified_at = ${TAG_MODIFIED_AT}
        WHERE id = OLD.tag_id;
      END;
    `.execute(db);
  }

  //// DOMAIN VERSION TRIGGERS ////
  for (const domain of CHANGE_DOMAINS) {
    await sql`
      CREATE TRIGGER ${sql.id(`trg_change_versions_${domain}_insert`)}
      AFTER INSERT ON ${sql.table(domain)}
      BEGIN
        UPDATE change_versions
        SET version = version + 1
        WHERE domain = ${sql.lit(domain)};
      END;
    `.execute(db);

    await sql`
      CREATE TRIGGER ${sql.id(`trg_change_versions_${domain}_update`)}
      AFTER UPDATE ON ${sql.table(domain)}
      BEGIN
        UPDATE change_versions
        SET version = version + 1
        WHERE domain = ${sql.lit(domain)};
      END;
    `.execute(db);

    await sql`
      CREATE TRIGGER ${sql.id(`trg_change_versions_${domain}_delete`)}
      AFTER DELETE ON ${sql.table(domain)}
      BEGIN
        UPDATE change_versions
        SET version = version + 1
        WHERE domain = ${sql.lit(domain)};
      END;
    `.execute(db);
  }
}

export async function down(db: Kysely<any>): Promise<void> {
  const triggerNames = [
    'trg_tags_modified_at_insert',
    'trg_tags_modified_at_update',
    'trg_tags_modified_at_before_delete',
    'trg_tags_delete_domains',
    ...TAG_CHILD_TABLES.flatMap((table) => EVENT_KINDS.map((event) => `trg_${table}_modified_at_${event}`)),
    ...CHANGE_DOMAINS.flatMap((domain) => EVENT_KINDS.map((event) => `trg_change_versions_${domain}_${event}`)),
  ];

  for (const triggerName of triggerNames) {
    await sql`DROP TRIGGER IF EXISTS ${sql.id(triggerName)}`.execute(db);
  }

  await db.schema.dropIndex('idx_tags_modified_at').execute();
  await db.schema.alterTable('tags').dropColumn('modified_at').execute();
  await db.schema.dropTable('change_versions').execute();
  await db.schema.dropTable('write_grant').execute();
}
