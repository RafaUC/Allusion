import { action, computed, makeObservable, observable, runInAction } from 'mobx';

import { DataStorage, makeFileBatchFetcher } from '../../api/data-storage';
import { generateId, ID } from '../../api/id';
import { ROOT_TAG_ID, ROOT_LOCATIONS_TAG_ID, TagDTO } from '../../api/tag';
import { ClientTagSearchCriteria } from '../entities/SearchCriteria';
import { ClientTag } from '../entities/Tag';
import RootStore from './RootStore';
import { AppToaster, IToastProps } from '../components/Toaster';
import { FileDTO } from 'src/api/file';
import { normalizeBase } from 'common/core';
import { ConditionGroupDTO } from 'src/api/data-storage-search';
import { debounce, timeout as wait } from 'common/timeout';
import { batchReducer } from 'common/promise';
import { ClientLocation, ClientSubLocation } from '../entities/Location';

const AUTO_SAVE_DISABLE_TIMEOUT_MS = 30_000;
const UPDATE_TAG_GRAPH_HANDLER_ID = 'update-tag-graph';
const APPLY_TAG_DELTA_HANDLER_ID = 'apply-tag-delta';
const REFRESH_LOCATION_TAGS_HANDLER_ID = 'refresh-location-tags';
const TAG_DELTA_FULL_SNAPSHOT_COUNT = 1000;
const TAG_DELTA_FULL_SNAPSHOT_RATIO = 0.25;
let autoSaveHandlerCounter = 0;

/**
 * Based on https://mobx.js.org/best/store.html
 */
class TagStore {
  private readonly backend: DataStorage;
  private readonly rootStore: RootStore;

  /** A lookup map to speedup finding entities */
  private dirtyTags = new Set<ClientTag>();
  private readonly tagGraph = observable(new Map<ID, ClientTag>());
  @observable fileCountsInitialized = false;

  private readonly disableAutoSaveHandlers = new Set<string>();
  private readonly disableAutoSaveTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
  private lastTagSyncedAt = 0;

  debouncedSetDirtyTagsFileCountDirty: () => void;

  constructor(backend: DataStorage, rootStore: RootStore) {
    this.backend = backend;
    this.rootStore = rootStore;

    makeObservable(this);

    this.debouncedSetDirtyTagsFileCountDirty = debounce(this.setDirtyTagsFileCountDirty, 1000).bind(
      this,
    );
  }

  /** True while any handler has suspended backend autosaves for tag writes. */
  get disableAutoSave(): boolean {
    return this.disableAutoSaveHandlers.size > 0;
  }

  get graphSize(): number {
    return this.tagGraph.size;
  }

  getTagSyncBaseline(): number {
    return this.lastTagSyncedAt;
  }

  setTagSyncedAt(value: number): void {
    this.lastTagSyncedAt = value;
  }

  async setAutoSaveDisabled(
    handlerId: string,
    disable: boolean,
    timeoutMs = AUTO_SAVE_DISABLE_TIMEOUT_MS,
  ): Promise<void> {
    if (disable) {
      this.disableAutoSaveHandlers.add(handlerId);
      const previousTimeout = this.disableAutoSaveTimeouts.get(handlerId);
      if (previousTimeout !== undefined) {
        clearTimeout(previousTimeout);
      }
      const timeout = setTimeout(() => {
        this.disableAutoSaveHandlers.delete(handlerId);
        this.disableAutoSaveTimeouts.delete(handlerId);
        console.warn(`Auto-save disable handler timed out: ${handlerId}`);
      }, timeoutMs);
      this.disableAutoSaveTimeouts.set(handlerId, timeout);
      return;
    }
    await wait(600);
    this.disableAutoSaveHandlers.delete(handlerId);
    const timeout = this.disableAutoSaveTimeouts.get(handlerId);
    if (timeout !== undefined) {
      clearTimeout(timeout);
      this.disableAutoSaveTimeouts.delete(handlerId);
    }
  }

  private createAutoSaveHandlerId(operation: string): string {
    autoSaveHandlerCounter++;
    return `${operation}:${autoSaveHandlerCounter}`;
  }

  private removeTagFromUi(tag: ClientTag): void {
    // Partial RootStore stubs used by tests do not provide a uiStore or historyStore.
    const uiStore = this.rootStore.uiStore as RootStore['uiStore'] | undefined;
    uiStore?.deselectTag(tag);
    const historyStore = this.rootStore.historyStore as RootStore['historyStore'] | undefined;
    historyStore?.recentlyUsedTags.remove(tag);
  }

  async init(): Promise<void> {
    try {
      const fetchedTags = await this.backend.fetchTags();
      this.updateTagGraph(fetchedTags);
      if (typeof this.backend.fetchMaxTagModifiedAt === 'function') {
        try {
          this.lastTagSyncedAt = await this.backend.fetchMaxTagModifiedAt();
        } catch (err) {
          console.warn('Could not read max tag modified timestamp', err);
        }
      }
    } catch (err) {
      console.log('Could not load tags', err);
    }
  }

  setFileCountDirty(tag: ClientTag): void {
    this.dirtyTags.add(tag);
    this.debouncedSetDirtyTagsFileCountDirty();
  }

  /** Marks the dirtyTags and their implied ancestors as dirty. */
  @action.bound private setDirtyTagsFileCountDirty() {
    const visited = new Set<ClientTag>();
    for (const tag of this.dirtyTags) {
      if (tag.id === ROOT_TAG_ID || tag.id === ROOT_LOCATIONS_TAG_ID) {
        return;
      }
      for (const impliedAncestor of tag.getImpliedAncestors(visited)) {
        impliedAncestor.setIsFileCountDirty(true);
      }
      tag.setIsFileCountDirty(true);
    }
    this.dirtyTags.clear();
  }

  private isUpdatingCounts = false;
  @action.bound async updateTagSubTreeFileCounts(tag: ClientTag): Promise<void> {
    if (this.isUpdatingCounts) {
      return;
    }
    this.isUpdatingCounts = true;
    const toastID = 'updateFilecounts';
    const totalStep = 4;
    let cancelled = false;
    const isCancelled = () => cancelled;
    const showProgressToast = (step: number, totalTags: number, processed: number) => {
      AppToaster.show(
        {
          message: `Updating file counts for ${totalTags} tags: step ${step}/${totalStep}${
            processed > 0 ? ` - ${((processed / totalTags) * 100).toFixed(1)}%...` : '...'
          }`,
          clickAction: { label: 'Cancel', onClick: () => (cancelled = true) },
          type: 'info',
          timeout: 5000,
        },
        toastID,
      );
    };

    showProgressToast(1, 1, 0);
    const criteria: ConditionGroupDTO<FileDTO> = {
      conjunction: 'and',
      children: [
        new ClientTagSearchCriteria(undefined, 'tags', tag.id, 'containsRecursively').toCondition(
          this.rootStore,
        ),
      ],
    };

    // Initialize tagfile sets, we will only compute counts for the implied sub tree of the initial tag
    const tagFileSets = new Map<string, Set<string>>();
    for (const impliedsubTag of tag.getImpliedSubTree()) {
      tagFileSets.set(impliedsubTag.id, new Set<string>());
    }

    showProgressToast(2, tagFileSets.size, 0);
    // fetch and add each file id to their respective assigned tag file sets in batches
    const batchSize = 1000;
    let batchCount = 0;
    await batchReducer(
      makeFileBatchFetcher(this.backend, batchSize, criteria),
      async (batch) => {
        batchCount++;
        batch.forEach((file) => {
          for (const tagId of file.tags) {
            tagFileSets.get(tagId)?.add(file.id);
          }
        });
        showProgressToast(2, tagFileSets.size, batchCount);
        return undefined;
      },
      undefined,
      isCancelled,
    );

    showProgressToast(3, tagFileSets.size, 0);
    if (!isCancelled()) {
      // compute merged sets
      const visited = new Set<string>();
      this.computeMergedTagFileSets(tag.id, tagFileSets, visited);
    }

    // update counts
    let count = 0;
    for (const [tagId, fileSet] of tagFileSets) {
      if (isCancelled()) {
        break;
      }
      count++;
      showProgressToast(4, tagFileSets.size, count);
      await runInAction(async () => {
        const clientTag = this.tagGraph.get(tagId);
        if (clientTag) {
          clientTag.setFileCount(fileSet.size);
          clientTag.setIsFileCountDirty(false);
          // Although client files save themselves, await a save anyway to prevent filling the stack with promises.
          // but this has very poor performance, although this operation will not be used too often.
          // TODO: Create a bulk tag save method.
          await this.save(clientTag.serialize());
        }
      });
    }
    // Hide toast
    AppToaster.show({ message: '', timeout: 1 }, toastID);
    this.isUpdatingCounts = false;
  }

  @action private computeMergedTagFileSets(
    tagId: string,
    tagFileSets: Map<string, Set<string>>,
    visited: Set<string>,
  ): Set<string> {
    const currentTag = this.tagGraph.get(tagId);
    const currentSet = tagFileSets.get(tagId);
    // avoid cicles
    if (visited.has(tagId) || !currentSet || !currentTag) {
      return currentSet || new Set();
    }
    visited.add(tagId);

    // Merge the sum of the subtags sets of the processing tag into its set recursively.
    for (const subtag of [...currentTag.subTags, ...currentTag.impliedByTags]) {
      if (tagFileSets.has(subtag.id)) {
        const subtagSet = this.computeMergedTagFileSets(subtag.id, tagFileSets, visited);
        for (const fileId of subtagSet) {
          currentSet.add(fileId);
        }
      }
    }

    return currentSet;
  }

  @action get(tag: ID): ClientTag | undefined {
    return this.tagGraph.get(tag);
  }

  @action getTags(ids: ID[]): Set<ClientTag> {
    const tags = new Set<ClientTag>();
    for (const id of ids) {
      const tag = this.get(id);
      if (tag !== undefined) {
        tags.add(tag);
      }
    }
    return tags;
  }

  addRecentlyUsedTag(tag: ClientTag): void {
    this.rootStore.historyStore.addRecentlyUsedTag(tag);
  }

  @computed get root(): ClientTag {
    const root = this.tagGraph.get(ROOT_TAG_ID);
    if (!root) {
      throw new Error('Root tag not found. This should not happen!');
    }
    return root;
  }

  @computed get locationsRootTag(): ClientTag {
    const locations_root = this.tagGraph.get(ROOT_LOCATIONS_TAG_ID);
    if (!locations_root) {
      throw new Error('Root Locations tag not found. This should not happen!');
    }
    return locations_root;
  }

  @computed get tagList(): readonly ClientTag[] {
    function* list(tags: ClientTag[]): Generator<ClientTag> {
      for (const tag of tags) {
        yield* tag.getSubTree();
      }
    }
    return Array.from(list(this.root.subTags), (tag, index) => {
      tag.flatIndex = index;
      return tag;
    });
  }

  @computed get locationTagList(): readonly ClientTag[] {
    function* list(tags: ClientTag[]): Generator<ClientTag> {
      for (const tag of tags) {
        yield* tag.getSubTree();
      }
    }
    return Array.from(list(this.locationsRootTag.subTags), (tag, index) => {
      tag.flatIndex = index;
      return tag;
    });
  }

  @computed get count(): number {
    return this.tagList.length;
  }

  @computed get isEmpty(): boolean {
    return this.count === 0;
  }

  @action findFlatTagListIndex(target: ClientTag): number | undefined {
    const index = this.tagList.indexOf(target);
    return index > -1 ? index : undefined;
  }

  @action isSelected(tag: ClientTag): boolean {
    return this.rootStore.uiStore.tagSelection.has(tag);
  }

  isSearched(tag: ClientTag): boolean {
    return this.rootStore.uiStore.searchCriteriaList.some(
      (c) => c instanceof ClientTagSearchCriteria && c.value === tag.id,
    );
  }

  @action.bound async create(parent: ClientTag, tagName: string, id?: ID): Promise<ClientTag> {
    const _id = id ?? generateId();
    const tag = new ClientTag(this, {
      id: _id,
      name: tagName,
      aliases: [],
      description: '',
      dateAdded: new Date(),
      color: 'inherit',
      isHeader: false,
      isHidden: false,
      isVisibleInherited: true,
      impliedTags: [],
      subTags: [],
      fileCount: 0,
      isFileCountDirty: true,
    });
    this.tagGraph.set(tag.id, tag);
    tag.setParent(parent);
    parent.subTags.push(tag);
    if (!this.disableAutoSave) {
      await this.backend.createTag(tag.serialize());
    }
    return tag;
  }

  @action findByNameOrAlias(name: string): ClientTag | undefined {
    const normalizedName = normalizeBase(name);
    return this.tagList.find((t) => t.isMatch(normalizedName) === 1);
  }

  /**
   * Computes a reusable and concise callback function used by all tags
   * to determine if they should be visible on inheritance, based on the
   * inheritedTagsVisibilityMode from UiStore.
   *
   * This avoids having each tag perform all the condition checks on every reaction.
   */
  @computed get shouldShowWhenInherited(): (tag: ClientTag) => boolean {
    switch (this.rootStore.uiStore.inheritedTagsVisibilityMode) {
      case 'all':
        return () => true;
      case 'visible-when-inherited':
        return (tag: ClientTag) => tag.isVisibleInherited;
      default:
        return () => false;
    }
  }

  @action.bound async delete(tag: ClientTag): Promise<void> {
    const {
      rootStore: { uiStore, fileStore },
      tagGraph,
    } = this;
    const ids: ID[] = [];
    tag.parent.subTags.remove(tag);
    for (const t of tag.impliedByTags.slice()) {
      t.removeImpliedTag(tag);
    }
    for (const t of tag.impliedTags.slice()) {
      tag.removeImpliedTag(t);
    }
    for (const t of tag.getSubTree()) {
      t.dispose();
      tagGraph.delete(t.id);
      uiStore.deselectTag(t);
      ids.push(t.id);
    }
    if (!this.disableAutoSave) {
      await this.backend.removeTags(ids);
    }
    uiStore.clearTagClipboard();
    fileStore.refetch();
  }

  @action.bound async deleteTags(tags: ClientTag[]): Promise<void> {
    const {
      rootStore: { uiStore, fileStore },
      tagGraph,
    } = this;
    const ids: ID[] = [];
    const remove = action((tag: ClientTag): ID[] => {
      tag.parent.subTags.remove(tag);
      for (const t of tag.impliedByTags.slice()) {
        t.removeImpliedTag(tag);
      }
      for (const t of tag.impliedTags.slice()) {
        tag.removeImpliedTag(t);
      }
      for (const t of tag.getSubTree()) {
        t.dispose();
        tagGraph.delete(t.id);
        uiStore.deselectTag(t);
        ids.push(t.id);
      }
      return ids.splice(0, ids.length);
    });
    for (const tag of tags) {
      const ids = remove(tag);
      if (!this.disableAutoSave) {
        await this.backend.removeTags(ids);
      }
    }
    uiStore.clearTagClipboard();
    fileStore.refetch();
  }

  @action.bound async merge(
    tagToBeRemoved: ClientTag,
    tagToMergeWith: ClientTag,
    addRemovedAsAliases: boolean = false,
  ): Promise<void> {
    if (this.disableAutoSave) {
      return;
    }
    // not dealing with tags that have subtags
    if (tagToBeRemoved.subTags.length > 0) {
      throw new Error('Merging a tag with sub-tags is currently not supported.');
    }
    if (addRemovedAsAliases) {
      tagToMergeWith.addAlias(tagToBeRemoved.name);
      for (const alias of tagToBeRemoved.aliases) {
        tagToMergeWith.addAlias(alias);
      }
    }
    this.rootStore.uiStore.deselectTag(tagToBeRemoved);
    // move implied relationships
    for (const tag of tagToBeRemoved.impliedTags) {
      tagToMergeWith.addImpliedTag(tag);
      tagToBeRemoved.removeImpliedTag(tag);
    }
    for (const tag of tagToBeRemoved.impliedByTags) {
      tagToMergeWith.addImpliedByTag(tag);
      tagToBeRemoved.removeImpliedByTag(tag);
    }
    this.tagGraph.delete(tagToBeRemoved.id);
    tagToBeRemoved.parent.subTags.remove(tagToBeRemoved);
    await this.backend.mergeTags(tagToBeRemoved.id, tagToMergeWith.id);
    this.rootStore.fileStore.refetch();
  }

  @action.bound refetchFiles(): void {
    this.rootStore.fileStore.refetch();
  }

  async save(tag: TagDTO): Promise<void> {
    if (this.disableAutoSave) {
      return;
    }
    await this.backend.saveTag(tag);
  }

  /** * Traverses each Location - sublocation hierarchy and generates / updates / deletes
   * their tag hierarchy to mirror their location hierarchy and location's assigned tags. Taking advantage of the
   * frontend implied tags to use all the functions and filter inferences of our tags engine instead of complex queries in the backend.
   *
   * We don't explicitly add any location tag or modify the file's tags list, instead the backend automatically assigns the proper
   * location tag to each file when fetching based on their directory path, and those tag assignments don't get persisted. This way we get rid of the assignment/synchronization of file tags
   * when a file changes its location or anything.
   * */
  @action async refreshLocationTags(
    locationsToRefresh?: ClientLocation[],
    options?: { persist?: boolean },
  ): Promise<void> {
    const persist = options?.persist ?? true;
    const handlerId = persist
      ? undefined
      : this.createAutoSaveHandlerId(REFRESH_LOCATION_TAGS_HANDLER_ID);
    if (handlerId !== undefined) {
      this.setAutoSaveDisabled(handlerId, true);
    }
    try {
      const checkFullTree = locationsToRefresh === undefined;
      const locations = locationsToRefresh ?? this.rootStore.locationStore.locationList.slice();
      const locationRootTag = this.locationsRootTag;
      console.info('Refresh Location Tags for:', locations);
      const processHierarchy = action(
        async (currentLoc: ClientLocation | ClientSubLocation, parentTag: ClientTag) => {
          let currentLocTag = this.tagGraph.get(currentLoc.id);
          // If this Location tag does not exist, create it.
          if (!currentLocTag) {
            currentLocTag = await this.create(
              parentTag,
              currentLoc.name || currentLoc.path,
              currentLoc.id,
            );
          } else {
            // if this location tag exists but its location moved (the parents aren't the same) move it.
            if (currentLocTag.parent !== parentTag) {
              parentTag.insertSubTag(currentLocTag, -1);
            }
          }
          currentLocTag.isLocationTag = true;
          currentLoc.locationTag = currentLocTag;
          // Mirror location.tags into this tag's impliedTags)
          currentLocTag.replaceImpliedTags(Array.from(runInAction(() => currentLoc.tags)));
          // Recursively process sub locations
          const subLocations = runInAction(() => currentLoc.subLocations.slice());
          if (subLocations.length > 0) {
            for (const subLoc of subLocations) {
              await processHierarchy(subLoc, currentLocTag);
            }
          }
        },
      );

      // Process each location
      for (const rootLoc of locations) {
        await processHierarchy(rootLoc, locationRootTag);
      }

      // Delete Unused tags (in case a location/sublocation was deleted)
      await runInAction(async () => {
        const activeLocationIds = new Set<ID>();
        const collectActiveIds = (locs: (ClientLocation | ClientSubLocation)[]) => {
          for (const loc of locs) {
            activeLocationIds.add(loc.id);
            if (loc.subLocations.length > 0) {
              collectActiveIds(loc.subLocations);
            }
          }
        };
        collectActiveIds(locations);
        const LocationBranchIds = new Set(locations.map((loc) => loc.id));
        const branchesToCheck = checkFullTree
          ? [this.locationsRootTag]
          : Array.from(this.locationsRootTag.subTags).filter((t) => LocationBranchIds.has(t.id));
        for (const locationTag of branchesToCheck) {
          // Only delete inside branches of the selected locations
          // avoid touching other locations branches
          for (const tag of Array.from(locationTag.getSubTree()).reverse()) {
            if (!activeLocationIds.has(tag.id) && tag.id !== ROOT_LOCATIONS_TAG_ID) {
              await tag.delete();
            }
          }
        }
      });
    } finally {
      if (handlerId !== undefined) {
        this.setAutoSaveDisabled(handlerId, false);
        // TODO: Delayed MobX autosave reactions (500 ms) triggered while persistence was
        // disabled may run after this release and write memory-only location tag changes back
        // to the backend.
        // TODO: The persist=false path still uses replaceImpliedTags (validation toasts and
        // recently-used updates) and tag.delete (UI refetch); consider in-memory-only variants
        // for read-only reconcile participants.
      }
    }
  }

  @action updateTagGraph(backendTags: TagDTO[]): void {
    const handlerId = this.createAutoSaveHandlerId(UPDATE_TAG_GRAPH_HANDLER_ID);
    this.setAutoSaveDisabled(handlerId, true);
    try {
      const incomingIds = new Set<ID>();
      for (const backendTag of backendTags) {
        incomingIds.add(backendTag.id);
        const existingTag = this.tagGraph.get(backendTag.id);
        if (existingTag === undefined) {
          const tag = new ClientTag(this, backendTag);
          this.tagGraph.set(tag.id, tag);
        } else {
          existingTag.applyDTO(backendTag);
        }
      }

      // Rebuild all links from the payload so removed edges and stale parents do not survive.
      for (const tag of this.tagGraph.values()) {
        tag.subTags.replace([]);
        tag.clearParent();
        tag.applyImpliedTagObjects([]);
        tag.isLocationTag = false;
      }

      for (const [id, tag] of Array.from(this.tagGraph)) {
        if (incomingIds.has(id)) {
          continue;
        }
        this.removeTagFromUi(tag);
        tag.dispose();
        this.tagGraph.delete(id);
      }

      const claimedChildIds = new Set<ID>();
      for (const { id, subTags, impliedTags } of backendTags) {
        const tag = this.get(id);
        if (tag === undefined) {
          continue;
        }

        for (const subTagId of subTags) {
          if (subTagId === ROOT_TAG_ID || subTagId === ROOT_LOCATIONS_TAG_ID) {
            continue;
          }
          if (claimedChildIds.has(subTagId)) {
            console.warn(`Tag "${subTagId}" is referenced by more than one parent.`);
            continue;
          }
          const subTag = this.get(subTagId);
          if (subTag === undefined) {
            console.warn(`Tag "${id}" references unknown sub-tag "${subTagId}".`);
            continue;
          }
          claimedChildIds.add(subTagId);
          subTag.setParent(tag);
          tag.subTags.push(subTag);
        }

        tag.applyImpliedTagIds(impliedTags);
      }

      // We now have 2 tag trees, only the root tree is used in tags panel and taglist, the locationTags tree us used internally.
      this.root.setParent(this.root);
      this.locationsRootTag.setParent(this.locationsRootTag);

      // set isTagLocation flag in locationTags
      for (const locTag of this.locationsRootTag.getSubTree()) {
        locTag.isLocationTag = true;
      }

      this.fixStrayTags();
      this.cleanImpliedSubTree();
    } finally {
      this.setAutoSaveDisabled(handlerId, false);
      // TODO: MobX autosave reactions use a 500 ms delay, so tags changed during this rebuild
      // may schedule saves that run after this handler is released and echo external writes.
    }
  }

  @action async applyTagDelta(delta: TagDTO[]): Promise<void> {
    if (delta.length === 0) {
      return;
    }
    if (
      delta.length >= TAG_DELTA_FULL_SNAPSHOT_COUNT ||
      delta.length / this.graphSize >= TAG_DELTA_FULL_SNAPSHOT_RATIO
    ) {
      this.updateTagGraph(await this.backend.fetchTags());
      return;
    }

    const handlerId = this.createAutoSaveHandlerId(APPLY_TAG_DELTA_HANDLER_ID);
    this.setAutoSaveDisabled(handlerId, true);
    try {
      const deltaIds = new Set<ID>();
      const createdTagIds = new Set<ID>();
      const overwrittenSubTags = new Set<ClientTag>();

      for (const tagDto of delta) {
        deltaIds.add(tagDto.id);
        const existingTag = this.tagGraph.get(tagDto.id);
        if (existingTag === undefined) {
          const tag = new ClientTag(this, tagDto);
          this.tagGraph.set(tag.id, tag);
          createdTagIds.add(tag.id);
        } else {
          existingTag.applyDTO(tagDto);
        }
      }

      for (const tagDto of delta) {
        const tag = this.tagGraph.get(tagDto.id);
        if (tag === undefined) {
          continue;
        }

        const nextSubTags: ClientTag[] = [];
        for (const subTagId of tagDto.subTags) {
          if (subTagId === ROOT_TAG_ID || subTagId === ROOT_LOCATIONS_TAG_ID) {
            continue;
          }
          const subTag = this.tagGraph.get(subTagId);
          if (subTag === undefined) {
            // TODO: External changes can reference older tags absent from both the graph and
            // this delta; reconcile needs a bounded fetch round for these unknown ids.
            console.warn(`Tag "${tagDto.id}" references unknown sub-tag "${subTagId}" in delta.`);
            continue;
          }
          if (nextSubTags.includes(subTag)) {
            continue;
          }
          nextSubTags.push(subTag);
          if (!createdTagIds.has(subTag.id)) {
            const previousParent = subTag.parent;
            if (previousParent !== tag) {
              previousParent.subTags.remove(subTag);
            }
          }
          subTag.setParent(tag);
        }

        for (const previousSubTag of tag.subTags.slice()) {
          if (!nextSubTags.includes(previousSubTag)) {
            overwrittenSubTags.add(previousSubTag);
          }
        }
        tag.subTags.replace(nextSubTags);

        tag.applyImpliedTagIds(tagDto.impliedTags);
      }

      const deleteCandidates = new Set<ClientTag>();
      for (const subTag of overwrittenSubTags) {
        if (!deltaIds.has(subTag.id)) {
          deleteCandidates.add(subTag);
        }
      }

      if (deleteCandidates.size > 0) {
        const candidateSubTree = new Set<ClientTag>();
        for (const candidate of deleteCandidates) {
          for (const tag of candidate.getSubTree()) {
            if (tag.id !== ROOT_TAG_ID && tag.id !== ROOT_LOCATIONS_TAG_ID) {
              candidateSubTree.add(tag);
            }
          }
        }

        const candidateIds = Array.from(candidateSubTree, (tag) => tag.id);
        try {
          const existingTags = await this.backend.fetchTags(candidateIds);
          const existingIds = new Set(existingTags.map((tag) => tag.id));
          const removedTags = new Set<ClientTag>();
          for (const tag of candidateSubTree) {
            if (!existingIds.has(tag.id)) {
              removedTags.add(tag);
            }
          }

          if (removedTags.size > 0) {
            runInAction(() => {
              for (const tag of removedTags) {
                for (const subTag of tag.subTags.slice()) {
                  if (!removedTags.has(subTag)) {
                    subTag.clearParent();
                  }
                }
                tag.clearParent();
                tag.subTags.replace([]);
                tag.applyImpliedTagObjects([]);
                this.removeTagFromUi(tag);
                tag.dispose();
                this.tagGraph.delete(tag.id);
              }
            });
          }
        } catch (err) {
          console.error('Could not verify tag delete candidates in backend', err);
        }
      }

      this.fixStrayTags();
      this.cleanImpliedSubTree();
    } finally {
      this.setAutoSaveDisabled(handlerId, false);
      // TODO: MobX autosave reactions with a 500 ms delay can fire after this release and
      // persist externally applied delta state back to the backend.
    }
  }

  /**
   * Traverses down from this tag (typically root), detects circular relations in subTags
   * and impliedByTags, and removes the circular references on the fly.
   */
  @action cleanImpliedSubTree(visited = new Set<ClientTag>()): void {
    const traverse = (
      tag: ClientTag,
      depth: number,
      path: Set<ClientTag>,
      prevTag?: ClientTag,
      isFromSubTags = false,
    ): void => {
      if (path.has(tag) && tag.id !== ROOT_TAG_ID && tag.id !== ROOT_LOCATIONS_TAG_ID) {
        this.showTagToast(
          tag,
          'will have its circular references removed',
          'tag-cicle-err',
          'error',
        );
        console.error(`Tag "${tag.name}" has circular implied relations with other tags`, tag);
        if (prevTag) {
          if (isFromSubTags) {
            prevTag.subTags.remove(tag);
          } else {
            tag.removeImpliedTag(prevTag);
          }
        }
        return;
      }
      if (!visited.has(tag)) {
        path.add(tag);
        visited.add(tag);
        for (const subTag of [...tag.subTags]) {
          traverse(subTag, depth + 1, path, tag, true);
        }
        for (const subTag of [...tag.impliedByTags]) {
          traverse(subTag, depth + 1, path, tag, false);
        }
        path.delete(tag);
      }
    };

    traverse(this.root, 0, new Set<ClientTag>());
    traverse(this.locationsRootTag, 0, new Set<ClientTag>());
  }

  @action private fixStrayTags(): void {
    const verifiedTags = new Set<ClientTag>([...this.tagList, ...this.locationTagList]);
    verifiedTags.add(this.root);
    verifiedTags.add(this.locationsRootTag);
    if (verifiedTags.size === this.tagGraph.size) {
      console.debug('No stray tags detected.');
      return;
    }

    console.debug('Stray tags detected, attempting to insert them into the root tag.');
    for (const [, tag] of this.tagGraph) {
      if (verifiedTags.has(tag)) {
        continue;
      }
      const ancestors = Array.from(tag.getAncestors());
      const subroot = ancestors.at(-1);
      if (subroot) {
        const subtree = Array.from(subroot.getSubTree());
        for (const subtag of subtree) {
          verifiedTags.add(subtag);
        }
      }

      if (subroot && !this.root.subTags.includes(subroot)) {
        this.root.subTags.push(subroot);
        subroot.setParent(this.root);
        console.warn(
          `Tag "${subroot.name}" was disconnected from the main tree and has been added under the root.`,
          subroot,
        );
        this.showTagToast(
          subroot,
          'was disconnected from the main tree and has been added under the root.',
          'stray-tag',
          'warning',
          20000,
        );
      } else {
        console.error(
          `Tag "${tag.name}" was disconnected from the main tree and could not be added under the root.`,
          tag,
        );
      }
    }
  }

  showTagToast(
    tag: ClientTag,
    context: string,
    toastId: string,
    type?: IToastProps['type'],
    timeout = 10000,
  ): void {
    if (tag.id === ROOT_TAG_ID) {
      return;
    }
    setTimeout(() => {
      runInAction(() => {
        AppToaster.show(
          {
            message: `Tag "${tag.name}" ( ${tag.path.join(' › ')} ) ${context}`,
            timeout: timeout,
            type: type,
          },
          `${toastId}-${tag.id}`,
        );
      });
    });
  }
}

export default TagStore;
