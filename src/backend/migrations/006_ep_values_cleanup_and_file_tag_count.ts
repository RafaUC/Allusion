/* eslint-disable prettier/prettier */
import { Kysely, sql } from 'kysely';

/**
 * Migration to clean up Extra Property storage and persist explicit tag counts:
 * - Drop the unused timestamp_value column from ep_values (timestamps reuse number_value).
 * - Replace the three full-column value indexes with partial composite indexes
 *   keyed by ep_id, so NULL rows are not indexed and property lookups stay indexed.
 * - Add files.tag_count and backfill it from explicit file_tags rows.
 */
export async function up(db: Kysely<any>): Promise<void> {
  // ep_values cleanup: remove the old indexes before dropping the timestamp column.
  await db.schema.dropIndex('idx_ep_values_text_value').execute();
  await db.schema.dropIndex('idx_ep_values_number_value').execute();
  await db.schema.dropIndex('idx_ep_values_timestamp_value').execute();
  await db.schema.alterTable('ep_values').dropColumn('timestamp_value').execute();

  // Only non-NULL typed rows are indexed, led by ep_id for property filters and sorts.
  await sql`
    CREATE INDEX idx_ep_values_ep_text ON ep_values(ep_id, text_value)
    WHERE text_value IS NOT NULL;
  `.execute(db);
  await sql`
    CREATE INDEX idx_ep_values_ep_number ON ep_values(ep_id, number_value)
    WHERE number_value IS NOT NULL;
  `.execute(db);

  // files.tag_count: explicit tags only (virtual location tags are not stored in file_tags).
  await db.schema
    .alterTable('files')
    .addColumn('tag_count', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();
  await sql`
    UPDATE files
    SET tag_count = (
      SELECT COUNT(*) FROM file_tags WHERE file_tags.file_id = files.id
    )
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('files').dropColumn('tag_count').execute();

  await db.schema.dropIndex('idx_ep_values_ep_text').execute();
  await db.schema.dropIndex('idx_ep_values_ep_number').execute();
  await db.schema.alterTable('ep_values').addColumn('timestamp_value', 'timestamp').execute();
  await db.schema.createIndex('idx_ep_values_text_value').on('ep_values').column('text_value').execute();
  await db.schema.createIndex('idx_ep_values_number_value').on('ep_values').column('number_value').execute();
  await db.schema.createIndex('idx_ep_values_timestamp_value').on('ep_values').column('timestamp_value').execute();
}
