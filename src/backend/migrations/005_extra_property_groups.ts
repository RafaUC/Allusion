import { Kysely, Migration } from 'kysely';

import { AllusionDB_SQL } from '../schemaTypes';

export async function up(db: Kysely<AllusionDB_SQL>): Promise<void> {
  await db.schema
    .alterTable('extra_properties')
    .addColumn('is_group', 'boolean', (column) => column.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<AllusionDB_SQL>): Promise<void> {
  await db.schema.alterTable('extra_properties').dropColumn('is_group').execute();
}

export default { up, down } satisfies Migration;
