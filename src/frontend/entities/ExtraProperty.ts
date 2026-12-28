import { action, IReactionDisposer, makeObservable, observable, reaction } from 'mobx';

import { ID } from '../../api/id';
import ExtraPropertyStore from '../stores/ExtraPropertyStore';
import { ExtraPropertyDTO, ExtraPropertyType } from '../../api/extraProperty';

/**
 * Represents a ExtraProperty object in the client-side MobX store.
 */
export class ClientExtraProperty {
  private store: ExtraPropertyStore;
  private saveHandler: IReactionDisposer;

  readonly id: ID;
  @observable name: string = '';
  @observable isGroup: boolean = false;
  readonly type: ExtraPropertyType;
  readonly dateAdded: Date;

  constructor(
    store: ExtraPropertyStore,
    id: ID,
    type: ExtraPropertyType,
    name: string,
    dateAdded: Date,
    isGroup = false,
  ) {
    this.store = store;
    this.id = id;
    this.type = type;
    this.name = name;
    this.dateAdded = dateAdded;
    this.isGroup = type === ExtraPropertyType.number && isGroup;

    makeObservable(this);
    // observe all changes to observable fields
    this.saveHandler = reaction(
      // We need to explicitly define which values this reaction should react to
      () => this.serialize(),
      // Then update the entity in the database
      (extraProperty) => {
        this.store.save(extraProperty);
      },
      { delay: 500 },
    );
  }

  @action.bound rename(name: string): void {
    this.name = name;
  }

  @action.bound setIsGroup(isGroup: boolean): void {
    if (this.type !== ExtraPropertyType.number) {
      this.isGroup = false;
      return;
    }
    this.isGroup = isGroup;
  }

  /**
   * Updates serializable fields from a database DTO without changing identity.
   * Used when the store applies an externally changed extra property snapshot.
   */
  @action.bound applyDTO(extraProperty: ExtraPropertyDTO): void {
    this.name = extraProperty.name;
    this.isGroup = this.type === ExtraPropertyType.number && extraProperty.isGroup === true;
  }

  async delete(): Promise<void> {
    return this.store.deleteExtraProperty(this);
  }

  serialize(): ExtraPropertyDTO {
    return {
      id: this.id,
      type: this.type,
      name: this.name,
      dateAdded: this.dateAdded,
      isGroup: this.isGroup,
    };
  }

  dispose(): void {
    this.saveHandler();
  }
}
