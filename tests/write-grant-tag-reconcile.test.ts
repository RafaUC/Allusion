import { ID } from '../src/api/id';
import { ROOT_LOCATIONS_TAG_ID, ROOT_TAG_ID, TagDTO } from '../src/api/tag';
import { ClientTag } from '../src/frontend/entities/Tag';
import TagStore from '../src/frontend/stores/TagStore';

function createTag(id: string, overrides: Partial<TagDTO> = {}): TagDTO {
  return {
    id,
    name: id,
    dateAdded: new Date(0),
    color: '',
    subTags: [],
    impliedTags: [],
    isHidden: false,
    isVisibleInherited: false,
    isHeader: false,
    aliases: [],
    description: '',
    fileCount: 0,
    isFileCountDirty: false,
    ...overrides,
  };
}

function cloneTag(tag: TagDTO): TagDTO {
  return {
    ...tag,
    aliases: [...tag.aliases],
    subTags: [...tag.subTags],
    impliedTags: [...tag.impliedTags],
  };
}

function createBaseTree(): TagDTO[] {
  const fillers = ['extra-1', 'extra-2', 'extra-3', 'extra-4'];
  return [
    createTag(ROOT_TAG_ID, {
      name: 'Root',
      subTags: ['branch-a', 'branch-b', ...fillers],
    }),
    createTag(ROOT_LOCATIONS_TAG_ID, { name: 'Locations' }),
    createTag('branch-a', { name: 'Branch A', subTags: ['child'] }),
    createTag('child', { name: 'Child', subTags: ['grandchild'] }),
    createTag('grandchild', { name: 'Grandchild' }),
    createTag('branch-b', { name: 'Branch B' }),
    ...fillers.map((id) => createTag(id, { name: id })),
  ];
}

function createStubBackend(initialTags: TagDTO[]) {
  let tags = initialTags.map(cloneTag);
  const fetchCalls: (ID[] | undefined)[] = [];
  const saveCalls: TagDTO[] = [];

  return {
    get tags() {
      return tags;
    },
    setTags(next: TagDTO[]) {
      tags = next.map(cloneTag);
    },
    fetchCalls,
    saveCalls,
    fetchTags: async (ids?: ID[]): Promise<TagDTO[]> => {
      fetchCalls.push(ids === undefined ? undefined : [...ids]);
      return (ids === undefined ? tags : tags.filter((tag) => ids.includes(tag.id))).map(cloneTag);
    },
    fetchMaxTagModifiedAt: async (): Promise<number> => 0,
    saveTag: async (tag: TagDTO): Promise<void> => {
      saveCalls.push(cloneTag(tag));
    },
    createTag: async (): Promise<void> => {},
    removeTags: async (): Promise<void> => {},
  };
}

async function createStore(initialTags: TagDTO[]) {
  const deselected: ClientTag[] = [];
  const recentlyUsedRemoved: ClientTag[] = [];
  const rootStore = {
    uiStore: {
      deselectTag: (tag: ClientTag) => deselected.push(tag),
    },
    historyStore: {
      recentlyUsedTags: { remove: (tag: ClientTag) => recentlyUsedRemoved.push(tag) },
    },
  };
  const backend = createStubBackend(initialTags);
  const store = new TagStore(backend as any, rootStore as any);
  jest.spyOn(store, 'showTagToast').mockImplementation(() => {});
  await store.init();
  return { store, backend, deselected, recentlyUsedRemoved };
}

async function flushAutosave() {
  await jest.advanceTimersByTimeAsync(1200);
}

describe('TagStore reconcile', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should update existing tags in place, create delta tags, and refresh implied links without saving', async () => {
    const { store, backend } = await createStore(createBaseTree());
    const originalA = store.get('branch-a') as ClientTag;
    const originalChild = store.get('child') as ClientTag;

    await store.applyTagDelta([
      createTag('branch-a', {
        name: 'Renamed A',
        color: '#123456',
        description: 'updated',
        aliases: ['alias-a', 'alias-b'],
        impliedTags: ['new-tag'],
        subTags: ['child'],
      }),
      createTag('new-tag', { name: 'New Tag' }),
    ]);

    expect(store.get('branch-a')).toBe(originalA);
    expect(originalA.name).toBe('Renamed A');
    expect(originalA.color).toBe('#123456');
    expect(originalA.description).toBe('updated');
    expect(originalA.aliases.slice()).toEqual(['alias-a', 'alias-b']);
    expect(originalChild.parent).toBe(originalA);
    const created = store.get('new-tag') as ClientTag;
    expect(created).toBeDefined();
    expect(originalA.impliedTags.map((tag) => tag.id)).toEqual(['new-tag']);
    expect(created.impliedByTags.map((tag) => tag.id)).toEqual(['branch-a']);

    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
    expect(store.disableAutoSave).toBe(false);
  });

  async function expectReparent(order: 'old-first' | 'new-first') {
    const { store, backend } = await createStore(createBaseTree());
    const child = store.get('child') as ClientTag;
    const oldParent = store.get('branch-a') as ClientTag;
    const newParent = store.get('branch-b') as ClientTag;
    const oldParentDto = createTag('branch-a', { name: 'Branch A', subTags: [] });
    const newParentDto = createTag('branch-b', { name: 'Branch B', subTags: ['child'] });
    const delta =
      order === 'old-first' ? [oldParentDto, newParentDto] : [newParentDto, oldParentDto];

    await store.applyTagDelta(delta);

    expect(store.get('child')).toBe(child);
    expect(child.parent).toBe(newParent);
    expect(newParent.subTags).toContain(child);
    expect(oldParent.subTags).not.toContain(child);
    expect(store.get('grandchild')?.parent).toBe(child);
    expect(store.graphSize).toBe(10);
    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
  }

  it('should reparent a child across branches when the old parent is applied first', async () => {
    await expectReparent('old-first');
  });

  it('should reparent a child across branches when the new parent is applied first', async () => {
    await expectReparent('new-first');
  });

  it('should remove a deleted subtree confirmed absent from the backend', async () => {
    const { store, backend, deselected, recentlyUsedRemoved } = await createStore(createBaseTree());
    const child = store.get('child') as ClientTag;
    const grandchild = store.get('grandchild') as ClientTag;
    backend.setTags(
      createBaseTree().filter((tag) => tag.id !== 'child' && tag.id !== 'grandchild'),
    );
    backend.fetchCalls.length = 0;

    await store.applyTagDelta([createTag('branch-a', { name: 'Branch A', subTags: [] })]);

    expect(backend.fetchCalls).toHaveLength(1);
    expect(backend.fetchCalls[0]).toEqual(expect.arrayContaining(['child', 'grandchild']));
    expect(backend.fetchCalls[0]).toHaveLength(2);
    expect(store.get('child')).toBeUndefined();
    expect(store.get('grandchild')).toBeUndefined();
    expect((store.get('branch-a') as ClientTag).subTags).toHaveLength(0);
    expect(deselected).toEqual(expect.arrayContaining([child, grandchild]));
    expect(recentlyUsedRemoved).toEqual(expect.arrayContaining([child, grandchild]));

    child.name = 'mutated after removal';
    grandchild.name = 'mutated after removal';
    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
  });

  it('should preserve surviving tag instances and remove missing tags on a full snapshot', async () => {
    const { store, backend } = await createStore(createBaseTree());
    const originalA = store.get('branch-a') as ClientTag;
    const removedB = store.get('branch-b') as ClientTag;
    store.setTagSyncedAt(777);
    backend.fetchCalls.length = 0;

    const fillers = ['extra-1', 'extra-2', 'extra-3', 'extra-4'];
    store.updateTagGraph([
      createTag(ROOT_TAG_ID, {
        name: 'Root',
        subTags: ['branch-a', 'new-branch', ...fillers],
      }),
      createTag(ROOT_LOCATIONS_TAG_ID, { name: 'Locations' }),
      createTag('branch-a', { name: 'Branch A Updated', subTags: ['child'] }),
      createTag('child', { name: 'Child', subTags: ['grandchild'] }),
      createTag('grandchild', { name: 'Grandchild' }),
      createTag('new-branch', { name: 'New Branch', impliedTags: ['branch-a'] }),
      ...fillers.map((id) => createTag(id, { name: id })),
    ]);

    expect(store.get('branch-a')).toBe(originalA);
    expect(originalA.name).toBe('Branch A Updated');
    expect(store.get('branch-b')).toBeUndefined();
    expect(store.get('new-branch')).toBeDefined();
    expect((store.get('new-branch') as ClientTag).impliedTags).toContain(originalA);
    expect(originalA.impliedByTags.map((tag) => tag.id)).toContain('new-branch');
    expect(store.getTagSyncBaseline()).toBe(777);
    expect(backend.fetchCalls).toEqual([]);

    removedB.name = 'mutated after removal';
    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
  });

  it('should fall back to a full snapshot when the delta crosses the snapshot threshold', async () => {
    const { store, backend } = await createStore(createBaseTree());
    const updated = createBaseTree();
    updated[0] = { ...updated[0], name: 'Updated Root' };
    updated[2] = { ...updated[2], name: 'Snapshot Branch A' };
    backend.setTags(updated);
    backend.fetchCalls.length = 0;

    await store.applyTagDelta([
      createTag('extra-1', { name: 'Ignored Delta 1' }),
      createTag('extra-2', { name: 'Ignored Delta 2' }),
      createTag('extra-3', { name: 'Ignored Delta 3' }),
    ]);

    expect(backend.fetchCalls).toEqual([undefined]);
    expect(store.get(ROOT_TAG_ID)?.name).toBe('Updated Root');
    expect(store.get('branch-a')?.name).toBe('Snapshot Branch A');
    expect(store.get('extra-1')?.name).toBe('extra-1');
    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
  });

  it('should warn and skip unknown referenced tags in a delta without fetching them', async () => {
    const { store, backend } = await createStore(createBaseTree());
    backend.fetchCalls.length = 0;

    await store.applyTagDelta([
      createTag('branch-b', {
        name: 'Branch B Updated',
        subTags: ['missing-child'],
        impliedTags: ['missing-implied'],
      }),
    ]);

    expect(store.get('branch-b')?.name).toBe('Branch B Updated');
    expect(store.get('branch-b')?.subTags).toEqual([]);
    expect(store.get('branch-b')?.impliedTags).toEqual([]);
    expect(store.get('missing-child')).toBeUndefined();
    expect(store.get('missing-implied')).toBeUndefined();
    expect(backend.fetchCalls).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(
      'Tag "branch-b" references unknown sub-tag "missing-child" in delta.',
    );
    expect(console.warn).toHaveBeenCalledWith(
      'Tag "branch-b" references unknown implied tag "missing-implied".',
    );
    await flushAutosave();
    expect(backend.saveCalls).toEqual([]);
  });

  it('should skip duplicate parents and dangling references in a full snapshot', async () => {
    const { store } = await createStore(createBaseTree());
    const fillers = ['extra-1', 'extra-2', 'extra-3', 'extra-4'];

    store.updateTagGraph([
      createTag(ROOT_TAG_ID, { name: 'Root', subTags: ['branch-a', 'branch-b', ...fillers] }),
      createTag(ROOT_LOCATIONS_TAG_ID, { name: 'Locations' }),
      createTag('branch-a', { name: 'Branch A', subTags: ['child'] }),
      createTag('branch-b', {
        name: 'Branch B',
        subTags: ['child', 'missing-child'],
        impliedTags: ['missing-implied'],
      }),
      createTag('child', { name: 'Child' }),
      ...fillers.map((id) => createTag(id, { name: id })),
    ]);

    expect(store.get('child')?.parent).toBe(store.get('branch-a'));
    expect((store.get('branch-a') as ClientTag).subTags.map((tag) => tag.id)).toEqual(['child']);
    expect((store.get('branch-b') as ClientTag).subTags).toEqual([]);
    expect(store.get('missing-child')).toBeUndefined();
    expect(store.get('missing-implied')).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith('Tag "child" is referenced by more than one parent.');
    expect(console.warn).toHaveBeenCalledWith(
      'Tag "branch-b" references unknown sub-tag "missing-child".',
    );
    expect(console.warn).toHaveBeenCalledWith(
      'Tag "branch-b" references unknown implied tag "missing-implied".',
    );
    await flushAutosave();
  });
});
