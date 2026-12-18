import { action, computed, makeObservable, observable } from 'mobx';

import type {
  DockAxis,
  DockNode,
  DockNodeKind,
  DockSplitNode,
  DockTabGroupNode,
} from '../containers/AppLayout/types';
import type { PanelId } from '../containers/AppLayout/panelIds';
import { normalizeSizes } from '../../../widgets/dock/geometry';

/**
 * Normalizes split sizes, mapping missing/invalid/non-positive entries to a
 * fallback of 1 so a corrupt ratio cannot zero out a pane.
 */
function normalizeSplitSizes(sizes: number[], count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const safe = Array.from({ length: count }, (_, i) => {
    const value = sizes[i];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;
  });
  return normalizeSizes(safe);
}

/**
 * Reactive domain entities for the dock layout tree.
 *
 * `LayoutStore` owns these nodes as a graph (observable map keyed by id plus a
 * root reference); navigation is derived from the parent back-reference instead
 * of recursive DTO trees. Mutations are actions that keep the local invariants
 * (parent/children symmetry, `activeTabId` inside `tabs`, sizes aligned and
 * normalized), so callers never patch nodes directly.
 *
 * Panel policy (which panels may float/tab/close, the base panel rule) belongs
 * to `LayoutStore`, not to these classes. Layout has no database table: the
 * store serializes the whole graph into the versioned preferences payload, so
 * there is no per-entity autosave reaction (documented deviation from the
 * entities README, which assumes database-backed entities).
 */

/** Whether `node` is a split container. */
export function isClientDockSplit(node: ClientDockNode | undefined): node is ClientDockSplit {
  return node?.kind === 'split';
}

/** Whether `node` is a tab-group leaf. */
export function isClientDockTabGroup(node: ClientDockNode | undefined): node is ClientDockTabGroup {
  return node?.kind === 'tab-group';
}

export abstract class ClientDockNode {
  abstract readonly kind: DockNodeKind;

  readonly id: string;
  @observable collapsed: boolean;
  @observable hidden: boolean;
  @observable protected _parent: ClientDockSplit | undefined;

  constructor(id: string, collapsed = false, hidden = false) {
    this.id = id;
    this.collapsed = collapsed;
    this.hidden = hidden;
    this._parent = undefined;
    makeObservable(this);
  }

  /** Split that contains this node; `undefined` for the root. */
  @computed get parent(): ClientDockSplit | undefined {
    return this._parent;
  }

  /** Nodes that share the parent split with this one (empty at the root). */
  @computed get siblings(): ClientDockNode[] {
    const parent = this._parent;
    return parent ? parent.children.filter((child) => child !== (this as ClientDockNode)) : [];
  }

  /**
   * Sets the parent back-reference.
   *
   * Only `ClientDockSplit` structural mutations (and the deserializer through
   * `setChildren`) should call this; it exists so both directions of the
   * relation stay in sync inside one action.
   */
  @action attachTo(parent: ClientDockSplit | undefined): void {
    this._parent = parent;
  }

  /** JSON-safe snapshot in the persisted v1 shape. */
  abstract serialize(): DockNode;

  /** Breaks the parent back-reference. */
  @action dispose(): void {
    this._parent = undefined;
  }
}

export class ClientDockSplit extends ClientDockNode {
  readonly kind = 'split' as const;
  readonly axis: DockAxis;
  /**
   * Concrete child nodes. Split children are always one of the two concrete
   * node classes; the union keeps the entity structurally assignable to the
   * widget's generic `DockNode` presentation type.
   */
  readonly children = observable<ClientDockSplit | ClientDockTabGroup>([]);
  readonly sizes = observable<number>([]);

  constructor(id: string, axis: DockAxis, collapsed = false, hidden = false) {
    super(id, collapsed, hidden);
    this.axis = axis;
    makeObservable(this);
  }

  /**
   * Builds a two-child split around `inserted`, placing it before or after
   * `existing`. Mirrors `splitAround` in the pure tree module so every new
   * split is built the same way.
   */
  static createAround(
    id: string,
    axis: DockAxis,
    insertedFirst: boolean,
    inserted: ClientDockNode,
    existing: ClientDockNode,
    insertedSize = 0.5,
  ): ClientDockSplit {
    const split = new ClientDockSplit(id, axis);
    const inverse = 1 - insertedSize;
    split.setChildren(
      insertedFirst ? [inserted, existing] : [existing, inserted],
      insertedFirst ? [insertedSize, inverse] : [inverse, insertedSize],
    );
    return split;
  }

  /** Replaces the whole child list, rewiring parent back-references. */
  @action setChildren(children: ClientDockNode[], sizes: number[]): void {
    for (const child of this.children) {
      if (!children.includes(child)) {
        child.attachTo(undefined);
      }
    }
    this.children.replace(children as (ClientDockSplit | ClientDockTabGroup)[]);
    for (const child of children) {
      child.attachTo(this);
    }
    this.setSizes(sizes);
  }

  /** Appends `child` with a relative weight; sizes are renormalized. */
  @action appendChild(child: ClientDockNode, size = 1): void {
    this.insertChild(this.children.length, child, size);
  }

  /** Inserts `child` at `index` with a relative weight; sizes are renormalized. */
  @action insertChild(index: number, child: ClientDockNode, size = 1): void {
    const at = Math.max(0, Math.min(index, this.children.length));
    this.children.splice(at, 0, child as ClientDockSplit | ClientDockTabGroup);
    this.sizes.splice(at, 0, Math.max(0, size));
    child.attachTo(this);
    this.setSizes(this.sizes);
  }

  /** Replaces the child at `index`, rewiring both parent back-references. */
  @action replaceChild(index: number, child: ClientDockNode): void {
    if (index < 0 || index >= this.children.length) {
      throw new Error(`ClientDockSplit.replaceChild: no child at index ${index} (${this.id})`);
    }
    const previous = this.children[index];
    this.children[index] = child as ClientDockSplit | ClientDockTabGroup;
    previous.attachTo(undefined);
    child.attachTo(this);
  }

  /**
   * Removes the child at `index` and hands its size share to `receiverIndex`
   * (or the previous sibling). Returns the detached child, or `undefined` when
   * the index is out of bounds.
   */
  @action removeChildAt(index: number, receiverIndex?: number): ClientDockNode | undefined {
    if (index < 0 || index >= this.children.length) {
      return undefined;
    }
    const child = this.children[index];
    this.children.splice(index, 1);
    const share = this.sizes[index];
    this.sizes.splice(index, 1);
    child.attachTo(undefined);
    if (this.children.length === 0) {
      this.sizes.replace([]);
      return child;
    }
    const receiver =
      receiverIndex !== undefined && receiverIndex >= 0 && receiverIndex < this.children.length
        ? receiverIndex
        : Math.max(0, index - 1);
    this.sizes[receiver] = this.sizes[receiver] + share;
    this.setSizes(this.sizes);
    return child;
  }

  /** Repairs and normalizes the size ratios so they match `children`. */
  @action setSizes(sizes: number[]): void {
    this.sizes.replace(normalizeSplitSizes(sizes, this.children.length));
  }

  /** Index of `child` in this split, or `-1`. */
  indexOf(child: ClientDockNode): number {
    return this.children.indexOf(child as ClientDockSplit | ClientDockTabGroup);
  }

  serialize(): DockSplitNode {
    return {
      kind: 'split',
      id: this.id,
      axis: this.axis,
      children: this.children.map((child) => child.serialize()),
      sizes: this.sizes.slice(),
      ...(this.collapsed ? { collapsed: true as const } : {}),
      ...(this.hidden ? { hidden: true as const } : {}),
    };
  }
}

export class ClientDockTabGroup extends ClientDockNode {
  readonly kind = 'tab-group' as const;
  readonly tabs = observable<PanelId>([]);
  @observable activeTabId: PanelId;

  constructor(
    id: string,
    tabs: PanelId[],
    activeTabId?: PanelId,
    collapsed = false,
    hidden = false,
  ) {
    super(id, collapsed, hidden);
    if (tabs.length === 0) {
      throw new Error(`ClientDockTabGroup requires at least one tab (${id})`);
    }
    this.tabs.replace(tabs);
    this.activeTabId = activeTabId && tabs.includes(activeTabId) ? activeTabId : tabs[0];
    makeObservable(this);
  }

  /** Inserts a tab (no duplicates) and activates it. */
  @action insertTab(panelId: PanelId, index?: number): void {
    if (this.tabs.includes(panelId)) {
      this.activeTabId = panelId;
      return;
    }
    const at =
      index === undefined ? this.tabs.length : Math.max(0, Math.min(index, this.tabs.length));
    this.tabs.splice(at, 0, panelId);
    this.activeTabId = panelId;
  }

  /**
   * Removes a tab. Returns false without mutating when it is the last tab: the
   * caller must then dissolve the leaf.
   */
  @action removeTab(panelId: PanelId): boolean {
    if (!this.tabs.includes(panelId)) {
      return true;
    }
    const tabs = this.tabs.filter((tab) => tab !== panelId);
    if (tabs.length === 0) {
      return false;
    }
    this.tabs.replace(tabs);
    if (this.activeTabId === panelId) {
      this.activeTabId = tabs[0];
    }
    return true;
  }

  /** Activates `panelId` when it belongs to this group. */
  @action activateTab(panelId: PanelId): boolean {
    if (!this.tabs.includes(panelId)) {
      return false;
    }
    this.activeTabId = panelId;
    return true;
  }

  /**
   * Moves `panelId` to `index` inside this group. Returns false when the tab is
   * not a member or the order does not change.
   */
  @action moveTab(panelId: PanelId, index: number): boolean {
    if (!this.tabs.includes(panelId)) {
      return false;
    }
    const tabs = this.tabs.filter((tab) => tab !== panelId);
    const at = Math.max(0, Math.min(Math.round(index), tabs.length));
    tabs.splice(at, 0, panelId);
    if (tabs.join('|') === this.tabs.join('|')) {
      return false;
    }
    this.tabs.replace(tabs);
    return true;
  }

  serialize(): DockTabGroupNode {
    return {
      kind: 'tab-group',
      id: this.id,
      tabs: this.tabs.slice(),
      activeTabId: this.activeTabId,
      ...(this.collapsed ? { collapsed: true as const } : {}),
      ...(this.hidden ? { hidden: true as const } : {}),
    };
  }
}
