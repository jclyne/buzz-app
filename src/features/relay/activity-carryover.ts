/**
 * The one-time move from NIP-RS to the relay's read state, per
 * `docs/buzz-v1-activity.md` "Moving over from NIP-RS" in block/buzz: mutes
 * first (one `set_state` each), then one `carry_unread` for every channel and
 * listed thread `unread.planCarryover()` decides is unread. Every other intent
 * waits in the store until both have a known outcome for every scope.
 *
 * All NIP-RS unread rules live in `unread.ts` (`planCarryover`); this module
 * owns only the `/buzz/v1` transition protocol and the mute sync.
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
      onPass?: () => void;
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

const CARRY_BACKOFF_MS = 2_000;
const CARRY_BACKOFF_MAX_MS = 5 * 60_000;

export function carryBackoff(failures: number, random: () => number) {
  return (
    Math.min(CARRY_BACKOFF_MAX_MS, CARRY_BACKOFF_MS * 2 ** failures) *
    (0.5 + random() / 2)
  );
}

/** Sends `carry_unread` intents, re-sending only those whose outcome is
 * unknown on a 200 response, and stopping immediately on any failed HTTP
 * request or `Retry-After` wait so the caller honours backoff and rate limits
 * without replaying already-applied batches. */
async function settle(store: ActivityStore, intents: readonly ReadIntent[]) {
  let left = intents;
  for (let attempt = 0; attempt < ATTEMPTS && left.length; attempt++) {
    const { outcomes, retryAfterMs, failed } = await store.carry(left);
    left = left.filter((_, index) => {
      const outcome = outcomes[index];
      return !outcome || outcome === "unknown";
    });
    if (failed || retryAfterMs > 0)
      return { done: false, remaining: left, retryAfterMs };
  }
  return { done: !left.length, remaining: left, retryAfterMs: 0 };
}

type Flush = "settled" | "unready" | { retryAfterMs: number };

/**
 * Sends sidebar mute changes with `set_state`, for the initial move and after
 * it alike. Only changes after the baseline (the preferences first seen) are
 * sent, so a mute set on another device is never undone by stale preferences;
 * the move adds a pending mute for every sidebar-muted channel the relay does
 * not already show muted.
 *
 * Every unconfirmed change is a `store.pendingMutes` entry, so it survives a
 * restart and is resent. A restored or seeded entry settles against a relay
 * row. An `"unknown"` outcome stays pending until a resend gets a known one or
 * a `since` read that started after the write shows the row at the wanted state.
 */
export class MuteSync {
  private baseline: Set<string> | undefined;
  /** Pending channels that may settle against a relay row, mapped to the
   * `sinceReadStarted` count the row must postdate: -1 for entries restored
   * from storage or seeded by the move, the count at an unknown outcome
   * otherwise (so a stale or overlapping read never confirms it). */
  private readonly check = new Map<string, number>();
  /** Channels in the request being awaited. */
  private readonly inflight = new Set<string>();
  /** Intents reused per channel until settled or reversed, so an unresolved
   * mute counts once in write health across retries. */
  private readonly intents = new Map<string, SetState>();
  private seeded = false;
  private running = false;
  private failures = 0;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly store: ActivityStore,
    readonly muted: () => ReadonlySet<string> | undefined,
    private readonly random: () => number = Math.random,
  ) {
    for (const id of store.pendingMutes.keys()) this.check.set(id, -1);
    this.track();
  }

  hasUnsettled() {
    return this.check.size > 0;
  }

  /** Records each preference change after the baseline as a pending mute, and
   * drops one that reverted before anything was sent. */
  track() {
    const muted = this.muted();
    if (this.closed || !muted) return;
    const { store } = this;
    this.baseline ??= new Set(muted);
    const { baseline } = this;
    for (const id of new Set([
      ...muted,
      ...baseline,
      ...store.pendingMutes.keys(),
    ])) {
      if (!isValidActivityChannelId(id)) continue;
      const changed =
        muted.has(id) !== baseline.has(id) ||
        (store.pendingMutes.has(id) &&
          (this.check.has(id) || this.inflight.has(id)));
      if (changed)
        store.setPendingMute(id, muted.has(id) ? "muted" : "default");
      else store.clearPendingMute(id);
    }
  }

  /** The move: a pending mute for every sidebar-muted channel, settled
   * without a write when the relay row already shows it muted. */
  seed() {
    const muted = this.muted();
    if (this.seeded || !muted) return;
    this.seeded = true;
    this.track();
    for (const id of muted) {
      if (!isValidActivityChannelId(id) || this.store.pendingMutes.has(id))
        continue;
      this.store.setPendingMute(id, "muted");
      this.check.set(id, -1);
    }
  }

  /** Sends pending mutes until none is left to send or one has no known
   * outcome yet. */
  async flush(): Promise<Flush> {
    const { store } = this;
    for (;;) {
      this.track();
      if (
        this.closed ||
        !this.muted() ||
        !store.isRefreshed ||
        store.relayStatus !== "ready"
      )
        return "unready";
      const batch = this.due();
      if (!batch.length) return "settled";
      for (const { target } of batch) this.inflight.add(target.channelId);
      const result = await store.carry(batch).catch(() => ({
        outcomes: [] as readonly IntentOutcome[],
        retryAfterMs: 0,
        sinceReadStarted: store.sinceReadStarted,
      }));
      this.inflight.clear();
      if (this.closed) return "unready";
      let lost = false;
      batch.forEach(({ target, state }, index) => {
        const outcome = result.outcomes[index];
        if (outcome && outcome !== "unknown") {
          this.settle(target.channelId, state);
        } else {
          lost = true;
          this.check.set(target.channelId, result.sinceReadStarted);
        }
      });
      if (lost) return { retryAfterMs: result.retryAfterMs };
    }
  }

  /** The pending mutes still to send, after settling those a relay row
   * already confirms. */
  private due() {
    const { store } = this;
    const { rows } = store.snapshot();
    const batch: SetState[] = [];
    for (const [id, state] of [...store.pendingMutes]) {
      const after = this.check.get(id);
      const row = conversationRow(rows, id);
      if (
        after !== undefined &&
        row &&
        store.sinceReadCompleted > after &&
        row.muted === (state === "muted")
      ) {
        this.settle(id, state);
        continue;
      }
      const previous = this.intents.get(id);
      const intent: SetState =
        previous?.state === state
          ? previous
          : { type: "set_state", target: { channelId: id }, state };
      this.intents.set(id, intent);
      batch.push(intent);
    }
    return batch;
  }

  private settle(id: string, state: SetState["state"]) {
    this.check.delete(id);
    this.intents.delete(id);
    this.store.clearPendingMute(id, state);
    if (state === "muted") this.baseline?.add(id);
    else this.baseline?.delete(id);
  }

  /** After the move: records preference changes and sends them. */
  follow = () => {
    this.track();
    if (this.closed || !this.store.isMutesMoved || this.running || this.waiting)
      return;
    this.running = true;
    void this.flush()
      .finally(() => {
        this.running = false;
      })
      .then((result) => {
        if (result === "settled") this.failures = 0;
        else if (typeof result === "object" && !this.closed)
          this.waiting = setTimeout(
            () => {
              this.waiting = undefined;
              this.follow();
            },
            Math.max(
              result.retryAfterMs,
              carryBackoff(this.failures++, this.random),
            ),
          );
      });
  };

  dispose() {
    this.closed = true;
    clearTimeout(this.waiting);
  }
}

/** The sidebar mutes, once the move can run: a read of the relay list has
 * succeeded this session, NIP-RS has settled and the mutes are known. */
function readyMutes(
  source: CarryoverSource,
  store: ActivityStore,
  mutes: MuteSync,
) {
  if (store.relayStatus !== "ready" || !store.isRefreshed) return;
  if (!nipRsSettled(source.base.sync())) return;
  store.setNipRsSettled(true);
  return mutes.muted();
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string> | undefined) =>
  !!b && a.size === b.size && [...a].every((id) => b.has(id));

type MoveOutcome = { kind: "done" } | { kind: "retry"; retryAfterMs: number };

type PendingMove = {
  carries: readonly ReadIntent[] | undefined;
  /** The muted set the pending `carries` were planned with. */
  plannedMuted: ReadonlySet<string>;
  /** Scopes (`channelId/rootId`) carried as unread by this move, passed to
   * `store.settleCarryover()` so held `mark_through` intents queued before the
   * carry was computed never undo a carried unread. */
  carriedScopes: Set<string>;
  /** `store.heldCursor` when the final plan pass pinned its read state, so
   * `settleCarryover` drops the `mark_through`s that plan already reflects on
   * carried scopes while keeping reads made afterwards. */
  heldCursor: number;
};

async function move(
  source: CarryoverSource,
  store: ActivityStore,
  mutes: MuteSync,
  pending: PendingMove,
  isClosed: () => boolean,
): Promise<MoveOutcome> {
  await source.base.ensure().catch(() => {});
  if (isClosed() || !readyMutes(source, store, mutes)) return { kind: "done" };
  if (!store.isMutesMoved) {
    mutes.seed();
    const flushed = await mutes.flush();
    if (flushed === "unready") return { kind: "done" };
    if (flushed !== "settled") return { kind: "retry", ...flushed };
    store.settleMutes();
  }
  if (isClosed() || !source.confirmed()) return { kind: "done" };
  // The plan read mutes as they were when it started: a mute change since
  // re-runs it (the change itself triggers the next attempt). Carries already
  // applied stay applied; the new plan sends its own.
  const mutesChanged = () => !sameSet(pending.plannedMuted, mutes.muted());
  if (pending.carries && mutesChanged()) pending.carries = undefined;
  let carryBatch = pending.carries;
  if (!carryBatch) {
    const muted = mutes.muted();
    if (!muted) return { kind: "done" };
    let heldCursor = store.heldCursor;
    const plan = await source
      .planCarryover({
        channels: source.channels(),
        rows: store.snapshot().rows,
        muted,
        onPass: () => {
          heldCursor = store.heldCursor;
        },
      })
      .catch(() => ({ kind: "retry" as const }));
    if (isClosed() || plan.kind === "wait") return { kind: "done" };
    if (plan.kind === "retry") return { kind: "retry", retryAfterMs: 0 };
    pending.plannedMuted = muted;
    if (mutesChanged()) return { kind: "done" };
    pending.heldCursor = heldCursor;
    const targets = plan.targets.filter((target) =>
      isValidActivityChannelId(target.channelId),
    );
    carryBatch = targets.map(carryUnread);
    for (const target of targets)
      pending.carriedScopes.add(`${target.channelId}/${target.rootId ?? ""}`);
  }
  const res = await settle(store, carryBatch);
  if (mutesChanged()) {
    pending.carries = undefined;
    return { kind: "done" };
  }
  if (!res.done) {
    pending.carries = res.remaining;
    return { kind: "retry", retryAfterMs: res.retryAfterMs };
  }
  pending.carries = undefined;
  store.settleCarryover(pending.carriedScopes, pending.heldCursor);
  return { kind: "done" };
}

/** Runs the one-time NIP-RS carryover once ready: mutes first (`set_state`),
 * then `carry_unread` for every NIP-RS-unread channel and listed thread,
 * retrying unknowns (honouring `Retry-After`) until every outcome is known,
 * then opening the write hold via `store.settleCarryover()`. */
export function createCarryover(
  source: CarryoverSource,
  store: ActivityStore,
  mutes: MuteSync,
  random: () => number = Math.random,
) {
  let running: Promise<void> | undefined;
  let again = false;
  let failures = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const pending: PendingMove = {
    carries: undefined,
    plannedMuted: new Set(),
    carriedScopes: new Set(),
    heldCursor: 0,
  };
  async function attempt() {
    if (store.isCarried || !readyMutes(source, store, mutes)) return;
    const moved = await move(source, store, mutes, pending, () => closed);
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
    run() {
      if (closed || waiting) return Promise.resolve();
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
