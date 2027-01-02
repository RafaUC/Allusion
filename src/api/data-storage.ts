import {
  ConditionGroupDTO,
  Cursor,
  IndexableType,
  OrderBy,
  OrderDirection,
  PaginationDirection,
} from './data-storage-search';
import { FileDTO, FileStats } from './file';
import { FileSearchDTO } from './file-search';
import { ID } from './id';
import { LocationDTO } from './location';
import { TagDTO } from './tag';
import { ExtraPropertyDTO, GroupFileRankOptions, GroupFileRankUpdate } from './extraProperty';
import { BatchFetcher } from 'common/promise';
import { TagPaletteDTO } from './tagPalette';

/**
 * The user generated persisted data edited or viewed by one or multiple actors (users, multiple devices etc.).
 *
 * The document contains data about
 * * files (index map),
 * * tags (tree),
 * * locations (list) and
 * * searches (list).
 */
export interface DataStorage {
  fetchTags(ids?: ID[]): Promise<TagDTO[]>;
  fetchTagsModifiedSince(modifiedAt: number): Promise<TagDTO[]>;
  fetchMaxTagModifiedAt(): Promise<number>;
  fetchChangeVersions(): Promise<Record<string, number>>;
  fetchFiles(
    order: OrderBy<FileDTO>,
    fileOrder: OrderDirection,
    useNaturalOrdering: boolean,
    limit?: number,
    pagination?: PaginationDirection,
    cursor?: Cursor,
    extraPropertyID?: ID,
  ): Promise<FileDTO[]>;
  fetchFilesByID(ids: ID[]): Promise<FileDTO[]>;
  fetchFilesByKey(key: keyof FileDTO, value: IndexableType): Promise<FileDTO[]>;
  fetchLocations(): Promise<LocationDTO[]>;
  fetchSearches(): Promise<FileSearchDTO[]>;
  fetchExtraProperties(): Promise<ExtraPropertyDTO[]>;
  fetchTagPalettes(): Promise<TagPaletteDTO[]>;
  searchFiles(
    criteria: ConditionGroupDTO<FileDTO> | undefined,
    order: OrderBy<FileDTO>,
    fileOrder: OrderDirection,
    useNaturalOrdering: boolean,
    limit?: number,
    pagination?: PaginationDirection,
    cursor?: Cursor,
    extraPropertyID?: ID,
  ): Promise<FileDTO[]>;
  createTag(tag: TagDTO): Promise<void>;
  createFilesFromPath(path: string, files: FileDTO[]): Promise<void>;
  createLocation(location: LocationDTO): Promise<void>;
  createSearch(search: FileSearchDTO): Promise<void>;
  createExtraProperty(extraProperty: ExtraPropertyDTO): Promise<void>;
  createTagPalette(palette: TagPaletteDTO): Promise<void>;
  saveTag(tag: TagDTO): Promise<void>;
  saveFiles(files: FileDTO[]): Promise<void>;
  saveLocation(location: LocationDTO): Promise<void>;
  saveSearch(search: FileSearchDTO): Promise<void>;
  saveExtraProperty(extraProperty: ExtraPropertyDTO): Promise<void>;
  updateGroupFileRanks(
    groupId: ID,
    updates: GroupFileRankUpdate[],
    options?: GroupFileRankOptions,
  ): Promise<void>;
  saveTagPalette(palette: TagPaletteDTO): Promise<void>;
  removeTags(tags: ID[]): Promise<void>;
  mergeTags(tagToBeRemoved: ID, tagToMergeWith: ID): Promise<void>;
  removeFiles(files: ID[]): Promise<void>;
  removeLocation(location: ID): Promise<void>;
  removeSearch(search: ID): Promise<void>;
  removeExtraProperties(extraProperty: ID[]): Promise<void>;
  removeTagPalettes(paletteIds: ID[]): Promise<void>;
  addTagsToFiles(tagIds: ID[], criteria?: ConditionGroupDTO<FileDTO>): Promise<void>;
  removeTagsFromFiles(tagIds: ID[], criteria?: ConditionGroupDTO<FileDTO>): Promise<void>;
  clearTagsFromFiles(criteria?: ConditionGroupDTO<FileDTO>): Promise<void>;
  /** Recomputes and persists explicit tag counts for the given files. */
  refreshFileTagCounts(fileIds: ID[]): Promise<void>;
  countFiles(
    options?: { files: boolean; untagged: boolean },
    criteria?: ConditionGroupDTO<FileDTO>,
  ): Promise<[fileCount: number | undefined, untaggedFileCount: number | undefined]>;
  compareFiles(
    locationId: ID,
    diskFiles: FileStats[],
  ): Promise<{ createdStats: FileStats[]; missingFiles: FileDTO[] }>;
  findMissingDBMatches(
    missingFiles: FileDTO[],
  ): Promise<Array<[missingFileId: ID, dbMatch: FileDTO]>>;
  clear(): Promise<void>;
  setSeed(seed?: number): Promise<void>;
  optimizeDatabase(): Promise<void>;
  /** Releases database resources before the database file is replaced or reloaded. */
  close?(): Promise<void>;
}

export function makeFileBatchFetcher(
  backend: DataStorage,
  n: number,
  filter?: ConditionGroupDTO<FileDTO>,
): BatchFetcher<FileDTO, Cursor> {
  return async (cursor?: Cursor) => {
    // eslint-disable-next-line prettier/prettier
    const items = await backend.searchFiles(filter, 'absolutePath', OrderDirection.Desc, false, n, 'after', cursor);
    const cursorItem = items.at(-1);
    return {
      items,
      nextOpts: cursorItem ? { id: cursorItem.id, orderValue: cursorItem.absolutePath } : undefined,
    };
  };
}
