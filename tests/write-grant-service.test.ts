import {
  CHANGE_DOMAINS,
  ChangeDomain,
  GRANT_INTENT_TIMEOUT_MS,
  PROTOCOL_VERSION,
  ProtocolStateSnapshot,
  WriteRefusal,
  appOwner,
  externalOwner,
} from '../src/backend/writeProtocol';
import { AppToaster } from '../src/frontend/components/Toaster';
import {
  ProtocolBaseline,
  ProtocolService,
  ProtocolTransport,
} from '../src/frontend/protocol/ProtocolService';

const OWNER = appOwner('instance-1');
const OTHER_OWNER = appOwner('instance-2');
const EXT_OWNER = externalOwner('run-1');
const GRANT_TTL_MS = 30_000;

function createSnapshot(overrides: Partial<ProtocolStateSnapshot> = {}): ProtocolStateSnapshot {
  return {
    appOwner: OWNER,
    owner: null,
    ownerKind: 'app',
    intent: null,
    intentBy: null,
    heartbeatAt: null,
    grantedAt: null,
    ttlMs: GRANT_TTL_MS,
    deniedReason: null,
    protocolVersion: PROTOCOL_VERSION,
    ...overrides,
  };
}

function createOwnedSnapshot(
  owner: string = OWNER,
  overrides: Partial<ProtocolStateSnapshot> = {},
): ProtocolStateSnapshot {
  const now = Date.now();
  return createSnapshot({
    owner,
    ownerKind: owner.startsWith('ext:') ? 'external' : 'app',
    heartbeatAt: now,
    grantedAt: now,
    ...overrides,
  });
}

function createIntentSnapshot(owner: string = EXT_OWNER): ProtocolStateSnapshot {
  const now = Date.now();
  return createSnapshot({
    owner: OWNER,
    ownerKind: 'app',
    heartbeatAt: now,
    grantedAt: now,
    intent: 'write',
    intentBy: owner,
  });
}

function createFakeTransport(initial: ProtocolStateSnapshot) {
  let current = initial;
  let listener: ((snapshot: ProtocolStateSnapshot) => void) | undefined;
  const ops: string[] = [];
  const reads: ProtocolStateSnapshot[] = [];
  const record = (name: string, arg?: string) =>
    ops.push(arg === undefined ? name : `${name}:${arg}`);

  const transport: ProtocolTransport = {
    getSnapshot: async () => {
      reads.push({ ...current });
      return { ...current };
    },
    claimGrant: async () => {
      record('claimGrant');
      current = createOwnedSnapshot(OWNER);
    },
    requestGrantIntent: async () => {
      record('requestGrantIntent');
      current = { ...current, intent: 'request-write', intentBy: OWNER };
    },
    clearGrantIntent: async () => {
      record('clearGrantIntent');
      if (current.intentBy === OWNER) {
        current = { ...current, intent: null, intentBy: null };
      }
    },
    grantWriteAccess: async (toOwner: string) => {
      record('grantWriteAccess', toOwner);
      current = createOwnedSnapshot(toOwner);
    },
    denyGrant: async (reason: string) => {
      record('denyGrant', reason);
      current = { ...current, intent: null, intentBy: null, deniedReason: reason };
    },
    releaseGrant: async () => {
      record('releaseGrant');
      current = createSnapshot();
    },
    reclaimGrant: async () => {
      record('reclaimGrant');
      current = createOwnedSnapshot(OWNER);
    },
    onSnapshot: (callback) => {
      listener = callback;
      return () => {
        listener = undefined;
      };
    },
    reloadWindow: () => {
      record('reloadWindow');
    },
  };

  return {
    transport,
    ops,
    reads,
    get snapshot() {
      return current;
    },
    setSnapshot(snapshot: ProtocolStateSnapshot) {
      current = snapshot;
    },
    emit(snapshot: ProtocolStateSnapshot) {
      current = snapshot;
      listener?.(snapshot);
    },
    hasListener() {
      return listener !== undefined;
    },
  };
}

function createFakeStores() {
  let tagBaseline = 0;
  const calls = {
    ui: [] as Array<[string, ...unknown[]]>,
    tag: [] as Array<[string, ...unknown[]]>,
    extraProperty: [] as unknown[][],
    fileRefetch: [] as unknown[][],
    palette: [] as unknown[][],
    search: [] as unknown[][],
  };
  const ui = {
    writable: true,
    workspaceInert: false,
    protocolBannerVisible: false,
    protocolBannerMessage: '',
    setWritable(writable: boolean) {
      calls.ui.push(['setWritable', writable]);
      this.writable = writable;
    },
    setWorkspaceInert(inert: boolean) {
      calls.ui.push(['setWorkspaceInert', inert]);
      this.workspaceInert = inert;
    },
    setProtocolBanner(visible: boolean, message: string = '') {
      calls.ui.push(['setProtocolBanner', visible, message]);
      this.protocolBannerVisible = visible;
      this.protocolBannerMessage = message;
    },
  };
  const tagStore = {
    getTagSyncBaseline() {
      calls.tag.push(['getTagSyncBaseline']);
      return tagBaseline;
    },
    setTagSyncedAt(value: number) {
      calls.tag.push(['setTagSyncedAt', value]);
      tagBaseline = value;
    },
    updateTagGraph(dtos: unknown[]) {
      calls.tag.push(['updateTagGraph', dtos]);
    },
    async applyTagDelta(delta: unknown[]) {
      calls.tag.push(['applyTagDelta', delta]);
    },
    async refreshLocationTags(locations: unknown, options: unknown) {
      calls.tag.push(['refreshLocationTags', locations, options]);
    },
  };
  const rootStore = {
    uiStore: ui,
    tagStore,
    extraPropertyStore: {
      updateExtraPropertiesMap(dtos: unknown[]) {
        calls.extraProperty.push([dtos]);
      },
    },
    fileStore: {
      async refetch(options?: unknown) {
        calls.fileRefetch.push(options === undefined ? [] : [options]);
      },
    },
    tagPaletteStore: {
      updatePalettesMap(dtos: unknown[]) {
        calls.palette.push([dtos]);
      },
    },
    searchStore: {
      updateSearchList(dtos: unknown[]) {
        calls.search.push([dtos]);
      },
    },
  };

  return {
    rootStore,
    ui,
    calls,
    get tagBaseline() {
      return tagBaseline;
    },
    uiMethods() {
      return calls.ui.map(([method]) => method);
    },
  };
}

function createFakeBackend() {
  const versions = Object.fromEntries(CHANGE_DOMAINS.map((domain) => [domain, 0])) as Record<
    ChangeDomain,
    number
  >;
  const calls: string[] = [];
  const fetchChangeVersionsCalls: Array<Record<string, number>> = [];
  const tagDeltaSinceCalls: number[] = [];
  let maxTagModifiedAt = 100;
  let tags: unknown[] = [];
  let tagDelta: unknown[] = [];
  let extraProperties: unknown[] = [];
  let palettes: unknown[] = [];
  let searches: unknown[] = [];
  let drainError: Error | undefined;
  let onTagDeltaRead: (() => void) | undefined;

  return {
    versions,
    calls,
    fetchChangeVersionsCalls,
    tagDeltaSinceCalls,
    setVersion(domain: ChangeDomain, value: number) {
      versions[domain] = value;
    },
    setMaxTagModifiedAt(value: number) {
      maxTagModifiedAt = value;
    },
    getMaxTagModifiedAt() {
      return maxTagModifiedAt;
    },
    setTags(dtos: unknown[]) {
      tags = dtos;
    },
    setTagDelta(dtos: unknown[], onRead?: () => void) {
      tagDelta = dtos;
      onTagDeltaRead = onRead;
    },
    setExtraProperties(dtos: unknown[]) {
      extraProperties = dtos;
    },
    setTagPalettes(dtos: unknown[]) {
      palettes = dtos;
    },
    setSearches(dtos: unknown[]) {
      searches = dtos;
    },
    setDrainError(error: Error | undefined) {
      drainError = error;
    },
    fetchChangeVersions: async () => {
      calls.push('fetchChangeVersions');
      fetchChangeVersionsCalls.push({ ...versions });
      return { ...versions };
    },
    fetchMaxTagModifiedAt: async () => {
      calls.push('fetchMaxTagModifiedAt');
      return maxTagModifiedAt;
    },
    fetchTags: async () => {
      calls.push('fetchTags');
      return tags;
    },
    fetchTagsModifiedSince: async (modifiedAt: number) => {
      calls.push('fetchTagsModifiedSince');
      tagDeltaSinceCalls.push(modifiedAt);
      const delta = tagDelta;
      onTagDeltaRead?.();
      onTagDeltaRead = undefined;
      return delta;
    },
    fetchExtraProperties: async () => {
      calls.push('fetchExtraProperties');
      return extraProperties;
    },
    fetchLocations: async () => {
      calls.push('fetchLocations');
      return [];
    },
    fetchTagPalettes: async () => {
      calls.push('fetchTagPalettes');
      return palettes;
    },
    fetchSearches: async () => {
      calls.push('fetchSearches');
      return searches;
    },
    waitForPendingWrites: async (timeoutMs?: number) => {
      calls.push(`waitForPendingWrites:${timeoutMs}`);
      if (drainError !== undefined) {
        throw drainError;
      }
    },
  };
}

function createBaseline(maxTagModifiedAt: number = 100): ProtocolBaseline {
  return {
    versions: Object.fromEntries(CHANGE_DOMAINS.map((domain) => [domain, 0])),
    maxTagModifiedAt,
  };
}

describe('ProtocolService', () => {
  let activeServices: ProtocolService[];
  let toasts: Array<{ toast: Record<string, unknown>; id: unknown }>;

  beforeEach(() => {
    jest.useFakeTimers();
    activeServices = [];
    toasts = [];
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(AppToaster, 'show').mockImplementation((toast: any, id?: any) => {
      toasts.push({ toast: { ...toast }, id });
      return id ?? 'toast-id';
    });
  });

  afterEach(() => {
    for (const service of activeServices) {
      service.dispose();
    }
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function setup(options: {
    snapshot: ProtocolStateSnapshot;
    focused?: boolean;
    initialBaseline?: ProtocolBaseline;
    backend?: ReturnType<typeof createFakeBackend>;
    transport?: ReturnType<typeof createFakeTransport>;
  }) {
    const backend = options.backend ?? createFakeBackend();
    const transport = options.transport ?? createFakeTransport(options.snapshot);
    const stores = createFakeStores();
    const focus = { value: options.focused ?? true };
    const service = new ProtocolService(
      stores.rootStore as any,
      backend as any,
      transport.transport,
      OWNER,
      {
        isFocused: () => focus.value,
        initialBaseline: options.initialBaseline,
      },
    );
    activeServices.push(service);
    return { service, backend, transport, stores, focus };
  }

  async function flushMicrotasks() {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }

  async function advance(ms: number = 0) {
    await flushMicrotasks();
    await jest.advanceTimersByTimeAsync(ms);
    await flushMicrotasks();
  }

  it('should start live with a fresh own grant and capture the baseline', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });

    await service.start();

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual([]);
    expect(transport.hasListener()).toBe(true);
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
    expect(backend.calls).toEqual(['fetchChangeVersions', 'fetchMaxTagModifiedAt']);
    expect(stores.tagBaseline).toBe(100);

    service.dispose();
    expect(transport.hasListener()).toBe(false);
  });

  it('should reconcile and reclaim a free grant on a focused startup', async () => {
    const { service, transport, stores } = setup({ snapshot: createSnapshot(), focused: true });

    await service.start();

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
    expect(stores.calls.ui).toContainEqual(['setWorkspaceInert', true]);
    expect(stores.calls.ui).toContainEqual([
      'setProtocolBanner',
      true,
      'Applying external changes...',
    ]);
    expect(stores.calls.tag).toContainEqual(['setTagSyncedAt', 100]);
  });

  it('should stay idle without claiming when an unfocused window starts with a free grant', async () => {
    const { service, transport, stores } = setup({ snapshot: createSnapshot(), focused: false });

    await service.start();

    expect(service.phase).toBe('idle');
    expect(transport.ops).toEqual([]);
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(stores.tagBaseline).toBe(100);
  });

  it('should release its own grant on an unfocused startup', async () => {
    const { service, transport, stores } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      focused: false,
    });

    await service.start();

    expect(service.phase).toBe('idle');
    expect(transport.ops).toEqual(['releaseGrant']);
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
  });

  it('should start handed-over read-only for a fresh external owner and capture baselines', async () => {
    const { service, transport, stores, backend } = setup({
      snapshot: createOwnedSnapshot(EXT_OWNER),
      focused: true,
    });

    await service.start();

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual([]);
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(backend.calls).toEqual(['fetchChangeVersions', 'fetchMaxTagModifiedAt']);
    expect(stores.tagBaseline).toBe(100);
  });

  it('should enter incompatible read-only mode without transport operations or reconciliation', async () => {
    const { service, transport, stores, backend, focus } = setup({
      snapshot: createSnapshot({ protocolVersion: PROTOCOL_VERSION + 1 }),
      focused: true,
    });

    await service.start();

    expect(service.phase).toBe('incompatible');
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(stores.ui.protocolBannerMessage).toBe(
      'This library was updated by a newer version of Allusion or its tools. Editing is disabled.',
    );
    expect(transport.ops).toEqual([]);
    expect(backend.calls).toEqual([]);
    expect(stores.tagBaseline).toBe(0);

    await service.handleSnapshot(createOwnedSnapshot(OWNER));
    focus.value = true;
    await service.handleWindowFocus();
    await service.handleWindowBlur();
    expect(service.phase).toBe('incompatible');
    expect(transport.ops).toEqual([]);
    expect(backend.calls).toEqual([]);
  });

  it('should hand over a live grant after settling, draining and capturing the baseline', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores, focus } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.ui.length = 0;
    stores.calls.tag.length = 0;
    focus.value = false;

    const intent = createIntentSnapshot(EXT_OWNER);
    const handover = service.handleSnapshot(intent);
    await advance(400);

    expect(service.phase).toBe('yielding');
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(true);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(stores.ui.protocolBannerMessage).toBe('Preparing to hand over write access...');
    expect(transport.ops).toEqual([]);
    expect(backend.calls).not.toContain('waitForPendingWrites:10000');

    await advance(400);
    await handover;

    expect(service.phase).toBe('handed-over');
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(transport.ops).toEqual([`grantWriteAccess:${EXT_OWNER}`]);
    expect(backend.calls).toEqual([
      'waitForPendingWrites:10000',
      'fetchChangeVersions',
      'fetchMaxTagModifiedAt',
    ]);
    expect(stores.calls.ui).toContainEqual(['setWorkspaceInert', true]);
    expect(stores.calls.ui).toContainEqual([
      'setProtocolBanner',
      true,
      'Preparing to hand over write access...',
    ]);
    expect(toasts).toEqual([]);
  });

  it('should deny handover and restore live state when the drain fails', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    backend.setDrainError(new Error('drain failed'));

    const handover = service.handleSnapshot(createIntentSnapshot(EXT_OWNER));
    await advance(800);
    await handover;

    expect(service.phase).toBe('live');
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
    expect(transport.ops).toEqual(['denyGrant:drain-failed']);
    expect(backend.calls).toEqual(['waitForPendingWrites:10000']);
    expect(toasts).toEqual([
      {
        toast: {
          message: 'Could not save pending changes before handing over write access.',
          type: 'error',
          timeout: 5000,
        },
        id: 'protocol-drain-failed',
      },
    ]);
  });

  it('should keep the live grant and writable state when focus is lost', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores, focus } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    transport.ops.length = 0;
    stores.calls.ui.length = 0;
    focus.value = false;

    await service.handleWindowBlur();
    await advance(1000);

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual([]);
    expect(backend.calls).toEqual([]);
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('should request handover from a fresh app owner and complete the app-to-app handover', async () => {
    const backend = createFakeBackend();
    const transport = createFakeTransport(createOwnedSnapshot(OTHER_OWNER));
    const { service, stores } = setup({
      snapshot: createOwnedSnapshot(OTHER_OWNER),
      focused: true,
      backend,
      transport,
    });

    await service.start();

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent']);
    expect(transport.snapshot.intentBy).toBe(OWNER);
    expect(stores.ui.writable).toBe(false);

    transport.ops.length = 0;
    await service.handleSnapshot(
      createOwnedSnapshot(OTHER_OWNER, { intent: 'request-write', intentBy: OWNER }),
    );
    expect(transport.ops).toEqual([]);

    backend.calls.length = 0;
    transport.setSnapshot(createOwnedSnapshot(OWNER));
    await service.handleSnapshot(createOwnedSnapshot(OWNER));

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(backend.calls).toContain('fetchChangeVersions');
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);

    await advance(GRANT_INTENT_TIMEOUT_MS);
    expect(transport.ops).toEqual(['reclaimGrant']);
  });

  it('should block a denied app intent until the next focus event', async () => {
    const transport = createFakeTransport(createOwnedSnapshot(OTHER_OWNER));
    const { service } = setup({
      snapshot: createOwnedSnapshot(OTHER_OWNER),
      focused: true,
      transport,
    });

    await service.start();
    expect(transport.ops).toEqual(['requestGrantIntent']);

    const denied = createOwnedSnapshot(OTHER_OWNER, {
      intent: null,
      intentBy: null,
      deniedReason: 'drain-failed',
    });
    transport.setSnapshot(denied);
    await service.handleSnapshot(denied);

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent']);

    await service.handleWindowFocus();

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent', 'requestGrantIntent']);
  });

  it('should clear a pending app intent when the waiting app loses focus', async () => {
    const transport = createFakeTransport(createOwnedSnapshot(OTHER_OWNER));
    const { service, focus } = setup({
      snapshot: createOwnedSnapshot(OTHER_OWNER),
      focused: true,
      transport,
    });

    await service.start();
    expect(transport.ops).toEqual(['requestGrantIntent']);
    expect(transport.snapshot.intentBy).toBe(OWNER);

    focus.value = false;
    await service.handleWindowBlur();

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent', 'clearGrantIntent']);
    expect(transport.snapshot.intentBy).toBeNull();

    await advance(GRANT_INTENT_TIMEOUT_MS);
    expect(transport.ops).toEqual(['requestGrantIntent', 'clearGrantIntent']);
  });

  it('should clear a timed-out app intent without claiming the grant', async () => {
    const transport = createFakeTransport(createOwnedSnapshot(OTHER_OWNER));
    const { service } = setup({
      snapshot: createOwnedSnapshot(OTHER_OWNER),
      focused: true,
      transport,
    });

    await service.start();
    await advance(GRANT_INTENT_TIMEOUT_MS - 1);
    expect(transport.ops).toEqual(['requestGrantIntent']);

    await advance(1);
    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent', 'clearGrantIntent']);
    expect(transport.snapshot.intentBy).toBeNull();

    await advance(GRANT_INTENT_TIMEOUT_MS);
    expect(transport.ops).toEqual(['requestGrantIntent', 'clearGrantIntent']);
  });

  it('should reconcile every changed domain group and reclaim on focus gain', async () => {
    const backend = createFakeBackend();
    const extraPropertySnapshot = [{ id: 'ep-1' }];
    const paletteSnapshot = [{ id: 'palette-1' }];
    const searchSnapshot = [{ id: 'search-1' }];
    backend.setExtraProperties(extraPropertySnapshot);
    backend.setTagPalettes(paletteSnapshot);
    backend.setSearches(searchSnapshot);
    const { service, transport, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.tag.length = 0;
    stores.calls.ui.length = 0;
    transport.ops.length = 0;
    backend.setVersion('files', 1);
    backend.setVersion('extra_properties', 1);
    backend.setVersion('tag_palettes', 1);
    backend.setVersion('saved_searches', 1);
    backend.setVersion('locations', 1);
    focus.value = true;

    await service.handleWindowFocus();

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
    expect(stores.calls.fileRefetch).toHaveLength(1);
    expect(stores.calls.extraProperty).toEqual([[extraPropertySnapshot]]);
    expect(stores.calls.palette).toEqual([[paletteSnapshot]]);
    expect(stores.calls.search).toEqual([[searchSnapshot]]);
    expect(stores.calls.tag).toContainEqual(['refreshLocationTags', undefined, { persist: false }]);
    expect(backend.calls).toContain('fetchExtraProperties');
    expect(backend.calls).toContain('fetchTagPalettes');
    expect(backend.calls).toContain('fetchSearches');
    expect(backend.calls).not.toContain('fetchLocations');
    expect(backend.calls).toContain('fetchTagsModifiedSince');
    expect(backend.tagDeltaSinceCalls).toEqual([100]);
    expect(stores.tagBaseline).toBe(100);
  });

  it('should leave domain stores untouched when versions match and the tag delta is empty', async () => {
    const backend = createFakeBackend();
    const { service, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.tag.length = 0;
    stores.calls.ui.length = 0;
    focus.value = true;

    await service.handleWindowFocus();

    expect(stores.calls.fileRefetch).toEqual([]);
    expect(stores.calls.extraProperty).toEqual([]);
    expect(stores.calls.palette).toEqual([]);
    expect(stores.calls.search).toEqual([]);
    expect(stores.calls.tag).not.toContainEqual([
      'refreshLocationTags',
      undefined,
      { persist: false },
    ]);
    expect(stores.calls.tag).not.toContainEqual(expect.arrayContaining(['updateTagGraph']));
    expect(stores.calls.tag).not.toContainEqual(expect.arrayContaining(['applyTagDelta']));
    expect(stores.calls.tag).toContainEqual(['setTagSyncedAt', 100]);
    expect(backend.calls).toEqual([
      'fetchChangeVersions',
      'fetchMaxTagModifiedAt',
      'fetchTagsModifiedSince',
    ]);
    expect(backend.tagDeltaSinceCalls).toEqual([100]);
  });

  it('should capture the tag upper timestamp before reading the delta', async () => {
    const backend = createFakeBackend();
    const firstDelta = [{ id: 'tag-delta-1' }];
    const secondDelta = [{ id: 'tag-delta-2' }];
    backend.setMaxTagModifiedAt(100);
    backend.setTagDelta(firstDelta, () => {
      backend.setMaxTagModifiedAt(160);
    });
    const { service, transport, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    backend.tagDeltaSinceCalls.length = 0;
    stores.calls.tag.length = 0;
    transport.ops.length = 0;
    backend.setMaxTagModifiedAt(120);
    // Leave the grant free after reconcile so the next focus pass stays queued for another pass.
    transport.transport.reclaimGrant = async () => {
      transport.ops.push('reclaimGrant');
    };
    focus.value = true;

    await service.handleWindowFocus();

    expect(backend.tagDeltaSinceCalls).toEqual([100]);
    expect(stores.calls.tag).toContainEqual(['applyTagDelta', firstDelta]);
    expect(stores.calls.tag).toContainEqual(['setTagSyncedAt', 120]);
    expect(stores.tagBaseline).toBe(120);
    expect(backend.getMaxTagModifiedAt()).toBe(160);
    expect(service.phase).toBe('idle');

    backend.setTagDelta(secondDelta);
    backend.calls.length = 0;
    stores.calls.tag.length = 0;

    await service.handleWindowFocus();

    expect(backend.tagDeltaSinceCalls).toEqual([100, 120]);
    expect(stores.calls.tag).toContainEqual(['applyTagDelta', secondDelta]);
    expect(stores.calls.tag).toContainEqual(['setTagSyncedAt', 160]);
  });

  it('should keep waiting for a fresh app owner without repeating the intent request', async () => {
    const transport = createFakeTransport(createOwnedSnapshot(OTHER_OWNER));
    const { service, backend } = setup({
      snapshot: createOwnedSnapshot(OTHER_OWNER),
      focused: true,
      transport,
    });
    await service.start();
    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual(['requestGrantIntent']);
    backend.calls.length = 0;
    transport.ops.length = 0;

    await service.handleWindowFocus();

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual([]);
    expect(backend.calls).toEqual([]);

    const live = setup({ snapshot: createOwnedSnapshot(OWNER), focused: true });
    await live.service.start();
    live.backend.calls.length = 0;
    live.transport.ops.length = 0;

    await live.service.handleWindowFocus();

    expect(live.service.phase).toBe('live');
    expect(live.transport.ops).toEqual([]);
    expect(live.backend.calls).toEqual([]);
  });

  it('should mark refused tag domains as suspects, show a coalesced toast, and clear them after reconcile', async () => {
    const backend = createFakeBackend();
    const tagsSnapshot = [{ id: 'tag-1', name: 'Refreshed' }];
    backend.setTags(tagsSnapshot);
    const { service, transport, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    transport.transport.reclaimGrant = async () => {
      transport.ops.push('reclaimGrant');
    };
    backend.calls.length = 0;
    stores.calls.tag.length = 0;
    const refusal: WriteRefusal = {
      operation: 'upsertTag',
      entity: 'tags',
      ids: ['tag-1'],
      count: 1,
      reason: 'grant-other',
    };

    await service.handleWriteRefused(refusal);
    await service.handleWriteRefused(refusal);

    expect(service.phase).toBe('idle');
    expect(transport.ops).toEqual([]);
    expect(backend.calls).toEqual([]);
    expect(toasts).toHaveLength(2);
    for (const toast of toasts) {
      expect(toast.id).toBe('protocol-write-refused');
      expect(toast.toast).toEqual({
        message: 'Some changes were refused because another session holds write access.',
        type: 'warning',
        timeout: 5000,
      });
    }

    focus.value = true;
    await service.handleWindowFocus();

    expect(backend.calls).toContain('fetchTags');
    expect(backend.calls).not.toContain('fetchTagsModifiedSince');
    expect(stores.calls.tag).toContainEqual(['updateTagGraph', tagsSnapshot]);
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(service.phase).toBe('idle');

    backend.calls.length = 0;
    stores.calls.tag.length = 0;

    await service.handleWindowFocus();

    expect(backend.calls).not.toContain('fetchTags');
    expect(backend.calls).toContain('fetchTagsModifiedSince');
    expect(stores.calls.tag).not.toContainEqual(expect.arrayContaining(['updateTagGraph']));
  });

  it('should refetch suspect file domains on the next reconcile even when versions did not move', async () => {
    const backend = createFakeBackend();
    const { service, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    stores.calls.fileRefetch.length = 0;

    await service.handleWriteRefused({
      operation: 'addTagsToFiles',
      entity: 'file_tags',
      ids: ['tag-1'],
      count: 1,
      reason: 'grant-other',
    });
    focus.value = true;
    await service.handleWindowFocus();

    expect(stores.calls.fileRefetch).toEqual([[{ preserveSlideModeIfActiveFileRemains: true }]]);
  });

  it('should show the failure banner and reload when reconcile throws', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores, focus } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    transport.ops.length = 0;
    backend.fetchChangeVersions = async () => {
      throw new Error('versions unavailable');
    };
    focus.value = true;

    await service.handleWindowFocus();

    expect(service.phase).toBe('reconciling');
    expect(transport.ops).toEqual(['reloadWindow']);
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(true);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(stores.ui.protocolBannerMessage).toBe('Could not apply external changes. Reloading...');
    expect(toasts).toEqual([
      {
        toast: {
          message: 'Could not apply external changes. Reloading the window...',
          type: 'error',
          timeout: 5000,
        },
        id: 'protocol-reconcile-failed',
      },
    ]);
  });

  it('should serialize queued events and not restart handover for repeated snapshots', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores, focus } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.ui.length = 0;
    const intent = createIntentSnapshot(EXT_OWNER);

    const first = service.handleSnapshot(intent);
    const repeated = service.handleSnapshot(intent);
    const focusEvent = service.handleWindowFocus();
    const blurEvent = service.handleWindowBlur();
    await advance(400);

    expect(service.phase).toBe('yielding');
    expect(transport.ops).toEqual([]);

    await advance(400);
    await Promise.all([first, repeated, focusEvent, blurEvent]);

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual([`grantWriteAccess:${EXT_OWNER}`]);
    expect(backend.calls.filter((call) => call === 'waitForPendingWrites:10000')).toHaveLength(1);
    expect(stores.ui.writable).toBe(false);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(true);
    expect(focus.value).toBe(true);
  });

  it('should react to snapshots pushed by the transport and dispose without releasing', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores } = setup({
      snapshot: createOwnedSnapshot(OWNER),
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.ui.length = 0;

    transport.emit(createIntentSnapshot(EXT_OWNER));
    await advance(800);

    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual([`grantWriteAccess:${EXT_OWNER}`]);

    transport.ops.length = 0;
    service.dispose();
    expect(transport.hasListener()).toBe(false);
    expect(transport.ops).toEqual([]);
    expect(service.phase).toBe('handed-over');

    transport.emit(createIntentSnapshot(EXT_OWNER));
    await advance(800);
    expect(transport.ops).toEqual([]);
  });

  it('should reclaim a stale foreign owner after its grant expires', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores, focus } = setup({
      snapshot: createOwnedSnapshot(EXT_OWNER, { ttlMs: 1000 }),
      focused: true,
      backend,
    });
    await service.start();
    expect(service.phase).toBe('handed-over');
    transport.ops.length = 0;

    await advance(1049);
    expect(service.phase).toBe('handed-over');
    expect(transport.ops).toEqual([]);

    await advance(2);

    expect(focus.value).toBe(true);
    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(stores.ui.writable).toBe(true);
    expect(stores.ui.workspaceInert).toBe(false);
    expect(stores.ui.protocolBannerVisible).toBe(false);
  });

  it('should reconcile against the pre-load initial baseline when reclaiming on startup', async () => {
    const backend = createFakeBackend();
    backend.setVersion('files', 1);
    backend.setMaxTagModifiedAt(150);
    const initialBaseline = createBaseline(100);
    const { service, transport, stores } = setup({
      snapshot: createSnapshot(),
      focused: true,
      backend,
      initialBaseline,
    });
    await service.start();

    expect(service.phase).toBe('live');
    expect(transport.ops).toEqual(['reclaimGrant']);
    expect(stores.calls.fileRefetch).toHaveLength(1);
    expect(backend.fetchChangeVersionsCalls).toHaveLength(1);
    expect(backend.tagDeltaSinceCalls).toEqual([100]);
    expect(stores.calls.tag).toContainEqual(['setTagSyncedAt', 150]);
    expect(backend.calls.filter((call) => call === 'fetchMaxTagModifiedAt')).toHaveLength(1);
  });

  it('should refresh stores on the background poll while handed-over without claiming or writing', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores } = setup({
      snapshot: createOwnedSnapshot(EXT_OWNER),
      focused: true,
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.fileRefetch.length = 0;
    backend.setVersion('files', 1);

    await advance(1999);
    expect(stores.calls.fileRefetch).toEqual([]);
    expect(transport.ops).toEqual([]);

    await advance(1);

    expect(stores.calls.fileRefetch).toHaveLength(1);
    expect(backend.calls).toContain('fetchChangeVersions');
    expect(transport.ops).toEqual([]);
    expect(service.phase).toBe('handed-over');
    expect(stores.ui.writable).toBe(false);
  });

  it('should refresh stores on the background poll while idle without claiming or writing', async () => {
    const backend = createFakeBackend();
    const { service, transport, stores } = setup({
      snapshot: createSnapshot(),
      focused: false,
      backend,
    });
    await service.start();
    backend.calls.length = 0;
    stores.calls.fileRefetch.length = 0;
    backend.setVersion('files', 1);

    await advance(1999);
    expect(stores.calls.fileRefetch).toEqual([]);

    await advance(1);

    expect(stores.calls.fileRefetch).toHaveLength(1);
    expect(transport.ops).toEqual([]);
    expect(service.phase).toBe('idle');
    expect(stores.ui.writable).toBe(false);
  });
});
