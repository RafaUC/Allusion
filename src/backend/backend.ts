import {
  AllusionDB_SQL,
  deserializeBoolean,
  deserializeDate,
  EpValues,
  Files,
  LocationNodes,
  Locations,
  LocationTags,
  serializeBoolean,
  serializeDate,
  SubLocations,
  TagAliases,
  TagImplications,
  ExtraProperties as DbExtraProperties,
  SavedSearches,
  SearchCriteria,
  FileTags,
  SubTags,
  SearchGroups,
  TagPalettes,
  TagPaletteItems,
} from './schemaTypes';
import {
  Kysely,
  Transaction,
  SqliteDialect,
  ParseJSONResultsPlugin,
  CamelCasePlugin,
  sql,
  SelectQueryBuilder,
  SqlBool,
  ExpressionBuilder,
  OrderByDirection,
  AnyColumn,
  Insertable,
  Expression,
  RawBuilder,
  Selectable,
} from 'kysely';
import { kyselyLogger, migrateToLatest, PAD_STRING_LENGTH } from './config';
import { DataStorage } from 'src/api/data-storage';
import {
  OrderBy,
  OrderDirection,
  ConditionDTO,
  StringOperatorType,
  NumberOperatorType,
  ArrayOperatorType,
  ExtraPropertyOperatorType,
  isNumberOperator,
  isStringOperator,
  PropertyKeys,
  StringProperties,
  SearchConjunction,
  ConditionGroupDTO,
  PaginationDirection,
  Cursor,
  IndexableType,
} from 'src/api/data-storage-search';
import {
  ExtraProperties,
  ExtraPropertyDTO,
  ExtraPropertyType,
  GroupFileRankOptions,
  GroupFileRankUpdate,
  normalizeExtraPropertyDTO,
} from 'src/api/extraProperty';
import { FileDTO, FileStats } from 'src/api/file';
import { FileSearchDTO, SearchGroupDTO } from 'src/api/file-search';
import { generateId, ID } from 'src/api/id';
import { LocationDTO, SubLocationDTO } from 'src/api/location';
import { ROOT_LOCATIONS_TAG_ID, ROOT_TAG_ID, TagDTO } from 'src/api/tag';
import { jsonArrayFrom } from 'kysely/helpers/sqlite';
import { IS_DEV } from 'common/process';
import {
  appOwner,
  baseProtocolSnapshot,
  checkWriteAccess,
  GRANT_HEARTBEAT_MS,
  GRANT_INTENT_POLL_MS,
  ProtocolInitOptions,
  ProtocolStateSnapshot,
  readChangeVersions,
  readMaxTagModifiedAt,
  WriteGrantRepository,
  WriteRefusal,
  WriteRefusalReason,
} from './writeProtocol';
import { UpdateObject } from 'kysely/dist/cjs/parser/update-set-parser';
import { TagPaletteDTO } from 'src/api/tagPalette';
import type BetterSqlite3 from 'better-sqlite3';

const nodeRequire: NodeJS.Require = require;
const SQLite = nodeRequire('better-sqlite3'); // this is really bad, we should be moving it out of the renderer
// Use to debug perfomance.
const USE_TIMING_PROXY = IS_DEV;
const USE_QUERY_LOGGER = false ? IS_DEV : false;

type FileEpValueRow = Pick<EpValues, 'fileId' | 'epId' | 'textValue' | 'numberValue'>;

export default class Backend implements DataStorage {
  readonly MAX_VARS!: number;
  #db!: Kysely<AllusionDB_SQL>;
  #sqlite?: BetterSqlite3.Database;
  #dbPath!: string;
  #notifyChange!: () => void;
  #restoreEmpty!: () => Promise<void>;
  /** Write protocol configuration; when absent every write is allowed (legacy behaviour). */
  #protocol?: Required<ProtocolInitOptions>;
  #onWriteRefused?: (refusal: WriteRefusal) => void;
  #protocolOwner: string = '';
  #grantRepository?: WriteGrantRepository;
  #protocolListeners = new Map<number, (snapshot: ProtocolStateSnapshot) => void>();
  #nextProtocolListenerId = 0;
  #protocolHeartbeatTimer?: ReturnType<typeof setInterval>;
  #protocolWatcherTimer?: ReturnType<typeof setInterval>;
  #lastProtocolDataVersion = -1;
  #lastProtocolSnapshotJson = '';
  #isProtocolPolling = false;
  #isProtocolHeartbeating = false;
  // Seed used to have deterministic order when order by random
  #seed: number = generateSeed();

  constructor() {
    // Must call init() before using to init the properties.
    const tracked = createWriteTrackingProxy(this);
    return USE_TIMING_PROXY ? createTimingProxy(tracked) : tracked;
  }

  async init(
    dbPath: string,
    jsonToImport: string | undefined,
    notifyChange: () => void,
    restoreEmpty: () => Promise<void>,
    mode: 'default' | 'migrate' | 'readonly' = 'default',
    protocol?: ProtocolInitOptions,
    onWriteRefused?: (refusal: WriteRefusal) => void,
  ): Promise<void> {
    console.info(`SQLite3: Initializing database "${dbPath}"...`);
    // For some reason, if initializing the better-sqlite3 db with readonly true, later when disposing the instance,
    // it does not remove the WAL files, which is bothersome to leave in the backup directory.
    //const isReadOnly = mode === 'readonly';
    const database = new SQLite(dbPath, { timeout: 50000 }) as BetterSqlite3.Database; //, readonly: isReadOnly });
    this.#sqlite = database;

    // HACK Use a padded string to do natural sorting
    database.function('pad_string', { deterministic: true }, PadString);
    database.function('stable_hash', { deterministic: true }, stableHash);
    // SQLite's built-in lower() only handles ASCII, so non-ASCII text (e.g. a capitalized "Привет")
    // would never match a JS-lowercased search value. Use JS lowercasing on both sides instead.
    database.function('lower_unicode', { deterministic: true }, lowerUnicode);

    const dialect = new SqliteDialect({ database });
    const db = new Kysely<AllusionDB_SQL>({
      dialect: dialect,
      plugins: [new ParseJSONResultsPlugin(), new CamelCasePlugin()],
      log: USE_QUERY_LOGGER ? kyselyLogger : undefined, // Used only for debugging.
    });

    // Instead of initializing this through the constructor, set the class properties here,
    // this allows us to use the class as a worker having async await calls at init.
    this.#db = db;
    this.#dbPath = dbPath;
    this.#notifyChange = notifyChange;
    this.#restoreEmpty = restoreEmpty;
    this.#protocolOwner = protocol?.owner ?? appOwner(generateId());
    this.#protocol = protocol ? { actor: protocol.actor, owner: this.#protocolOwner } : undefined;
    this.#onWriteRefused = onWriteRefused;
    (this as any).MAX_VARS = await getSqliteMaxVariables(db);

    // Run migrations if required
    if (mode === 'default' || mode === 'migrate') {
      await migrateToLatest(db, { jsonToImport });
    }
    this.#grantRepository = new WriteGrantRepository(db);

    if (mode === 'migrate' || mode === 'readonly') {
      return;
    }
    // Configure PRAGMA settings (these can create WAL/SHM files)
    // Enable WAL mode to not wait for writes and optimize database
    await sql`PRAGMA journal_mode = WAL;`.execute(db);
    await sql`PRAGMA case_sensitive_like = ON;`.execute(db);
    await sql`PRAGMA synchronous = NORMAL;`.execute(db);
    await sql`PRAGMA temp_store = MEMORY;`.execute(db);
    await sql`PRAGMA automatic_index = ON;`.execute(db);
    await sql`PRAGMA cache_size = -64000;`.execute(db);
    await sql`PRAGMA OPTIMIZE;`.execute(db);

    // Create Root Tags if not exists.
    const rootTag = await db
      .selectFrom('tags')
      .selectAll()
      .where('id', '=', ROOT_TAG_ID)
      .executeTakeFirst();
    if (!rootTag) {
      await db
        .insertInto('tags')
        .values({
          id: ROOT_TAG_ID,
          name: 'Root',
          dateAdded: serializeDate(new Date()),
          color: '',
          isHidden: serializeBoolean(false),
          isVisibleInherited: serializeBoolean(false),
          description: '',
          isHeader: serializeBoolean(false),
          fileCount: 0,
          isFileCountDirty: serializeBoolean(true),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
    const rootLocationTag = await db
      .selectFrom('tags')
      .selectAll()
      .where('id', '=', ROOT_LOCATIONS_TAG_ID)
      .executeTakeFirst();
    if (!rootLocationTag) {
      await db
        .insertInto('tags')
        .values({
          id: ROOT_LOCATIONS_TAG_ID,
          name: 'Root Locations Tag',
          dateAdded: serializeDate(new Date()),
          color: '',
          isHidden: serializeBoolean(false),
          isVisibleInherited: serializeBoolean(false),
          description: '',
          isHeader: serializeBoolean(false),
          fileCount: 0,
          isFileCountDirty: serializeBoolean(true),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }

  async setSeed(seed?: number): Promise<void> {
    this.#seed = seed ?? generateSeed();
  }

  /**
   * Write gate. Reads the grant from the database on every call so a grant lost
   * to another process is detected on the next write. Never throws: a failing
   * check refuses the write and a failing refusal callback is logged only.
   */
  async #requireWriteAccess(
    operation: string,
    entity: string,
    ids: ID[] = [],
    count: number = ids.length,
  ): Promise<boolean> {
    if (!this.#protocol) {
      return true;
    }
    let allowed = false;
    let reason: WriteRefusalReason = 'protocol-unavailable';
    try {
      const access = await checkWriteAccess(this.#db, this.#protocol.owner);
      allowed = access.allowed;
      reason = access.reason ?? 'protocol-unavailable';
    } catch (error) {
      console.error('SQLite: Write access check failed', error);
      allowed = false;
    }
    if (allowed) {
      return true;
    }
    const refusal: WriteRefusal = { operation, entity, ids, count, reason };
    console.warn('SQLite: Write refused', refusal);
    if (this.#onWriteRefused) {
      try {
        this.#onWriteRefused(refusal);
      } catch (error) {
        console.error('SQLite: Write refusal callback failed', error);
      }
    }
    return false;
  }

  /**
   * Waits until every tracked mutating backend call has settled. Used by the
   * write protocol before handing the grant over or releasing it.
   */
  async waitForPendingWrites(timeoutMs: number = PENDING_WRITES_TIMEOUT_MS): Promise<void> {
    const tracker = writeTrackers.get(this);
    if (!tracker) {
      return;
    }
    const deadline = Date.now() + timeoutMs;
    while (tracker.pending.size > 0) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        // The timeout is the failure reported to the caller, so a write that
        // rejected while another was still pending does not resurface later.
        tracker.errors.length = 0;
        throw new Error(`Timed out waiting for ${tracker.pending.size} pending backend writes`);
      }
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Timed out waiting for pending backend writes')),
          remaining,
        );
      });
      try {
        await Promise.race([Promise.allSettled(Array.from(tracker.pending)), timeout]);
      } catch (error) {
        tracker.errors.length = 0;
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }
    if (tracker.errors.length > 0) {
      const [error] = tracker.errors;
      tracker.errors.length = 0;
      throw error;
    }
  }

  getProtocolOwner(): string {
    return this.#protocolOwner;
  }

  async getProtocolSnapshot(): Promise<ProtocolStateSnapshot> {
    const snapshot = await this.#readProtocolSnapshot();
    this.#syncProtocolHeartbeat(snapshot);
    return snapshot;
  }

  async claimProtocolGrant(): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('claim', (repository) =>
      repository.claimApp(this.#protocolOwner),
    );
  }

  async requestProtocolIntent(): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('request-intent', (repository) =>
      repository.requestIntent(this.#protocolOwner),
    );
  }

  async clearProtocolIntent(): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('clear-intent', (repository) =>
      repository.clearIntent(this.#protocolOwner),
    );
  }

  async grantProtocolWrite(toOwner: string): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('grant', (repository) =>
      repository.grantToExternal(this.#protocolOwner, toOwner),
    );
  }

  async denyProtocolGrant(reason: string): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('deny', (repository) => repository.denyPendingIntent(reason));
  }

  async releaseProtocolGrant(): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('release', (repository) =>
      repository.releaseOwner(this.#protocolOwner),
    );
  }

  async reclaimProtocolGrant(): Promise<ProtocolStateSnapshot> {
    return this.#runProtocolOperation('reclaim', (repository) =>
      repository.claimApp(this.#protocolOwner),
    );
  }

  subscribeProtocolSnapshot(listener: (snapshot: ProtocolStateSnapshot) => void): number {
    const listenerId = ++this.#nextProtocolListenerId;
    this.#protocolListeners.set(listenerId, listener);
    if (this.#protocolWatcherTimer === undefined) {
      this.#protocolWatcherTimer = setInterval(() => {
        void this.#pollProtocolDataVersion();
      }, GRANT_INTENT_POLL_MS);
    }
    return listenerId;
  }

  unsubscribeProtocolSnapshot(listenerId: number): void {
    this.#protocolListeners.delete(listenerId);
    if (this.#protocolListeners.size === 0 && this.#protocolWatcherTimer !== undefined) {
      clearInterval(this.#protocolWatcherTimer);
      this.#protocolWatcherTimer = undefined;
    }
  }

  /** Releases protocol state and closes the SQLite connection so the database file can be replaced. */
  async close(): Promise<void> {
    if (!this.#sqlite) {
      return;
    }
    try {
      await this.closeProtocol();
    } finally {
      if (this.#sqlite.open) {
        this.#sqlite.close();
      }
      this.#sqlite = undefined;
      this.#grantRepository = undefined;
    }
  }

  /** Stops protocol timers and releases this session's grant when unloaded. */
  async closeProtocol(): Promise<void> {
    if (this.#protocolHeartbeatTimer !== undefined) {
      clearInterval(this.#protocolHeartbeatTimer);
      this.#protocolHeartbeatTimer = undefined;
    }
    if (this.#protocolWatcherTimer !== undefined) {
      clearInterval(this.#protocolWatcherTimer);
      this.#protocolWatcherTimer = undefined;
    }
    this.#protocolListeners.clear();
    if (!this.#grantRepository) {
      return;
    }
    try {
      const snapshot = await this.#grantRepository.readSnapshot(this.#protocolOwner);
      if (snapshot.intentBy === this.#protocolOwner) {
        await this.#grantRepository.clearIntent(this.#protocolOwner);
      }
      if (snapshot.owner !== this.#protocolOwner) {
        return;
      }
      await this.#grantRepository.releaseOwner(this.#protocolOwner);
    } catch (error) {
      console.error('SQLite: Write grant release failed', error);
    }
  }

  async #readProtocolSnapshot(): Promise<ProtocolStateSnapshot> {
    if (!this.#grantRepository) {
      return baseProtocolSnapshot(this.#protocolOwner);
    }
    return this.#grantRepository.readSnapshot(this.#protocolOwner);
  }

  async #runProtocolOperation(
    label: string,
    action: (repository: WriteGrantRepository) => Promise<unknown>,
  ): Promise<ProtocolStateSnapshot> {
    try {
      if (this.#grantRepository) {
        await action(this.#grantRepository);
      }
    } catch (error) {
      console.warn(`SQLite: Write grant ${label} failed`, error);
    }
    return this.#publishProtocolSnapshot(true);
  }

  async #publishProtocolSnapshot(force: boolean): Promise<ProtocolStateSnapshot> {
    const snapshot = await this.#readProtocolSnapshot();
    this.#syncProtocolHeartbeat(snapshot);
    const serialized = JSON.stringify(snapshot);
    if (!force && serialized === this.#lastProtocolSnapshotJson) {
      return snapshot;
    }
    this.#lastProtocolSnapshotJson = serialized;
    this.#notifyProtocolSnapshot(snapshot);
    return snapshot;
  }

  #notifyProtocolSnapshot(snapshot: ProtocolStateSnapshot): void {
    for (const listener of Array.from(this.#protocolListeners.values())) {
      try {
        listener(snapshot);
      } catch (error) {
        console.error('SQLite: Write grant snapshot listener failed', error);
      }
    }
  }

  #syncProtocolHeartbeat(snapshot: ProtocolStateSnapshot): void {
    const ownsFreshGrant =
      snapshot.owner === this.#protocolOwner &&
      snapshot.heartbeatAt !== null &&
      snapshot.heartbeatAt + snapshot.ttlMs > Date.now();
    if (ownsFreshGrant) {
      if (this.#protocolHeartbeatTimer === undefined) {
        this.#protocolHeartbeatTimer = setInterval(() => {
          void this.#runProtocolHeartbeat();
        }, GRANT_HEARTBEAT_MS);
      }
      return;
    }
    if (this.#protocolHeartbeatTimer !== undefined) {
      clearInterval(this.#protocolHeartbeatTimer);
      this.#protocolHeartbeatTimer = undefined;
    }
  }

  async #runProtocolHeartbeat(): Promise<void> {
    if (this.#isProtocolHeartbeating || !this.#grantRepository) {
      return;
    }
    this.#isProtocolHeartbeating = true;
    try {
      const alive = await this.#grantRepository.heartbeat(this.#protocolOwner);
      if (alive) {
        return;
      }
      if (this.#protocolHeartbeatTimer !== undefined) {
        clearInterval(this.#protocolHeartbeatTimer);
        this.#protocolHeartbeatTimer = undefined;
      }
      console.warn('SQLite: Write grant heartbeat lost', { owner: this.#protocolOwner });
      await this.#publishProtocolSnapshot(true);
    } catch (error) {
      console.error('SQLite: Write grant heartbeat failed', error);
    } finally {
      this.#isProtocolHeartbeating = false;
    }
  }

  async #pollProtocolDataVersion(): Promise<void> {
    if (this.#isProtocolPolling || !this.#grantRepository) {
      return;
    }
    this.#isProtocolPolling = true;
    try {
      const dataVersion = await this.#grantRepository.readDataVersion();
      if (dataVersion < 0 || dataVersion === this.#lastProtocolDataVersion) {
        return;
      }
      this.#lastProtocolDataVersion = dataVersion;
      await this.#publishProtocolSnapshot(false);
    } catch (error) {
      console.error('SQLite: Write grant watcher failed', error);
    } finally {
      this.#isProtocolPolling = false;
    }
  }

  async fetchTags(ids?: ID[]): Promise<TagDTO[]> {
    console.info('SQLite: Fetching tags...', ids ? { ids: ids.length } : undefined);
    return this.queryTags(ids);
  }

  async fetchTagsModifiedSince(modifiedAt: number): Promise<TagDTO[]> {
    console.info('SQLite: Fetching tags modified since...', modifiedAt);
    return this.queryTags(undefined, modifiedAt);
  }

  async fetchMaxTagModifiedAt(): Promise<number> {
    return readMaxTagModifiedAt(this.#db);
  }

  async fetchChangeVersions(): Promise<Record<string, number>> {
    const versions = await readChangeVersions(this.#db);
    return { ...versions };
  }

  /** Shared tag query used by the full, id-filtered and modified-since reads. */
  private async queryTags(ids?: ID[], modifiedSince?: number): Promise<TagDTO[]> {
    if (ids !== undefined && ids.length === 0) {
      return [];
    }
    let query = this.#db
      .selectFrom('tags')
      .selectAll('tags')
      .select((eb) => [
        jsonArrayFrom(
          eb
            .selectFrom('subTags')
            .select('subTags.subTagId')
            .whereRef('subTags.tagId', '=', 'tags.id')
            .orderBy('subTags.idx'),
        ).as('subTags'),
        jsonArrayFrom(
          eb
            .selectFrom('tagImplications')
            .select('tagImplications.impliedTagId')
            .whereRef('tagImplications.tagId', '=', 'tags.id'),
        ).as('impliedTags'),
        jsonArrayFrom(
          eb
            .selectFrom('tagAliases')
            .select('tagAliases.alias')
            .whereRef('tagAliases.tagId', '=', 'tags.id'),
        ).as('aliases'),
      ]);
    if (ids !== undefined) {
      query = query.where('tags.id', 'in', ids);
    }
    if (modifiedSince !== undefined) {
      query = query.where('tags.modifiedAt', '>', modifiedSince);
    }
    return (
      (await query.execute())
        // convert data into TagDTO format
        .map((dbTag) => ({
          id: dbTag.id,
          name: dbTag.name,
          dateAdded: deserializeDate(dbTag.dateAdded),
          color: dbTag.color,
          subTags: dbTag.subTags.map((st) => st.subTagId),
          impliedTags: dbTag.impliedTags.map((it) => it.impliedTagId),
          isHidden: deserializeBoolean(dbTag.isHidden),
          isVisibleInherited: deserializeBoolean(dbTag.isVisibleInherited),
          isHeader: deserializeBoolean(dbTag.isHeader),
          aliases: dbTag.aliases.map((a) => a.alias),
          description: dbTag.description,
          fileCount: dbTag.fileCount,
          isFileCountDirty: deserializeBoolean(dbTag.isFileCountDirty),
        }))
    );
  }

  /**
   * Loads the tags of the given files: explicit assignments first, then the
   * virtual location tags derived from each file's directory path. Both reads
   * are scoped to the requested page of files, so the cost depends on the page
   * size instead of the whole library. IDs are batched because the pagination
   * size is user-configurable and can exceed SQLite's variable limit.
   */
  async #loadFileTags(fileIds: ID[]): Promise<Map<ID, ID[]>> {
    const tagsByFile = new Map<ID, ID[]>();
    if (fileIds.length === 0) {
      return tagsByFile;
    }
    const appendTag = (fileId: ID, tagId: ID): void => {
      const tags = tagsByFile.get(fileId);
      if (tags) {
        tags.push(tagId);
      } else {
        tagsByFile.set(fileId, [tagId]);
      }
    };
    const batchSize = computeBatchSize(this.MAX_VARS, { fileId: '' });

    for (let offset = 0; offset < fileIds.length; offset += batchSize) {
      const batch = fileIds.slice(offset, offset + batchSize);
      // Explicit tags stored in file_tags for this batch of files.
      const explicitTags = await this.#db
        .selectFrom('fileTags')
        .select(['fileId', 'tagId'])
        .where('fileId', 'in', batch)
        .orderBy('fileId')
        .orderBy('tagId')
        .execute();
      for (const row of explicitTags) {
        appendTag(row.fileId, row.tagId);
      }
      // Virtual location tags driven by the directory_path index: every location
      // node whose path matches a file's directory path adds its node id as a tag
      // id (location tag ids share the location node id).
      const locationTags = await this.#db
        .selectFrom('files')
        .innerJoin('locationNodes', 'locationNodes.path', 'files.directoryPath')
        .select(['files.id as fileId', 'locationNodes.id as tagId'])
        .where('files.id', 'in', batch)
        .orderBy('files.id')
        .orderBy('locationNodes.id')
        .execute();
      for (const row of locationTags) {
        appendTag(row.fileId, row.tagId);
      }
    }

    return tagsByFile;
  }

  /**
   * Loads Extra Property rows for the given files. Values live in one sparse
   * table with nullable typed columns, so only the matching page of files is
   * queried; timestamps reuse the numeric column. IDs are batched to stay
   * within SQLite's variable limit for arbitrarily large page sizes.
   */
  async #loadFileExtraProperties(fileIds: ID[]): Promise<Map<ID, FileEpValueRow[]>> {
    const valuesByFile = new Map<ID, FileEpValueRow[]>();
    if (fileIds.length === 0) {
      return valuesByFile;
    }
    const batchSize = computeBatchSize(this.MAX_VARS, { fileId: '' });

    for (let offset = 0; offset < fileIds.length; offset += batchSize) {
      const batch = fileIds.slice(offset, offset + batchSize);
      // Extra Property values for this batch of files.
      const rows = await this.#db
        .selectFrom('epValues')
        .select(['fileId', 'epId', 'textValue', 'numberValue'])
        .where('fileId', 'in', batch)
        .orderBy('fileId')
        .orderBy('epId')
        .execute();
      for (const row of rows) {
        const values = valuesByFile.get(row.fileId);
        if (values) {
          values.push(row);
        } else {
          valuesByFile.set(row.fileId, [row]);
        }
      }
    }

    return valuesByFile;
  }

  /** Builds the DTOs for a page of file rows and their resolved relations. */
  async #mapFilesWithRelations(dbFiles: Selectable<Files>[]): Promise<FileDTO[]> {
    if (dbFiles.length === 0) {
      return [];
    }
    const fileIds = dbFiles.map((dbFile) => dbFile.id);
    const tagsByFile = await this.#loadFileTags(fileIds);
    const extraPropertiesByFile = await this.#loadFileExtraProperties(fileIds);
    return dbFiles.map((dbFile) =>
      mapToDTO(dbFile, tagsByFile.get(dbFile.id) ?? [], extraPropertiesByFile.get(dbFile.id) ?? []),
    );
  }

  async queryFiles<Q extends SelectQueryBuilder<any, any, any>>(
    criteria: ConditionGroupDTO<FileDTO> = { conjunction: 'and', children: [] },
    pagOptions: PaginationOptions,
    modifyQuery?: (qb: Q) => Q,
  ): Promise<FileDTO[]> {
    pagOptions.seed = this.#seed;
    // Page query: filters, cursor ordering and limit only read columns of the
    // files table and relation subqueries, so tags and Extra Property values
    // are resolved after pagination for the returned files only.
    let query: SelectQueryBuilder<AllusionDB_SQL, 'files', Selectable<Files>>;
    query = this.#db.selectFrom('files').selectAll('files');
    query = applyFileFilters(query, criteria);
    query = await applyPagination(this.#db, query, pagOptions);
    if (modifyQuery) {
      query = modifyQuery(query as any) as SelectQueryBuilder<
        AllusionDB_SQL,
        'files',
        Selectable<Files>
      >;
    }

    const dbFiles = await query.execute();
    const files = await this.#mapFilesWithRelations(dbFiles);
    const shouldReverse = pagOptions.pagination === 'before' && pagOptions.cursor !== undefined;
    return shouldReverse ? files.reverse() : files;
  }

  async fetchFiles(
    order: OrderBy<FileDTO>,
    fileOrder: OrderDirection,
    useNaturalOrdering: boolean,
    limit?: number,
    pagination?: PaginationDirection,
    cursor?: Cursor,
    extraPropertyID?: ID,
  ): Promise<FileDTO[]> {
    console.info('SQLite: Fetching all files...', { cursor });
    return this.queryFiles(undefined, {
      order,
      direction: fileOrder,
      useNaturalOrdering,
      limit,
      pagination,
      cursor,
      extraPropertyID,
    });
  }

  async searchFiles(
    criteria: ConditionGroupDTO<FileDTO> | undefined,
    order: OrderBy<FileDTO>,
    fileOrder: OrderDirection,
    useNaturalOrdering: boolean,
    limit?: number,
    pagination?: PaginationDirection,
    cursor?: Cursor,
    extraPropertyID?: ID,
  ): Promise<FileDTO[]> {
    console.info('SQLite: Searching files...', { cursor, criteria });
    return this.queryFiles(criteria, {
      order,
      direction: fileOrder,
      useNaturalOrdering,
      limit,
      pagination,
      cursor,
      extraPropertyID,
    });
  }

  async fetchFilesByID(ids: ID[]): Promise<FileDTO[]> {
    console.info('SQLite: Fetching files by ID...', ids);
    return this.queryFiles(undefined, { order: 'dateAdded' }, (query) =>
      query.where('id', 'in', ids),
    );
  }

  async fetchFilesByKey(key: keyof FileDTO, values: IndexableType): Promise<FileDTO[]> {
    console.info('SQLite: Fetching files by key...', key, values);
    if (!['tags', 'extraProperties', 'extraPropertyIDs'].includes(key)) {
      if (!Array.isArray(values)) {
        values = [values as string | number | Date];
      }
      return this.queryFiles(undefined, { order: 'dateAdded' }, (query) =>
        query.where(key, 'in', values),
      );
    }
    console.error('fetchFilesByKey error: Key or values not supported.');
    return [];
  }

  async fetchLocations(): Promise<LocationDTO[]> {
    console.info('SQLite: Fetching locations...');
    /** Map to quicly find a node and his parent <nodeId, nodeInsatnce, parentId>  */
    const locationNodesMap = new Map<ID, [{ subLocations: SubLocationDTO[] }, ID | null]>();
    const locations: LocationDTO[] = (
      await this.#db
        .selectFrom('locations')
        .innerJoin('locationNodes as node', 'node.id', 'locations.nodeId')
        .selectAll()
        .select((eb) => [
          jsonArrayFrom(
            eb
              .selectFrom('locationTags')
              .select('locationTags.tagId')
              .whereRef('locationTags.nodeId', '=', 'locations.nodeId'),
          ).as('tags'),
        ])
        .execute()
    ).map((dbLoc) => {
      // convert data into LocationDTO format
      const lc: LocationDTO = {
        id: dbLoc.id,
        path: dbLoc.path,
        dateAdded: deserializeDate(dbLoc.dateAdded),
        subLocations: [],
        tags: dbLoc.tags.map((t) => t.tagId),
        index: dbLoc.idx,
        isWatchingFiles: deserializeBoolean(dbLoc.isWatchingFiles),
      };
      locationNodesMap.set(dbLoc.id, [lc, dbLoc.parentId]);
      return lc;
    });
    const subLocations: SubLocationDTO[] = (
      await this.#db
        .selectFrom('subLocations')
        .innerJoin('locationNodes as node', 'node.id', 'subLocations.nodeId')
        .selectAll()
        .select((eb) => [
          jsonArrayFrom(
            eb
              .selectFrom('locationTags')
              .select('locationTags.tagId')
              .whereRef('locationTags.nodeId', '=', 'subLocations.nodeId'),
          ).as('tags'),
        ])
        .execute()
    ).map((dbLoc) => {
      // convert data into SubLocationDTO format
      const slc: SubLocationDTO = {
        id: dbLoc.id,
        path: dbLoc.path,
        subLocations: [],
        tags: dbLoc.tags.map((t) => t.tagId),
        isExcluded: deserializeBoolean(dbLoc.isExcluded),
      };
      locationNodesMap.set(dbLoc.id, [slc, dbLoc.parentId]);
      return slc;
    });
    // Insert sublocations into their parents
    for (const subLocation of subLocations) {
      const parent = locationNodesMap.get(locationNodesMap.get(subLocation.id)?.[1] ?? '')?.[0];
      if (parent) {
        parent.subLocations.push(subLocation);
      }
    }
    return locations;
  }

  async fetchSearches(): Promise<FileSearchDTO[]> {
    console.info('SQLite: Fetching saved searches...');
    const groupsMap = new Map<ID, SearchGroupDTO & { parentGroupId: ID | null }>();
    // 1. Fetch searches
    const savedSearches = await this.#db.selectFrom('savedSearches').selectAll().execute();
    if (!savedSearches.length) {
      return [];
    }
    const savedSearchIds = savedSearches.map((s) => s.id);

    // 2. Fetch groups
    const dbGroups = await this.#db
      .selectFrom('searchGroups')
      .select(['id', 'name', 'savedSearchId', 'parentGroupId', 'idx', 'conjunction'])
      .where('savedSearchId', 'in', savedSearchIds)
      .orderBy('savedSearchId')
      .orderBy('parentGroupId')
      .orderBy('idx')
      .execute();

    for (const grp of dbGroups) {
      groupsMap.set(grp.id, {
        id: grp.id,
        name: grp.name,
        conjunction: grp.conjunction,
        children: [],
        parentGroupId: grp.parentGroupId,
      });
    }

    // 3. Fetch criteria
    const dbCriteria = await this.#db
      .selectFrom('searchCriteria')
      .select(['id', 'groupId', 'idx', 'key', 'valueType', 'operator', 'jsonValue'])
      .where('groupId', 'in', Array.from(groupsMap.keys()))
      .orderBy('groupId')
      .orderBy('idx')
      .execute();

    // 4. Attach criteria to their groups
    for (const crit of dbCriteria) {
      const parent = groupsMap.get(crit.groupId);
      if (!parent) {
        continue;
      }

      parent.children.push({
        id: crit.id,
        key: crit.key,
        operator: crit.operator,
        valueType: crit.valueType,
        value:
          // the ParseJSONResultsPlugin already parses the arrays but not strings
          crit.valueType === 'string' ? JSON.parse(crit.jsonValue as string) : crit.jsonValue,
      });
    }

    // Attach child groups to their parents
    const rootGroupsBySearch = new Map<ID, SearchGroupDTO>();

    for (const [groupId, group] of groupsMap) {
      if (group.parentGroupId) {
        const parent = groupsMap.get(group.parentGroupId);
        if (parent) {
          parent.children.push(group);
        }
      } else {
        // Root group
        const dbGroup = dbGroups.find((g) => g.id === groupId);
        if (dbGroup) {
          rootGroupsBySearch.set(dbGroup.savedSearchId, group);
        }
      }
    }

    // 6. Build final DTOs
    const searches: FileSearchDTO[] = savedSearches.map((search) => ({
      id: search.id,
      name: search.name,
      index: search.idx,
      rootGroup: rootGroupsBySearch.get(search.id) ?? {
        id: 'root-' + search.id,
        name: 'root-' + search.name,
        conjunction: 'and',
        children: [],
      },
    }));

    return searches;
  }

  async fetchExtraProperties(): Promise<ExtraPropertyDTO[]> {
    console.info('SQLite: Fetching extra properties...');
    const eProperties = (
      await this.#db.selectFrom('extraProperties').selectAll().orderBy('name').execute()
    ).map(
      (dbEp): ExtraPropertyDTO =>
        normalizeExtraPropertyDTO({
          id: dbEp.id,
          type: dbEp.type,
          name: dbEp.name,
          dateAdded: deserializeDate(dbEp.dateAdded),
          isGroup: deserializeBoolean(dbEp.isGroup),
        }),
    );
    return eProperties;
  }

  async fetchTagPalettes(): Promise<TagPaletteDTO[]> {
    console.info('SQLite: Fetching tag palettes...');
    const palettes = await this.#db
      .selectFrom('tagPalettes')
      .selectAll('tagPalettes')
      .select((eb) => [
        jsonArrayFrom(
          eb
            .selectFrom('tagPaletteItems')
            .select('tagPaletteItems.tagId')
            .whereRef('tagPaletteItems.paletteId', '=', 'tagPalettes.id')
            .orderBy('tagPaletteItems.idx'),
        ).as('items'),
      ])
      .orderBy('tagPalettes.idx')
      .execute();

    return palettes.map((p) => ({
      id: p.id,
      name: p.name,
      index: p.idx,
      tags: p.items.map((item) => item.tagId),
    }));
  }

  async createTag(tag: TagDTO): Promise<void> {
    console.info('SQLite: Creating tag...', tag);
    return this.upsertTag(tag);
  }

  // Creates many files at once, and checks for duplicates in the path they are in
  async createFilesFromPath(path: string, filesDTO: FileDTO[]): Promise<void> {
    console.info('SQLite: Creating files...', path, filesDTO.length);
    if (
      !(await this.#requireWriteAccess(
        'createFilesFromPath',
        'files',
        filesDTO.map((file) => file.id),
        filesDTO.length,
      ))
    ) {
      return;
    }

    if (filesDTO.length === 0) {
      return;
    }
    const { files } = normalizeFiles(filesDTO);
    const FILES_BATCH_SIZE = computeBatchSize(this.MAX_VARS, files[0]);
    await this.#db.transaction().execute(async (trx) => {
      for (let i = 0; i < files.length; i += FILES_BATCH_SIZE) {
        const batch = files.slice(i, i + FILES_BATCH_SIZE);
        try {
          await trx
            .insertInto('files')
            .values(batch)
            .onConflict((oc) => oc.doNothing())
            .execute();
        } catch (error) {
          console.error(`Failed to insert files batch at index ${i}:`, error);
        }
      }
    });
    this.#notifyChange();
    console.info('SQLite: Files created successfully', { path, count: filesDTO.length });
  }

  async createLocation(location: LocationDTO): Promise<void> {
    console.info('SQLite: Creating location...', { location });
    return this.upsertLocation(location);
  }

  async createSearch(search: FileSearchDTO): Promise<void> {
    console.info('SQLite: Creating search...', { search });
    return this.upsertSearch(search);
  }

  async createExtraProperty(extraProperty: ExtraPropertyDTO): Promise<void> {
    console.info('SQLite: Creating extra property...', { extraProperty });
    return this.upsertExtraProperty(extraProperty);
  }

  async createTagPalette(palette: TagPaletteDTO): Promise<void> {
    console.info('SQLite: Creating tag palette...', { palette });
    return this.upsertTagPalette(palette);
  }

  async saveTag(tag: TagDTO): Promise<void> {
    console.info('SQLite: Saving tag...', { tag });
    return this.upsertTag(tag);
  }

  async upsertTag(tag: TagDTO): Promise<void> {
    if (!(await this.#requireWriteAccess('upsertTag', 'tags', [tag.id], 1))) {
      return;
    }
    const { tagIds, tags, subTags, tagImplications, tagAliases } = normalizeTags([tag]);
    if (tags.length === 0) {
      return;
    }
    await this.#db.transaction().execute(async (trx) => {
      await trx.deleteFrom('subTags').where('tagId', 'in', tagIds).execute();
      await trx.deleteFrom('tagImplications').where('tagId', 'in', tagIds).execute();
      await trx.deleteFrom('tagAliases').where('tagId', 'in', tagIds).execute();
      await upsertTable(this.MAX_VARS, trx, 'tags', tags, ['id'], ['dateAdded']);
      if (subTags.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'subTags', subTags, ['tagId', 'subTagId']);
      }
      if (tagImplications.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'tagImplications', tagImplications, ['tagId', 'impliedTagId']); // eslint-disable-line prettier/prettier
      }
      if (tagAliases.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'tagAliases', tagAliases, ['tagId', 'alias']);
      }
    });
    this.#notifyChange();
  }

  async saveFiles(filesDTO: FileDTO[]): Promise<void> {
    console.info('SQLite: Saving files...', { filesDTO });
    if (
      !(await this.#requireWriteAccess(
        'saveFiles',
        'files',
        filesDTO.map((file) => file.id),
        filesDTO.length,
      ))
    ) {
      return;
    }
    if (filesDTO.length === 0) {
      return;
    }

    const { fileIds, files, fileTags, epVal } = normalizeFiles(filesDTO);

    // Compute batch sizes. To use the maximum number of vars SQLite can handle per query.
    const DELETE_BATCH_SIZE = this.MAX_VARS;
    const FILES_BATCH_SIZE = computeBatchSize(this.MAX_VARS, files[0]);
    const FILE_TAGS_BATCH_SIZE = computeBatchSize(this.MAX_VARS, fileTags[0]);
    const EP_VALUES_BATCH_SIZE = computeBatchSize(this.MAX_VARS, epVal[0]);

    await this.#db.transaction().execute(async (trx) => {
      // Create unique temp table names.
      const tempSuffix = generateId();
      const tempFiles = `files_temp_${tempSuffix}`;
      const tempFileTags = `file_tags_temp_${tempSuffix}`;
      const tempEpValues = `ep_values_temp_${tempSuffix}`;

      try {
        // Create temp tables form a copy of the actual tables.
        const fileKeys = Object.keys(files[0]);
        const fileColumns = sql.join(fileKeys.map((key) => sql.ref(key as string)));
        await sql`CREATE TEMP TABLE ${sql.id(
          tempFiles,
        )} AS SELECT ${fileColumns} FROM files WHERE 0`.execute(trx);
        await sql`CREATE TEMP TABLE ${sql.id(
          tempFileTags,
        )} AS SELECT * FROM file_tags WHERE 0`.execute(trx);
        await sql`CREATE TEMP TABLE ${sql.id(
          tempEpValues,
        )} AS SELECT * FROM ep_values WHERE 0`.execute(trx);
        // Insert files into temp files table
        for (let i = 0; i < files.length; i += FILES_BATCH_SIZE) {
          const batch = files.slice(i, i + FILES_BATCH_SIZE);
          await trx
            .insertInto(tempFiles as any)
            .values(batch)
            .execute();
        }
        // Delete previous fileTags and epValues, it is quicker to delete all from related files and insert them in bulk.
        if (fileIds.length > 0) {
          for (let i = 0; i < fileIds.length; i += DELETE_BATCH_SIZE) {
            const batchIds = fileIds.slice(i, i + DELETE_BATCH_SIZE);
            await trx.deleteFrom('fileTags').where('fileId', 'in', batchIds).execute();
            await trx.deleteFrom('epValues').where('fileId', 'in', batchIds).execute();
          }
        }
        // Insert fileTags into temp table
        if (fileTags.length > 0) {
          for (let i = 0; i < fileTags.length; i += FILE_TAGS_BATCH_SIZE) {
            const batch = fileTags.slice(i, i + FILE_TAGS_BATCH_SIZE);
            await trx
              .insertInto(tempFileTags as any)
              .values(batch)
              .execute();
          }
        }
        // Insert epValues into temp table
        if (epVal.length > 0) {
          for (let i = 0; i < epVal.length; i += EP_VALUES_BATCH_SIZE) {
            const batch = epVal.slice(i, i + EP_VALUES_BATCH_SIZE);
            await trx
              .insertInto(tempEpValues as any)
              .values(batch)
              .execute();
          }
        }
        // Transfer from temp tables
        // Upsert FILES
        upsertTable(
          this.MAX_VARS,
          trx,
          'files',
          sql`SELECT * FROM ${sql.id(tempFiles)} WHERE true`,
          ['id'],
          ['dateAdded'],
          files[0],
        );
        // Insert FileTags
        if (fileTags.length > 0) {
          await sql`
          INSERT INTO file_tags 
          SELECT * FROM ${sql.id(tempFileTags)}
        `.execute(trx);
        }
        // Insert EpValues
        if (epVal.length > 0) {
          await sql`
          INSERT INTO ep_values 
          SELECT * FROM ${sql.id(tempEpValues)}
        `.execute(trx);
        }
        console.info('SQLite: Files saved successfully');
      } finally {
        // Clean temp table.
        await sql`DROP TABLE IF EXISTS ${sql.id(tempFiles)}`.execute(trx);
        await sql`DROP TABLE IF EXISTS ${sql.id(tempFileTags)}`.execute(trx);
        await sql`DROP TABLE IF EXISTS ${sql.id(tempEpValues)}`.execute(trx);
      }
    });
    this.#notifyChange();
  }

  async updateGroupFileRanks(
    groupId: ID,
    updates: GroupFileRankUpdate[],
    options?: GroupFileRankOptions,
  ): Promise<void> {
    if (updates.length === 0) {
      return;
    }

    const fileIds = updates.map(({ fileId }) => fileId);
    if (new Set(fileIds).size !== fileIds.length) {
      throw new Error('Group rank updates cannot contain duplicate file IDs');
    }
    if (updates.some(({ rank }) => rank !== null && !Number.isFinite(rank))) {
      throw new Error('Group ranks must be finite numbers or null');
    }
    if (
      !(await this.#requireWriteAccess(
        'updateGroupFileRanks',
        'ep_values',
        fileIds,
        updates.length,
      ))
    ) {
      return;
    }

    await this.#db.transaction().execute(async (trx) => {
      const group = await trx
        .selectFrom('extraProperties')
        .select('type')
        .where('id', '=', groupId)
        .executeTakeFirst();
      if (!group || group.type !== ExtraPropertyType.number) {
        throw new Error('Group rank updates require a numeric Extra Property');
      }

      await applyGroupRankUpdates(trx, groupId, updates, options);
    });

    this.#notifyChange();
  }

  async saveLocation(location: LocationDTO): Promise<void> {
    console.info('SQLite: Saving location...', { location });
    return this.upsertLocation(location);
  }

  async upsertLocation(location: LocationDTO): Promise<void> {
    if (!(await this.#requireWriteAccess('upsertLocation', 'locations', [location.id], 1))) {
      return;
    }
    const { nodeIds, locationNodes, locations, subLocations, locationTags } = normalizeLocations([
      location,
    ]);
    if (locationNodes.length === 0) {
      return;
    }
    await this.#db.transaction().execute(async (trx) => {
      await trx.deleteFrom('locationTags').where('nodeId', 'in', nodeIds).execute();
      await trx.deleteFrom('locationNodes').where('parentId', 'in', nodeIds).execute();
      await upsertTable(this.MAX_VARS, trx, 'locationNodes', locationNodes, ['id']);
      if (locations.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'locations', locations, ['nodeId'], ['dateAdded']);
      }
      if (subLocations.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'subLocations', subLocations, ['nodeId']);
      }
      if (locationTags.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'locationTags', locationTags, ['nodeId', 'tagId']);
      }
    });
    this.#notifyChange();
  }

  async saveSearch(search: FileSearchDTO): Promise<void> {
    console.info('SQLite: Saving search...', { search });
    return this.upsertSearch(search);
  }

  async upsertSearch(search: FileSearchDTO): Promise<void> {
    if (!(await this.#requireWriteAccess('upsertSearch', 'searches', [search.id], 1))) {
      return;
    }
    const { savedSearchesIds, savedSearches, searchGroups, searchCriteria } =
      normalizeSavedSearches([search]);
    if (savedSearches.length === 0) {
      return;
    }
    await this.#db.transaction().execute(async (trx) => {
      await trx.deleteFrom('searchGroups').where('savedSearchId', 'in', savedSearchesIds).execute();
      await upsertTable(this.MAX_VARS, trx, 'savedSearches', savedSearches, ['id']);
      if (searchGroups.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'searchGroups', searchGroups, ['id']);
      }
      if (searchCriteria.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'searchCriteria', searchCriteria, ['id']);
      }
    });
    this.#notifyChange();
  }

  async saveExtraProperty(extraProperty: ExtraPropertyDTO): Promise<void> {
    console.info('SQLite: Saving extra property...', { extraProperty });
    return this.upsertExtraProperty(extraProperty);
  }

  async upsertExtraProperty(extraProperty: ExtraPropertyDTO): Promise<void> {
    if (
      !(await this.#requireWriteAccess(
        'upsertExtraProperty',
        'extra_properties',
        [extraProperty.id],
        1,
      ))
    ) {
      return;
    }
    const normalized = normalizeExtraPropertyDTO(extraProperty);
    if (normalized.isGroup === true && normalized.type !== ExtraPropertyType.number) {
      throw new Error('Only numeric Extra Properties can be groups');
    }
    const extraProperties: Insertable<DbExtraProperties>[] = [normalized].map((ep) => ({
      id: ep.id,
      type: ep.type,
      name: ep.name,
      dateAdded: serializeDate(ep.dateAdded),
      isGroup: serializeBoolean(ep.isGroup === true),
    }));
    await this.#db.transaction().execute(async (trx) => {
      await upsertTable(this.MAX_VARS, trx, 'extraProperties', extraProperties, ['id'], ['dateAdded']); // eslint-disable-line prettier/prettier
    });
    this.#notifyChange();
  }

  async saveTagPalette(palette: TagPaletteDTO): Promise<void> {
    console.info('SQLite: Saving tag palette...', { palette });
    return this.upsertTagPalette(palette);
  }

  async upsertTagPalette(palette: TagPaletteDTO): Promise<void> {
    if (!(await this.#requireWriteAccess('upsertTagPalette', 'tag_palettes', [palette.id], 1))) {
      return;
    }
    const { paletteIds, tagPalettes, tagPaletteItems } = normalizeTagPalettes([palette]);
    if (tagPalettes.length === 0) {
      return;
    }
    await this.#db.transaction().execute(async (trx) => {
      await trx.deleteFrom('tagPaletteItems').where('paletteId', 'in', paletteIds).execute();
      await upsertTable(this.MAX_VARS, trx, 'tagPalettes', tagPalettes, ['id']);
      if (tagPaletteItems.length > 0) {
        await upsertTable(this.MAX_VARS, trx, 'tagPaletteItems', tagPaletteItems, [
          'paletteId',
          'tagId',
          'idx',
        ]);
      }
    });

    this.#notifyChange();
  }

  async #getFileIdsForTags(tagIds: ID[], db: Kysely<AllusionDB_SQL> = this.#db): Promise<ID[]> {
    if (tagIds.length === 0) {
      return [];
    }
    const rows = await db
      .selectFrom('fileTags')
      .select('fileId')
      .distinct()
      .where('tagId', 'in', tagIds)
      .execute();
    return rows.map((row) => row.fileId);
  }

  async mergeTags(tagToBeRemoved: ID, tagToMergeWith: ID): Promise<void> {
    console.info('SQLite: Merging tags...', { tagToBeRemoved, tagToMergeWith });
    if (
      !(await this.#requireWriteAccess('mergeTags', 'tags', [tagToBeRemoved, tagToMergeWith], 2))
    ) {
      return;
    }

    await this.#db.transaction().execute(async (trx) => {
      const affectedFileIds = await this.#getFileIdsForTags([tagToBeRemoved], trx);
      // Merge in FileTags
      // first delete the records that would make a duplicate
      await trx
        .deleteFrom('fileTags')
        .where('tagId', '=', tagToBeRemoved)
        .where('fileId', 'in', (eb) =>
          eb.selectFrom('fileTags').select('fileId').where('tagId', '=', tagToMergeWith),
        )
        .execute();
      // Update the thag ids
      await trx
        .updateTable('fileTags')
        .set({ tagId: tagToMergeWith })
        .where('tagId', '=', tagToBeRemoved)
        .execute();
      // Merge in locationTags
      await trx
        .deleteFrom('locationTags')
        .where('tagId', '=', tagToBeRemoved)
        .where('nodeId', 'in', (eb) =>
          eb.selectFrom('locationTags').select('nodeId').where('tagId', '=', tagToMergeWith),
        )
        .execute();
      await trx
        .updateTable('locationTags')
        .set({ tagId: tagToMergeWith })
        .where('tagId', '=', tagToBeRemoved)
        .execute();

      // delete the tag
      await trx.deleteFrom('tags').where('id', '=', tagToBeRemoved).execute();
      await this.#refreshFileTagCounts(affectedFileIds, trx);
    });
    this.#notifyChange();
  }

  async removeTags(tags: ID[]): Promise<void> {
    console.info('SQLite: Removing tags...', { tags });
    if (!(await this.#requireWriteAccess('removeTags', 'tags', tags, tags.length))) {
      return;
    }
    // Cascade delte in other tables deleting from tags table.
    await this.#db.transaction().execute(async (trx) => {
      const affectedFileIds = await this.#getFileIdsForTags(tags, trx);
      await trx.deleteFrom('tags').where('id', 'in', tags).execute();
      await this.#refreshFileTagCounts(affectedFileIds, trx);
    });
    this.#notifyChange();
  }

  async removeFiles(files: ID[]): Promise<void> {
    console.info('SQLite: Removing files...', { files });
    if (!(await this.#requireWriteAccess('removeFiles', 'files', files, files.length))) {
      return;
    }
    // Cascade delte in other tables deleting from files table.
    await this.#db.deleteFrom('files').where('id', 'in', files).execute();
    this.#notifyChange();
  }

  async removeLocation(location: ID): Promise<void> {
    console.info('SQLite: Removing location...', { location });
    if (!(await this.#requireWriteAccess('removeLocation', 'locations', [location], 1))) {
      return;
    }
    // Cascade delte in other tables deleting from locationNodes table.
    await this.#db.deleteFrom('locationNodes').where('id', '=', location).execute();
    // Run VACUUM to free disk space after large deletions.
    await sql`VACUUM;`.execute(this.#db);
    this.#notifyChange();
  }

  async optimizeDatabase(): Promise<void> {
    console.info('SQLite: Optimize database and free space...');
    if (!(await this.#requireWriteAccess('optimizeDatabase', 'database', [], 0))) {
      return;
    }
    await sql`PRAGMA optimize;`.execute(this.#db);
    await sql`VACUUM;`.execute(this.#db);
    this.#notifyChange();
  }

  async removeSearch(search: ID): Promise<void> {
    console.info('SQLite: Removing search...', { search });
    if (!(await this.#requireWriteAccess('removeSearch', 'searches', [search], 1))) {
      return;
    }
    // Cascade delte in other tables deleting from savedSearches table.
    await this.#db.deleteFrom('savedSearches').where('id', '=', search).execute();
    this.#notifyChange();
  }

  async removeExtraProperties(extraPropertyIDs: ID[]): Promise<void> {
    console.info('SQLite: Removing extra properties...', { extraPropertyIDs });
    if (
      !(await this.#requireWriteAccess(
        'removeExtraProperties',
        'extra_properties',
        extraPropertyIDs,
        extraPropertyIDs.length,
      ))
    ) {
      return;
    }
    // Cascade delte in other tables deleting from extraProperties table.
    await this.#db.deleteFrom('extraProperties').where('id', 'in', extraPropertyIDs).execute();
    this.#notifyChange();
  }

  async removeTagPalettes(paletteIds: ID[]): Promise<void> {
    console.info('SQLite: Removing tag palettes...', { paletteIds });
    if (
      !(await this.#requireWriteAccess(
        'removeTagPalettes',
        'tag_palettes',
        paletteIds,
        paletteIds.length,
      ))
    ) {
      return;
    }
    // Cascade delte in tagPaletteItems deleting from tagPalettes table.
    await this.#db.deleteFrom('tagPalettes').where('id', 'in', paletteIds).execute();
    this.#notifyChange();
  }

  /**
   * Recomputes and persists explicit tag counts for the given files. For use by
   * external writers when they mutate file_tags directly; in-app tag mutations
   * use the private transactional helper below.
   */
  async refreshFileTagCounts(fileIds: ID[]): Promise<void> {
    if (fileIds.length === 0) {
      return;
    }
    if (
      !(await this.#requireWriteAccess('refreshFileTagCounts', 'files', fileIds, fileIds.length))
    ) {
      return;
    }
    await this.#refreshFileTagCounts(fileIds);
    this.#notifyChange();
  }

  /**
   * Recomputes explicit tag counts for the given files. Callers must invoke this
   * inside the same transaction as a file_tags mutation; external direct-SQLite
   * writers are responsible for keeping files.tag_count aligned themselves.
   */
  async #refreshFileTagCounts(fileIds: ID[], db: Kysely<AllusionDB_SQL> = this.#db): Promise<void> {
    if (fileIds.length === 0) {
      return;
    }
    const batchSize = computeBatchSize(this.MAX_VARS, { fileId: '' });
    for (let i = 0; i < fileIds.length; i += batchSize) {
      const batch = fileIds.slice(i, i + batchSize);
      await db
        .updateTable('files')
        .set({
          tagCount: sql<number>`(SELECT COUNT(*) FROM file_tags WHERE file_tags.file_id = files.id)`,
        })
        .where('id', 'in', batch)
        .execute();
    }
  }

  async addTagsToFiles(tagIds: ID[], criteria?: ConditionGroupDTO<FileDTO>): Promise<void> {
    console.info('SQLite: Add tags to filtered files...', { criteria, tagIds });
    if (!(await this.#requireWriteAccess('addTagsToFiles', 'file_tags', tagIds, tagIds.length))) {
      return;
    }
    const tagValues = tagIds.map((id) => `SELECT '${id}' as tag_id`).join(' UNION ALL ');

    await this.#db.transaction().execute(async (trx) => {
      const matchedFilesQuery = applyFileFilters(
        trx.selectFrom('files').select('files.id as fileId'),
        criteria,
      );
      const matchedFiles = await matchedFilesQuery.execute();
      const matchedFileIds = matchedFiles.map((row) => row.fileId);

      await trx
        .insertInto('fileTags')
        .columns(['fileId', 'tagId'])
        .expression(() => {
          return trx
            .selectFrom(matchedFilesQuery.as('matchedFiles'))
            .crossJoin(sql`(${sql.raw(tagValues)})`.as('tagValues'))
            .select(['matchedFiles.fileId', sql<number>`tag_values.tag_id`.as('tagId')])
            .where(sql<SqlBool>`true`);
        })
        .onConflict((oc) => oc.doNothing())
        .execute();

      await this.#refreshFileTagCounts(matchedFileIds, trx);
    });
  }

  async removeTagsFromFiles(tagIds: ID[], criteria?: ConditionGroupDTO<FileDTO>): Promise<void> {
    console.info('SQLite: Remove tags from filtered files...', { criteria, tagIds });
    if (
      !(await this.#requireWriteAccess('removeTagsFromFiles', 'file_tags', tagIds, tagIds.length))
    ) {
      return;
    }

    await this.#db.transaction().execute(async (trx) => {
      const matchedFilesQuery = applyFileFilters(
        trx.selectFrom('files').select('files.id'),
        criteria,
      );
      const matchedFiles = await matchedFilesQuery.execute();
      const matchedFileIds = matchedFiles.map((row) => row.id);

      await trx
        .deleteFrom('fileTags')
        .where('fileId', 'in', matchedFilesQuery)
        .where('tagId', 'in', tagIds)
        .execute();

      await this.#refreshFileTagCounts(matchedFileIds, trx);
    });
  }

  async clearTagsFromFiles(criteria?: ConditionGroupDTO<FileDTO>): Promise<void> {
    console.info('SQLite: Clear tags from filtered files...', { criteria });
    if (!(await this.#requireWriteAccess('clearTagsFromFiles', 'file_tags', [], 0))) {
      return;
    }

    await this.#db.transaction().execute(async (trx) => {
      const matchedFilesQuery = applyFileFilters(
        trx.selectFrom('files').select('files.id'),
        criteria,
      );
      const matchedFiles = await matchedFilesQuery.execute();
      const matchedFileIds = matchedFiles.map((row) => row.id);

      await trx.deleteFrom('fileTags').where('fileId', 'in', matchedFilesQuery).execute();

      await this.#refreshFileTagCounts(matchedFileIds, trx);
    });
  }

  async countFiles(
    options?: { files?: boolean; untagged?: boolean },
    criteria?: ConditionGroupDTO<FileDTO>,
  ): Promise<[fileCount: number | undefined, untaggedFileCount: number | undefined]> {
    console.info('SQLite: Counting files...', { options, criteria });
    const result: [number | undefined, number | undefined] = [undefined, undefined];
    if (options?.files) {
      let totalQuery = this.#db
        .selectFrom('files')
        .select(({ fn }) => fn.count<number>('files.id').as('count'));
      totalQuery = criteria ? applyFileFilters(totalQuery, criteria) : totalQuery;
      const totalResult = await totalQuery.executeTakeFirst();
      result[0] = totalResult?.count ?? 0;
    }

    if (options?.untagged) {
      let untaggedQuery = this.#db
        .selectFrom('files')
        .leftJoin('fileTags as ft', 'ft.fileId', 'files.id')
        .where('ft.fileId', 'is', null)
        .select(({ fn }) => fn.count<number>('files.id').as('count'));
      untaggedQuery = criteria ? applyFileFilters(untaggedQuery, criteria) : untaggedQuery;
      const untaggedResult = await untaggedQuery.executeTakeFirst();
      result[1] = untaggedResult?.count ?? 0;
    }
    return result;
  }

  /** Compare the given disk files with the database files for the given location. */
  async compareFiles(
    locationId: ID,
    diskFiles: FileStats[],
  ): Promise<{ createdStats: FileStats[]; missingFiles: FileDTO[] }> {
    console.info('SQLite: Comparing files against disk state...', {
      locationId,
      diskFiles: diskFiles.length,
    });
    const dbWithTemp = this.#db.withTables<{
      tempDiskFiles: Omit<FileStats, 'dateModified' | 'dateCreated'> & {
        dateModified: number;
        dateCreated: number;
      };
    }>();
    // first insert all missing files into a temp table for easier and db optimized querying
    // use unique table name for concurrency
    const tempSuffix = generateId();
    const tempDiskFilesName = `temp_disk_files_${tempSuffix}`;
    const tempDiskFiles = sql
      .table(tempDiskFilesName)
      .as('tempDiskFiles') as unknown as 'tempDiskFiles';

    await sql`
      CREATE TEMP TABLE ${sql.id(tempDiskFilesName)} (
        absolute_path   TEXT PRIMARY KEY,
        ino            TEXT NOT NULL,
        size           INTEGER NOT NULL,
        date_modified   INTEGER NOT NULL,
        date_created    INTEGER NOT NULL
      ) WITHOUT ROWID;
    `.execute(this.#db);

    const DISK_FILES_BATCH_SIZE = computeBatchSize(this.MAX_VARS, diskFiles[0]);
    await dbWithTemp.transaction().execute(async (trx) => {
      for (let i = 0; i < diskFiles.length; i += DISK_FILES_BATCH_SIZE) {
        const batch = [];
        const end = Math.min(i + DISK_FILES_BATCH_SIZE, diskFiles.length);
        for (let j = i; j < end; j++) {
          const f = diskFiles[j];
          batch.push({
            absolutePath: f.absolutePath,
            ino: f.ino,
            size: f.size,
            dateModified: serializeDate(f.dateModified),
            dateCreated: serializeDate(f.dateCreated),
          });
        }
        await trx
          .insertInto(tempDiskFilesName as 'tempDiskFiles')
          .values(batch)
          .execute();
      }
    });

    // find created files, (the ones present in disk but not in db)
    const createdStats: FileStats[] = (
      await dbWithTemp
        .selectFrom(tempDiskFiles)
        .leftJoin('files', (join) =>
          join
            .onRef('files.absolutePath', '=', 'tempDiskFiles.absolutePath')
            .on('files.locationId', '=', locationId),
        )
        .where('files.id', 'is', null)
        .selectAll('tempDiskFiles')
        .execute()
    ).map((df) => ({
      absolutePath: df.absolutePath,
      ino: df.ino,
      size: df.size,
      dateModified: deserializeDate(df.dateModified),
      dateCreated: deserializeDate(df.dateCreated),
    }));

    // find missing files, (the ones present in db but not in disk)
    const missingFiles = await this.queryFiles(
      undefined,
      { order: 'id' },
      (query: SelectQueryBuilder<AllusionDB_SQL & { tempDiskFiles: FileStats }, 'files', any>) => {
        return query
          .leftJoin(tempDiskFiles, (join) =>
            join.onRef('tempDiskFiles.absolutePath', '=', 'files.absolutePath'),
          )
          .where('files.locationId', '=', locationId)
          .where('tempDiskFiles.absolutePath', 'is', null);
      },
    );
    // clean temp table
    await sql`DROP TABLE IF EXISTS ${sql.id(tempDiskFilesName)}`.execute(this.#db);

    console.info('SQLite: Compare files result', {
      locationId,
      createdStats: createdStats.length,
      missingFiles: missingFiles.length,
    });
    console.debug('SQLite: Compare files detail sample', () => ({
      locationId,
      createdSample: createdStats.slice(0, 20),
      missingSample: missingFiles.slice(0, 20),
    }));

    return { createdStats, missingFiles };
  }

  /** Find possible matches in the database for the given missing files based on their metadata. */
  async findMissingDBMatches(
    missingFiles: FileDTO[],
  ): Promise<Array<[missingFileId: ID, dbMatch: FileDTO]>> {
    console.info('SQLite: Finding DB matches for missing files...', {
      missingFiles: missingFiles.length,
    });
    if (missingFiles.length === 0) {
      return [];
    }

    const dbWithTemp = this.#db.withTables<{
      tempMissingFiles: {
        id: string;
        name: string;
        ino: string;
        width: number | null;
        height: number | null;
        dateCreated: number;
      };
    }>();

    // first insert all missing files into a temp table for easier and db optimized querying
    // use unique table name for concurrency
    const tempMissingName = `temp_missing_files_${generateId()}`;
    const tempMissingFiles = sql
      .table(tempMissingName)
      .as('tempMissingFiles') as unknown as 'tempMissingFiles';

    await sql`
      CREATE TEMP TABLE ${sql.id(tempMissingName)} (
        id TEXT PRIMARY KEY,
        name TEXT,
        ino TEXT,
        width INTEGER,
        height INTEGER,
        date_created INTEGER
      ) WITHOUT ROWID;
    `.execute(this.#db);

    const BATCH_SIZE = computeBatchSize(this.MAX_VARS, missingFiles[0]);
    await dbWithTemp.transaction().execute(async (trx) => {
      for (let i = 0; i < missingFiles.length; i += BATCH_SIZE) {
        const batch = [];
        const end = Math.min(i + BATCH_SIZE, missingFiles.length);
        for (let j = i; j < end; j++) {
          const f = missingFiles[j];
          batch.push({
            id: f.id,
            name: f.name,
            ino: f.ino,
            width: f.width,
            height: f.height,
            dateCreated: serializeDate(f.dateCreated),
          });
        }
        await trx
          .insertInto(tempMissingName as 'tempMissingFiles')
          .values(batch)
          .execute();
      }
    });

    // Compare metadata of two files to determine whether the files are (likely to be) identical
    // same logic as areFilesIdenticalBesidesName but in DB for optimization to trasverse all files.
    const matches = await dbWithTemp
      .selectFrom(tempMissingFiles)
      .innerJoin('files', (join) =>
        join
          .onRef('files.id', '!=', 'tempMissingFiles.id')
          .on((eb) =>
            eb.or([
              eb('files.ino', '=', eb.ref('tempMissingFiles.ino')),
              eb.and([
                eb('files.width', '=', eb.ref('tempMissingFiles.width')),
                eb('files.height', '=', eb.ref('tempMissingFiles.height')),
                eb('files.dateCreated', '=', eb.ref('tempMissingFiles.dateCreated')),
              ]),
            ]),
          ),
      )
      .selectAll('files')
      .select(['tempMissingFiles.id as missingSourceId'])
      // prioritize matches by name first, then by id to have a stable order
      .orderBy('tempMissingFiles.id')
      .orderBy(sql`CASE WHEN files.name = ${sql.ref('tempMissingFiles.name')} THEN 0 ELSE 1 END`)
      .execute();

    // clean temp table
    await sql`DROP TABLE IF EXISTS ${sql.id(tempMissingName)}`.execute(this.#db);

    // multiple matches can be found for the same missing file, keep the best one (first by name)
    const uniqueMatches = new Map<ID, Selectable<Files>>();
    for (const row of matches) {
      if (!uniqueMatches.has(row.missingSourceId as ID)) {
        const { missingSourceId, ...fileData } = row;
        uniqueMatches.set(missingSourceId as ID, fileData);
      }
    }

    // Resolve tags and Extra Properties only for the matched files.
    const missingIds = Array.from(uniqueMatches.keys());
    const matchedFiles = await this.#mapFilesWithRelations(Array.from(uniqueMatches.values()));

    // return entries for compatibility with worker mode.
    const result: Array<[missingFileId: ID, dbMatch: FileDTO]> = missingIds.map(
      (missingId, index) => [missingId, matchedFiles[index]],
    );

    console.info('SQLite: Missing file DB matches resolved', {
      missingFiles: missingFiles.length,
      matches: result.length,
    });
    console.debug('SQLite: Missing file DB matches sample', () => result.slice(0, 50));

    return result;
  }

  async clear(): Promise<void> {
    console.info('SQLite: Clearing database...');
    if (!(await this.#requireWriteAccess('clear', 'database', [], 0))) {
      return;
    }
    /*
    const tables = await this.#db
      .selectFrom('sqlite_master' as any)
      .select('name')
      .where('type', '=', 'table')
      .where('name', 'not like', 'sqlite_%')
      .execute();

    for (const { name } of tables) {
      if (name === 'kysely_migration' || name === 'kysely_migration_lock') {
        continue;
      }
      await this.#db.deleteFrom(name as any).execute();
    } */

    // Empy the tables with a large database takes too long, instead create an emprty DB,
    // reinit and restore it at startup relying in the backup-scheduler checkAndRestoreDB behaviour.
    await this.#restoreEmpty();
  }
}

// Creates a proxy that tracks the promises of mutating Backend methods so the
// write protocol can drain them before a handover. Composable with the timing
// proxy and always active, unlike the dev-only timing wrapper.
const PENDING_WRITES_TIMEOUT_MS = 10_000;

/** Backend methods that persist data; tracked so a handover can drain them. */
const MUTATING_METHODS: ReadonlySet<string> = new Set([
  'createTag',
  'createFilesFromPath',
  'createLocation',
  'createSearch',
  'createExtraProperty',
  'createTagPalette',
  'saveTag',
  'upsertTag',
  'saveFiles',
  'saveLocation',
  'upsertLocation',
  'saveSearch',
  'upsertSearch',
  'saveExtraProperty',
  'upsertExtraProperty',
  'saveTagPalette',
  'upsertTagPalette',
  'mergeTags',
  'removeTags',
  'removeFiles',
  'removeLocation',
  'optimizeDatabase',
  'removeSearch',
  'removeExtraProperties',
  'removeTagPalettes',
  'addTagsToFiles',
  'removeTagsFromFiles',
  'clearTagsFromFiles',
  'clear',
]);

type WriteTracker = {
  pending: Set<Promise<void>>;
  errors: unknown[];
};

const writeTrackers = new WeakMap<object, WriteTracker>();

function createWriteTrackingProxy<T extends object>(obj: T): T {
  writeTrackers.set(obj, { pending: new Set(), errors: [] });
  return new Proxy(obj, {
    get(target, prop, receiver) {
      const original = Reflect.get(target, prop, receiver);
      if (typeof original !== 'function') {
        return original;
      }
      if (typeof prop !== 'string' || !MUTATING_METHODS.has(prop)) {
        return (...args: unknown[]) => original.apply(target, args);
      }
      const tracker = writeTrackers.get(target);
      return (...args: unknown[]) => {
        const result = original.apply(target, args);
        if (tracker) {
          const tracked = Promise.resolve(result) as Promise<void>;
          tracker.pending.add(tracked);
          // Observe settlement for the tracker without swallowing the
          // rejection the caller still receives through `result`.
          tracked.then(
            () => tracker.pending.delete(tracked),
            (error) => {
              tracker.pending.delete(tracked);
              tracker.errors.push(error);
            },
          );
        }
        return result;
      };
    },
  });
}

// Creates a proxy that wraps the Backend instance to log the execution time of its methods.
function createTimingProxy(obj: Backend): Backend {
  console.log('Creating timing proxy for Backend');
  return new Proxy(obj, {
    get(target, prop, receiver) {
      const original = Reflect.get(target, prop, receiver);
      if (typeof original === 'function') {
        return (...args: any[]) => {
          const startTime = performance.now();
          const result = original.apply(target, args);
          // Ensure both synchronous and asynchronous results are handled uniformly
          return Promise.resolve(result).then((res) => {
            const endTime = performance.now();
            console.log(`[Timing] ${String(prop)} took ${(endTime - startTime).toFixed(2)}ms`);
            return res;
          });
        };
      }
      return original;
    },
  });
}

function mapToDTO(dbFile: Selectable<Files>, tags: ID[], epValues: FileEpValueRow[]): FileDTO {
  // convert data into FileDTO format
  const extraPropertyIDs: ID[] = [];
  const extraProperties: ExtraProperties = {};
  for (const ep of epValues) {
    extraPropertyIDs.push(ep.epId);
    // Values are read directly from SQLite, so numeric values keep their native type.
    const val = ep.textValue ?? ep.numberValue;
    if (val !== null) {
      extraProperties[ep.epId] = val;
    }
  }
  return {
    id: dbFile.id,
    ino: dbFile.ino,
    locationId: dbFile.locationId,
    relativePath: dbFile.relativePath,
    absolutePath: dbFile.absolutePath,
    tagSorting: dbFile.tagSorting,
    tagCount: dbFile.tagCount,
    dateAdded: deserializeDate(dbFile.dateAdded),
    dateModified: deserializeDate(dbFile.dateModified),
    dateModifiedOS: deserializeDate(dbFile.dateModifiedOs),
    dateLastIndexed: deserializeDate(dbFile.dateLastIndexed),
    dateCreated: deserializeDate(dbFile.dateCreated),
    name: dbFile.name,
    extension: dbFile.extension,
    size: dbFile.size,
    width: dbFile.width,
    height: dbFile.height,
    tags,
    extraProperties: extraProperties,
  };
}

type GroupRankRow = {
  fileId: ID;
  numberValue: number | null;
};

function isFiniteGroupRank(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

async function getGroupRankRows(
  trx: Transaction<AllusionDB_SQL>,
  groupId: ID,
): Promise<GroupRankRow[]> {
  return trx
    .selectFrom('epValues')
    .select(['fileId', 'numberValue'])
    .where('epId', '=', groupId)
    .execute();
}

async function applyExplicitGroupRankUpdates(
  trx: Transaction<AllusionDB_SQL>,
  groupId: ID,
  updates: GroupFileRankUpdate[],
): Promise<void> {
  for (const { fileId, rank } of updates) {
    if (rank === null) {
      await trx
        .deleteFrom('epValues')
        .where('fileId', '=', fileId)
        .where('epId', '=', groupId)
        .execute();
      continue;
    }

    await trx
      .insertInto('epValues')
      .values({
        fileId,
        epId: groupId,
        textValue: null,
        numberValue: rank,
      })
      .onConflict((oc) =>
        oc.columns(['fileId', 'epId']).doUpdateSet({
          textValue: null,
          numberValue: rank,
        }),
      )
      .execute();
  }
}

function orderGroupRankRows(rows: GroupRankRow[], updates: GroupFileRankUpdate[]): GroupRankRow[] {
  const updateOrder = new Map<ID, number>();
  updates.forEach(({ fileId, rank }, index) => {
    if (rank !== null && !updateOrder.has(fileId)) {
      updateOrder.set(fileId, index);
    }
  });

  return [...rows].sort((a, b) => {
    const rankA = isFiniteGroupRank(a.numberValue) ? a.numberValue : Number.POSITIVE_INFINITY;
    const rankB = isFiniteGroupRank(b.numberValue) ? b.numberValue : Number.POSITIVE_INFINITY;
    if (rankA !== rankB) {
      return rankA < rankB ? -1 : 1;
    }

    const updateA = updateOrder.get(a.fileId);
    const updateB = updateOrder.get(b.fileId);
    if (updateA !== undefined || updateB !== undefined) {
      if (updateA !== undefined && updateB === undefined) {
        return -1;
      }
      if (updateA === undefined && updateB !== undefined) {
        return 1;
      }
      if (updateA !== undefined && updateB !== undefined && updateA !== updateB) {
        return updateA - updateB;
      }
    }

    return a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0;
  });
}

async function normalizeGroupRanks(
  trx: Transaction<AllusionDB_SQL>,
  groupId: ID,
  rows: GroupRankRow[],
  updates: GroupFileRankUpdate[],
): Promise<void> {
  const ordered = orderGroupRankRows(rows, updates);
  for (let index = 0; index < ordered.length; index++) {
    const row = ordered[index];
    const newRank = index + 1;
    if (row.numberValue !== newRank) {
      await trx
        .updateTable('epValues')
        .set({ numberValue: newRank })
        .where('fileId', '=', row.fileId)
        .where('epId', '=', groupId)
        .execute();
    }
  }
}

const MAX_GROUP_RANK_DECIMAL_PLACES = 6;
const MIN_GROUP_RANK_STEP = 0.5;

function splitDecimalNotation(value: number): { mantissa: string; exponent: number } {
  const text = Math.abs(value).toString();
  const exponentIndex = text.indexOf('e');
  return exponentIndex < 0
    ? { mantissa: text, exponent: 0 }
    : { mantissa: text.slice(0, exponentIndex), exponent: Number(text.slice(exponentIndex + 1)) };
}

function getDecimalPlaces(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const { mantissa, exponent } = splitDecimalNotation(value);
  const fractionLength = mantissa.split('.')[1]?.length ?? 0;
  return Math.max(0, fractionLength - exponent);
}

interface ScaledDecimalBound {
  floor: number;
  ceil: number;
}

function getScaledDecimalBound(value: number, precision: number): ScaledDecimalBound | undefined {
  const { mantissa, exponent } = splitDecimalNotation(value);
  const [integerPart, fractionPart = ''] = mantissa.split('.');
  const digits = `${integerPart}${fractionPart}`.replace(/^0+(?=\d)/, '');
  const decimalPlaces = fractionPart.length - exponent;

  let magnitudeFloor: number;
  let magnitudeCeil: number;
  if (decimalPlaces <= precision) {
    const magnitude = Number(digits + '0'.repeat(precision - decimalPlaces));
    if (!Number.isSafeInteger(magnitude)) {
      return undefined;
    }
    magnitudeFloor = magnitude;
    magnitudeCeil = magnitude;
  } else {
    const droppedDigits = decimalPlaces - precision;
    const wholeDigits = digits.slice(0, -droppedDigits) || '0';
    const fractionDigits = digits.slice(-droppedDigits);
    magnitudeFloor = Number(wholeDigits);
    if (!Number.isSafeInteger(magnitudeFloor)) {
      return undefined;
    }
    magnitudeCeil = magnitudeFloor + (/[1-9]/.test(fractionDigits) ? 1 : 0);
    if (!Number.isSafeInteger(magnitudeCeil)) {
      return undefined;
    }
  }

  return value < 0
    ? { floor: -magnitudeCeil, ceil: -magnitudeFloor }
    : { floor: magnitudeFloor, ceil: magnitudeCeil };
}

function getDecimalRanksAfterRaw(
  left: number,
  right: number | undefined,
  count: number,
): number[] | undefined {
  const ranks: number[] = [];
  let previous = left;
  for (let index = 1; index <= count; index++) {
    let rank: number;
    if (right === undefined) {
      const step = Math.max(0.5, Math.abs(previous) * Number.EPSILON);
      rank = previous + step;
    } else {
      const fraction = index / (count + 1);
      const distance = right - left;
      rank = Number.isFinite(distance)
        ? left + distance * fraction
        : left * (1 - fraction) + right * fraction;
    }
    if (!Number.isFinite(rank) || rank <= previous || (right !== undefined && rank >= right)) {
      return undefined;
    }
    ranks.push(rank);
    previous = rank;
  }
  return ranks;
}

function getDecimalRanksAfter(
  left: number,
  right: number | undefined,
  count: number,
): number[] | undefined {
  const initialPrecision = Math.min(
    MAX_GROUP_RANK_DECIMAL_PLACES,
    Math.max(1, getDecimalPlaces(left), right === undefined ? 0 : getDecimalPlaces(right)),
  );

  for (let precision = initialPrecision; precision <= MAX_GROUP_RANK_DECIMAL_PLACES; precision++) {
    const leftBound = getScaledDecimalBound(left, precision);
    if (leftBound === undefined) {
      return getDecimalRanksAfterRaw(left, right, count);
    }

    const scale = 10 ** precision;
    if (right === undefined) {
      const step = Math.max(Math.round(MIN_GROUP_RANK_STEP * scale), 1);
      const firstStepIndex = Math.floor(leftBound.floor / step) + 1;
      const ranks: number[] = [];
      for (let index = 0; index < count; index++) {
        const scaled = (firstStepIndex + index) * step;
        if (!Number.isSafeInteger(scaled)) {
          return getDecimalRanksAfterRaw(left, right, count);
        }
        const rank = scaled / scale;
        if (!Number.isFinite(rank) || rank <= left) {
          return undefined;
        }
        ranks.push(rank);
      }
      return ranks;
    }

    const rightBound = getScaledDecimalBound(right, precision);
    if (rightBound === undefined) {
      return getDecimalRanksAfterRaw(left, right, count);
    }

    const firstGridIndex = leftBound.floor + 1;
    const lastGridIndex = rightBound.ceil - 1;
    const availableCount = lastGridIndex - firstGridIndex + 1;
    if (availableCount < count) {
      continue;
    }

    const ranks: number[] = [];
    for (let index = 1; index <= count; index++) {
      const offset = Math.floor((index * availableCount) / (count + 1));
      const rank = (firstGridIndex + offset) / scale;
      if (!Number.isFinite(rank) || rank <= left || rank >= right) {
        return undefined;
      }
      ranks.push(rank);
    }
    return ranks;
  }

  return undefined;
}

async function resolveDecimalGroupRankCollisions(
  trx: Transaction<AllusionDB_SQL>,
  groupId: ID,
  rows: GroupRankRow[],
  updates: GroupFileRankUpdate[],
  collisionMode: 'insert' | 'preserve',
): Promise<void> {
  if (rows.some((row) => !isFiniteGroupRank(row.numberValue))) {
    throw new Error('Cannot resolve decimal group ranks with invalid values');
  }
  const ordered = orderGroupRankRows(rows, updates).map((row) => ({ ...row }));
  // For drops, work backwards so the existing destination keeps its rank when possible.
  const direction = collisionMode === 'insert' ? -1 : 1;
  if (direction === -1) {
    ordered.reverse();
  }
  const originalRanks = new Map(rows.map((row) => [row.fileId, row.numberValue]));

  for (let index = 0; index < ordered.length - 1; ) {
    const anchor = (ordered[index].numberValue as number) * direction;
    if (anchor !== (ordered[index + 1].numberValue as number) * direction) {
      index++;
      continue;
    }

    let end = index + 2;
    while (end < ordered.length && (ordered[end].numberValue as number) * direction === anchor) {
      end++;
    }
    // Expand only this run when adjacent floating-point values leave no usable gap.
    let replacementRanks: number[] | undefined;
    while (replacementRanks === undefined) {
      const right =
        end < ordered.length ? (ordered[end].numberValue as number) * direction : undefined;
      replacementRanks = getDecimalRanksAfter(anchor, right, end - index - 1);
      if (replacementRanks === undefined) {
        if (end === ordered.length) {
          throw new Error(
            'Cannot resolve decimal group rank collision within finite numeric range',
          );
        }
        end++;
      }
    }
    for (let offset = 0; offset < replacementRanks.length; offset++) {
      const rank = replacementRanks[offset] * direction;
      ordered[index + 1 + offset].numberValue = rank === 0 ? 0 : rank;
    }
    index = end;
  }

  for (const row of ordered) {
    if (row.numberValue !== originalRanks.get(row.fileId)) {
      await trx
        .updateTable('epValues')
        .set({ numberValue: row.numberValue })
        .where('fileId', '=', row.fileId)
        .where('epId', '=', groupId)
        .execute();
    }
  }
}

async function applyGroupRankUpdates(
  trx: Transaction<AllusionDB_SQL>,
  groupId: ID,
  updates: GroupFileRankUpdate[],
  options?: GroupFileRankOptions,
): Promise<void> {
  const previousRows = await getGroupRankRows(trx, groupId);
  const domainValues =
    previousRows.length > 0
      ? previousRows.map((row) => row.numberValue)
      : updates.map((u) => u.rank);
  const hasDecimalDomain = domainValues.some(
    (value) => isFiniteGroupRank(value) && !Number.isInteger(value),
  );

  await applyExplicitGroupRankUpdates(trx, groupId, updates);
  const rows = await getGroupRankRows(trx, groupId);
  if (rows.length === 0) {
    return;
  }

  const allFinite = rows.every((row) => isFiniteGroupRank(row.numberValue));
  const uniqueCount = new Set(
    rows.map((row) => (isFiniteGroupRank(row.numberValue) ? row.numberValue : null)),
  ).size;
  const hasDuplicates = !allFinite || uniqueCount !== rows.length;
  const allIntegers = allFinite && rows.every((row) => Number.isInteger(row.numberValue as number));

  if (hasDecimalDomain && hasDuplicates) {
    await resolveDecimalGroupRankCollisions(
      trx,
      groupId,
      rows,
      updates,
      options?.collisionMode ?? 'preserve',
    );
  } else if (!hasDecimalDomain && (allIntegers || hasDuplicates)) {
    await normalizeGroupRanks(trx, groupId, rows, updates);
  }
}

export async function getSqliteMaxVariables(db: Kysely<AllusionDB_SQL>): Promise<number> {
  const rows = (await sql`PRAGMA compile_options`.execute(db)).rows;
  const opt: any = rows.find((r: any) => r.compileOptions?.includes('MAX_VARIABLE_NUMBER'));
  if (!opt) {
    console.warn('MAX_VARIABLE_NUMBER not found, using 22766');
    return 22766;
  }
  const maxVars = parseInt(opt.compileOptions.split('=')[1], 10);
  return isNaN(maxVars) ? 22766 : maxVars;
}

export function computeBatchSize(maxVars: number, sampleObject?: Record<string, any>): number {
  if (!sampleObject) {
    return 501;
  }
  const numCols = Object.keys(sampleObject).length;
  return Math.floor(maxVars / numCols);
}

function isValidCursor(cursor: any): cursor is Cursor {
  if (typeof cursor === 'object' && 'orderValue' in cursor && 'id' in cursor) {
    if (typeof cursor.id === 'string' && cursor.orderValue !== undefined) {
      return true;
    }
  }
  return false;
}

/** Unicode-aware lowercase, used as `lower_unicode` in SQL to match JS `toLowerCase()` on search values. */
function lowerUnicode(str: string | null): string | null {
  return typeof str === 'string' ? str.toLowerCase() : str;
}

function PadString(str: string): string {
  return str.replace(/\d+/g, (num: string) => num.padStart(PAD_STRING_LENGTH, '0'));
}

function stableHash(id: string, seed: number): number {
  let h = seed | 0;

  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 0x5bd1e995);
    h ^= h >>> 15;
  }

  return h >>> 0;
}

function generateSeed() {
  return Date.now() >>> 0;
}

///////////////////
///// SORTING /////
///////////////////

const exampleFileDTO: FileDTO = {
  id: '',
  ino: '',
  name: '',
  relativePath: '',
  absolutePath: '',
  locationId: '',
  extension: 'jpg',
  tagSorting: 'hierarchy',
  tagCount: 0,
  size: 0,
  width: 0,
  height: 0,
  dateAdded: new Date(),
  dateCreated: new Date(),
  dateLastIndexed: new Date(),
  dateModified: new Date(),
  dateModifiedOS: new Date(),
  extraProperties: {},
  tags: [],
};

function isFileDTOPropString(prop: PropertyKeys<FileDTO>): prop is StringProperties<FileDTO> {
  return typeof exampleFileDTO[prop] === 'string';
}

type PaginationOptions = {
  order: OrderBy<FileDTO>;
  direction?: OrderDirection;
  useNaturalOrdering?: boolean;
  limit?: number;
  pagination?: PaginationDirection;
  cursor?: Cursor;
  extraPropertyID?: string;
  seed?: number;
};

// Original implementation by Pianissi
async function applyPagination<O>(
  db: Kysely<AllusionDB_SQL>,
  q: SelectQueryBuilder<AllusionDB_SQL, 'files', O>,
  pagOptions: PaginationOptions,
): Promise<SelectQueryBuilder<AllusionDB_SQL, 'files', O>> {
  const { direction, useNaturalOrdering, extraPropertyID } = pagOptions;
  const { pagination, cursor, limit } = pagOptions;
  const { order } = pagOptions;

  let sqlDirection: OrderByDirection = direction === OrderDirection.Asc ? 'asc' : 'desc';
  let orderColumn: string | RawBuilder<unknown> =
    order === 'extraProperties' ? 'sortValue' : `files.${order}`;
  let type: 'text' | 'number' =
    order !== 'extraProperties' && order !== 'random' && isFileDTOPropString(order)
      ? 'text'
      : 'number';
  // Compute pagination consts
  const isAfter = pagination === 'after';
  const isAsc = sqlDirection === 'asc';
  const operator = isAfter === isAsc ? '>' : '<';
  const isValidPagination = isValidCursor(cursor) && pagination;
  // alter sqlDirection only if a valid pagination applies
  if (isValidPagination) {
    // if pagination === 'before' invert direction to fetch adjacent elements, then after executing the query apply a reverse to the result data.
    sqlDirection = !isAfter ? (isAsc ? 'desc' : 'asc') : sqlDirection;
  }

  /// add extraProperties optional value ///
  // because of how the joined table is returned as, we need to aggregate a sort value in the joined table which can be used as a key
  if (order === 'extraProperties') {
    const extraProp = await db
      .selectFrom('extraProperties' as any)
      .select('type')
      .where('id' as any, '=', extraPropertyID)
      .executeTakeFirst();

    if (!extraPropertyID || !extraProp) {
      q = q.select(sql<null>`NULL`.as('sortValue'));
    } else {
      // maping value type to column
      // TODO: add timestamp mapping when implementing that extra property
      const valueColumn = extraProp.type === 'text' ? 'textValue' : 'numberValue';
      type = extraProp.type === 'text' ? 'text' : 'number';
      // Left join the corresponding extraProperty value and select it as sortValue
      q = q
        .leftJoin('epValues', (join) =>
          join.onRef('epValues.fileId', '=', 'files.id').on('epValues.epId', '=', extraPropertyID),
        )
        .select(`epValues.${valueColumn} as sortValue` as any) as any;
    }
  }

  // convert columns to handle nulls in pagination this also applies the natural ordering formating
  const { safeColumn, safeOrderValue } = getOrderColumnExpression(
    orderColumn,
    type,
    cursor?.orderValue,
    direction, // use original direction since sqlDirection can be altered for pagination
    useNaturalOrdering,
    order === 'extraProperties',
  );
  orderColumn = safeColumn;

  // PAGINATION LOGIC
  if (isValidPagination) {
    const { id } = cursor;

    if (order === 'random') {
      // In random we use a pseudo random but stable hash value based on the cursor, this allow us to use pagination while order by random
      const seed = pagOptions.seed ?? 0;
      const cursorHash = stableHash(id, seed);
      q = q.where((eb) =>
        eb.or([
          eb(sql`stable_hash(files.id, ${seed})`, operator, cursorHash),
          eb.and([
            eb(sql`stable_hash(files.id, ${seed})`, '=', cursorHash),
            eb('files.id', operator, id),
          ]),
        ]),
      );
    } else {
      // Standard pagination: (orderColumn, id) > (orderValue, id)
      q = q.where((eb) =>
        eb.or([
          eb(orderColumn as any, operator, safeOrderValue),
          eb.and([eb(orderColumn as any, '=', safeOrderValue), eb('files.id', operator, id)]),
        ]),
      );
    }
  }
  //PAGINATION LOGIC END

  // Apply Ordering
  if (order === 'random') {
    const seed = pagOptions.seed ?? 0;
    q = q.orderBy(sql`stable_hash(files.id, ${seed})`, sqlDirection);
  } else {
    // Default
    q = q.orderBy(orderColumn as any, sqlDirection);
  }

  // Allways append order by some unique value, required for pagination
  q = q.orderBy('files.id', sqlDirection);

  // Apply limit
  if (limit) {
    q = q.limit(limit);
  }

  return q;
}

/**
 * Normalizes a column and its cursor value for consistent sorting.
 * Handles natural ordering via padding and provides fallback values
 * for null/undefined to ensure stable pagination.
 */
export function getOrderColumnExpression(
  columnName: string,
  type: 'text' | 'number',
  orderValue: unknown,
  direction?: OrderDirection,
  useNaturalOrdering?: boolean,
  useNullFallback?: boolean,
): { safeColumn: RawBuilder<unknown>; safeOrderValue: unknown } {
  const isAsc = direction === OrderDirection.Asc;
  const isText = type === 'text';

  // Set a fallback value per data type, Date is managed as number
  let fallbackValue;
  if (isText) {
    fallbackValue = isAsc ? '\uffff\uffff\uffff' : '';
  } else {
    fallbackValue = isAsc ? Number.MAX_SAFE_INTEGER : -Number.MAX_SAFE_INTEGER;
  }

  let safeOrderValue =
    useNullFallback && (orderValue === null || orderValue === undefined)
      ? fallbackValue
      : orderValue;
  let colExpression = sql.ref(columnName);
  // Add PAD_STRING if needed
  if (isText && useNaturalOrdering) {
    safeOrderValue = PadString(String(safeOrderValue));
    colExpression = sql`PAD_STRING(${colExpression})`;
  }
  const safeColumn = useNullFallback
    ? sql`COALESCE(${colExpression}, ${fallbackValue})`
    : colExpression;

  return { safeColumn, safeOrderValue };
}

///////////////////////////
///////// FILTERS /////////
///////////////////////////

type MustIncludeFiles<T> = 'files' extends T ? T : never;

export type ConditionWithConjunction<T> = ConditionDTO<T> & {
  conjunction?: SearchConjunction;
};

function applyFileFilters<DB extends AllusionDB_SQL, TB extends MustIncludeFiles<keyof DB>, O>(
  q: SelectQueryBuilder<DB, TB, O>,
  criteria?: ConditionGroupDTO<FileDTO>,
): SelectQueryBuilder<DB, TB, O> {
  if (!criteria || criteria.children.length === 0) {
    return q;
  }
  return q.where((eb) =>
    expressionFromNode(
      eb as ExpressionBuilder<AllusionDB_SQL, 'files'>,
      criteria as unknown as ConditionGroupDTO<Files>,
    ),
  );
}

function expressionFromNode(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  node: ConditionGroupDTO<Files> | ConditionDTO<Files>,
): ReturnType<typeof eb.or> | ReturnType<typeof expressionFromCriteria> {
  // if it's a condition
  if (!('children' in node)) {
    return expressionFromCriteria(eb, node);
  }
  // if it's a group recursively apply criterias
  const expressions = node.children.map((child) => expressionFromNode(eb, child)).filter(Boolean);
  // if no expressions return true for this criteria node
  if (expressions.length === 0) {
    return sql<SqlBool>`TRUE`;
  }
  return node.conjunction === 'or' ? eb.or(expressions) : eb.and(expressions);
}

const expressionFromCriteria = (
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  crit: ConditionDTO<Files>,
) => {
  switch (crit.valueType) {
    case 'string':
      return applyStringCondition(eb, crit.key, crit.operator, crit.value);
    case 'number':
      return applyNumberCondition(eb, crit.key, crit.operator, crit.value);
    case 'date':
      return applyDateCondition(eb, crit.key, crit.operator, crit.value);
    case 'array':
      return applyTagArrayCondition(eb, crit.key, crit.operator, crit.value);
    case 'indexSignature':
      return applyExtraPropertyCondition(eb, crit.key, crit.operator, crit.value);
  }
};

function applyStringCondition(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  key: keyof Files,
  operator: StringOperatorType,
  value: string,
) {
  switch (operator) {
    case 'equals':
      return eb(`files.${key}`, '=', value);
    case 'equalsIgnoreCase':
      return eb(sql`lower_unicode(${sql.ref(`files.${key}`)})`, '=', value.toLowerCase());
    case 'notEqual':
      return eb(`files.${key}`, '!=', value);
    case 'contains':
      return eb(sql`lower_unicode(${sql.ref(`files.${key}`)})`, 'like', `%${value.toLowerCase()}%`);
    case 'notContains':
      return eb(
        sql`lower_unicode(${sql.ref(`files.${key}`)})`,
        'not like',
        `%${value.toLowerCase()}%`,
      );
    case 'startsWith':
      return eb(`files.${key}`, 'like', `${value}%`);
    case 'startsWithIgnoreCase':
      return eb(sql`lower_unicode(${sql.ref(`files.${key}`)})`, 'like', `${value.toLowerCase()}%`);
    case 'notStartsWith':
      return eb(`files.${key}`, 'not like', `${value}%`);
    default:
      const _exhaustiveCheck: never = operator;
      return _exhaustiveCheck;
  }
}

function applyNumberCondition(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  key: keyof Files,
  operator: NumberOperatorType,
  value: number,
) {
  switch (operator) {
    case 'equals':
      return eb(`files.${key}`, '=', value);
    case 'notEqual':
      return eb(`files.${key}`, '!=', value);
    case 'smallerThan':
      return eb(`files.${key}`, '<', value);
    case 'smallerThanOrEquals':
      return eb(`files.${key}`, '<=', value);
    case 'greaterThan':
      return eb(`files.${key}`, '>', value);
    case 'greaterThanOrEquals':
      return eb(`files.${key}`, '>=', value);
    default:
      const _exhaustiveCheck: never = operator;
      return _exhaustiveCheck;
  }
}

function applyDateCondition(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  key: keyof Files,
  operator: NumberOperatorType,
  value: Date,
) {
  // In DB dates are DateAsNumber, convert Date to number.
  const startOfDay = new Date(value);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(value);
  endOfDay.setHours(23, 59, 59, 999);
  const s = serializeDate(startOfDay);
  const e = serializeDate(endOfDay);

  switch (operator) {
    case 'equals':
      // equal to this day, so between 0:00 and 23:59
      return eb(`files.${key}`, '>=', s).and(`files.${key}`, '<=', e);
    case 'notEqual':
      // not equal to this day, so before 0:00 or after 23:59
      return eb.or([eb(`files.${key}`, '<', s), eb(`files.${key}`, '>', e)]);
    case 'smallerThan':
      return eb(`files.${key}`, '<', s);
    case 'smallerThanOrEquals':
      return eb(`files.${key}`, '<=', e);
    case 'greaterThan':
      return eb(`files.${key}`, '>', e);
    case 'greaterThanOrEquals':
      return eb(`files.${key}`, '>=', s);
    default:
      const _exhaustiveCheck: never = operator;
      return _exhaustiveCheck;
  }
}

/**
 * Note / TODO:
 * Array and IndexSignature condition appliers would work the same way as the next two examples.
 * They could be used for any array or index signature property, but since those properties
 * only exist in the DTO objects (not in the raw fetched data from the database) and are instead
 * represented through relation tables, a mapping between the DTO property key and the corresponding
 * subquery table must be defined.
 *
 * Currently, since only the "tags" and "extraProperties" properties use these conditions,
 * the mapping is hard-coded to those specific database tables in each case.
 */

function applyTagArrayCondition(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  key: keyof FileDTO,
  operator: ArrayOperatorType,
  values: any[],
) {
  // If the key is not tags return a neutral condition (always true) to avoid breaking
  // the WHERE clause when no filter is applied
  if (key !== 'tags') {
    return sql<SqlBool>`TRUE`;
  }
  if (values.length === 0) {
    const anyTagFiles = eb.selectFrom('fileTags').select('fileId').distinct();
    if (operator === 'contains') {
      // files with 0 tags -> NOT EXISTS fileTags for this file
      return eb.not(eb('files.id', 'in', anyTagFiles));
    } else {
      // notContains empty -> files which have at least one tag
      return eb('files.id', 'in', anyTagFiles);
    }
  } else {
    const matchingFiles = eb
      .selectFrom('fileTags')
      .select('fileId')
      .where('tagId', 'in', values)
      .distinct();
    const matchingFilesByLocationTag = eb
      .selectFrom('files')
      .innerJoin('locationNodes', 'locationNodes.path', 'files.directoryPath')
      .select('files.id as fileId')
      .where('locationNodes.id', 'in', values) // Location Tag Ids are the same as the locationNode id
      .distinct();

    if (operator === 'contains') {
      return eb.or([
        eb('files.id', 'in', matchingFiles),
        eb('files.id', 'in', matchingFilesByLocationTag),
      ]);
    } else {
      // notContains: ensure NOT EXISTS any tag in the list for that file
      return eb.and([
        eb.not(eb('files.id', 'in', matchingFiles)),
        eb.not(eb('files.id', 'in', matchingFilesByLocationTag)),
      ]);
    }
  }
}

function applyExtraPropertyCondition(
  eb: ExpressionBuilder<AllusionDB_SQL, 'files'>,
  key: keyof FileDTO,
  operator: NumberOperatorType | StringOperatorType | ExtraPropertyOperatorType,
  valueTuple: [string, any],
) {
  // If the key is not extraProperties return a neutral condition (always true)
  // to avoid breaking the WHERE clause when no filter is applied
  if (key !== 'extraProperties') {
    return sql<SqlBool>`TRUE`;
  }
  const [epID, innerValue] = valueTuple;
  let subquery = eb
    .selectFrom('extraProperties')
    .innerJoin('epValues', 'extraProperties.id', 'epValues.epId')
    .select('epValues.fileId')
    .distinct()
    .where('extraProperties.id', '=', epID);
  //.whereRef('epValues.fileId', '=', sql.ref('files.id'));

  if (operator === 'existsInFile') {
    return eb('files.id', 'in', subquery);
  }

  if (operator === 'notExistsInFile') {
    return eb.not(eb('files.id', 'in', subquery));
  }

  // For typed comparisons add an echtra filter to the subquery
  if (typeof innerValue === 'number' && isNumberOperator(operator)) {
    // prettier-ignore
    // use epValues.numberValue
    switch (operator) {
        case 'equals':
          subquery = subquery.where('epValues.numberValue', '=', innerValue);
          break;
        case 'notEqual':
          subquery = subquery.where('epValues.numberValue', '!=', innerValue);
          break;
        case 'greaterThan':
          subquery = subquery.where('epValues.numberValue', '>', innerValue);
          break;
        case 'greaterThanOrEquals':
          subquery = subquery.where('epValues.numberValue', '>=', innerValue);
          break;
        case 'smallerThan':
          subquery = subquery.where('epValues.numberValue', '<', innerValue);
          break;
        case 'smallerThanOrEquals':
          subquery = subquery.where('epValues.numberValue', '<=', innerValue);
          break;
        default:
          const _exhaustiveCheck: never = operator;
          return _exhaustiveCheck;
      }
  } else if (typeof innerValue === 'string' && isStringOperator(operator)) {
    // prettier-ignore
    // use epValues.textValue
    switch (operator) {
        case 'equals':
          subquery = subquery.where('epValues.textValue', '=', innerValue);
          break;
        case 'equalsIgnoreCase':
          subquery = subquery.where(sql`lower_unicode(${sql.ref('epValues.textValue')})`, '=', innerValue.toLowerCase());
          break;
        case 'notEqual':
          subquery = subquery.where('epValues.textValue', '!=', innerValue);
          break;
        case 'contains':
          subquery = subquery.where('epValues.textValue', 'like', `%${innerValue}%`);
          break;
        case 'notContains':
          subquery = subquery.where('epValues.textValue', 'not like', `%${innerValue}%`);
          break;
        case 'startsWith':
          subquery = subquery.where('epValues.textValue', 'like', `${innerValue}%`);
          break;
        case 'notStartsWith':
          subquery = subquery.where('epValues.textValue', 'not like', `${innerValue}%`);
          break;
        case 'startsWithIgnoreCase':
          subquery = subquery.where(sql`lower_unicode(${sql.ref('epValues.textValue')})`, 'like', `${innerValue.toLowerCase()}%`);
          break;
        default:
          const _exhaustiveCheck: never = operator;
          return _exhaustiveCheck;
      }
  } else {
    throw new Error('Unsupported indexSignature value type');
  }
  // Return the expression
  return eb('files.id', 'in', subquery);
}

///////////////////
///// HELPERS /////
///////////////////

async function upsertTable<
  Table extends keyof AllusionDB_SQL,
  Columns extends ReadonlyArray<AnyColumn<AllusionDB_SQL, Table>>,
>(
  maxVars: number,
  db: Kysely<AllusionDB_SQL>,
  table: Table,
  values: Insertable<AllusionDB_SQL[Table]>[] | Expression<any>,
  conflictColumns: Columns,
  excludeFromUpdate?: (keyof Insertable<AllusionDB_SQL[Table]>)[],
  sampleObject?: Insertable<AllusionDB_SQL[Table]>,
) {
  const isExpression = !Array.isArray(values);
  if (!isExpression && values.length === 0) {
    return;
  }

  // Infer Columns
  const referenceRow = (isExpression ? sampleObject : sampleObject || values[0]) as Record<
    string,
    unknown
  >;
  if (isExpression && !sampleObject) {
    throw new Error(
      `sampleObject is required when using SQL expressions for table ${String(table)}`,
    );
  }
  const fileKeys = Object.keys(referenceRow);
  const columnsToUpdate = Object.keys(referenceRow).filter(
    (key) =>
      !conflictColumns.includes(key as any) &&
      (!excludeFromUpdate || !excludeFromUpdate.includes(key as any)),
  );
  const updateSet = columnsToUpdate.reduce((acc, column) => {
    acc[column] = (eb: any) => eb.ref(`excluded.${column}`);
    return acc;
  }, {} as Record<string, any>) as UpdateObject<AllusionDB_SQL, Table, Table>;

  let query;
  if (isExpression) {
    query = db
      .insertInto(table as keyof AllusionDB_SQL & string)
      .columns(fileKeys as any)
      .expression(values as any);
  } else {
    query = db.insertInto(table as keyof AllusionDB_SQL & string);
  }

  if (columnsToUpdate.length === 0) {
    query = query.onConflict((oc) => oc.columns(conflictColumns as any).doNothing());
  } else {
    query = query.onConflict((oc) =>
      oc.columns(conflictColumns as any).doUpdateSet(updateSet as any),
    );
  }

  if (isExpression) {
    return query.execute();
  }

  // batching logic for arrays
  const batchSize = computeBatchSize(maxVars, referenceRow);
  const results = [];

  for (let i = 0; i < values.length; i += batchSize) {
    const batch = values.slice(i, i + batchSize);
    const batchQuery = query.values(batch as any);
    results.push(await batchQuery.execute());
  }

  return results;
}

function normalizeTags(tags: TagDTO[]) {
  const tagIds: ID[] = [];
  const subTags: Insertable<SubTags>[] = [];
  const tagImplications: Insertable<TagImplications>[] = [];
  const tagAliases: Insertable<TagAliases>[] = [];

  for (const tag of tags) {
    tagIds.push(tag.id);
    for (const [index, subTagId] of (Array.isArray(tag.subTags) ? tag.subTags : []).entries()) {
      subTags.push({ tagId: tag.id, subTagId: subTagId, idx: index });
    }
    for (const impliedTagId of Array.isArray(tag.impliedTags) ? tag.impliedTags : []) {
      tagImplications.push({ tagId: tag.id, impliedTagId: impliedTagId });
    }
    // Convert to Set to get rid of duplicates.
    const aliases = new Set<string>(Array.isArray(tag.aliases) ? tag.aliases : []);
    for (const alias of aliases) {
      tagAliases.push({ tagId: tag.id, alias: alias });
    }
  }

  const normalizedTags = tags.map((tag) => ({
    id: tag.id,
    name: tag.name,
    color: tag.color,
    isHidden: serializeBoolean(tag.isHidden),
    isVisibleInherited: serializeBoolean(tag.isVisibleInherited),
    isHeader: serializeBoolean(tag.isHeader),
    description: tag.description,
    dateAdded: serializeDate(tag.dateAdded),
    fileCount: tag.fileCount,
    isFileCountDirty: serializeBoolean(tag.isFileCountDirty),
  }));

  return { tagIds, tags: normalizedTags, subTags, tagImplications, tagAliases };
}

function normalizeLocations(sourcelocations: LocationDTO[]) {
  const locationNodes: Insertable<LocationNodes>[] = [];
  const locations: Insertable<Locations>[] = [];
  const subLocations: Insertable<SubLocations>[] = [];
  const locationTags: Insertable<LocationTags>[] = [];
  const nodeIds: ID[] = [];

  function normalizeLocationNodeRecursive(
    node: LocationDTO | SubLocationDTO,
    parentId: ID | null,
    isRoot: boolean,
  ) {
    const parentIdvalue = isRoot ? null : parentId;
    const pathValue = node.path;
    nodeIds.push(node.id);
    locationNodes.push({
      id: node.id,
      parentId: parentIdvalue,
      path: pathValue,
    });
    if (isRoot) {
      const location = node as LocationDTO;
      locations.push({
        nodeId: node.id,
        idx: location.index,
        isWatchingFiles: serializeBoolean(!!location.isWatchingFiles),
        dateAdded: serializeDate(new Date(location.dateAdded)),
      });
    } else {
      const subLocation = node as SubLocationDTO;
      subLocations.push({
        nodeId: node.id,
        isExcluded: serializeBoolean(subLocation.isExcluded),
      });
    }
    // Insert tags
    for (const tagId of Array.isArray(node.tags) ? node.tags : []) {
      locationTags.push({
        nodeId: node.id,
        tagId: tagId,
      });
    }
    // Recurse for sublocations
    for (const sub of Array.isArray(node.subLocations) ? node.subLocations : []) {
      normalizeLocationNodeRecursive(sub, node.id, false);
    }
  }

  for (const loc of sourcelocations) {
    normalizeLocationNodeRecursive(loc, null, true);
  }
  return { nodeIds, locationNodes, locations, subLocations, locationTags };
}

function normalizeSavedSearches(sourceSearches: FileSearchDTO[]) {
  const savedSearchesIds: ID[] = [];
  const savedSearches: Insertable<SavedSearches>[] = [];
  const searchGroups: Insertable<SearchGroups>[] = [];
  const searchCriteria: Insertable<SearchCriteria>[] = [];

  function normalizeGroupRecursive(
    group: SearchGroupDTO,
    savedSearchId: ID,
    parentGroupId: ID | null,
  ) {
    // Insert group
    searchGroups.push({
      id: group.id,
      name: group.name,
      savedSearchId: savedSearchId,
      parentGroupId: parentGroupId,
      idx: 0, // currently this is static, (insertion order)
      conjunction: group.conjunction,
    });
    let idx = 0;
    for (const child of group.children) {
      // if group recurse
      if ('children' in child) {
        normalizeGroupRecursive(child, savedSearchId, group.id);
      }
      // id criteria
      else {
        searchCriteria.push({
          id: child.id,
          groupId: group.id,
          idx: idx++,
          key: child.key,
          valueType: child.valueType,
          operator: child.operator,
          jsonValue: JSON.stringify(child.value),
        });
      }
    }
  }
  for (const search of sourceSearches) {
    savedSearchesIds.push(search.id);
    savedSearches.push({
      id: search.id,
      name: search.name,
      idx: search.index,
    });
    normalizeGroupRecursive(search.rootGroup, search.id, null);
  }
  return {
    savedSearchesIds,
    savedSearches,
    searchGroups,
    searchCriteria,
  };
}

function normalizeFiles(sourceFiles: FileDTO[]) {
  const fileIds: ID[] = [];
  const files: Insertable<Files>[] = [];
  const fileTags: Insertable<FileTags>[] = [];
  const epVal: Insertable<EpValues>[] = [];

  for (const file of sourceFiles) {
    const fileId = file.id;
    fileIds.push(fileId);
    files.push({
      id: fileId,
      ino: file.ino,
      locationId: file.locationId,
      relativePath: file.relativePath,
      absolutePath: file.absolutePath,
      tagSorting: file.tagSorting,
      tagCount: file.tagCount,
      name: file.name,
      extension: file.extension,
      size: file.size,
      width: file.width,
      height: file.height,
      dateAdded: serializeDate(file.dateAdded),
      dateModified: serializeDate(file.dateModified),
      dateModifiedOs: serializeDate(file.dateModifiedOS),
      dateLastIndexed: serializeDate(file.dateLastIndexed),
      dateCreated: serializeDate(file.dateCreated),
    });
    // file_tags (tags relations)
    for (const tagId of Array.isArray(file.tags) ? file.tags : []) {
      fileTags.push({
        fileId: fileId,
        tagId: tagId,
      });
    }
    // ep_values  (extra properties relations)
    for (const [epId, value] of Object.entries(file.extraProperties)) {
      // TODO: Maybe should fetch the ExtraProperties types to assign the type based on
      // the extra property definition, but since the DTO types do not overlap for now, this
      // is good enough.
      if (typeof value === 'number') {
        epVal.push({
          fileId,
          epId,
          numberValue: value,
        });
      } else {
        epVal.push({
          fileId,
          epId,
          textValue: value,
        });
      }
    }
  }
  return { fileIds, files, fileTags, epVal };
}

function normalizeTagPalettes(palettesDTO: TagPaletteDTO[]) {
  const paletteIds: ID[] = [];
  const tagPalettes: Insertable<TagPalettes>[] = [];
  const tagPaletteItems: Insertable<TagPaletteItems>[] = [];

  for (const palette of palettesDTO) {
    paletteIds.push(palette.id);
    tagPalettes.push({
      id: palette.id,
      name: palette.name,
      idx: palette.index,
    });

    if (Array.isArray(palette.tags)) {
      palette.tags.forEach((tagId, idx) => {
        tagPaletteItems.push({
          paletteId: palette.id,
          tagId: tagId,
          idx: idx,
        });
      });
    }
  }

  return {
    paletteIds,
    tagPalettes,
    tagPaletteItems,
  };
}
