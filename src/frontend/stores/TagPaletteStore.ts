import { action, computed, makeObservable, observable, runInAction } from 'mobx';
import { timeout as wait } from 'common/timeout';

import { DataStorage } from '../../api/data-storage';
import { generateId, ID } from '../../api/id';
import { TagPaletteDTO } from 'src/api/tagPalette';
import { ClientTag } from '../entities/Tag';
import RootStore from './RootStore';
import { ClientTagPalette } from '../entities/TagPalette';

const AUTO_SAVE_DISABLE_TIMEOUT_MS = 30_000;
const UPDATE_PALETTES_MAP_HANDLER_ID = 'update-palettes-map';
let autoSaveHandlerCounter = 0;

export class TagPaletteStore {
  private readonly backend: DataStorage;
  private readonly rootStore: RootStore;

  private readonly palettesMap = observable(new Map<ID, ClientTagPalette>());
  private readonly disableAutoSaveHandlers = new Set<string>();
  private readonly disableAutoSaveTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

  @observable activePallete: ClientTagPalette | undefined;

  constructor(backend: DataStorage, rootStore: RootStore) {
    this.backend = backend;
    this.rootStore = rootStore;

    makeObservable(this);
  }

  /** True while any handler has suspended backend autosaves for palette writes. */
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
      const fetchedPalettes = await this.backend.fetchTagPalettes();
      fetchedPalettes.sort((a, b) => a.index - b.index);
      runInAction(() => {
        for (const dto of fetchedPalettes) {
          const palette = new ClientTagPalette(this, dto);
          this.palettesMap.set(palette.id, palette);
        }
      });
    } catch (err) {
      console.error('Could not load tag palettes', err);
    }
  }

  /**
   * Replaces the in-memory palettes with a backend snapshot while preserving the identity
   * of instances that UI state (such as the active palette) still references.
   */
  @action updatePalettesMap(dtos: TagPaletteDTO[]): void {
    const handlerId = this.createAutoSaveHandlerId(UPDATE_PALETTES_MAP_HANDLER_ID);
    this.setAutoSaveDisabled(handlerId, true);
    try {
      const incomingIds = new Set<ID>();
      for (const dto of dtos) {
        incomingIds.add(dto.id);
        const existingPalette = this.palettesMap.get(dto.id);
        if (existingPalette === undefined) {
          const palette = new ClientTagPalette(this, dto);
          this.palettesMap.set(palette.id, palette);
        } else {
          existingPalette.applyDTO(dto);
        }
      }

      for (const [id, palette] of Array.from(this.palettesMap)) {
        if (incomingIds.has(id)) {
          continue;
        }
        this.palettesMap.delete(id);
        if (this.activePallete?.id === id) {
          this.activePallete = undefined;
        }
        palette.dispose();
      }
    } finally {
      this.setAutoSaveDisabled(handlerId, false);
      // TODO: MobX autosave reactions use a 500 ms delay, so palettes updated during this
      // reconcile may schedule saves that run after this handler is released and echo
      // external writes.
    }
  }

  resolveTags(tagIds: ID[]): ClientTag[] {
    return tagIds
      .map((id) => this.rootStore.tagStore.get(id))
      .filter((tag): tag is ClientTag => tag !== undefined);
  }

  @action get(id: ID): ClientTagPalette | undefined {
    return this.palettesMap.get(id);
  }

  @action.bound findIndex(id: ID): number {
    const pallete = this.palettesMap.get(id);
    if (pallete) {
      return pallete.index;
    }
    return -1;
  }

  @computed get paletteList(): readonly ClientTagPalette[] {
    return Array.from(this.palettesMap.values()).sort((a, b) => a.index - b.index);
  }

  @computed get count(): number {
    return this.palettesMap.size;
  }

  @computed get isEmpty(): boolean {
    return this.count === 0;
  }

  @action.bound async createPalette(name: string): Promise<ClientTagPalette> {
    const id = generateId();
    const newPaletteDto: TagPaletteDTO = {
      id,
      name,
      index: this.count, // Appends it to the end of the lists
      tags: [],
    };

    const palette = new ClientTagPalette(this, newPaletteDto);

    this.palettesMap.set(palette.id, palette);
    await this.backend.createTagPalette(palette.serialize());
    return palette;
  }

  @action.bound reorderPalette(paletteToMove: ClientTagPalette, targetIndex: number): void {
    const currentList = [...this.paletteList];
    const currentIndex = currentList.findIndex((p) => p.id === paletteToMove.id);
    if (
      currentIndex === -1 ||
      targetIndex < 0 ||
      targetIndex >= currentList.length ||
      currentIndex === targetIndex
    ) {
      return;
    }
    currentList.splice(currentIndex, 1);
    currentList.splice(targetIndex, 0, paletteToMove);
    currentList.forEach((palette, idx) => {
      if (palette.index !== idx) {
        palette.index = idx;
      }
    });
  }

  @action.bound async deletePalette(palette: ClientTagPalette): Promise<void> {
    this.palettesMap.delete(palette.id);
    palette.dispose();
    await this.backend.removeTagPalettes([palette.id]);
    this.normalizePaletteIndices();
  }

  @action.bound setActivePallete(pallete: ClientTagPalette | undefined): void {
    this.activePallete = pallete;
  }

  save(paletteDto: TagPaletteDTO): void {
    if (this.disableAutoSave) {
      return;
    }
    this.backend.saveTagPalette(paletteDto);
  }

  @action private normalizePaletteIndices(): void {
    let indexCounter = 0;
    for (const palette of this.paletteList) {
      palette.index = indexCounter++;
    }
  }
}

export default TagPaletteStore;
