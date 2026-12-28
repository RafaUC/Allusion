import { DataStorage } from '../src/api/data-storage';
import { ClientFile } from '../src/frontend/entities/File';
import FileStore from '../src/frontend/stores/FileStore';
import RootStore from '../src/frontend/stores/RootStore';

type TestFileStoreInternals = {
  setContentAll(preserveSlideMode: boolean): void;
  fetchAllFilesInternal(preserveSlideMode: boolean): Promise<void>;
};

type TestUiStore = {
  isSlideMode: boolean;
  firstItem: { id: string; orderValue: number | null } | undefined;
  fileSelection: Set<ClientFile>;
  clearSearchCriteriaTree: () => void;
  setFirstItem: (file: ClientFile) => void;
  disableSlideMode: () => void;
};

describe('FileStore refetch', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function createStore(backend: Partial<DataStorage> = {}) {
    const uiStore: TestUiStore = {
      isSlideMode: true,
      firstItem: { id: 'file-1', orderValue: null },
      fileSelection: new Set(),
      clearSearchCriteriaTree: jest.fn(),
      setFirstItem: jest.fn((file: ClientFile) => {
        uiStore.firstItem = { id: file.id, orderValue: null };
      }),
      disableSlideMode: jest.fn(() => {
        uiStore.isSlideMode = false;
      }),
    };
    const store = new FileStore(backend as DataStorage, { uiStore } as RootStore);
    const internals = store as unknown as TestFileStoreInternals;
    const activeFile = {
      id: 'file-1',
      width: 10,
      height: 10,
      dateAdded: new Date(1),
    } as ClientFile;
    store.replaceFileList([activeFile]);

    return { store, uiStore, activeFile, internals };
  }

  it('should preserve Slide Mode and the refreshed active entity when its ID remains in view', async () => {
    const { store, uiStore, internals } = createStore();
    const refreshedFile = { id: 'file-1', width: 10, height: 10 } as ClientFile;
    jest.spyOn(internals, 'fetchAllFilesInternal').mockImplementation(async (preserveSlideMode) => {
      internals.setContentAll(preserveSlideMode);
      store.replaceFileList([refreshedFile]);
    });

    await store.refetch({ preserveSlideModeIfActiveFileRemains: true });

    expect(uiStore.isSlideMode).toBe(true);
    expect(uiStore.setFirstItem).toHaveBeenCalledWith(refreshedFile);
    expect(uiStore.disableSlideMode).not.toHaveBeenCalled();
  });

  it('should leave Slide Mode when the active file is no longer in the refreshed view', async () => {
    const { store, uiStore, internals } = createStore();
    jest.spyOn(internals, 'fetchAllFilesInternal').mockImplementation(async (preserveSlideMode) => {
      internals.setContentAll(preserveSlideMode);
      store.replaceFileList([]);
    });

    await store.refetch({ preserveSlideModeIfActiveFileRemains: true });

    expect(uiStore.disableSlideMode).toHaveBeenCalledTimes(1);
    expect(uiStore.isSlideMode).toBe(false);
  });

  it('should retain Slide Mode after a failed refresh while the old active file remains', async () => {
    const { store, uiStore } = createStore({
      searchFiles: jest.fn().mockRejectedValue(new Error('Refresh failed')),
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});

    await store.refetch({ preserveSlideModeIfActiveFileRemains: true });

    expect(uiStore.isSlideMode).toBe(true);
    expect(uiStore.firstItem?.id).toBe('file-1');
    expect(uiStore.disableSlideMode).not.toHaveBeenCalled();
  });

  it('should retain the existing default behavior for ordinary refreshes', async () => {
    const { store, uiStore, internals } = createStore();
    jest.spyOn(internals, 'fetchAllFilesInternal').mockImplementation(async (preserveSlideMode) => {
      internals.setContentAll(preserveSlideMode);
    });

    await store.refetch();

    expect(uiStore.disableSlideMode).toHaveBeenCalledTimes(1);
    expect(uiStore.isSlideMode).toBe(false);
  });
});
