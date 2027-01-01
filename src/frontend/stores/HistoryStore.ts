import { action, computed, makeObservable, observable, reaction, runInAction } from 'mobx';

import { Cursor, OrderBy, OrderDirection } from '../../api/data-storage-search';
import { SearchGroupDTO } from '../../api/file-search';
import { FileDTO } from '../../api/file';
import { ID, generateId } from '../../api/id';
import { CustomKeyDict } from '../entities/SearchCriteria';
import type { ClientTag } from '../entities/Tag';
import type RootStore from './RootStore';

export const HISTORY_STORAGE_KEY = 'history';
export const COALESCE_THRESHOLD_MS = 60_000;
const DEFAULT_SEARCH_HISTORY_MAX_LENGTH = 50;
const LEGACY_UI_PREFERENCES_STORAGE_KEY = 'preferences';
const LEGACY_SEARCH_HISTORY_STORAGE_KEY = 'search-history';

export type SearchHistoryViewKind = 'all' | 'untagged' | 'missing' | 'query';

export type SearchHistorySortState = {
  orderBy: OrderBy<FileDTO>;
  orderDirection: OrderDirection;
  isNaturalOrderingEnabled: boolean;
  orderByExtraProperty: ID;
};

export type SearchHistoryEntry = {
  id: ID;
  timestamp: number;
  viewKind: SearchHistoryViewKind;
  searchRootGroup: SearchGroupDTO;
  label: string;
  sort: SearchHistorySortState;
  firstItem: Cursor | undefined;
};

type SearchHistorySnapshot = Omit<SearchHistoryEntry, 'id' | 'timestamp'>;

const SEARCH_HISTORY_VIEW_KINDS: readonly SearchHistoryViewKind[] = [
  'all',
  'untagged',
  'missing',
  'query',
];

function canonicalSearchValue(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSearchValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      // Group names and entity ids do not change the semantic search result.
      if (key === 'id' || key === 'name') {
        continue;
      }
      result[key] = canonicalSearchValue((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  return value;
}

function getSearchGroupSignature(group: SearchGroupDTO): string {
  return JSON.stringify(canonicalSearchValue(group));
}

function sortStatesEqual(a: SearchHistorySortState, b: SearchHistorySortState): boolean {
  return (
    a.orderBy === b.orderBy &&
    a.orderDirection === b.orderDirection &&
    a.isNaturalOrderingEnabled === b.isNaturalOrderingEnabled &&
    a.orderByExtraProperty === b.orderByExtraProperty
  );
}

function cursorsEqual(a: Cursor | undefined, b: Cursor | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.id === b.id && a.orderValue === b.orderValue;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isHistoryEntry(value: unknown): value is SearchHistoryEntry {
  if (!isRecord(value)) {
    return false;
  }
  const hasValidCursor =
    value.firstItem === undefined ||
    value.firstItem === null ||
    (isRecord(value.firstItem) && typeof value.firstItem.id === 'string');
  return (
    typeof value.id === 'string' &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp) &&
    typeof value.viewKind === 'string' &&
    SEARCH_HISTORY_VIEW_KINDS.includes(value.viewKind as SearchHistoryViewKind) &&
    isRecord(value.searchRootGroup) &&
    Array.isArray(value.searchRootGroup.children) &&
    typeof value.label === 'string' &&
    isRecord(value.sort) &&
    typeof value.sort.orderBy === 'string' &&
    typeof value.sort.orderDirection === 'number' &&
    typeof value.sort.isNaturalOrderingEnabled === 'boolean' &&
    typeof value.sort.orderByExtraProperty === 'string' &&
    hasValidCursor
  );
}

class HistoryStore {
  static MIN_SEARCH_HISTORY_LENGTH = 5;
  static MAX_SEARCH_HISTORY_LENGTH = 200;
  static MAX_RECENTLY_USED_TAGS = 40;

  private readonly rootStore: RootStore;
  private readonly now: () => number;

  readonly entries = observable<SearchHistoryEntry>([]);
  @observable activeEntryId: ID | undefined = undefined;
  @observable searchHistoryMaxLength: number = DEFAULT_SEARCH_HISTORY_MAX_LENGTH;

  @observable recentlyUsedTagsMaxLength: number = 10;
  readonly recentlyUsedTags = observable<ClientTag>([]);

  private suppressionDepth = 0;
  private detailReactionDisposer: (() => void) | undefined;
  private _debounceTagsSet = new Set<ClientTag>();
  private _debounceTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(rootStore: RootStore, now: () => number = Date.now) {
    this.rootStore = rootStore;
    this.now = now;
    makeObservable(this);
  }

  init(): void {
    this.dispose();
    this.detailReactionDisposer = reaction(
      () => ({
        sort: this.readSortState(),
        firstItem: this.readCursor(),
      }),
      ({ sort, firstItem }) => {
        runInAction(() => this.updateActiveEntryDetails(sort, firstItem));
      },
      { delay: 500 },
    );
  }

  dispose(): void {
    this.detailReactionDisposer?.();
    this.detailReactionDisposer = undefined;
  }

  @computed get activeEntry(): SearchHistoryEntry | undefined {
    return this.activeEntryId
      ? this.entries.find((entry) => entry.id === this.activeEntryId)
      : undefined;
  }

  @computed get activeIndex(): number {
    if (!this.activeEntryId) {
      return -1;
    }
    return this.entries.findIndex((entry) => entry.id === this.activeEntryId);
  }

  @computed get canGoBack(): boolean {
    return this.activeIndex > 0;
  }

  @computed get canGoForward(): boolean {
    const index = this.activeIndex;
    return index >= 0 && index < this.entries.length - 1;
  }

  @computed get newestFirstEntries(): SearchHistoryEntry[] {
    return this.entries.slice().reverse();
  }

  get isRecordingSuppressed(): boolean {
    return this.suppressionDepth > 0;
  }

  /** Runs `fn` without recording history; only its synchronous portion is suppressed. */
  runWithoutRecording<T>(fn: () => T): T {
    this.suppressionDepth++;
    try {
      return fn();
    } finally {
      this.suppressionDepth--;
    }
  }

  @action.bound recordView(snapshot: SearchHistorySnapshot): void {
    if (this.isRecordingSuppressed) {
      return;
    }
    if (this.activeEntry && this.hasSameView(this.activeEntry, snapshot)) {
      this.updateDetailsFromSnapshot(this.activeEntry, snapshot);
      return;
    }
    this.appendEntry(snapshot);
  }

  @action.bound recordReplace(snapshot: SearchHistorySnapshot): void {
    if (this.isRecordingSuppressed) {
      return;
    }
    if (this.activeEntry && this.hasSameView(this.activeEntry, snapshot)) {
      this.updateDetailsFromSnapshot(this.activeEntry, snapshot);
      return;
    }
    this.appendEntry(snapshot);
  }

  @action.bound recordModify(snapshot: SearchHistorySnapshot): void {
    if (this.isRecordingSuppressed) {
      return;
    }
    const active = this.activeEntry;
    if (!active) {
      this.appendEntry(snapshot);
      return;
    }
    if (this.hasSameView(active, snapshot)) {
      this.updateDetailsFromSnapshot(active, snapshot);
      return;
    }
    if (
      active.viewKind === snapshot.viewKind &&
      this.now() - active.timestamp <= COALESCE_THRESHOLD_MS
    ) {
      const updated: SearchHistoryEntry = {
        ...this.copySnapshot(snapshot),
        id: active.id,
        timestamp: this.now(),
      };
      this.replaceEntry(active.id, updated);
      this.trimToMaxLength();
      return;
    }
    this.appendEntry(snapshot);
  }

  @action.bound recordCurrentView(viewKind?: SearchHistoryViewKind): void {
    this.recordView(this.captureSnapshot(viewKind ?? this.getCurrentViewKind()));
  }

  @action.bound recordCurrentReplace(viewKind?: SearchHistoryViewKind): void {
    this.recordReplace(this.captureSnapshot(viewKind ?? this.getCurrentViewKind()));
  }

  @action.bound recordCurrentModify(): void {
    this.recordModify(this.captureSnapshot(this.getCurrentViewKind()));
  }

  @action.bound updateActiveEntryDetails(
    sort: SearchHistorySortState,
    firstItem: Cursor | undefined,
  ): void {
    if (this.isRecordingSuppressed) {
      return;
    }
    const active = this.activeEntry;
    if (!active) {
      return;
    }
    if (sortStatesEqual(active.sort, sort) && cursorsEqual(active.firstItem, firstItem)) {
      return;
    }
    this.replaceEntry(active.id, {
      ...active,
      sort,
      firstItem,
    });
  }

  @action.bound goBack(): void {
    const index = this.activeIndex;
    if (index > 0) {
      void this.goToEntry(this.entries[index - 1].id);
    }
  }

  @action.bound goForward(): void {
    const index = this.activeIndex;
    if (index >= 0 && index < this.entries.length - 1) {
      void this.goToEntry(this.entries[index + 1].id);
    }
  }

  @action.bound goToEntry(id: ID): Promise<void> {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return Promise.resolve();
    }
    const target = this.entries[index];
    if (target.id === this.activeEntryId) {
      return Promise.resolve();
    }
    // Bump the timestamp so edits made right after navigating coalesce into this
    // entry instead of truncating the Forward entries.
    const bumped: SearchHistoryEntry = { ...target, timestamp: this.now() };
    this.replaceEntry(target.id, bumped);
    this.activeEntryId = bumped.id;
    return this.restoreEntry(bumped);
  }

  @action.bound trimToMaxLength(): void {
    const maxLength = this.getMaxLength();
    if (this.entries.length <= maxLength) {
      return;
    }
    const next = this.entries.slice(this.entries.length - maxLength);
    this.entries.replace(next);
    if (!this.activeEntryId || !next.some((entry) => entry.id === this.activeEntryId)) {
      this.activeEntryId = next.at(-1)?.id;
    }
  }

  @action.bound setSearchHistoryMaxLength(val: number): void {
    if (!Number.isFinite(val)) {
      return;
    }
    this.searchHistoryMaxLength = Math.max(
      HistoryStore.MIN_SEARCH_HISTORY_LENGTH,
      Math.min(HistoryStore.MAX_SEARCH_HISTORY_LENGTH, Math.round(val)),
    );
    this.trimToMaxLength();
  }

  @action.bound setRecentlyUsedTagsMaxLength(val: number): void {
    if (!Number.isFinite(val)) {
      return;
    }
    this.recentlyUsedTagsMaxLength = Math.max(
      0,
      Math.min(HistoryStore.MAX_RECENTLY_USED_TAGS, Math.round(val)),
    );
    this.trimRecentlyUsedTags();
  }

  /**
   * Custom debounced method that adds a tag to the recently used tags list,
   * ensuring uniqueness and enforcing the maximum length constraint.
   * Designed for efficiency during batch tag assignments to files.
   */
  @action.bound addRecentlyUsedTag(tag?: ClientTag): void {
    if (this.recentlyUsedTagsMaxLength > 0 && tag) {
      this._debounceTagsSet.add(tag);
    }
    if (this._debounceTimeout) {
      clearTimeout(this._debounceTimeout);
    }

    this._debounceTimeout = setTimeout(
      action(() => {
        for (const t of this._debounceTagsSet) {
          this.recentlyUsedTags.remove(t);
          this.recentlyUsedTags.unshift(t);
        }
        this.trimRecentlyUsedTags();
        // reset debounce
        this._debounceTagsSet.clear();
        this._debounceTimeout = null;
      }),
      // High debounce time for better UX, prevents list updates while the user is interacting
      2000,
    );
  }

  @action.bound clear(): void {
    this.entries.replace([]);
    this.activeEntryId = undefined;
    this.recentlyUsedTags.replace([]);
  }

  @action.bound recoverPersistentPreferences(): void {
    let parsed: Record<string, unknown> | undefined;
    const raw =
      localStorage.getItem(HISTORY_STORAGE_KEY) ??
      localStorage.getItem(LEGACY_SEARCH_HISTORY_STORAGE_KEY);
    if (raw) {
      try {
        const value: unknown = JSON.parse(raw);
        if (isRecord(value)) {
          parsed = value;
        }
      } catch (error) {
        console.error('Cannot parse persistent history preferences', error);
      }
    }
    let legacyUiPreferences: Record<string, unknown> | undefined;
    const legacyRaw = localStorage.getItem(LEGACY_UI_PREFERENCES_STORAGE_KEY);
    if (legacyRaw) {
      try {
        const value: unknown = JSON.parse(legacyRaw);
        if (isRecord(value)) {
          legacyUiPreferences = value;
        }
      } catch {
        // Ignore malformed legacy UI preferences; they are only a migration source.
      }
    }
    if (!parsed && !legacyUiPreferences) {
      return;
    }

    const storedSearchMax = parsed?.searchHistoryMaxLength;
    const legacySearchMax = legacyUiPreferences?.searchHistoryMaxLength;
    const searchMaxSource =
      typeof storedSearchMax === 'number'
        ? storedSearchMax
        : typeof legacySearchMax === 'number'
        ? legacySearchMax
        : undefined;
    if (searchMaxSource !== undefined && Number.isFinite(searchMaxSource)) {
      this.searchHistoryMaxLength = Math.max(
        HistoryStore.MIN_SEARCH_HISTORY_LENGTH,
        Math.min(HistoryStore.MAX_SEARCH_HISTORY_LENGTH, Math.round(searchMaxSource)),
      );
    }

    const storedRecentMax = parsed?.recentlyUsedTagsMaxLength;
    const legacyRecentMax = legacyUiPreferences?.recentlyUsedTagsMaxLength;
    const recentMaxSource =
      typeof storedRecentMax === 'number'
        ? storedRecentMax
        : typeof legacyRecentMax === 'number'
        ? legacyRecentMax
        : undefined;
    if (recentMaxSource !== undefined && Number.isFinite(recentMaxSource)) {
      this.recentlyUsedTagsMaxLength = Math.max(
        0,
        Math.min(HistoryStore.MAX_RECENTLY_USED_TAGS, Math.round(recentMaxSource)),
      );
    }

    const storedRecentIds = parsed?.recentlyUsedTags;
    const legacyRecentIds = legacyUiPreferences?.recentlyUsedTags;
    const recentIdsSource = Array.isArray(storedRecentIds)
      ? storedRecentIds
      : Array.isArray(legacyRecentIds)
      ? legacyRecentIds
      : undefined;
    if (recentIdsSource !== undefined) {
      const tagIds = recentIdsSource.filter((value): value is string => typeof value === 'string');
      const tagStore = this.rootStore.tagStore as RootStore['tagStore'] | undefined;
      this.recentlyUsedTags.replace(tagStore ? Array.from(tagStore.getTags(tagIds)) : []);
      this.trimRecentlyUsedTags();
    }

    const entries = Array.isArray(parsed?.entries) ? parsed.entries.filter(isHistoryEntry) : [];
    const maxLength = this.getMaxLength();
    const trimmed =
      entries.length > maxLength ? entries.slice(entries.length - maxLength) : entries;
    this.entries.replace(trimmed);
    const storedActiveId = parsed?.activeEntryId;
    this.activeEntryId =
      typeof storedActiveId === 'string' && trimmed.some((entry) => entry.id === storedActiveId)
        ? storedActiveId
        : trimmed.at(-1)?.id;
  }

  getPersistentPreferences(): Partial<Record<keyof HistoryStore, unknown>> {
    return {
      entries: this.entries.slice(),
      activeEntryId: this.activeEntryId,
      searchHistoryMaxLength: this.searchHistoryMaxLength,
      recentlyUsedTags: Array.from(this.recentlyUsedTags, (tag) => tag.id),
      recentlyUsedTagsMaxLength: this.recentlyUsedTagsMaxLength,
    };
  }

  clearPersistentPreferences(): void {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
    localStorage.removeItem(LEGACY_SEARCH_HISTORY_STORAGE_KEY);
  }

  private getMaxLength(): number {
    const configured = this.searchHistoryMaxLength;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) {
      return DEFAULT_SEARCH_HISTORY_MAX_LENGTH;
    }
    return Math.max(1, Math.floor(configured));
  }

  private trimRecentlyUsedTags(): void {
    while (this.recentlyUsedTags.length > this.recentlyUsedTagsMaxLength) {
      this.recentlyUsedTags.pop();
    }
  }

  private readSortState(): SearchHistorySortState {
    const { fileStore } = this.rootStore;
    return {
      orderBy: fileStore.orderBy,
      orderDirection: fileStore.orderDirection,
      isNaturalOrderingEnabled: fileStore.isNaturalOrderingEnabled,
      orderByExtraProperty: fileStore.orderByExtraProperty,
    };
  }

  private readCursor(): Cursor | undefined {
    const cursor = this.rootStore.uiStore.firstItem;
    return cursor ? { id: cursor.id, orderValue: cursor.orderValue } : undefined;
  }

  private getCurrentViewKind(): SearchHistoryViewKind {
    const { fileStore } = this.rootStore;
    if (fileStore.showsAllContent) {
      return 'all';
    }
    if (fileStore.showsUntaggedContent) {
      return 'untagged';
    }
    if (fileStore.showsMissingContent) {
      return 'missing';
    }
    return 'query';
  }

  private getLabel(viewKind: SearchHistoryViewKind): string {
    switch (viewKind) {
      case 'all':
        return 'All images';
      case 'untagged':
        return 'Untagged images';
      case 'missing':
        return 'Missing images';
      case 'query': {
        const labels = this.rootStore.uiStore.searchRootGroup
          .getLabels(CustomKeyDict, this.rootStore)
          .map((label) => label.label);
        return labels.join(', ') || 'Search';
      }
    }
  }

  private captureSnapshot(viewKind: SearchHistoryViewKind): SearchHistorySnapshot {
    return {
      viewKind,
      searchRootGroup: this.rootStore.uiStore.searchRootGroup.serialize(this.rootStore),
      label: this.getLabel(viewKind),
      sort: this.readSortState(),
      firstItem: this.readCursor(),
    };
  }

  private copySnapshot(snapshot: SearchHistorySnapshot): SearchHistorySnapshot {
    return { ...snapshot };
  }

  private hasSameView(entry: SearchHistoryEntry, snapshot: SearchHistorySnapshot): boolean {
    return (
      entry.viewKind === snapshot.viewKind &&
      getSearchGroupSignature(entry.searchRootGroup) ===
        getSearchGroupSignature(snapshot.searchRootGroup)
    );
  }

  private updateDetailsFromSnapshot(
    active: SearchHistoryEntry,
    snapshot: SearchHistorySnapshot,
  ): void {
    if (
      sortStatesEqual(active.sort, snapshot.sort) &&
      cursorsEqual(active.firstItem, snapshot.firstItem)
    ) {
      return;
    }
    this.replaceEntry(active.id, {
      ...active,
      sort: snapshot.sort,
      firstItem: snapshot.firstItem,
    });
  }

  private appendEntry(snapshot: SearchHistorySnapshot): void {
    const activeIndex = this.activeIndex;
    const nextEntries = activeIndex >= 0 ? this.entries.slice(0, activeIndex + 1) : [];
    const entry: SearchHistoryEntry = {
      ...this.copySnapshot(snapshot),
      id: generateId(),
      timestamp: this.now(),
    };
    nextEntries.push(entry);
    this.entries.replace(nextEntries);
    this.activeEntryId = entry.id;
    this.trimToMaxLength();
  }

  private replaceEntry(id: ID, entry: SearchHistoryEntry): void {
    const index = this.entries.findIndex((item) => item.id === id);
    if (index >= 0) {
      this.entries.splice(index, 1, entry);
    }
  }

  private restoreEntry(entry: SearchHistoryEntry): Promise<void> {
    const { uiStore, fileStore } = this.rootStore;
    uiStore.clearFileSelection();
    const fetchPromise = this.runWithoutRecording(() => {
      uiStore.applyHistorySearch(entry.searchRootGroup, entry.firstItem);
      fileStore.applyHistorySorting(entry.sort);
      switch (entry.viewKind) {
        case 'all':
          return fileStore.fetchAllFiles({ recordHistory: false });
        case 'untagged':
          return fileStore.fetchUntaggedFiles({ recordHistory: false });
        case 'missing':
          return fileStore.fetchMissingFiles({ recordHistory: false });
        case 'query':
          return fileStore.fetchFilesByQuery();
      }
    });
    return fetchPromise;
  }
}

export default HistoryStore;
