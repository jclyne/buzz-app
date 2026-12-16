/**
 * The one-time move from NIP-RS to the relay's read state, per
 * `docs/buzz-v1-activity.md` "Moving over from NIP-RS" in block/buzz: mutes
 * first (one `set_state` each), then one `carry_unread` for every channel and
 * listed thread `unread.planCarryover()` decides is unread. Every other intent
 * waits in the store until both have a known outcome for every scope.
 *
 * All NIP-RS unread rules live in `unread.ts` (`planCarryover`); this module
 * owns only the `/buzz/v1` transition protocol and post-migration mute sync.
 */

import {
  isValidActivityChannelId,
  type ActivityTarget,
  type IntentOutcome,
  type ReadIntent,
} from "./activity-api";
import type { ActivityState, ActivityStore } from "./activity-store";
import type { ReadSyncSnapshot } from "./read-state";
import type {
  CarryoverChannel,
  CarryoverPlanResult,
  UnreadCapability,
} from "./unread";

/** Each request is retried this many times before the move waits for the
 * next trigger to try again. */
const ATTEMPTS = 3;

export type CarryoverSource = Readonly<{
  /** The NIP-RS capability itself, never the relay overlay. */
  base: Pick<UnreadCapability, "sync" | "subscribeSync" | "ensure">;
  /** Channels the viewer is a member of and the sidebar lists. */
  channels(): readonly CarryoverChannel[];
  /** A complete roster read and all channel metadata have committed. */
  confirmed(): boolean;
  /** Channels muted in synced sidebar preferences; undefined until known. */
  muted(): ReadonlySet<string> | undefined;
  /** The viewer's pubkey (used by `activity-binding.ts` live observer). */
  viewer: string;
  /** Single engine-owned carryover planner in `unread.ts`. */
  planCarryover(
    input: Readonly<{
      channels: readonly CarryoverChannel[];
      rows: ActivityState["rows"];
      muted: ReadonlySet<string>;
    }>,
  ): Promise<CarryoverPlanResult>;
  /** Signal fired when repair or a thread lookup batch finishes or fails, so
   * carryover waits passively on the engine instead of a polling timer. */
  subscribeEvidence(listener: () => void): () => void;
}>;

/** NIP-RS has fetched and decrypted its state, or confirmed it has none: a
 * fetch has enumerated it (`completeness`). A failed or timed-out fetch is
 * not "none", and neither is `pending` from a local mark made before any
 * fetch landed: keep holding until a fetch succeeds. */
export function nipRsSettled(sync: ReadSyncSnapshot) {
  return sync.capability === "unsupported" || sync.completeness !== "unknown";
}

/** The relay's row for this conversation, if it lists one. */
const conversationRow = (rows: ActivityState["rows"], id: string) =>
  ["channel", "dm", "solo"]
    .map((name) => rows.get(`${name}:${id}`))
    .find((row) => row !== undefined);

const carryUnread = (target: ActivityTarget): ReadIntent => ({
  type: "carry_unread",
  target,
});

type SetState = Extract<ReadIntent, { type: "set_state" }>;

/** `set_state` muted for every channel in sidebar `muted` preferences unless a
 * cached relay row already shows it muted, so channels past the 5,000-row cap
 * or still loading are moved too. Never sends `default`: a mute the relay
 * holds that preferences lack was set elsewhere and the move must not undo it. */
export function muteIntents(
  muted: ReadonlySet<string>,
  store: ActivityStore,
): SetState[] {
  const rows = store.snapshot().rows;
  const intents: SetState[] = [];
  for (const channelId of muted) {
    if (!isValidActivityChannelId(channelId)) continue;
    const row = conversationRow(rows, channelId);
    if (row?.muted) continue;
    intents.push({
      type: "set_state",
      target: { channelId },
      state: "muted",
    });
  }
  return intents;
}

/** Sends `intents`, re-sending only those whose outcome is unknown on a 200
 * response, and stopping immediately on any failed HTTP request or `Retry-After`
 * wait so the caller honours backoff and rate limits without replaying
 * already-applied batches. */
async function settle<T extends ReadIntent>(
  store: ActivityStore,
  intents: readonly T[],
): Promise<{
  done: boolean;
  remaining: readonly T[];
  applied: readonly T[];
  retryAfterMs: number;
}> {
  let left = intents;
  const applied: T[] = [];
  for (let attempt = 0; attempt < ATTEMPTS && left.length; attempt++) {
    const { outcomes, retryAfterMs, failed } = await store.carry(left);
    const next: T[] = [];
    left.forEach((intent, index) => {
      const outcome = outcomes[index];
      if (outcome === "applied") applied.push(intent);
      else if (!outcome || outcome === "unknown") next.push(intent);
    });
    left = next;
    if (failed || retryAfterMs > 0)
      return { done: false, remaining: left, applied, retryAfterMs };
  }
  return { done: !left.length, remaining: left, applied, retryAfterMs: 0 };
}

/** The sidebar mutes, once the move can run: a read of the relay list has
 * succeeded this session, NIP-RS has settled and the mutes are known. */
function readyMutes(
  source: CarryoverSource,
  store: ActivityStore,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
) {
  if (store.relayStatus !== "ready" || !store.isRefreshed) return;
  if (!nipRsSettled(source.base.sync())) return;
  store.setNipRsSettled(true);
  return readConfirmedMuted();
}

const CARRY_BACKOFF_MS = 2_000;
const CARRY_BACKOFF_MAX_MS = 5 * 60_000;

type MoveOutcome = { kind: "done" } | { kind: "retry"; retryAfterMs: number };

/*
 * Mute state records across the two phases (distinct lifecycles, no overlap):
 * - `store.pendingMutes` (persisted in ActivityFlagStorage): crash/restart
 *   safety net for mute changes not yet confirmed on the relay (survives quit
 *   during backoff, stale reads, or in-flight writes).
 * - `PendingMove.sentMutes` (ephemeral, one-time initial migration only):
 *   channels dispatched as `"muted"` before `settleMutes()`, so an unmute
 *   during backoff reverses them and already-applied unlisted channels are not
 *   replayed.
 * - `MuteFollower.unsettled` (ephemeral, post-migration only): maps channels
 *   with an `"unknown"` write outcome to the pre-sync `sinceReadStarted` so a
 *   stale cached row or pre-write read cannot prematurely settle them.
 * - `MuteFollower.written` (ephemeral, post-migration only): last `"applied"`
 *   state written in this session, preventing both premature settlement on an
 *   immediate reversal and duplicate writes after an empty `since` read.
 */
type PendingMove = {
  mutes: readonly SetState[] | undefined;
  /** Whether the initial confirmed sidebar mute baseline has been seeded into
   * `sentMutes` (captured on the first confirmed sidebar snapshot even before
   * activity/NIP-RS reads settle). */
  baselineSeeded: boolean;
  /** Channels already dispatched as `"muted"` (or present in the initial
   * confirmed sidebar mute baseline) during this move, so an unmute during
   * initial startup or backoff reverses them and persists across restart
   * without ever touching remote-only mutes. */
  sentMutes: Set<string>;
  carries: readonly ReadIntent[] | undefined;
  /** Scopes (`channelId/rootId`) carried as unread by this move, passed to
   * `store.settleCarryover()` so held `mark_through` intents queued before the
   * carry was computed never undo a carried unread. */
  carriedScopes: Set<string>;
  /** Held intent IDs already queued when `carries` was computed (restored or
   * same-session), so `settleCarryover` drops pre-carry `mark_through`s on
   * carried scopes while keeping reads made afterwards. */
  preCarryHeldIds: ReadonlySet<string> | undefined;
};

/** Reconciles in-progress carryover mute intents against current preferences
 * and persists any reversal (`"default"`) immediately so quitting mid-backoff
 * still reverses the mute after restart. */
function reconcilePendingMutes(
  muted: ReadonlySet<string>,
  store: ActivityStore,
  pending: PendingMove,
  includeNew = false,
): SetState[] | undefined {
  if (
    !includeNew &&
    !pending.mutes &&
    pending.sentMutes.size === 0 &&
    store.pendingMutes.size === 0
  )
    return undefined;
  const rows = store.snapshot().rows;
  const byChannel = new Map<string, SetState>();
  for (const intent of pending.mutes ?? []) {
    const id = intent.target.channelId;
    if (muted.has(id)) {
      byChannel.set(
        id,
        intent.state === "muted"
          ? intent
          : { type: "set_state", target: { channelId: id }, state: "muted" },
      );
      store.clearPendingMute(id);
    } else if (pending.sentMutes.has(id) || store.pendingMutes.has(id)) {
      byChannel.set(
        id,
        intent.state === "default"
          ? intent
          : { type: "set_state", target: { channelId: id }, state: "default" },
      );
      store.setPendingMute(id, "default");
    }
  }
  for (const id of pending.sentMutes) {
    if (muted.has(id) || byChannel.has(id)) continue;
    byChannel.set(id, {
      type: "set_state",
      target: { channelId: id },
      state: "default",
    });
    store.setPendingMute(id, "default");
  }
  for (const [id] of store.pendingMutes) {
    if (byChannel.has(id)) continue;
    const wantedState: SetState["state"] = muted.has(id) ? "muted" : "default";
    const row = conversationRow(rows, id);
    if (
      store.isRefreshed &&
      store.relayStatus === "ready" &&
      row &&
      row.muted === (wantedState === "muted")
    ) {
      store.clearPendingMute(id);
      continue;
    }
    byChannel.set(id, {
      type: "set_state",
      target: { channelId: id },
      state: wantedState,
    });
    store.setPendingMute(id, wantedState);
  }
  // Include any newly muted channel added while retrying or finishing the
  // initial mute move, skipping channels already dispatched in an earlier batch.
  if (pending.mutes || includeNew) {
    for (const intent of muteIntents(muted, store)) {
      const id = intent.target.channelId;
      if (!byChannel.has(id) && !pending.sentMutes.has(id))
        byChannel.set(id, intent);
    }
  }
  const reconciled = [...byChannel.values()];
  if (pending.mutes !== undefined) pending.mutes = reconciled;
  return reconciled;
}

async function move(
  source: CarryoverSource,
  store: ActivityStore,
  pending: PendingMove,
  isClosed: () => boolean,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
  onMutesApplied?: (applied: readonly SetState[]) => void,
): Promise<MoveOutcome> {
  await source.base.ensure().catch(() => {});
  if (isClosed()) return { kind: "done" };
  const initialMuted = readyMutes(source, store, readConfirmedMuted);
  if (!initialMuted) return { kind: "done" };
  if (!store.isMutesMoved && !pending.baselineSeeded) {
    pending.baselineSeeded = true;
    for (const id of initialMuted)
      if (isValidActivityChannelId(id)) pending.sentMutes.add(id);
  }
  while (!store.isMutesMoved && !isClosed()) {
    const muted = readConfirmedMuted();
    if (!muted) return { kind: "done" };
    const batch =
      pending.mutes !== undefined
        ? (reconcilePendingMutes(muted, store, pending) ?? [])
        : (() => {
            const initial = new Map<string, SetState>();
            for (const intent of muteIntents(muted, store))
              initial.set(intent.target.channelId, intent);
            for (const intent of reconcilePendingMutes(muted, store, pending) ??
              [])
              initial.set(intent.target.channelId, intent);
            return [...initial.values()];
          })();
    for (const intent of batch) {
      if (intent.state === "muted")
        pending.sentMutes.add(intent.target.channelId);
    }
    const res = await settle(store, batch);
    if (res.applied.length) {
      for (const intent of res.applied)
        store.clearPendingMute(intent.target.channelId, intent.state);
      onMutesApplied?.(res.applied);
    }
    // Clear persisted pendingMutes for every settled intent, and retire
    // settled reversals from `sentMutes` so they are never re-emitted.
    const remainingIds = new Set(res.remaining.map((i) => i.target.channelId));
    for (const intent of batch) {
      if (!remainingIds.has(intent.target.channelId)) {
        store.clearPendingMute(intent.target.channelId, intent.state);
        if (intent.state === "default")
          pending.sentMutes.delete(intent.target.channelId);
      }
    }
    if (!res.done) {
      pending.mutes = res.remaining;
      const latestMuted = readConfirmedMuted();
      if (latestMuted) reconcilePendingMutes(latestMuted, store, pending);
      return { kind: "retry", retryAfterMs: res.retryAfterMs };
    }
    // Preferences may have changed (either a reversal or a newly added mute)
    // while the final mute batch was in flight; settle them before finishing.
    pending.mutes = undefined;
    const latestMuted = readConfirmedMuted();
    if (!latestMuted) return { kind: "done" };
    const followUp = reconcilePendingMutes(latestMuted, store, pending, true);
    if (followUp?.length) {
      pending.mutes = followUp;
      continue;
    }
    pending.sentMutes.clear();
    store.settleMutes();
  }
  if (isClosed() || !source.confirmed()) return { kind: "done" };
  let carryBatch = pending.carries;
  if (!carryBatch) {
    const confirmedMutes = readConfirmedMuted();
    if (!confirmedMutes) return { kind: "done" };
    // Capture held IDs BEFORE awaiting `planCarryover` so a user read made
    // while the planner awaits network I/O is never dropped as pre-carry.
    const preCarryHeldIds = store.currentHeldIds();
    const plan = await source
      .planCarryover({
        channels: source.channels(),
        rows: store.snapshot().rows,
        muted: confirmedMutes,
      })
      .catch(() => ({ kind: "retry" as const }));
    if (isClosed() || plan.kind === "wait") return { kind: "done" };
    if (plan.kind === "retry") return { kind: "retry", retryAfterMs: 0 };
    pending.preCarryHeldIds = preCarryHeldIds;
    carryBatch = plan.targets
      .filter((target) => isValidActivityChannelId(target.channelId))
      .map(carryUnread);
    for (const intent of carryBatch) {
      pending.carriedScopes.add(
        `${intent.target.channelId}/${intent.target.rootId ?? ""}`,
      );
    }
  }
  const res = await settle(store, carryBatch);
  if (!res.done) {
    pending.carries = res.remaining;
    return { kind: "retry", retryAfterMs: res.retryAfterMs };
  }
  pending.carries = undefined;
  store.settleCarryover(pending.carriedScopes, pending.preCarryHeldIds);
  return { kind: "done" };
}

export function carryBackoff(failures: number, random: () => number) {
  return (
    Math.min(CARRY_BACKOFF_MAX_MS, CARRY_BACKOFF_MS * 2 ** failures) *
    (0.5 + random() / 2)
  );
}

const due = (
  source: CarryoverSource,
  store: ActivityStore,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
) => !store.isCarried && !!readyMutes(source, store, readConfirmedMuted);

/** Runs the one-time NIP-RS carryover once ready: mutes first (`set_state`),
 * then `carry_unread` for every NIP-RS-unread channel and listed thread,
 * retrying unknowns (honouring `Retry-After`) until every outcome is known,
 * then opening the write hold via `store.settleCarryover()`. */
export function createCarryover(
  source: CarryoverSource,
  store: ActivityStore,
  random: () => number = Math.random,
  onMutesApplied?: (applied: readonly SetState[]) => void,
  confirmedMuted?: () => ReadonlySet<string> | undefined,
) {
  let running: Promise<void> | undefined;
  let again = false;
  let failures = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const readConfirmedMuted = () => confirmedMuted?.() ?? source.muted();
  const pending: PendingMove = {
    mutes: undefined,
    baselineSeeded: false,
    sentMutes: new Set(),
    carries: undefined,
    carriedScopes: new Set(),
    preCarryHeldIds: undefined,
  };
  const trackMutePreferences = () => {
    if (closed || store.isMutesMoved) return;
    const muted = readConfirmedMuted();
    if (!muted) return;
    if (!pending.baselineSeeded) {
      pending.baselineSeeded = true;
      for (const id of muted)
        if (isValidActivityChannelId(id)) pending.sentMutes.add(id);
    }
    reconcilePendingMutes(muted, store, pending);
  };
  // Seed baseline immediately if confirmed preferences are already loaded.
  trackMutePreferences();
  async function attempt() {
    if (!due(source, store, readConfirmedMuted)) return;
    const moved = await move(
      source,
      store,
      pending,
      () => closed,
      readConfirmedMuted,
      onMutesApplied,
    );
    if (moved.kind === "done" || closed) {
      failures = 0;
      return;
    }
    waiting = setTimeout(
      () => {
        waiting = undefined;
        void carryover.run();
      },
      Math.max(moved.retryAfterMs, carryBackoff(failures++, random)),
    );
  }
  const carryover = {
    trackMutePreferences,
    run() {
      if (closed) return Promise.resolve();
      // Even while waiting for initial reads or a retry backoff, reconcile
      // confirmed mute changes immediately so reversals survive any app quit.
      trackMutePreferences();
      if (waiting) return Promise.resolve();
      if (running) {
        again = true;
        return running;
      }
      running = attempt().finally(() => {
        running = undefined;
        if (!closed && again && !waiting && !store.isCarried) {
          again = false;
          void carryover.run();
        }
      });
      return running;
    },
    dispose() {
      closed = true;
      clearTimeout(waiting);
    },
  };
  return carryover;
}

/** After mutes have moved, only preference changes made after the baseline are
 * sent with `set_state`, so a mute set on another device is never undone by
 * stale preferences. An unknown outcome stays unsettled until either a resend
 * gets a known outcome or a post-write `since` read confirms the relay row. */
export function followMutes(
  store: ActivityStore,
  muted: () => ReadonlySet<string> | undefined,
  random: () => number = Math.random,
) {
  const follower = new MuteFollower(store, muted, random);
  return Object.assign(follower.follow, {
    hasUnsettled: () => follower.hasUnsettled(),
    seedApplied: (applied: readonly SetState[]) =>
      follower.seedApplied(applied),
    dispose: () => follower.dispose(),
  });
}

const relayListsMoved = (store: ActivityStore) =>
  store.isMutesMoved && store.isRefreshed && store.relayStatus === "ready";

class MuteFollower {
  private running = false;
  private again = false;
  private failures = 0;
  private baseline: Set<string> | undefined;
  /** Channels whose last write outcome was `"unknown"`, mapped to the
   * `sinceReadStarted` count when that unknown outcome arrived so neither a
   * stale cached row nor an overlapping pre-write read can prematurely settle
   * a reversed preference. */
  private readonly unsettled = new Map<string, number>();
  /** Last state confirmed written by an `"applied"` response, so a reversed
   * preference never settles against a stale cached row before the post-write
   * `since` read lands (e.g. when the write response omitted `rows`). */
  private readonly written = new Map<string, SetState["state"]>();
  /** Reused `set_state` intent objects per channel until settled or reversed,
   * so `ActivityStore.countedUnknown` counts an unresolved mute once across
   * backoff retries rather than once per retry attempt. */
  private readonly pendingIntents = new Map<string, SetState>();
  /** Channels whose pending mute was recorded in this session (not restored
   * from a prior session), so only in-session undispatched changes are cleared
   * if preferences revert to baseline before a write. */
  private readonly recordedThisSession = new Set<string>();
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly store: ActivityStore,
    private readonly muted: () => ReadonlySet<string> | undefined,
    private readonly random: () => number,
  ) {
    const initial = muted();
    if (initial) this.baseline = new Set(initial);
  }

  follow = () => {
    if (this.closed) return;
    if (this.waiting) {
      // Persist preference changes for other channels immediately so quitting
      // during a Retry-After backoff never loses them on restart.
      this.recordPendingChanges();
      return;
    }
    if (this.running) {
      this.again = true;
      this.recordPendingChanges();
      return;
    }
    const changes = this.changes();
    if (changes.length) this.start(changes);
    else this.failures = 0;
  };

  private recordPendingChanges() {
    const muted = this.muted();
    if (!muted) return;
    this.baseline ??= new Set(muted);
    if (!this.store.isMutesMoved) return;
    const candidates = new Set<string>([
      ...muted,
      ...this.baseline,
      ...this.unsettled.keys(),
      ...this.store.pendingMutes.keys(),
    ]);
    for (const channelId of candidates) {
      const wanted = muted.has(channelId);
      if (wanted === this.baseline.has(channelId)) {
        // If a write for this channel is already in flight, persist the
        // reversal immediately so quitting before its response arrives still
        // reverses it on restart. Only clear an undispatched in-session entry.
        if (this.pendingIntents.has(channelId)) {
          if (isValidActivityChannelId(channelId))
            this.store.setPendingMute(channelId, wanted ? "muted" : "default");
        } else if (
          this.recordedThisSession.has(channelId) &&
          !this.unsettled.has(channelId) &&
          this.store.pendingMutes.has(channelId)
        ) {
          this.recordedThisSession.delete(channelId);
          this.store.clearPendingMute(channelId);
        } else if (
          !this.recordedThisSession.has(channelId) &&
          this.store.pendingMutes.has(channelId) &&
          isValidActivityChannelId(channelId)
        ) {
          // Restored entry toggled away and back to baseline before first sync:
          // keep it persisted with the latest desired state.
          this.store.setPendingMute(channelId, wanted ? "muted" : "default");
        }
        continue;
      }
      if (!isValidActivityChannelId(channelId)) continue;
      if (!this.store.pendingMutes.has(channelId))
        this.recordedThisSession.add(channelId);
      this.store.setPendingMute(channelId, wanted ? "muted" : "default");
    }
  }

  hasUnsettled() {
    return this.unsettled.size > 0;
  }

  /** Seeds applied states from the initial one-time mute migration so an
   * immediate reversal before the post-write `since` read lands cannot settle
   * against a stale cached row. */
  seedApplied(applied: readonly SetState[]) {
    if (!applied.length) return;
    this.baseline ??= new Set(this.muted() ?? []);
    for (const { target, state } of applied) {
      this.written.set(target.channelId, state);
      if (state === "muted") this.baseline.add(target.channelId);
      else this.baseline.delete(target.channelId);
    }
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.waiting);
  }

  private settle(
    channelId: string,
    state: SetState["state"],
    written?: SetState["state"],
    forceClearPending = false,
  ) {
    this.unsettled.delete(channelId);
    this.pendingIntents.delete(channelId);
    this.recordedThisSession.delete(channelId);
    this.store.clearPendingMute(
      channelId,
      forceClearPending ? undefined : state,
    );
    if (written) this.written.set(channelId, written);
    else this.written.delete(channelId);
    if (state === "muted") this.baseline?.add(channelId);
    else this.baseline?.delete(channelId);
  }

  private intentFor(channelId: string, state: SetState["state"]): SetState {
    this.store.setPendingMute(channelId, state);
    const existing = this.pendingIntents.get(channelId);
    if (existing && existing.state === state) return existing;
    const next: SetState = {
      type: "set_state",
      target: { channelId },
      state,
    };
    this.pendingIntents.set(channelId, next);
    return next;
  }

  private changes(): SetState[] {
    const muted = this.muted();
    if (!muted) return [];
    this.baseline ??= new Set(muted);
    if (!this.store.isMutesMoved) return [];
    if (!relayListsMoved(this.store)) {
      this.recordPendingChanges();
      return [];
    }
    const rows = this.store.snapshot().rows;
    const candidates = new Set<string>([
      ...muted,
      ...this.baseline,
      ...this.unsettled.keys(),
      ...this.store.pendingMutes.keys(),
    ]);
    const intents: SetState[] = [];
    for (const channelId of candidates) {
      const wanted = muted.has(channelId);
      const unsettledAt = this.unsettled.get(channelId);
      const persistedPending = this.store.pendingMutes.has(channelId);
      const changed =
        wanted !== this.baseline.has(channelId) ||
        unsettledAt !== undefined ||
        persistedPending;
      if (!changed) continue;
      const state: SetState["state"] = wanted ? "muted" : "default";
      if (!isValidActivityChannelId(channelId)) {
        this.settle(channelId, state, undefined, true);
        continue;
      }
      const postWriteConfirmed =
        unsettledAt === undefined ||
        this.store.sinceReadCompleted > unsettledAt;
      const lastWritten = this.written.get(channelId);
      const row = conversationRow(rows, channelId);
      if (
        lastWritten === state &&
        postWriteConfirmed &&
        (!row || row.muted === wanted)
      ) {
        this.settle(channelId, state, state, true);
        continue;
      }
      // Unlisted channels (newly joined, row still loading, or evicted past
      // the row cap) cannot settle against a cached row: send `set_state`.
      if (!row) {
        intents.push(this.intentFor(channelId, state));
        continue;
      }
      if (
        wanted !== row.muted ||
        !postWriteConfirmed ||
        (lastWritten !== undefined && lastWritten !== state)
      ) {
        intents.push(this.intentFor(channelId, state));
        continue;
      }
      this.settle(channelId, state, undefined, true);
    }
    return intents;
  }

  private start(changes: readonly SetState[]) {
    this.running = true;
    void this.send(changes).finally(() => {
      this.running = false;
      if (!this.again) return;
      this.again = false;
      this.follow();
    });
  }

  private async send(changes: readonly SetState[]) {
    const result = await this.store.carry(changes).catch(() => ({
      outcomes: [] as readonly IntentOutcome[],
      retryAfterMs: 0,
      failed: true,
      sinceReadStarted: this.store.sinceReadStarted,
    }));
    if (this.closed) return;
    let lost = false;
    const readSeq = result.sinceReadStarted;
    changes.forEach(({ target, state }, index) => {
      const outcome = result.outcomes[index];
      if (outcome && outcome !== "unknown")
        this.settle(
          target.channelId,
          state,
          outcome === "applied" ? state : undefined,
        );
      else {
        lost = true;
        this.written.delete(target.channelId);
        this.unsettled.set(target.channelId, readSeq);
      }
    });
    if (!lost) {
      this.failures = 0;
      return;
    }
    this.waiting = setTimeout(
      () => {
        this.waiting = undefined;
        this.follow();
      },
      Math.max(result.retryAfterMs, carryBackoff(this.failures++, this.random)),
    );
  }
}
