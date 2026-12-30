import { timeout as wait } from 'common/timeout';
import type { DataStorage } from '../../api/data-storage';
import {
  APP_OWNER_PREFIX,
  CHANGE_DOMAINS,
  GRANT_INTENT_TIMEOUT_MS,
  PROTOCOL_VERSION,
  ChangeDomain,
  ProtocolStateSnapshot,
  WriteRefusal,
} from '../../backend/writeProtocol';
import { AppToaster } from '../components/Toaster';
import type RootStore from '../stores/RootStore';

const LOG_SCOPE = '[ProtocolService]';
const SETTLE_WINDOW_MS = 800;
const DRAIN_TIMEOUT_MS = 10_000;
const GRANT_EXPIRY_MARGIN_MS = 50;
const BACKGROUND_REFRESH_INTERVAL_MS = 2_000;
const TOAST_TIMEOUT_MS = 5000;
const TAG_SUSPECT_DOMAIN = 'tags';
const REFUSAL_TOAST_ID = 'protocol-write-refused';
const DRAIN_FAILED_TOAST_ID = 'protocol-drain-failed';
const RECONCILE_FAILED_TOAST_ID = 'protocol-reconcile-failed';

const YIELD_BANNER = 'Preparing to hand over write access...';
const RECONCILE_BANNER = 'Applying external changes...';
const RECONCILE_FAILED_BANNER = 'Could not apply external changes. Reloading...';
const INCOMPATIBLE_VERSION_BANNER =
  'This library was updated by a newer version of Allusion or its tools. Editing is disabled.';

const DRAIN_FAILED_TOAST = 'Could not save pending changes before handing over write access.';
const REFUSAL_TOAST = 'Some changes were refused because another session holds write access.';
const RECONCILE_FAILED_TOAST = 'Could not apply external changes. Reloading the window...';

type SuspectDomain = ChangeDomain | typeof TAG_SUSPECT_DOMAIN;
type OwnershipFallbackPhase = 'handed-over' | 'idle';
type ToastType = 'warning' | 'error';

export type ProtocolPhase =
  | 'live'
  | 'yielding'
  | 'handed-over'
  | 'reconciling'
  | 'idle'
  | 'incompatible';

export type ProtocolTransport = {
  getSnapshot(): Promise<ProtocolStateSnapshot>;
  claimGrant(): Promise<void>;
  requestGrantIntent(): Promise<void>;
  clearGrantIntent(): Promise<void>;
  grantWriteAccess(toOwner: string): Promise<void>;
  denyGrant(reason: string): Promise<void>;
  releaseGrant(): Promise<void>;
  reclaimGrant(): Promise<void>;
  onSnapshot(listener: (snapshot: ProtocolStateSnapshot) => void): () => void;
  reloadWindow(): void;
};

export type ProtocolBaseline = {
  versions: Record<string, number>;
  maxTagModifiedAt: number;
};

export type ProtocolServiceOptions = {
  /** App-level focus state; defaults to the main window document focus. */
  isFocused?: () => boolean;
  /** Baseline captured before stores load so startup changes are reconciled. */
  initialBaseline?: ProtocolBaseline;
};

export type ProtocolBackend = Pick<
  DataStorage,
  | 'fetchChangeVersions'
  | 'fetchMaxTagModifiedAt'
  | 'fetchTags'
  | 'fetchTagsModifiedSince'
  | 'fetchExtraProperties'
  | 'fetchLocations'
  | 'fetchTagPalettes'
  | 'fetchSearches'
> & {
  waitForPendingWrites(timeoutMs?: number): Promise<void>;
};

const FILE_DOMAINS = ['files', 'file_tags', 'ep_values'] as const;
const PALETTE_DOMAINS = ['tag_palettes', 'tag_palette_items'] as const;
const LOCATION_DOMAINS = ['locations', 'location_nodes', 'sub_locations', 'location_tags'] as const;
const SEARCH_DOMAINS = ['saved_searches', 'search_groups', 'search_criteria'] as const;

const ALL_SUSPECT_DOMAINS: readonly SuspectDomain[] = [...CHANGE_DOMAINS, TAG_SUSPECT_DOMAIN];
const SUSPECT_DOMAINS_BY_ENTITY = new Map<string, readonly SuspectDomain[]>([
  ['files', FILE_DOMAINS],
  ['file_tags', FILE_DOMAINS],
  ['ep_values', FILE_DOMAINS],
  ['tags', [TAG_SUSPECT_DOMAIN]],
  ['extra_properties', ['extra_properties', 'ep_values']],
  ['tag_palettes', PALETTE_DOMAINS],
  ['tag_palette_items', PALETTE_DOMAINS],
  ['locations', LOCATION_DOMAINS],
  ['location_nodes', LOCATION_DOMAINS],
  ['sub_locations', LOCATION_DOMAINS],
  ['location_tags', LOCATION_DOMAINS],
  ['searches', SEARCH_DOMAINS],
  ['saved_searches', SEARCH_DOMAINS],
  ['search_groups', SEARCH_DOMAINS],
  ['search_criteria', SEARCH_DOMAINS],
]);

function isSnapshotStale(snapshot: ProtocolStateSnapshot, now: number = Date.now()): boolean {
  return (
    snapshot.owner === null ||
    snapshot.heartbeatAt === null ||
    snapshot.heartbeatAt + snapshot.ttlMs <= now
  );
}

function isIncompatibleSnapshot(snapshot: ProtocolStateSnapshot): boolean {
  return snapshot.protocolVersion !== null && snapshot.protocolVersion > PROTOCOL_VERSION;
}

function isAppOwner(owner: string | null): owner is string {
  return owner !== null && owner.startsWith(APP_OWNER_PREFIX);
}

function hasAnyDomain(
  domains: ReadonlySet<SuspectDomain>,
  expected: readonly SuspectDomain[],
): boolean {
  for (const domain of expected) {
    if (domains.has(domain)) {
      return true;
    }
  }
  return false;
}

/** Reads the version and tag baselines used to detect changes since this point. */
export async function captureProtocolBaseline(
  backend: ProtocolBackend,
): Promise<ProtocolBaseline | undefined> {
  try {
    const [versions, maxTagModifiedAt] = await Promise.all([
      backend.fetchChangeVersions(),
      backend.fetchMaxTagModifiedAt(),
    ]);
    return { versions: { ...versions }, maxTagModifiedAt };
  } catch (error) {
    console.error(`${LOG_SCOPE} capture-baseline:failed`, error);
    return undefined;
  }
}

/**
 * App-side write-grant state machine: keeps the grant across focus loss, yields on
 * explicit intent, reconciles external changes and reclaims the grant, and repairs refused
 * local writes.
 */
export class ProtocolService {
  private readonly rootStore: RootStore;
  private readonly backend: ProtocolBackend;
  private readonly transport: ProtocolTransport;
  private readonly owner: string;
  private readonly isFocused: () => boolean;
  private initialBaseline: ProtocolBaseline | undefined;

  private currentPhase: ProtocolPhase = 'idle';
  private disposed = false;
  private unsubscribeSnapshot: (() => void) | undefined;
  private queue: Promise<void> = Promise.resolve();
  private baselineVersions: Record<string, number> = {};
  private suspectDomains = new Set<SuspectDomain>();
  private grantExpiryTimer: ReturnType<typeof setTimeout> | undefined;
  private backgroundRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingIntentOwner: string | null = null;
  private blockedIntentOwner: string | null = null;
  private intentTimeoutTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    rootStore: RootStore,
    backend: ProtocolBackend,
    transport: ProtocolTransport,
    owner: string,
    options: ProtocolServiceOptions = {},
  ) {
    this.rootStore = rootStore;
    this.backend = backend;
    this.transport = transport;
    this.owner = owner;
    this.isFocused = options.isFocused ?? (() => document.hasFocus());
    this.initialBaseline = options.initialBaseline;
  }

  get phase(): ProtocolPhase {
    return this.currentPhase;
  }

  async start(): Promise<void> {
    return this.enqueue(async () => {
      try {
        this.unsubscribeSnapshot = this.transport.onSnapshot((snapshot) => {
          void this.handleSnapshot(snapshot);
        });
        const snapshot = await this.readSnapshot();
        if (snapshot === undefined) {
          this.setReadOnly('idle');
          return;
        }
        if (this.applyCompatibility(snapshot)) {
          return;
        }
        if (this.initialBaseline !== undefined) {
          this.applyBaseline(this.initialBaseline);
          this.initialBaseline = undefined;
        } else {
          await this.captureBaseline();
        }
        await this.startFromSnapshot(snapshot);
      } catch (error) {
        console.error(`${LOG_SCOPE} start:failed`, error);
        this.setReadOnly('idle');
      }
    });
  }

  async handleSnapshot(snapshot: ProtocolStateSnapshot): Promise<void> {
    return this.enqueue(() => this.processSnapshot(snapshot));
  }

  async handleWindowFocus(): Promise<void> {
    return this.enqueue(async () => {
      if (this.currentPhase !== 'idle' && this.currentPhase !== 'handed-over') {
        return;
      }
      if (!this.isFocused()) {
        return;
      }
      const snapshot = await this.readSnapshot();
      if (snapshot === undefined || this.applyCompatibility(snapshot)) {
        return;
      }
      this.syncIntentTracking(snapshot);
      this.blockedIntentOwner = null;
      this.syncGrantExpiry(snapshot);
      if (this.isFreshOtherOwner(snapshot)) {
        this.setReadOnly('handed-over');
        if (isAppOwner(snapshot.owner)) {
          await this.requestHandoverFrom(snapshot.owner);
        }
        return;
      }
      await this.reconcileAndReclaim();
    });
  }

  async handleWindowBlur(): Promise<void> {
    return this.enqueue(async () => {
      this.clearGrantExpiryTimer();
      if (this.pendingIntentOwner !== null) {
        await this.callTransport(() => this.transport.clearGrantIntent(), 'clear-grant-intent');
        this.clearPendingIntent();
      }
    });
  }

  async handleWriteRefused(refusal: WriteRefusal): Promise<void> {
    return this.enqueue(async () => {
      this.addSuspectDomainsForRefusal(refusal.entity);
      this.showToast(REFUSAL_TOAST, 'warning', REFUSAL_TOAST_ID);
      const snapshot = await this.readSnapshot();
      if (snapshot !== undefined) {
        await this.processSnapshot(snapshot);
      }
    });
  }

  /** Stops processing new operations without releasing the grant. */
  dispose(): void {
    this.disposed = true;
    this.clearGrantExpiryTimer();
    this.clearBackgroundRefreshTimer();
    this.clearPendingIntent();
    this.unsubscribeSnapshot?.();
    this.unsubscribeSnapshot = undefined;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.queue.then(async () => {
      if (this.disposed) {
        return;
      }
      try {
        await operation();
      } catch (error) {
        console.error(`${LOG_SCOPE} operation:failed`, error);
      }
    });
    this.queue = next;
    return next;
  }

  private async startFromSnapshot(snapshot: ProtocolStateSnapshot): Promise<void> {
    if (this.applyCompatibility(snapshot)) {
      return;
    }
    this.syncIntentTracking(snapshot);
    this.syncGrantExpiry(snapshot);
    if (this.isFreshOtherOwner(snapshot)) {
      this.setReadOnly('handed-over');
      if (isAppOwner(snapshot.owner) && this.isFocused()) {
        await this.requestHandoverFrom(snapshot.owner);
      }
      return;
    }
    if (!this.isFocused()) {
      if (this.ownsFreshGrant(snapshot)) {
        await this.callTransport(() => this.transport.releaseGrant(), 'release-grant');
      }
      this.setReadOnly('idle');
      return;
    }
    if (this.ownsFreshGrant(snapshot)) {
      this.setLive();
      return;
    }
    // The grant was free or stale after the startup load. Reconcile against the
    // pre-load baseline before claiming so changes from another instance or tool
    // that landed during startup are not skipped.
    await this.reconcileAndReclaim();
  }

  private async processSnapshot(snapshot: ProtocolStateSnapshot): Promise<void> {
    if (this.currentPhase === 'incompatible' || this.applyCompatibility(snapshot)) {
      return;
    }
    this.syncIntentTracking(snapshot);
    this.syncGrantExpiry(snapshot);
    if (snapshot.owner === this.owner && snapshot.intentBy !== null) {
      if (this.currentPhase === 'live') {
        await this.yieldToRequester(snapshot.intentBy);
      }
      return;
    }
    if (this.isFreshOtherOwner(snapshot)) {
      this.setReadOnly('handed-over');
      if (
        isAppOwner(snapshot.owner) &&
        this.isFocused() &&
        snapshot.intentBy === null &&
        this.blockedIntentOwner !== snapshot.owner
      ) {
        await this.requestHandoverFrom(snapshot.owner);
      }
      return;
    }
    if (this.ownsFreshGrant(snapshot)) {
      if (this.currentPhase === 'live') {
        return;
      }
      if (this.currentPhase === 'yielding' || this.currentPhase === 'reconciling') {
        return;
      }
      if (this.isFocused()) {
        await this.reconcileAndReclaim();
      } else {
        await this.callTransport(() => this.transport.releaseGrant(), 'release-grant');
        this.setReadOnly('idle');
      }
      return;
    }
    // The grant is free or stale: only reconcile and reclaim while focused.
    if (this.isFocused()) {
      if (this.currentPhase !== 'yielding' && this.currentPhase !== 'reconciling') {
        await this.reconcileAndReclaim();
      }
      return;
    }
    if (this.currentPhase === 'live') {
      this.setReadOnly('idle');
    }
  }

  private async yieldToRequester(intentBy: string): Promise<void> {
    this.setBusy('yielding', YIELD_BANNER);
    if (!(await this.settleAndDrain())) {
      await this.callTransport(() => this.transport.denyGrant('drain-failed'), 'deny-grant');
      this.showToast(DRAIN_FAILED_TOAST, 'error', DRAIN_FAILED_TOAST_ID);
      this.setLive();
      return;
    }
    await this.captureBaseline();
    const granted = await this.callTransport(
      () => this.transport.grantWriteAccess(intentBy),
      'grant-write-access',
    );
    if (!granted) {
      this.setLive();
      return;
    }
    await this.updatePhaseFromSnapshot('handed-over');
  }

  private async requestHandoverFrom(owner: string): Promise<void> {
    if (
      this.pendingIntentOwner === owner ||
      this.blockedIntentOwner === owner ||
      !isAppOwner(owner)
    ) {
      return;
    }
    this.setReadOnly('handed-over');
    this.pendingIntentOwner = owner;
    this.clearIntentTimeout();
    this.intentTimeoutTimer = setTimeout(() => {
      this.intentTimeoutTimer = undefined;
      void this.handleIntentTimeout(owner);
    }, GRANT_INTENT_TIMEOUT_MS);
    await this.callTransport(() => this.transport.requestGrantIntent(), 'request-grant-intent');
    const snapshot = await this.readSnapshot();
    if (snapshot === undefined) {
      this.blockedIntentOwner = owner;
      this.clearPendingIntent();
      return;
    }
    this.syncIntentTracking(snapshot);
  }

  private handleIntentTimeout(owner: string): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed || this.pendingIntentOwner !== owner) {
        return;
      }
      const snapshot = await this.readSnapshot();
      if (snapshot !== undefined && snapshot.owner === owner && snapshot.intentBy === this.owner) {
        await this.callTransport(() => this.transport.clearGrantIntent(), 'clear-grant-intent');
      }
      this.blockedIntentOwner = owner;
      this.clearPendingIntent();
    });
  }

  private syncIntentTracking(snapshot: ProtocolStateSnapshot): void {
    if (this.pendingIntentOwner !== null) {
      if (snapshot.owner === this.owner || snapshot.owner !== this.pendingIntentOwner) {
        this.clearPendingIntent();
      } else if (snapshot.intentBy !== this.owner) {
        this.blockedIntentOwner = snapshot.owner;
        this.clearPendingIntent();
      }
    }
    if (this.blockedIntentOwner !== null && snapshot.owner !== this.blockedIntentOwner) {
      this.blockedIntentOwner = null;
    }
    if (snapshot.owner === null || snapshot.owner === this.owner) {
      this.blockedIntentOwner = null;
    }
  }

  private clearPendingIntent(): void {
    this.pendingIntentOwner = null;
    this.clearIntentTimeout();
  }

  private clearIntentTimeout(): void {
    if (this.intentTimeoutTimer !== undefined) {
      clearTimeout(this.intentTimeoutTimer);
      this.intentTimeoutTimer = undefined;
    }
  }

  private async updatePhaseFromSnapshot(fallbackPhase: OwnershipFallbackPhase): Promise<void> {
    const snapshot = await this.readSnapshot();
    if (snapshot === undefined) {
      this.setReadOnly(fallbackPhase);
      return;
    }
    if (this.applyCompatibility(snapshot)) {
      return;
    }
    this.syncIntentTracking(snapshot);
    this.syncGrantExpiry(snapshot);
    if (snapshot.owner === this.owner) {
      this.setLive();
      return;
    }
    if (this.isFreshOtherOwner(snapshot)) {
      this.setReadOnly('handed-over');
      return;
    }
    this.setReadOnly(fallbackPhase);
  }

  private async reconcileAndReclaim(): Promise<void> {
    this.setBusy('reconciling', RECONCILE_BANNER);
    try {
      await this.reconcileStores();
    } catch (error) {
      this.handleReconcileFailure(error);
      return;
    }
    await this.callTransport(() => this.transport.reclaimGrant(), 'reclaim-grant');
    await this.updatePhaseFromSnapshot('idle');
  }

  private async reconcileStores(): Promise<void> {
    const currentVersions = await this.backend.fetchChangeVersions();
    const changedDomains = this.collectChangedDomains(currentVersions);

    await this.reconcileTags(this.suspectDomains.has(TAG_SUSPECT_DOMAIN));

    if (changedDomains.has('extra_properties')) {
      this.rootStore.extraPropertyStore.updateExtraPropertiesMap(
        await this.backend.fetchExtraProperties(),
      );
    }

    if (hasAnyDomain(changedDomains, LOCATION_DOMAINS)) {
      await this.rootStore.tagStore.refreshLocationTags(undefined, { persist: false });
    }

    if (hasAnyDomain(changedDomains, FILE_DOMAINS)) {
      await this.rootStore.fileStore.refetch({ preserveSlideModeIfActiveFileRemains: true });
    }

    if (hasAnyDomain(changedDomains, PALETTE_DOMAINS)) {
      this.rootStore.tagPaletteStore.updatePalettesMap(await this.backend.fetchTagPalettes());
    }

    if (hasAnyDomain(changedDomains, SEARCH_DOMAINS)) {
      this.rootStore.searchStore.updateSearchList(await this.backend.fetchSearches());
    }

    this.baselineVersions = { ...currentVersions };
    this.suspectDomains.clear();
  }

  private collectChangedDomains(currentVersions: Record<string, number>): Set<SuspectDomain> {
    const changedDomains = new Set<SuspectDomain>(this.suspectDomains);
    for (const domain of CHANGE_DOMAINS) {
      if (currentVersions[domain] !== this.baselineVersions[domain]) {
        changedDomains.add(domain);
      }
    }
    return changedDomains;
  }

  private async reconcileTags(forceFullSnapshot: boolean): Promise<void> {
    const { tagStore } = this.rootStore;
    const syncedBaseline = tagStore.getTagSyncBaseline();
    // Capture the upper timestamp before reading the delta so a tag change
    // committed during the read stays newer than the saved baseline for the
    // next reconcile instead of being skipped.
    const targetBaseline = Math.max(syncedBaseline, await this.backend.fetchMaxTagModifiedAt());
    if (forceFullSnapshot) {
      tagStore.updateTagGraph(await this.backend.fetchTags());
    } else {
      const delta = await this.backend.fetchTagsModifiedSince(syncedBaseline);
      if (delta.length > 0) {
        await tagStore.applyTagDelta(delta);
      }
    }
    tagStore.setTagSyncedAt(targetBaseline);
  }

  private async captureBaseline(): Promise<void> {
    const baseline = await captureProtocolBaseline(this.backend);
    if (baseline !== undefined) {
      this.applyBaseline(baseline);
    }
  }

  private applyBaseline(baseline: ProtocolBaseline): void {
    this.baselineVersions = { ...baseline.versions };
    this.rootStore.tagStore.setTagSyncedAt(baseline.maxTagModifiedAt);
  }

  private syncGrantExpiry(snapshot: ProtocolStateSnapshot): void {
    this.clearGrantExpiryTimer();
    if (this.disposed || !this.isFocused()) {
      return;
    }
    if (!this.isFreshOtherOwner(snapshot) || snapshot.heartbeatAt === null) {
      return;
    }
    const remaining = snapshot.heartbeatAt + snapshot.ttlMs - Date.now();
    if (remaining <= 0) {
      return;
    }
    this.grantExpiryTimer = setTimeout(() => {
      this.grantExpiryTimer = undefined;
      void this.handleGrantExpired();
    }, remaining + GRANT_EXPIRY_MARGIN_MS);
  }

  private clearGrantExpiryTimer(): void {
    if (this.grantExpiryTimer !== undefined) {
      clearTimeout(this.grantExpiryTimer);
      this.grantExpiryTimer = undefined;
    }
  }

  private clearBackgroundRefreshTimer(): void {
    if (this.backgroundRefreshTimer !== undefined) {
      clearTimeout(this.backgroundRefreshTimer);
      this.backgroundRefreshTimer = undefined;
    }
  }

  /**
   * Read-only clients poll slowly while another owner holds the grant so open
   * windows still reflect external changes without claiming or writing.
   */
  private syncBackgroundRefreshTimer(): void {
    const shouldRefresh =
      !this.disposed && (this.currentPhase === 'handed-over' || this.currentPhase === 'idle');
    if (!shouldRefresh) {
      this.clearBackgroundRefreshTimer();
      return;
    }
    if (this.backgroundRefreshTimer !== undefined) {
      return;
    }
    this.backgroundRefreshTimer = setTimeout(() => {
      this.backgroundRefreshTimer = undefined;
      void this.refreshBackgroundStores();
    }, BACKGROUND_REFRESH_INTERVAL_MS);
  }

  private refreshBackgroundStores(): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed || (this.currentPhase !== 'handed-over' && this.currentPhase !== 'idle')) {
        return;
      }
      try {
        await this.reconcileStores();
      } catch (error) {
        console.error(`${LOG_SCOPE} background-refresh:failed`, error);
      } finally {
        this.syncBackgroundRefreshTimer();
      }
    });
  }

  /** Rechecks a foreign owner after its TTL so a crashed instance or tool can be replaced. */
  private handleGrantExpired(): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed || this.currentPhase === 'incompatible') {
        return;
      }
      const snapshot = await this.readSnapshot();
      if (snapshot === undefined || this.applyCompatibility(snapshot)) {
        return;
      }
      this.syncIntentTracking(snapshot);
      this.syncGrantExpiry(snapshot);
      if (this.isFreshOtherOwner(snapshot) || !this.isFocused()) {
        return;
      }
      if (this.currentPhase === 'yielding' || this.currentPhase === 'reconciling') {
        return;
      }
      if (this.ownsFreshGrant(snapshot)) {
        if (this.currentPhase !== 'live') {
          this.setLive();
        }
        return;
      }
      await this.reconcileAndReclaim();
    });
  }

  private async settleAndDrain(): Promise<boolean> {
    await wait(SETTLE_WINDOW_MS);
    try {
      await this.backend.waitForPendingWrites(DRAIN_TIMEOUT_MS);
      return true;
    } catch (error) {
      console.error(`${LOG_SCOPE} drain:failed`, error);
      return false;
    }
  }

  private handleReconcileFailure(error: unknown): void {
    console.error(`${LOG_SCOPE} reconcile:failed`, error);
    this.rootStore.uiStore.setProtocolBanner(true, RECONCILE_FAILED_BANNER);
    this.showToast(RECONCILE_FAILED_TOAST, 'error', RECONCILE_FAILED_TOAST_ID);
    try {
      this.transport.reloadWindow();
    } catch (reloadError) {
      console.error(`${LOG_SCOPE} reload-window:failed`, reloadError);
    }
  }

  private addSuspectDomainsForRefusal(entity: string): void {
    const domains = SUSPECT_DOMAINS_BY_ENTITY.get(entity) ?? ALL_SUSPECT_DOMAINS;
    for (const domain of domains) {
      this.suspectDomains.add(domain);
    }
  }

  private showToast(message: string, type: ToastType, id: string): void {
    try {
      AppToaster.show({ message, type, timeout: TOAST_TIMEOUT_MS }, id);
    } catch (error) {
      console.error(`${LOG_SCOPE} toast:failed`, error);
    }
  }

  private async readSnapshot(): Promise<ProtocolStateSnapshot | undefined> {
    try {
      return await this.transport.getSnapshot();
    } catch (error) {
      console.error(`${LOG_SCOPE} snapshot:failed`, error);
      return undefined;
    }
  }

  private async callTransport(action: () => Promise<void>, label: string): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      console.error(`${LOG_SCOPE} transport:${label}:failed`, error);
      return false;
    }
  }

  private applyCompatibility(snapshot: ProtocolStateSnapshot): boolean {
    if (!isIncompatibleSnapshot(snapshot)) {
      return false;
    }
    this.clearGrantExpiryTimer();
    this.clearPendingIntent();
    this.setReadOnly('incompatible', INCOMPATIBLE_VERSION_BANNER);
    return true;
  }

  private isFreshOtherOwner(snapshot: ProtocolStateSnapshot): boolean {
    return snapshot.owner !== null && snapshot.owner !== this.owner && !isSnapshotStale(snapshot);
  }

  private ownsFreshGrant(snapshot: ProtocolStateSnapshot): boolean {
    return snapshot.owner === this.owner && !isSnapshotStale(snapshot);
  }

  private setLive(): void {
    this.clearGrantExpiryTimer();
    this.clearBackgroundRefreshTimer();
    this.currentPhase = 'live';
    const { uiStore } = this.rootStore;
    uiStore.setWritable(true);
    uiStore.setWorkspaceInert(false);
    uiStore.setProtocolBanner(false);
  }

  private setReadOnly(phase: ProtocolPhase, message: string = ''): void {
    this.currentPhase = phase;
    this.syncBackgroundRefreshTimer();
    const { uiStore } = this.rootStore;
    uiStore.setWritable(false);
    uiStore.setWorkspaceInert(false);
    uiStore.setProtocolBanner(true, message);
  }

  private setBusy(phase: ProtocolPhase, message: string): void {
    this.clearGrantExpiryTimer();
    this.clearBackgroundRefreshTimer();
    this.currentPhase = phase;
    const { uiStore } = this.rootStore;
    uiStore.setWritable(false);
    uiStore.setWorkspaceInert(true);
    uiStore.setProtocolBanner(true, message);
  }
}
