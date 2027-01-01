import { runInAction } from 'mobx';

import { Cursor, OrderBy, OrderDirection } from '../src/api/data-storage-search';
import { SearchGroupDTO } from '../src/api/file-search';
import { FileDTO } from '../src/api/file';
import { ID } from '../src/api/id';
import { IStringSearchCriteria } from '../src/api/search-criteria';
import type { ClientTag } from '../src/frontend/entities/Tag';
import HistoryStore, {
  COALESCE_THRESHOLD_MS,
  HISTORY_STORAGE_KEY,
  SearchHistoryEntry,
  SearchHistorySortState,
  SearchHistoryViewKind,
} from '../src/frontend/stores/HistoryStore';
import type RootStore from '../src/frontend/stores/RootStore';

class MemoryStorage {
  private readonly entries = new Map<string, string>();

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

function makeGroup(id: string, label: string): SearchGroupDTO {
  const criteria: IStringSearchCriteria = {
    id: `criteria-${id}`,
    key: 'name',
    valueType: 'string',
    operator: 'contains',
    value: label,
  };
  return {
    id: `group-${id}`,
    name: '',
    conjunction: 'and',
    children: [criteria],
  };
}

function makeSort(overrides: Partial<SearchHistorySortState> = {}): SearchHistorySortState {
  return {
    orderBy: 'dateAdded' as OrderBy<FileDTO>,
    orderDirection: OrderDirection.Desc,
    isNaturalOrderingEnabled: false,
    orderByExtraProperty: '',
    ...overrides,
  };
}

function createHarness() {
  let now = 1_000_000;
  const state = {
    viewKind: 'all' as SearchHistoryViewKind,
    group: makeGroup('group-a', 'Label A'),
    label: 'Label A',
    sort: makeSort(),
    firstItem: undefined as Cursor | undefined,
  };
  const tags = new Map<string, ClientTag>([
    ['tag-1', { id: 'tag-1' } as ClientTag],
    ['tag-2', { id: 'tag-2' } as ClientTag],
    ['tag-3', { id: 'tag-3' } as ClientTag],
  ]);

  const uiStore = {
    get firstItem() {
      return state.firstItem;
    },
    set firstItem(value: Cursor | undefined) {
      state.firstItem = value;
    },
    searchRootGroup: {
      serialize: () => state.group,
      getLabels: () => [{ id: 'label-1', label: state.label, isSystemTag: false }],
    },
    clearFileSelection: jest.fn(),
    applyHistorySearch: jest.fn((dto: SearchGroupDTO, cursor: Cursor | undefined) => {
      state.group = dto;
      state.firstItem = cursor;
    }),
  };

  const fileStore = {
    get showsAllContent() {
      return state.viewKind === 'all';
    },
    get showsUntaggedContent() {
      return state.viewKind === 'untagged';
    },
    get showsMissingContent() {
      return state.viewKind === 'missing';
    },
    orderBy: state.sort.orderBy,
    orderDirection: state.sort.orderDirection,
    isNaturalOrderingEnabled: state.sort.isNaturalOrderingEnabled,
    orderByExtraProperty: state.sort.orderByExtraProperty,
    applyHistorySorting: jest.fn((sort: SearchHistorySortState) => {
      state.sort = sort;
      fileStore.orderBy = sort.orderBy;
      fileStore.orderDirection = sort.orderDirection;
      fileStore.isNaturalOrderingEnabled = sort.isNaturalOrderingEnabled;
      fileStore.orderByExtraProperty = sort.orderByExtraProperty;
    }),
    fetchAllFiles: jest.fn(async () => {
      state.viewKind = 'all';
    }),
    fetchUntaggedFiles: jest.fn(async () => {
      state.viewKind = 'untagged';
    }),
    fetchMissingFiles: jest.fn(async () => {
      state.viewKind = 'missing';
    }),
    fetchFilesByQuery: jest.fn(async () => {
      state.viewKind = 'query';
    }),
  };

  const tagStore = {
    getTags: jest.fn((ids: ID[]) => {
      const result = new Set<ClientTag>();
      for (const id of ids) {
        const tag = tags.get(id);
        if (tag) {
          result.add(tag);
        }
      }
      return result;
    }),
  };

  const rootStore = { uiStore, fileStore, tagStore } as unknown as RootStore;
  const historyStore = new HistoryStore(rootStore, () => now);

  return {
    historyStore,
    uiStore,
    fileStore,
    tagStore,
    state,
    setNow(value: number) {
      now = value;
    },
    advance(ms: number) {
      now += ms;
    },
    setView(
      viewKind: SearchHistoryViewKind,
      groupId: string = viewKind,
      label: string = `Label ${viewKind}`,
    ) {
      state.viewKind = viewKind;
      state.group = makeGroup(groupId, label);
      state.label = label;
    },
    setGroup(groupId: string, label = `Label ${groupId}`) {
      state.group = makeGroup(groupId, label);
      state.label = label;
    },
    setCursor(cursor: Cursor | undefined) {
      state.firstItem = cursor;
    },
    setSort(sort: SearchHistorySortState) {
      state.sort = sort;
      fileStore.orderBy = sort.orderBy;
      fileStore.orderDirection = sort.orderDirection;
      fileStore.isNaturalOrderingEnabled = sort.isNaturalOrderingEnabled;
      fileStore.orderByExtraProperty = sort.orderByExtraProperty;
    },
  };
}

async function settleNavigation(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('HistoryStore', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as { localStorage?: Storage }).localStorage = storage as unknown as Storage;
  });

  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { localStorage?: Storage }).localStorage;
    jest.restoreAllMocks();
  });

  describe('search history recording', () => {
    it('records a snapshot with search group, view kind, sort, cursor and label', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      const sort = makeSort({ orderBy: 'name', orderDirection: OrderDirection.Asc });
      const cursor: Cursor = { id: 'file-1', orderValue: 42 };
      harness.setView('query', 'query-a', 'Tag A');
      harness.setSort(sort);
      harness.setCursor(cursor);

      historyStore.recordCurrentView('query');

      expect(historyStore.entries).toHaveLength(1);
      const entry = historyStore.entries[0];
      expect(entry.id).toBeTruthy();
      expect(entry.timestamp).toBe(1_000_000);
      expect(entry.viewKind).toBe('query');
      expect(entry.searchRootGroup).toEqual(harness.state.group);
      expect(entry.sort).toEqual(sort);
      expect(entry.firstItem).toEqual(cursor);
      expect(entry.label).toBe('Tag A');
      expect(historyStore.activeEntryId).toBe(entry.id);
    });

    it('coalesces same-view modifications within the threshold and creates a new entry after it', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('query', 'query-a');
      historyStore.recordCurrentView('query');
      const firstId = historyStore.entries[0].id;

      harness.advance(10_000);
      harness.setGroup('query-b');
      historyStore.recordCurrentModify();

      expect(historyStore.entries).toHaveLength(1);
      expect(historyStore.entries[0].id).toBe(firstId);
      expect(historyStore.entries[0].searchRootGroup).toEqual(harness.state.group);
      expect(historyStore.entries[0].timestamp).toBe(1_010_000);

      harness.advance(COALESCE_THRESHOLD_MS + 1);
      harness.setGroup('query-c');
      historyStore.recordCurrentModify();

      expect(historyStore.entries).toHaveLength(2);
      expect(historyStore.entries[0].id).toBe(firstId);
      expect(historyStore.entries[1].id).not.toBe(firstId);
      expect(historyStore.activeEntryId).toBe(historyStore.entries[1].id);
      expect(historyStore.entries[1].searchRootGroup).toEqual(harness.state.group);
    });

    it('treats a view kind change from modify as a new entry even within the threshold', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('query', 'query-a');
      historyStore.recordCurrentView('query');

      harness.advance(1_000);
      harness.setView('all');
      historyStore.recordCurrentModify();

      expect(historyStore.entries).toHaveLength(2);
      expect(historyStore.entries.map((entry) => entry.viewKind)).toEqual(['query', 'all']);
    });

    it('ignores duplicate snapshots of the active view but refreshes sort and cursor details', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('all');
      historyStore.recordCurrentView('all');
      const timestamp = historyStore.entries[0].timestamp;

      harness.advance(1_000);
      historyStore.recordCurrentModify();
      expect(historyStore.entries).toHaveLength(1);
      expect(historyStore.entries[0].timestamp).toBe(timestamp);

      harness.advance(1_000);
      harness.setSort(makeSort({ orderBy: 'name', orderDirection: OrderDirection.Asc }));
      harness.setCursor({ id: 'file-2', orderValue: '2' });
      historyStore.recordCurrentModify();

      expect(historyStore.entries).toHaveLength(1);
      expect(historyStore.entries[0].timestamp).toBe(timestamp);
      expect(historyStore.entries[0].sort.orderBy).toBe('name');
      expect(historyStore.entries[0].firstItem).toEqual({ id: 'file-2', orderValue: '2' });
    });

    it('always appends for replacements and view changes and truncates forward entries', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('all');
      historyStore.recordCurrentView('all');

      harness.advance(1_000);
      harness.setView('untagged');
      historyStore.recordCurrentView('untagged');

      harness.advance(1_000);
      harness.setView('query', 'query-a');
      historyStore.recordCurrentReplace('query');
      expect(historyStore.entries).toHaveLength(3);

      historyStore.goBack();
      expect(historyStore.activeEntryId).toBe(historyStore.entries[1].id);
      harness.advance(1_000);
      harness.setView('query', 'query-b');
      historyStore.recordCurrentReplace('query');

      expect(historyStore.entries).toHaveLength(3);
      expect(historyStore.entries.map((entry) => entry.viewKind)).toEqual([
        'all',
        'untagged',
        'query',
      ]);
      expect(historyStore.entries[2].searchRootGroup).toEqual(harness.state.group);
      expect(historyStore.activeEntryId).toBe(historyStore.entries[2].id);
    });
  });

  describe('navigation', () => {
    function createThreeEntries() {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('all');
      historyStore.recordCurrentView('all');
      harness.advance(1_000);
      harness.setView('untagged');
      historyStore.recordCurrentView('untagged');
      harness.advance(1_000);
      harness.setView('query', 'query-a');
      historyStore.recordCurrentView('query');
      return harness;
    }

    it('navigates by id, bumps the target timestamp and preserves forward entries', async () => {
      const harness = createThreeEntries();
      const { historyStore } = harness;
      const firstId = historyStore.entries[0].id;
      const secondId = historyStore.entries[1].id;
      const thirdId = historyStore.entries[2].id;
      expect(historyStore.canGoForward).toBe(false);

      historyStore.goBack();
      await settleNavigation();
      expect(historyStore.activeEntryId).toBe(secondId);
      expect(historyStore.canGoBack).toBe(true);
      expect(historyStore.canGoForward).toBe(true);
      expect(historyStore.entries[1].timestamp).toBe(1_002_000);

      harness.advance(1_000);
      harness.setGroup('query-b');
      historyStore.recordCurrentModify();
      expect(historyStore.entries).toHaveLength(3);
      expect(historyStore.entries[1].id).toBe(secondId);
      expect(historyStore.entries[1].searchRootGroup).toEqual(harness.state.group);
      expect(historyStore.entries[2].id).toBe(thirdId);

      historyStore.goForward();
      await settleNavigation();
      expect(historyStore.activeEntryId).toBe(thirdId);

      await historyStore.goToEntry(firstId);
      expect(historyStore.activeEntryId).toBe(firstId);
      await historyStore.goToEntry('missing-id');
      expect(historyStore.activeEntryId).toBe(firstId);
    });

    it('restores search, sorting and cursor and dispatches the fetch matching the view kind', async () => {
      const harness = createThreeEntries();
      const { historyStore, uiStore, fileStore } = harness;
      harness.advance(1_000);
      harness.setView('missing');
      historyStore.recordCurrentView('missing');
      const queryEntry: SearchHistoryEntry = {
        ...historyStore.entries[2],
        sort: makeSort({ orderBy: 'name', orderDirection: OrderDirection.Asc }),
        firstItem: { id: 'file-9', orderValue: 9 },
      };
      historyStore.entries.splice(2, 1, queryEntry);

      await historyStore.goToEntry(queryEntry.id);

      expect(uiStore.clearFileSelection).toHaveBeenCalledTimes(1);
      expect(uiStore.applyHistorySearch).toHaveBeenCalledWith(
        queryEntry.searchRootGroup,
        queryEntry.firstItem,
      );
      expect(fileStore.applyHistorySorting).toHaveBeenCalledWith(queryEntry.sort);
      expect(fileStore.fetchFilesByQuery).toHaveBeenCalledTimes(1);
      expect(fileStore.fetchMissingFiles).not.toHaveBeenCalled();

      const allEntry = historyStore.entries[0];
      await historyStore.goToEntry(allEntry.id);
      expect(fileStore.fetchAllFiles).toHaveBeenCalledWith({ recordHistory: false });

      const untaggedEntry = historyStore.entries[1];
      await historyStore.goToEntry(untaggedEntry.id);
      expect(fileStore.fetchUntaggedFiles).toHaveBeenCalledWith({ recordHistory: false });
    });

    it('suppresses recording while restoring a history entry', async () => {
      const harness = createThreeEntries();
      const { historyStore, fileStore } = harness;
      const firstId = historyStore.entries[0].id;
      fileStore.fetchAllFiles.mockImplementation(async () => {
        historyStore.recordCurrentView('all');
      });

      await historyStore.goToEntry(firstId);

      expect(historyStore.entries).toHaveLength(3);
      expect(historyStore.activeEntryId).toBe(firstId);
    });
  });

  describe('max length and persistence', () => {
    it('clamps max lengths, trims oldest entries and trims recent tags', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      historyStore.setSearchHistoryMaxLength(1);
      expect(historyStore.searchHistoryMaxLength).toBe(HistoryStore.MIN_SEARCH_HISTORY_LENGTH);
      historyStore.setSearchHistoryMaxLength(999);
      expect(historyStore.searchHistoryMaxLength).toBe(HistoryStore.MAX_SEARCH_HISTORY_LENGTH);

      historyStore.setSearchHistoryMaxLength(5);
      for (let i = 0; i < 6; i++) {
        harness.advance(1_000);
        harness.setView('query', `query-${i}`, `Tag ${i}`);
        historyStore.recordCurrentView('query');
      }
      expect(historyStore.entries).toHaveLength(5);
      expect(historyStore.entries[0].label).toBe('Tag 1');
      expect(historyStore.entries[4].label).toBe('Tag 5');
      expect(historyStore.activeEntryId).toBe(historyStore.entries[4].id);

      const tag1 = { id: 'tag-1' } as ClientTag;
      const tag2 = { id: 'tag-2' } as ClientTag;
      const tag3 = { id: 'tag-3' } as ClientTag;
      runInAction(() => historyStore.recentlyUsedTags.replace([tag1, tag2, tag3]));
      historyStore.setRecentlyUsedTagsMaxLength(2);
      expect(historyStore.recentlyUsedTags).toHaveLength(2);
      expect(historyStore.recentlyUsedTags.map((tag) => tag.id)).toEqual(['tag-1', 'tag-2']);
      historyStore.setRecentlyUsedTagsMaxLength(999);
      expect(historyStore.recentlyUsedTagsMaxLength).toBe(HistoryStore.MAX_RECENTLY_USED_TAGS);
    });

    it('debounces recently used tags and enforces their max length', () => {
      jest.useFakeTimers();
      const harness = createHarness();
      const { historyStore } = harness;
      const tag1 = { id: 'tag-1' } as ClientTag;
      const tag2 = { id: 'tag-2' } as ClientTag;
      const tag3 = { id: 'tag-3' } as ClientTag;
      historyStore.setRecentlyUsedTagsMaxLength(2);

      historyStore.addRecentlyUsedTag(tag1);
      jest.advanceTimersByTime(1999);
      expect(historyStore.recentlyUsedTags).toHaveLength(0);
      jest.advanceTimersByTime(1);
      expect(historyStore.recentlyUsedTags.map((tag) => tag.id)).toEqual(['tag-1']);

      historyStore.addRecentlyUsedTag(tag2);
      historyStore.addRecentlyUsedTag(tag3);
      jest.advanceTimersByTime(2000);
      expect(historyStore.recentlyUsedTags.map((tag) => tag.id)).toEqual(['tag-3', 'tag-2']);

      historyStore.setRecentlyUsedTagsMaxLength(0);
      historyStore.addRecentlyUsedTag(tag1);
      jest.advanceTimersByTime(2000);
      expect(historyStore.recentlyUsedTags).toHaveLength(0);
    });

    it('round-trips history and recent tags through localStorage', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('query', 'query-a');
      harness.setSort(makeSort({ orderBy: 'name', orderDirection: OrderDirection.Asc }));
      harness.setCursor({ id: 'file-1', orderValue: 7 });
      historyStore.recordCurrentView('query');
      historyStore.setSearchHistoryMaxLength(10);
      historyStore.setRecentlyUsedTagsMaxLength(3);
      runInAction(() =>
        historyStore.recentlyUsedTags.replace([
          { id: 'tag-2' } as ClientTag,
          { id: 'tag-1' } as ClientTag,
        ]),
      );

      const payload = historyStore.getPersistentPreferences();
      storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(payload));

      const restored = createHarness();
      restored.historyStore.recoverPersistentPreferences();

      expect(restored.historyStore.entries).toHaveLength(1);
      const entry = restored.historyStore.entries[0];
      expect(entry.searchRootGroup).toEqual(harness.historyStore.entries[0].searchRootGroup);
      expect(entry.viewKind).toBe('query');
      expect(entry.sort).toEqual(harness.historyStore.entries[0].sort);
      expect(entry.firstItem).toEqual({ id: 'file-1', orderValue: 7 });
      expect(restored.historyStore.activeEntryId).toBe(entry.id);
      expect(restored.historyStore.searchHistoryMaxLength).toBe(10);
      expect(restored.historyStore.recentlyUsedTagsMaxLength).toBe(3);
      expect(restored.historyStore.recentlyUsedTags.map((tag) => tag.id)).toEqual([
        'tag-2',
        'tag-1',
      ]);

      historyStore.clearPersistentPreferences();
      expect(storage.getItem(HISTORY_STORAGE_KEY)).toBeNull();
    });

    it('migrates legacy recently used tags from UiStore preferences and drops malformed entries', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      storage.setItem(
        'preferences',
        JSON.stringify({
          recentlyUsedTags: ['tag-1', 'tag-2', 'tag-1', 'deleted-tag'],
          recentlyUsedTagsMaxLength: 2,
        }),
      );
      storage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify({
          entries: [
            {
              id: 'entry-1',
              timestamp: 100,
              viewKind: 'all',
              searchRootGroup: makeGroup('a', 'A'),
              label: 'All images',
              sort: makeSort(),
              firstItem: undefined,
            },
            { id: 'bad-entry' },
          ],
          activeEntryId: 'missing-active-id',
        }),
      );

      historyStore.recoverPersistentPreferences();

      expect(historyStore.entries).toHaveLength(1);
      expect(historyStore.entries[0].id).toBe('entry-1');
      expect(historyStore.activeEntryId).toBe('entry-1');
      expect(historyStore.recentlyUsedTagsMaxLength).toBe(2);
      expect(historyStore.recentlyUsedTags.map((tag) => tag.id)).toEqual(['tag-1', 'tag-2']);
    });

    it('supports explicit recording suppression and clear', () => {
      const harness = createHarness();
      const { historyStore } = harness;
      harness.setView('all');
      historyStore.recordCurrentView('all');

      historyStore.runWithoutRecording(() => {
        harness.setGroup('query-a');
        historyStore.recordCurrentModify();
      });
      expect(historyStore.entries).toHaveLength(1);

      historyStore.clear();
      expect(historyStore.entries).toHaveLength(0);
      expect(historyStore.activeEntryId).toBeUndefined();
      expect(historyStore.recentlyUsedTags).toHaveLength(0);
    });
  });
});
