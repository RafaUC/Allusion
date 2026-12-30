import { DataStorage } from '../src/api/data-storage';
import { OrderDirection } from '../src/api/data-storage-search';
import { ExtraPropertyType } from '../src/api/extraProperty';
import { FileDTO } from '../src/api/file';
import ExtraPropertyStore from '../src/frontend/stores/ExtraPropertyStore';
import RootStore from '../src/frontend/stores/RootStore';

function createFile(id: string, rank?: number): FileDTO {
  const now = new Date(1);
  return {
    id,
    ino: `ino-${id}`,
    locationId: 'location-1',
    relativePath: `${id}.jpg`,
    absolutePath: `C:/images/${id}.jpg`,
    tags: [],
    tagSorting: 'insertion',
    extraProperties: rank === undefined ? {} : { 'group-1': rank },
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

function createStore(backend: Partial<DataStorage>) {
  const rootStore = {
    uiStore: {},
    fileStore: { refetch: jest.fn() },
  } as unknown as RootStore;
  return new ExtraPropertyStore(backend as DataStorage, rootStore);
}

describe('ExtraPropertyStore group paging', () => {
  it('should query the first page with presence, ascending rank and an explicit limit', async () => {
    const searchFiles = jest
      .fn()
      .mockResolvedValue([createFile('file-a', 0), createFile('file-b', 0)]);
    const store = createStore({ fetchExtraProperties: jest.fn(), searchFiles } as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 2);

    expect(page.files.map((file) => file.id)).toEqual(['file-a', 'file-b']);
    expect(page.firstCursor).toEqual({ id: 'file-a', orderValue: 0 });
    expect(page.lastCursor).toEqual({ id: 'file-b', orderValue: 0 });
    expect(searchFiles).toHaveBeenCalledWith(
      {
        conjunction: 'and',
        children: [
          {
            key: 'extraProperties',
            valueType: 'indexSignature',
            operator: 'existsInFile',
            value: ['group-1', 0],
          },
        ],
      },
      'extraProperties',
      0,
      false,
      2,
      'after',
      undefined,
      'group-1',
    );
  });

  it('should use the last and first file cursors for next and previous pages', async () => {
    const searchFiles = jest
      .fn()
      .mockResolvedValueOnce([createFile('file-b', 1)])
      .mockResolvedValueOnce([createFile('file-a', 0)]);
    const store = createStore({ searchFiles } as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    await store.fetchNextGroupPage('group-1', createFile('file-a', 0), 10);
    await store.fetchPreviousGroupPage('group-1', createFile('file-b', 1), 10);

    expect(searchFiles).toHaveBeenNthCalledWith(
      1,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      10,
      'after',
      { id: 'file-a', orderValue: 0 },
      'group-1',
    );
    expect(searchFiles).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      10,
      'before',
      { id: 'file-b', orderValue: 1 },
      'group-1',
    );
  });

  it('should return an empty page for unknown, text or ordinary properties', async () => {
    const searchFiles = jest.fn();
    const store = createStore({ searchFiles } as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'text-1',
        type: ExtraPropertyType.text,
        name: 'Caption',
        dateAdded: new Date(1),
        isGroup: false,
      },
      {
        id: 'ordinary-1',
        type: ExtraPropertyType.number,
        name: 'Page count',
        dateAdded: new Date(1),
        isGroup: false,
      },
    ]);

    await expect(store.fetchFirstGroupPage('unknown')).resolves.toMatchObject({ files: [] });
    await expect(store.fetchFirstGroupPage('text-1')).resolves.toMatchObject({ files: [] });
    await expect(store.fetchFirstGroupPage('ordinary-1')).resolves.toMatchObject({ files: [] });
    expect(searchFiles).not.toHaveBeenCalled();
  });

  it('should center the first page on the active file only when it belongs to the group', async () => {
    const activeFile = createFile('file-b', 1);
    const beforeFile = createFile('file-a', 0);
    const afterFile = createFile('file-c', 2);
    const searchFiles = jest
      .fn()
      .mockResolvedValueOnce([beforeFile])
      .mockResolvedValueOnce([afterFile]);
    const backend = {
      fetchFilesByID: jest.fn().mockResolvedValue([activeFile]),
      searchFiles,
    };
    const store = createStore(backend as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 3, 'file-b');

    expect(page.files.map((file) => file.id)).toEqual(['file-a', 'file-b', 'file-c']);
    expect(backend.fetchFilesByID).toHaveBeenCalledTimes(1);
    expect(backend.fetchFilesByID).toHaveBeenCalledWith(['file-b']);
    expect(searchFiles).toHaveBeenNthCalledWith(
      1,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      1,
      'before',
      { id: 'file-b', orderValue: 1 },
      'group-1',
    );
    expect(searchFiles).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      1,
      'after',
      { id: 'file-b', orderValue: 1 },
      'group-1',
    );
  });

  it('should preserve ascending order from both centered sides without reversing twice', async () => {
    const activeFile = createFile('file-d', 3);
    const searchFiles = jest
      .fn()
      .mockResolvedValueOnce([createFile('file-b', 1), createFile('file-c', 2)])
      .mockResolvedValueOnce([createFile('file-e', 4), createFile('file-f', 5)]);
    const backend = {
      fetchFilesByID: jest.fn().mockResolvedValue([activeFile]),
      searchFiles,
    };
    const store = createStore(backend as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 5, 'file-d');

    expect(page.files.map((file) => file.id)).toEqual([
      'file-b',
      'file-c',
      'file-d',
      'file-e',
      'file-f',
    ]);
    expect(page.firstCursor).toEqual({ id: 'file-b', orderValue: 1 });
    expect(page.lastCursor).toEqual({ id: 'file-f', orderValue: 5 });
    expect(searchFiles).toHaveBeenNthCalledWith(
      1,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      2,
      'before',
      { id: 'file-d', orderValue: 3 },
      'group-1',
    );
    expect(searchFiles).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      'extraProperties',
      0,
      false,
      2,
      'after',
      { id: 'file-d', orderValue: 3 },
      'group-1',
    );
  });

  it('should return only the active file for a centered page limit of one', async () => {
    const activeFile = createFile('file-b', 1);
    const searchFiles = jest.fn();
    const backend = {
      fetchFilesByID: jest.fn().mockResolvedValue([activeFile]),
      searchFiles,
    };
    const store = createStore(backend as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 1, 'file-b');

    expect(page.files.map((file) => file.id)).toEqual(['file-b']);
    expect(page.firstCursor).toEqual({ id: 'file-b', orderValue: 1 });
    expect(page.lastCursor).toEqual({ id: 'file-b', orderValue: 1 });
    expect(backend.fetchFilesByID).toHaveBeenCalledTimes(1);
    expect(searchFiles).not.toHaveBeenCalled();
  });

  it('should fall back to the first page when the active file cannot be fetched', async () => {
    const searchFiles = jest.fn().mockResolvedValue([createFile('file-a', 0)]);
    const backend = {
      fetchFilesByID: jest.fn().mockResolvedValue([]),
      searchFiles,
    };
    const store = createStore(backend as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 250, 'missing-file');

    expect(page.files.map((file) => file.id)).toEqual(['file-a']);
    expect(backend.fetchFilesByID).toHaveBeenCalledWith(['missing-file']);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledWith(
      expect.any(Object),
      'extraProperties',
      0,
      false,
      250,
      'after',
      undefined,
      'group-1',
    );
  });

  it('should fall back to the first group page when the active file is absent or outside the group', async () => {
    const searchFiles = jest.fn().mockResolvedValue([createFile('file-a', 0)]);
    const backend = {
      fetchFilesByID: jest.fn().mockResolvedValue([createFile('file-x')]),
      searchFiles,
    };
    const store = createStore(backend as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 250, 'file-x');

    expect(page.files.map((file) => file.id)).toEqual(['file-a']);
    expect(searchFiles).toHaveBeenCalledWith(
      expect.any(Object),
      'extraProperties',
      0,
      false,
      250,
      'after',
      undefined,
      'group-1',
    );
  });

  it('should preserve rank zero and exclude absent values from returned cursor rank values', async () => {
    const searchFiles = jest.fn().mockResolvedValue([createFile('file-zero', 0)]);
    const store = createStore({ searchFiles } as any);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);

    const page = await store.fetchFirstGroupPage('group-1', 250);

    expect(page.files[0].extraProperties['group-1']).toBe(0);
    expect(page.firstCursor).toEqual({ id: 'file-zero', orderValue: 0 });
    expect(createFile('file-absent').extraProperties).toEqual({});
  });
});

describe('ExtraPropertyStore group membership assignment', () => {
  it('appends new group members with normalized ranks after the current maximum', async () => {
    const searchFiles = jest.fn().mockResolvedValue([createFile('file-z', 10)]);
    const rootStore = {
      uiStore: { isAllFilesSelected: false },
      fileStore: { dispatchToFilteredFiles: jest.fn() },
    } as unknown as RootStore;
    const store = new ExtraPropertyStore({ searchFiles } as unknown as DataStorage, rootStore);

    await store.updateExtraPropertiesMap([
      {
        id: 'group-1',
        type: ExtraPropertyType.number,
        name: 'Comic references',
        dateAdded: new Date(1),
        isGroup: true,
      },
    ]);
    const group = store.get('group-1');
    if (group === undefined) {
      throw new Error('Expected group definition');
    }

    const createClientFile = (id: string, existingRank?: number) => {
      const extraProperties = new Map();
      if (existingRank !== undefined) {
        extraProperties.set(group, existingRank);
      }
      const file = {
        id,
        extraProperties,
        setExtraProperty: jest.fn((extraProperty, value) => {
          extraProperties.set(extraProperty, value);
        }),
      };
      return file as any;
    };
    const fileB = createClientFile('file-b');
    const fileA = createClientFile('file-a');
    const existingMember = createClientFile('file-existing', 1);

    await store.dispatchOnFiles([fileB, existingMember, fileA], group, undefined, false);

    expect(searchFiles).toHaveBeenCalledWith(
      {
        conjunction: 'and',
        children: [
          {
            key: 'extraProperties',
            valueType: 'indexSignature',
            operator: 'existsInFile',
            value: ['group-1', 0],
          },
        ],
      },
      'extraProperties',
      OrderDirection.Desc,
      false,
      1,
      'after',
      undefined,
      'group-1',
    );
    expect(fileA.extraProperties.get(group)).toBe(11);
    expect(fileB.extraProperties.get(group)).toBe(12);
    expect(existingMember.extraProperties.get(group)).toBe(1);
    expect(existingMember.setExtraProperty).not.toHaveBeenCalled();
  });
});
