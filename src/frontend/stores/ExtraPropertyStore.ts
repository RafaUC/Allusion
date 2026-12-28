import { action, computed, makeObservable, observable } from 'mobx';
import { timeout as wait } from 'common/timeout';
import { DataStorage } from '../../api/data-storage';
import { ExtraPropertyDTO, ExtraPropertyType, ExtraPropertyValue } from '../../api/extraProperty';
import { generateId, ID } from '../../api/id';
import { ClientExtraProperty } from '../entities/ExtraProperty';
import RootStore from './RootStore';
import { ClientFile } from '../entities/File';

const TAGGING_EXTRA_PROPERTY_TEXT_MAX_LENGTH = 500;
const AUTO_SAVE_DISABLE_TIMEOUT_MS = 30_000;
const APPLY_EXTRA_PROPERTY_SNAPSHOT_HANDLER_ID = 'apply-extra-property-snapshot';
let autoSaveHandlerCounter = 0;

export interface TaggingServiceExtraPropertyDefinition {
  id: string;
  name: string;
  type: ExtraPropertyType;
}

export type TaggingServiceExtraPropertyValues = Record<string, ExtraPropertyValue>;

export interface ParsedTaggingServiceExtraProperties {
  values: TaggingServiceExtraPropertyValues;
  ignored: string[];
}

class ExtraPropertyStore {
  private readonly backend: DataStorage;
  private readonly rootStore: RootStore;

  private readonly extraPropertiesMap = observable(new Map<ID, ClientExtraProperty>());
  private readonly disableAutoSaveHandlers = new Set<string>();
  private readonly disableAutoSaveTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
  /** False until the first successful load; lets preferences avoid pruning ids in preview/uninitialized stores. */
  isInitialized: boolean = false;

  constructor(backend: DataStorage, rootStore: RootStore) {
    this.backend = backend;
    this.rootStore = rootStore;

    makeObservable(this);
  }

  /** True while any handler has suspended backend autosaves for extra property writes. */
  get disableAutoSave(): boolean {
    return this.disableAutoSaveHandlers.size > 0;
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

  async init(): Promise<void> {
    try {
      const fetchedExtraProperties = await this.backend.fetchExtraProperties();
      for (const sp of fetchedExtraProperties) {
        const extraProperty = new ClientExtraProperty(
          this,
          sp.id,
          sp.type,
          sp.name,
          sp.dateAdded,
          sp.isGroup,
        );
        this.extraPropertiesMap.set(extraProperty.id, extraProperty);
      }
      this.isInitialized = true;
    } catch (err) {
      console.log('Could not load extraProperties', err);
    }
  }

  @action get(id: string): ClientExtraProperty | undefined {
    return this.extraPropertiesMap.get(id);
  }

  @action getByNameAndType(name: string, type: ExtraPropertyType): ClientExtraProperty | undefined {
    for (const [, extraProperty] of this.extraPropertiesMap) {
      if (extraProperty.name === name && extraProperty.type === type) {
        return extraProperty;
      }
    }
    return undefined;
  }

  // Returns true if already exists an extraa property with the same name
  @action exists(name: string): boolean {
    for (const [, extraProperty] of this.extraPropertiesMap) {
      if (extraProperty.name === name) {
        return true;
      }
    }
    return false;
  }

  @computed get extraPropertiesList(): readonly ClientExtraProperty[] {
    return Array.from(this.extraPropertiesMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  @computed get count(): number {
    return this.extraPropertiesMap.size;
  }

  @computed get isEmpty(): boolean {
    return this.count === 0;
  }

  @action.bound async createExtraProperty(
    propertyName: string,
    type: ExtraPropertyType,
    isGroup = false,
  ): Promise<ClientExtraProperty> {
    const id = generateId();
    const extraProperty = new ClientExtraProperty(
      this,
      id,
      type,
      propertyName,
      new Date(),
      type === ExtraPropertyType.number && isGroup,
    );
    this.extraPropertiesMap.set(extraProperty.id, extraProperty);
    await this.backend.createExtraProperty(extraProperty.serialize());
    return extraProperty;
  }

  @action.bound async deleteExtraProperty(extraProperty: ClientExtraProperty): Promise<void> {
    this.extraPropertiesMap.delete(extraProperty.id);
    this.rootStore.uiStore.removeTaggingServiceExtraProperty(extraProperty.id);
    extraProperty.dispose();
    await this.backend.removeExtraProperties([extraProperty.id]);
    this.rootStore.fileStore.refetch();
  }

  /**
   * Replaces the in-memory extra properties with a backend snapshot while preserving the
   * identity of instances that files still reference.
   */
  @action updateExtraPropertiesMap(dtos: ExtraPropertyDTO[]): void {
    const handlerId = this.createAutoSaveHandlerId(APPLY_EXTRA_PROPERTY_SNAPSHOT_HANDLER_ID);
    this.setAutoSaveDisabled(handlerId, true);
    try {
      const incomingIds = new Set<ID>();
      for (const dto of dtos) {
        incomingIds.add(dto.id);
        const existingProperty = this.extraPropertiesMap.get(dto.id);
        if (existingProperty === undefined) {
          const extraProperty = new ClientExtraProperty(
            this,
            dto.id,
            dto.type,
            dto.name,
            dto.dateAdded,
            dto.isGroup,
          );
          this.extraPropertiesMap.set(extraProperty.id, extraProperty);
        } else {
          if (existingProperty.type !== dto.type) {
            console.warn(
              `Extra property "${dto.id}" changed type from "${existingProperty.type}" to "${dto.type}"; keeping the existing type.`,
            );
          }
          existingProperty.applyDTO(dto);
        }
      }

      let removedProperty = false;
      for (const [id, extraProperty] of Array.from(this.extraPropertiesMap)) {
        if (incomingIds.has(id)) {
          continue;
        }
        this.extraPropertiesMap.delete(id);
        this.rootStore.uiStore.removeTaggingServiceExtraProperty(id);
        extraProperty.dispose();
        removedProperty = true;
      }

      if (removedProperty) {
        // File entities keep references to removed extra property instances.
        this.rootStore.fileStore.refetch();
      }
      this.isInitialized = true;
    } finally {
      this.setAutoSaveDisabled(handlerId, false);
      // TODO: MobX autosave reactions use a 500 ms delay, so extra properties renamed during
      // this reconcile may schedule saves that run after this handler is released and echo
      // external writes.
    }
  }

  /** Resolves the currently selected ids to the definitions offered to the tagging service. */
  getTaggingServiceExtraPropertyDefinitions(): TaggingServiceExtraPropertyDefinition[] {
    return this.rootStore.uiStore.taggingServiceExtraPropertyIds.flatMap((id) => {
      const property = this.get(id);
      return property !== undefined
        ? [{ id: property.id, name: property.name, type: property.type }]
        : [];
    });
  }

  /**
   * Builds the tagging service request body. The optional `extraProperties` field is only included
   * when definitions are offered, keeping requests to older tagging services unchanged.
   */
  buildTaggingServiceRequestBody(
    filePath: string,
    offered: readonly TaggingServiceExtraPropertyDefinition[],
  ): { file: string; extraProperties?: TaggingServiceExtraPropertyDefinition[] } {
    if (offered.length === 0) {
      return { file: filePath };
    }
    return {
      file: filePath,
      extraProperties: offered.map(({ id, name, type }) => ({ id, name, type })),
    };
  }

  /**
   * Parses the optional `extraProperties` response map against the offered definitions. Unknown ids
   * and values that do not match the offered property type are ignored instead of coerced.
   */
  parseTaggingServiceExtraProperties(
    raw: unknown,
    offered: readonly TaggingServiceExtraPropertyDefinition[],
  ): ParsedTaggingServiceExtraProperties {
    const values: TaggingServiceExtraPropertyValues = {};
    const ignored: string[] = [];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { values, ignored };
    }
    const record = raw as Record<string, unknown>;
    const offeredById = new Map(offered.map((definition) => [definition.id, definition]));
    for (const key of Object.keys(record)) {
      if (!offeredById.has(key)) {
        ignored.push(key);
      }
    }
    for (const definition of offered) {
      if (!Object.prototype.hasOwnProperty.call(record, definition.id)) {
        continue;
      }
      const normalized = this.normalizeTaggingServiceExtraPropertyValue(
        definition.type,
        record[definition.id],
      );
      if (normalized === undefined) {
        ignored.push(definition.id);
        continue;
      }
      values[definition.id] = normalized;
    }
    return { values, ignored };
  }

  private normalizeTaggingServiceExtraPropertyValue(
    type: ExtraPropertyType,
    raw: unknown,
  ): ExtraPropertyValue | undefined {
    switch (type) {
      case ExtraPropertyType.number:
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
      case ExtraPropertyType.text: {
        if (typeof raw !== 'string') {
          return undefined;
        }
        const trimmed = raw.trim();
        if (trimmed.length === 0) {
          return undefined;
        }
        return trimmed.slice(0, TAGGING_EXTRA_PROPERTY_TEXT_MAX_LENGTH);
      }
      default:
        return undefined;
    }
  }

  /** Returns whether a proposed value may be written under the configured conflict policy. */
  shouldApplyTaggingServiceExtraProperty(hasExisting: boolean): boolean {
    return this.rootStore.uiStore.taggingServiceOverwriteExtraProperties || !hasExisting;
  }

  /**
   * Old tagging services may reject the additive `extraProperties` request field with a validation
   * error. Only that narrow case gets a tags-only retry.
   */
  shouldRetryTaggingRequestWithoutExtraProperties(status: number, offeredCount: number): boolean {
    return offeredCount > 0 && (status === 400 || status === 422);
  }

  @action.bound removeFromFiles(files: ClientFile[], extraProperty: ClientExtraProperty): void {
    files.forEach((f) => f.removeExtraProperty(extraProperty));
  }

  @action.bound async dispatchOnFiles(
    files: ClientFile[],
    extraProperty: ClientExtraProperty,
    value?: ExtraPropertyValue,
    overwrite: boolean = true,
  ): Promise<void> {
    const dispatch = async (batchFiles: ClientFile[]) => {
      batchFiles.forEach((f) => {
        if (overwrite || !f.extraProperties.has(extraProperty)) {
          f.setExtraProperty(extraProperty, value);
        }
      });
    };
    const isAllFilesSelected = this.rootStore.uiStore.isAllFilesSelected;
    await dispatch(Array.from(files));
    if (isAllFilesSelected) {
      await this.rootStore.fileStore.dispatchToFilteredFiles(dispatch);
    }
  }

  save(extraProperty: ExtraPropertyDTO): void {
    if (this.disableAutoSave) {
      return;
    }
    this.backend.saveExtraProperty(extraProperty);
  }
}

export default ExtraPropertyStore;
