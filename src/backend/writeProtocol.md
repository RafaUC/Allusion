# External Write Grant Protocol

Allusion coordinates writers with a single-row SQLite lease (`write_grant`). Reads are unrestricted. When protocol options are configured on `Backend`, every mutating backend method checks that its session owns a fresh grant before executing SQL. This document describes the implementation in this repository; external writer clients are separate.

Protocol version: **1**.

## Scope

Implemented here:

- Grant storage, triggers, and compare-and-set grant operations.
- Backend write gate and refusal reporting.
- App focus-based startup acquire, persistent grant while unfocused, and explicit intent handover.
- TTL expiry takeover.
- Change detection by domain versions and a monotonic tag timestamp.
- Renderer reconciliation of changes and the read-only lock indicator.

Not implemented here:

- No queued write transport, per-row revision log, or protocol support in preview windows.
- No per-table or per-tag allowlist in the backend write gate. The gate checks the grant only; the only reserved group named by the protocol is the location tag tree described below.

### Reserved location tag tree

Location tags mirror the locations hierarchy: `locations_root` and its descendants are generated and maintained by `TagStore.refreshLocationTags`; files inherit location tags virtually from their directory path. The location tag tree (`locations_root` subtree and tag ids referenced by `location_tags`) is reserved for app-managed location data. No backend write check currently blocks writes to it; this is a contract rule for external writers, not runtime enforcement in this repository.

## Storage

`write_grant` is a singleton row (`id = 1`):

- `version`: protocol version (seeded to `1`).
- `owner`: `app:<instanceId>` or `ext:<runId>`, or `NULL` when free.
- `owner_kind`: `'app'` or `'external'` metadata. Ownership checks compare `owner` only.
- `intent`, `intent_by`: pending request (`intent = 'request-write'`).
- `heartbeat_at`, `granted_at`, `ttl_ms`: lease freshness. Migration `004_write_grant` seeds `ttl_ms = 10000` (10 s).
- `denied_reason`: last denial reason.

A grant is fresh while `owner` is set, `heartbeat_at` is set, and `heartbeat_at + ttl_ms > now`. A free, unset, or expired grant is stale.

`change_versions` tracks 13 domains, each seeded at `0` and incremented by triggers on insert, update, and delete:

`files`, `file_tags`, `ep_values`, `extra_properties`, `tag_palettes`, `tag_palette_items`, `locations`, `location_nodes`, `sub_locations`, `location_tags`, `saved_searches`, `search_groups`, `search_criteria`.

`tags` is tracked separately through `tags.modified_at`.

## Change Detection

### Tags

`tags.modified_at` is maintained by triggers:

- The timestamp is `MAX(current millisecond, global maximum modified_at + 1)`.
- Updating `tags` bumps `modified_at` when the update did not change `modified_at` itself, avoiding trigger recursion.
- Triggers on `sub_tags`, `tag_implications`, and `tag_aliases` bump the owning tag.
- Before deleting a tag, surviving parent and implying tags are bumped.
- After deleting a tag, `file_tags` and `location_tags` domain counters are bumped to compensate for cascaded rows.

`fetchTagsModifiedSince(baseline)` returns tags with `modified_at > baseline`; `fetchMaxTagModifiedAt()` returns the current maximum. The renderer captures the upper timestamp before reading a delta so changes committed during the read remain newer than the saved baseline.

### Domains and aggregates

`fetchChangeVersions()` returns all domain counters. A domain changed when its value differs from the saved baseline.

Per-connection temp file/tag/extra-property aggregates are rebuilt when local queries marked them dirty or when `PRAGMA data_version` differs from the version recorded when the aggregates were built.

## Write Gate

`Backend.#requireWriteAccess(operation, entity, ids, count)` runs before SQL and before change notifications in every guarded mutation:

- The grant row is read on each mutation; it is not cached.
- Without protocol options (`Backend.init` called without `protocol`), writes are allowed. This is also the legacy behavior when the `write_grant` table is missing.
- With the protocol schema present, a write requires a matching owner and a fresh grant. No table or tag id is checked by the gate.
- Refusals never throw, never call change listeners, and report `{ operation, entity, ids, count, reason }` to the refusal callback. Callback exceptions are logged.

Refusal reasons:

| Reason | Meaning |
| --- | --- |
| `grant-other` | Another owner holds a fresh grant. |
| `grant-stale` | The recorded owner has expired or the grant is free/stale. |
| `grant-missing` | Protocol schema exists but the singleton row is missing. |
| `protocol-unavailable` | The grant could not be checked. |

## Grant Lifecycle

Claim, intent request, handoff grant, heartbeat, and release run as compare-and-set operations in `BEGIN IMMEDIATE` transactions. Intent clear/deny are conditional updates matched by `intent_by`.

- **Claim:** succeeds for a free grant, the same owner, or a stale grant unless takeover is disabled.
- **Intent request:** only a fresh non-external owner's grant can receive it; a different pending intent blocks a new one.
- **Grant:** succeeds only when owner, `intent = 'request-write'`, and `intent_by` all match.
- **Deny:** clears the matching intent and records `denied_reason`.
- **Heartbeat:** succeeds only for the matching owner of a fresh grant.
- **Release:** clears the grant for its owner or for a stale grant.

App behavior:

- On startup, a focused compatible window claims before stores load; an unfocused window does not claim and releases a startup-owned grant.
- Focus loss does not release the grant or make the app read-only, so unfocused background work can continue. Focus regain reconciles and reclaims a free/stale grant.
- External intent or another app's intent while live starts handover: wait 800 ms for writes to settle, wait up to 10 s for `waitForPendingWrites`, capture a new baseline, and grant access. If draining fails, call `denyGrant('drain-failed')`, show an error toast, and remain live.
- A focused app seeing a fresh app-owned grant requests intent from that owner and waits up to 15 s for handover, denial, or owner change. On denial/timeout it remains read-only and does not claim until a later focus event retries. Losing focus while waiting clears the pending intent.
- A focused reader schedules an expiry recheck for a fresh foreign owner (`ttl_ms` plus 50 ms margin) and reclaims when the owner is no longer fresh.
- Unload disposes the renderer service and stops backend timers; `closeProtocol()` clears a matching pending intent and releases the session's own grant.

The main window runs with `backgroundThrottling: false` so the snapshot watcher and intent handling stay responsive while unfocused or minimized.

## Renderer Reconciliation

A baseline of domain versions and max tag timestamp is captured before stores load. On reconcile:

1. Read current domain versions and compare them with the saved baseline, adding domains from refused writes as suspects.
2. Reconcile tags: full snapshot when `tags` is suspect, otherwise fetch the delta since the TagStore baseline. Save `max(current baseline, fetchMaxTagModifiedAt())`, captured before reading.
3. Apply changed stores:
   - `extra_properties` → `updateExtraPropertiesMap`.
   - locations group → `TagStore.refreshLocationTags(undefined, { persist: false })` only; no `LocationStore` rebuild, rescan, or watcher pause.
   - files group → `FileStore.refetch()`.
   - palettes group → `updatePalettesMap`.
   - searches group → `updateSearchList`.
4. Save the new version baseline, clear suspects, reclaim the grant if applicable, and update the phase from the resulting snapshot.

Tag reconcile details:

- Existing tag instances keep their identity on full snapshots and deltas.
- Deltas with at least 1000 tags or at least 25% of the graph fall back to a full snapshot.
- Deleted subtree candidates are fetched with `fetchTags(ids)` and removed only when confirmed absent; removed tags are deselected and disposed.
- Unknown referenced tag ids are warned and skipped.
- Store reconcile operations suppress TagStore/FileStore autosave echoes.

While `handed-over` or `idle`, a 2 s timer reconciles changed stores without claiming or writing. Refused writes mark affected domains as suspects and show one coalesced warning toast; the next reconcile refetches them even when versions did not change. A reconcile failure shows an error toast, sets the reload message, and calls `transport.reloadWindow()`.

Renderer phases:

| Phase | Writable | Workspace inert | Lock indicator |
| --- | --- | --- | --- |
| `live` | yes | no | hidden |
| `yielding` | no | handover only | shown |
| `reconciling` | no | yes | shown |
| `handed-over` | no | no | shown |
| `idle` | no | no | shown |
| `incompatible` | no | no | shown |

The toast-container lock icon displays the current protocol message as its tooltip.

## Backend and Renderer Contract

`WriteGrantRepository` lives in `src/backend/writeProtocol.ts` and uses the backend's existing SQLite connection. The main process owns no grant row.

`Backend` exposes these methods directly or across the Comlink worker backend:

- `getProtocolOwner()`, `getProtocolSnapshot()`
- `claimProtocolGrant()`, `requestProtocolIntent()`, `clearProtocolIntent()`
- `grantProtocolWrite(toOwner)`, `denyProtocolGrant(reason)`, `releaseProtocolGrant()`, `reclaimProtocolGrant()`
- `subscribeProtocolSnapshot(listener)` / `unsubscribeProtocolSnapshot(id)`
- `closeProtocol()`, `waitForPendingWrites(timeoutMs)`

There are no `PROTOCOL_*` Electron IPC channels. Snapshots and commands travel through the backend bridge; main only provides app-level focus notifications (`APP_FOCUS_CHANGED`, `IS_APP_FOCUSED`).

The snapshot contains `appOwner`, `owner`, `ownerKind`, `intent`, `intentBy`, `heartbeatAt`, `grantedAt`, `ttlMs`, `deniedReason`, and `protocolVersion`.

The backend watches `PRAGMA data_version` every 250 ms while snapshot listeners exist and heartbeats every 5 s while it owns a fresh grant. `waitForPendingWrites` tracks in-flight mutating backend promises and rejects on tracked errors or timeout.

## Versioning and Rollout

- Migration `004_write_grant` creates `write_grant`, `change_versions`, `tags.modified_at`, indexes, and triggers. It runs after `003_tag_palettes`.
- App backend gate: missing `write_grant` allows legacy writes; present schema checks only row/owner/freshness and does not validate `version`.
- App renderer: `protocolVersion > 1` enters `incompatible` read-only mode and skips startup claims. It does not otherwise validate the version number.
- Before downgrading to an older app build without this gate, stop external tools and back up the database: an older build would write without checking the grant.
