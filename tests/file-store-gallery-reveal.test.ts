import { DataStorage } from '../src/api/data-storage';
import { OrderDirection } from '../src/api/data-storage-search';
import { FileDTO } from '../src/api/file';
import type { ClientExtraProperty } from '../src/frontend/entities/ExtraProperty';
import { ClientFile } from '../src/frontend/entities/File';
import FileStore from '../src/frontend/stores/FileStore';
import RootStore from '../src/frontend/stores/RootStore';

function createFileDto(id: string, extraProperties: Record<string, number> = {}): FileDTO {
  const now = new Date(1);
  return {
    id,
    ino: `ino-${id}`,
    locationId: 'location-1',
    relativePath: `${id}.jpg`,
    absolutePath: `C:/images/${id}.jpg`,
    tags: [],
    tagSorting: 'insertion',
    extraProperties,
    dateAdded: now,
    dateModified: now,
    dateModifiedOS: now,
    dateLastIndexed: now,
    name: `${id}.jpg`,
    extension: 'jpg',
    size: 10,
    width: 100,
    height: 100,
    dateCreated: now,
  };
}

function createUiStore() {
  return {
    replaceSearchCriteriaWithoutRefetch: jest.fn(),
    clearFileSelection: jest.fn(),
    setFirstItem: jest.fn(),
    selectFile: jest.fn(),
    requestGalleryScrollToFile: jest.fn(),
  };
}

type TestFileStoreInternals = {
  fetchAllFilesInternal(preserveSlideMode: boolean): Promise<void>;
  fetchFilesByQueryInternal(preserveSlideMode: boolean): Promise<void>;
};

function createStore(uiStore: ReturnType<typeof createUiStore>) {
  const store = new FileStore({} as DataStorage, { uiStore } as unknown as RootStore);
  return { store, internals: store as unknown as TestFileStoreInternals };
}

describe('FileStore gallery reveal', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('selects and requests a centered scroll for an already loaded file without refetching', async () => {
    const uiStore = createUiStore();
    const { store, internals } = createStore(uiStore);
    const loadedFile = { id: 'file-1', width: 10, height: 10 } as ClientFile;
    store.replaceFileList([loadedFile]);
    const fetchAll = jest.spyOn(internals, 'fetchAllFilesInternal');

    await store.revealFileInGallery(createFileDto('file-1'));

    expect(fetchAll).not.toHaveBeenCalled();
    expect(uiStore.clearFileSelection).not.toHaveBeenCalled();
    expect(uiStore.selectFile).toHaveBeenCalledWith(loadedFile, true);
    expect(uiStore.requestGalleryScrollToFile).toHaveBeenCalledWith('file-1');
  });

  it('refetches with an unloaded file as cursor and then selects and centers it', async () => {
    const uiStore = createUiStore();
    const { store, internals } = createStore(uiStore);
    const targetDto = createFileDto('file-2');
    const revealedFile = { id: 'file-2', width: 10, height: 10 } as ClientFile;
    const fetchAll = jest.spyOn(internals, 'fetchAllFilesInternal').mockImplementation(async () => {
      store.replaceFileList([revealedFile]);
    });

    await store.revealFileInGallery(targetDto);

    expect(uiStore.clearFileSelection).toHaveBeenCalledTimes(1);
    expect(uiStore.setFirstItem).toHaveBeenCalledWith(targetDto);
    expect(fetchAll).toHaveBeenCalledTimes(1);
    expect(uiStore.selectFile).toHaveBeenCalledWith(revealedFile, true);
    expect(uiStore.requestGalleryScrollToFile).toHaveBeenCalledWith('file-2');
  });

  it('views a group in gallery with the clicked file as the initial query cursor', async () => {
    const uiStore = createUiStore();
    const { store, internals } = createStore(uiStore);
    const targetDto = createFileDto('file-2', { 'group-1': 5 });
    const revealedFile = { id: 'file-2', width: 10, height: 10 } as ClientFile;
    const fetchQuery = jest
      .spyOn(internals, 'fetchFilesByQueryInternal')
      .mockImplementation(async () => {
        store.replaceFileList([revealedFile]);
      });

    await store.viewExtraPropertyInGallery({ id: 'group-1' } as ClientExtraProperty, targetDto);

    expect(uiStore.replaceSearchCriteriaWithoutRefetch).toHaveBeenCalledTimes(1);
    expect(uiStore.clearFileSelection).toHaveBeenCalledTimes(1);
    expect(uiStore.setFirstItem).toHaveBeenCalledWith(targetDto);
    expect(fetchQuery).toHaveBeenCalledTimes(1);
    expect(store.orderBy).toBe('extraProperties');
    expect(store.orderByExtraProperty).toBe('group-1');
    expect(store.orderDirection).toBe(OrderDirection.Asc);
    expect(uiStore.selectFile).toHaveBeenCalledWith(revealedFile, true);
    expect(uiStore.requestGalleryScrollToFile).toHaveBeenCalledWith('file-2');
  });
});
