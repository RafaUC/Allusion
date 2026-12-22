import { Kysely, sql } from 'kysely';

import { AllusionDB_SQL, WriteGrant } from './schemaTypes';

/*
Shared write grant protocol vocabulary, database helpers and grant CAS
operations. Consumed by the backend write gate, the grant repository and the
renderer protocol service, so it must stay free of Electron and DOM imports.
*/

const LOG_SCOPE = '[WriteProtocol]';

export const PROTOCOL_VERSION = 1;
export const GRANT_TTL_MS = 30_000;
export const GRANT_HEARTBEAT_MS = 5_000;
export const GRANT_INTENT_POLL_MS = 250;
export const GRANT_INTENT_TIMEOUT_MS = 15_000;
export const APP_OWNER_PREFIX = 'app:';
export const EXTERNAL_OWNER_PREFIX = 'ext:';

/** Domains tracked by change_versions; tags use tags.modified_at instead. */
export const CHANGE_DOMAINS = [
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
] as const;

export type ChangeDomain = (typeof CHANGE_DOMAINS)[number];
export type ChangeVersions = Record<ChangeDomain, number>;

export type Actor = 'app' | 'external';

export type WriteRefusalReason =
  | 'grant-other'
  | 'grant-stale'
  | 'grant-missing'
  | 'protocol-unavailable';

export type WriteRefusal = {
  operation: string;
  entity: string;
  ids: string[];
  count: number;
  reason: WriteRefusalReason;
};

export type WriteAccess = {
  allowed: boolean;
  legacy: boolean;
  owner: string | null;
  reason?: WriteRefusalReason;
};

export type ProtocolInitOptions = {
  actor: Actor;
  owner: string;
};

export type ProtocolStateSnapshot = {
  appOwner: string;
  owner: string | null;
  ownerKind: Actor;
  intent: string | null;
  intentBy: string | null;
  heartbeatAt: number | null;
  grantedAt: number | null;
  ttlMs: number;
  deniedReason: string | null;
  protocolVersion: number | null;
};

export type GrantClaimParams = {
  owner: string;
  ownerKind: Actor;
  now?: number;
  ttlMs?: number;
  allowTakeover?: boolean;
};

// --- Owner helpers ---

export function appOwner(instanceId: string): string {
  return `${APP_OWNER_PREFIX}${instanceId}`;
}

export function externalOwner(runId: string): string {
  return `${EXTERNAL_OWNER_PREFIX}${runId}`;
}

/** Metadata only; authorization never depends on the owner kind. */
export function ownerKind(owner: string | null): Actor | null {
  if (owner === null) {
    return null;
  }
  if (owner.startsWith(APP_OWNER_PREFIX)) {
    return 'app';
  }
  if (owner.startsWith(EXTERNAL_OWNER_PREFIX)) {
    return 'external';
  }
  return null;
}

export function isGrantStale(grant: WriteGrant, now: number): boolean {
  return (
    grant.owner === null || grant.heartbeatAt === null || grant.heartbeatAt + grant.ttlMs <= now
  );
}

// --- Database reads ---

export async function hasWriteProtocolSchema(db: Kysely<AllusionDB_SQL>): Promise<boolean> {
  const result = await sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'write_grant'
  `.execute(db);
  return result.rows.length > 0;
}

export async function readProtocolVersion(db: Kysely<AllusionDB_SQL>): Promise<number | null> {
  try {
    if (!(await hasWriteProtocolSchema(db))) {
      return null;
    }
    const grant = await readGrant(db);
    return grant?.version ?? null;
  } catch (error) {
    console.warn(`${LOG_SCOPE} read-protocol-version:failed`, { error });
    return null;
  }
}

export async function readGrant(db: Kysely<AllusionDB_SQL>): Promise<WriteGrant | undefined> {
  return db.selectFrom('writeGrant').selectAll().where('id', '=', 1).executeTakeFirst();
}

/**
 * Participant-agnostic write check. Legacy databases without the protocol
 * schema stay writable, and the function never rejects so the backend gate can
 * refuse quietly.
 */
export async function checkWriteAccess(
  db: Kysely<AllusionDB_SQL>,
  configuredOwner: string,
  now: number = Date.now(),
): Promise<WriteAccess> {
  try {
    if (!(await hasWriteProtocolSchema(db))) {
      return { allowed: true, legacy: true, owner: null };
    }
    const grant = await readGrant(db);
    if (!grant) {
      return { allowed: false, legacy: false, owner: null, reason: 'grant-missing' };
    }
    const stale = isGrantStale(grant, now);
    if (grant.owner === configuredOwner) {
      return stale
        ? { allowed: false, legacy: false, owner: grant.owner, reason: 'grant-stale' }
        : { allowed: true, legacy: false, owner: grant.owner };
    }
    return {
      allowed: false,
      legacy: false,
      owner: grant.owner,
      reason: stale ? 'grant-stale' : 'grant-other',
    };
  } catch (error) {
    console.warn(`${LOG_SCOPE} check-write-access:failed`, { error });
    return { allowed: false, legacy: false, owner: null, reason: 'protocol-unavailable' };
  }
}

export async function readChangeVersions(db: Kysely<AllusionDB_SQL>): Promise<ChangeVersions> {
  const versions = Object.fromEntries(
    CHANGE_DOMAINS.map((domain) => [domain, 0]),
  ) as ChangeVersions;
  const rows = await db.selectFrom('changeVersions').select(['domain', 'version']).execute();
  for (const row of rows) {
    if (row.domain in versions) {
      versions[row.domain as ChangeDomain] = row.version;
    }
  }
  return versions;
}

export async function readDomainVersion(
  db: Kysely<AllusionDB_SQL>,
  domain: ChangeDomain,
): Promise<number> {
  const row = await db
    .selectFrom('changeVersions')
    .select('version')
    .where('domain', '=', domain)
    .executeTakeFirst();
  return row?.version ?? 0;
}

export async function readMaxTagModifiedAt(db: Kysely<AllusionDB_SQL>): Promise<number> {
  const row = await db
    .selectFrom('tags')
    .select((eb) => eb.fn.max('modifiedAt').as('maxModifiedAt'))
    .executeTakeFirst();
  return Number(row?.maxModifiedAt ?? 0);
}

// --- Grant CAS operations ---
// Each operation runs in a transaction so the ownership check and the write
// are atomic against other connections.

export async function claimGrant(
  db: Kysely<AllusionDB_SQL>,
  params: GrantClaimParams,
): Promise<boolean> {
  const now = params.now ?? Date.now();
  return db.transaction().execute(async (trx) => {
    const grant = await readGrant(trx);
    if (!grant) {
      return false;
    }
    const canClaim =
      grant.owner === null ||
      grant.owner === params.owner ||
      (isGrantStale(grant, now) && params.allowTakeover !== false);
    if (!canClaim) {
      return false;
    }
    let query = trx
      .updateTable('writeGrant')
      .set({
        owner: params.owner,
        ownerKind: params.ownerKind,
        heartbeatAt: now,
        grantedAt: now,
        ttlMs: params.ttlMs ?? grant.ttlMs,
        intent: null,
        intentBy: null,
        deniedReason: null,
      })
      .where('id', '=', 1);
    query =
      grant.owner === null
        ? query.where('owner', 'is', null)
        : query.where('owner', '=', grant.owner);
    const result = await query.executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  });
}

export async function requestGrantIntent(
  db: Kysely<AllusionDB_SQL>,
  params: { intentBy: string; now?: number },
): Promise<boolean> {
  const now = params.now ?? Date.now();
  return db.transaction().execute(async (trx) => {
    const grant = await readGrant(trx);
    if (!grant || grant.owner === null || grant.owner.startsWith(EXTERNAL_OWNER_PREFIX)) {
      return false;
    }
    if (isGrantStale(grant, now)) {
      return false;
    }
    if (grant.intent !== null && grant.intentBy !== params.intentBy) {
      return false;
    }
    const result = await trx
      .updateTable('writeGrant')
      .set({ intent: 'request-write', intentBy: params.intentBy })
      .where('id', '=', 1)
      .where('owner', '=', grant.owner)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  });
}

export async function clearGrantIntent(
  db: Kysely<AllusionDB_SQL>,
  params: { intentBy: string },
): Promise<void> {
  await db
    .updateTable('writeGrant')
    .set({ intent: null, intentBy: null })
    .where('id', '=', 1)
    .where('intentBy', '=', params.intentBy)
    .execute();
}

export async function denyGrantRequest(
  db: Kysely<AllusionDB_SQL>,
  params: { intentBy: string; reason: string },
): Promise<void> {
  await db
    .updateTable('writeGrant')
    .set({ intent: null, intentBy: null, deniedReason: params.reason })
    .where('id', '=', 1)
    .where('intentBy', '=', params.intentBy)
    .execute();
}

export async function grantWriteAccess(
  db: Kysely<AllusionDB_SQL>,
  params: { fromOwner: string; toOwner: string; toKind: Actor; now?: number; ttlMs?: number },
): Promise<boolean> {
  const now = params.now ?? Date.now();
  return db.transaction().execute(async (trx) => {
    const grant = await readGrant(trx);
    if (!grant) {
      return false;
    }
    const result = await trx
      .updateTable('writeGrant')
      .set({
        owner: params.toOwner,
        ownerKind: params.toKind,
        heartbeatAt: now,
        grantedAt: now,
        ttlMs: params.ttlMs ?? grant.ttlMs,
        intent: null,
        intentBy: null,
        deniedReason: null,
      })
      .where('id', '=', 1)
      .where('owner', '=', params.fromOwner)
      .where('intent', '=', 'request-write')
      .where('intentBy', '=', params.toOwner)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  });
}

export async function heartbeatGrant(
  db: Kysely<AllusionDB_SQL>,
  params: { owner: string; now?: number },
): Promise<boolean> {
  const now = params.now ?? Date.now();
  return db.transaction().execute(async (trx) => {
    const grant = await readGrant(trx);
    if (!grant || grant.owner !== params.owner || isGrantStale(grant, now)) {
      return false;
    }
    const result = await trx
      .updateTable('writeGrant')
      .set({ heartbeatAt: now })
      .where('id', '=', 1)
      .where('owner', '=', params.owner)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  });
}

export async function releaseGrant(
  db: Kysely<AllusionDB_SQL>,
  params: { owner: string; releaseToKind?: Actor; now?: number },
): Promise<boolean> {
  const now = params.now ?? Date.now();
  return db.transaction().execute(async (trx) => {
    const grant = await readGrant(trx);
    if (!grant) {
      return false;
    }
    if (grant.owner !== params.owner && !isGrantStale(grant, now)) {
      return false;
    }
    let query = trx
      .updateTable('writeGrant')
      .set({
        owner: null,
        ownerKind: params.releaseToKind ?? 'app',
        intent: null,
        intentBy: null,
        deniedReason: null,
        heartbeatAt: null,
        grantedAt: null,
      })
      .where('id', '=', 1);
    query =
      grant.owner === null
        ? query.where('owner', 'is', null)
        : query.where('owner', '=', grant.owner);
    const result = await query.executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  });
}
