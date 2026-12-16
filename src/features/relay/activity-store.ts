/**
 * One community's `/buzz/v1` activity list for one viewer: the rows, the
 * marker, the last totals the relay sent, and the writes that change them.
 * It follows `docs/buzz-v1-activity.md` "What a client does" in block/buzz:
 * a first page fills the list, a `since` read keeps it current, and the list
 * and marker survive restarts so a start is a `since` read.
 */

import { freezeArray } from "../../shared/freeze-array";
import {
  ACTIVITY_MAX_INTENTS,
  ACTIVITY_PAGE_LIMIT,
  activityQuery,
  activityRowWire,
  intentWire,
  isValidActivityChannelId,
  parseActivityPage,
  parseIntentResponse,
  type ActivityApiHost,
  type ActivityPage,
  type ActivityRow,
  type ActivityTarget,
  type ActivityTotals,
  type IntentOutcome,
  type ReadIntent,
} from "./activity-api";
import type { ActivityFlagStorage, ActivityStorage } from "./activity-storage";

/** `empty`: never loaded. `stale`: the last read failed; the rows shown are
 * the last good ones. */
export type ActivityStatus = "empty" | "loading" | "ready" | "stale";

export type ActivityState = Readonly<{
  status: ActivityStatus;
  rows: ReadonlyMap<string, ActivityRow>;
  totals: ActivityTotals | null;
}>;

/** The most rows the list holds in memory and in `localStorage` (~2 MB max).
 * Past this cap, read and unmuted rows are evicted oldest first. */
export const LIST_MAX_ROWS = 5_000;
/** The first-page fill stops at the row cap; `since` keeps what it holds current. */
const FILL_PAGES = LIST_MAX_ROWS / ACTIVITY_PAGE_LIMIT;
const SETTLE_SAMPLES_MAX = 200;
const SETTLE_PENDING_MAX = 500;

export type CarryResult = Readonly<{
  outcomes: readonly IntentOutcome[];
  retryAfterMs: number;
  failed: boolean;
  /** `sinceReadStarted` observed right when the write settled, before any
   * post-write `sync()` begins, so callers can require a read started *after*
   * the write to confirm an `"unknown"` outcome. */
  sinceReadStarted: number;
}>;

export type ActivityHealthSnapshot = Readonly<{
  writes: Readonly<{
    applied: number;
    blocked: number;
    invalid: number;
    unknown: number;
    held: number;
    dropped: number;
  }>;
  reads: Readonly<{
    since: number;
    fill: number;
    reset: number;
    failures: number;
    retryAfter: number;
  }>;
  settleSamples: readonly number[];
}>;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 5 * 60_000;
/** The longest `Retry-After` honoured, so a huge one can't overflow a timer
 * into an immediate retry. */
const RETRY_AFTER_MAX_MS = 60 * 60_000;
/** Maximum intents held in memory while carryover or NIP-RS settle gates are
 * closed; past this cap, the oldest held intents are dropped. */
export const MAX_HELD_INTENTS = 1_000;
/** Maximum retry attempts per queued intent on persistent `unknown`/transient
 * failures before dropping it so a permanently broken intent cannot wedge the
 * write queue indefinitely. */
export const MAX_HELD_ATTEMPTS = 8;
/** Debounce delay for the post-write `since` read that refreshes totals after a
 * write batch settles, coalescing bursts into one `GET /me/activity?since=...`. */
export const POST_WRITE_SYNC_DEBOUNCE_MS = 1_000;
const CONVERSATIONS = new Set(["channel", "dm", "solo"]);

export const activityRowKey = (row: Pick<ActivityRow, "kind" | "id">) =>
  `${row.kind}:${row.id}`;

class ActivityReadError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
  ) {
    super(`Relay read state failed (${status})`);
  }
}

/** `Retry-After` in seconds or as an HTTP date; 0 when absent or unreadable. */
function retryAfter(response: Response, now: number) {
  const value = response.headers.get("retry-after");
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

/** Parse a loaded storage record as a relay page, or undefined when missing or
 * unreadable (the next start reads page one). */
function parseSavedPage(rawValue: unknown): ActivityPage | undefined {
  try {
    const raw = rawValue as Record<string, unknown> | undefined;
    if (raw?.v !== 1 || typeof raw.marker !== "string") return;
    return parseActivityPage(
      {
        rows: raw.rows,
        totals: raw.totals,
        marker: raw.marker,
      },
      LIST_MAX_ROWS,
    );
  } catch {
    return;
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

const scopeKeyOf = (target: ActivityTarget) =>
  `${target.channelId}/${target.rootId ?? ""}`;

type SavedFlags = {
  carried: boolean;
  mutesMoved: boolean;
  pendingMutes: Map<string, "muted" | "default">;
};

function loadFlags(storage?: ActivityFlagStorage): SavedFlags {
  const flags: SavedFlags = {
    carried: false,
    mutesMoved: false,
    pendingMutes: new Map(),
  };
  try {
    const raw = storage?.load() as Record<string, unknown> | null | undefined;
    if (raw?.v !== 1) return flags;
    flags.carried = raw.carried === true;
    flags.mutesMoved = raw.mutesMoved === true;
    const mutes = raw.pendingMutes;
    if (mutes && typeof mutes === "object" && !Array.isArray(mutes)) {
      for (const [id, state] of Object.entries(mutes)) {
        if (
          isValidActivityChannelId(id) &&
          (state === "muted" || state === "default")
        )
          flags.pendingMutes.set(id, state);
      }
    }
  } catch {
    // Unreadable flags read as never set.
  }
  return flags;
}

export type ActivityStoreOptions = Readonly<{
  host: ActivityApiHost;
  storage: ActivityStorage;
  now?: () => number;
  random?: () => number;
  /** Initial carryover gate (default `false`: writes held until opened). */
  carried?: boolean;
  /** Initial NIP-RS settled gate (default `false`: writes held until opened). */
  nipRsSettled?: boolean;
  /** Debounce delay before the post-write `since` read refreshes totals
   * (default `POST_WRITE_SYNC_DEBOUNCE_MS`; 0 reads immediately). */
  postWriteSyncDebounceMs?: number;
}>;

/** A live message as the contract's client rule reads it. */
export type LiveActivityMessage = Readonly<{
  channelId: string;
  id: string;
  pubkey: string;
  createdAt: number;
  rootId?: string | undefined;
  broadcast: boolean;
  agents: boolean;
  own: boolean;
}>;

export type CapturedRowPreview = Readonly<{
  at: number | undefined;
  previewId: string | null | undefined;
}>;

/** A mark waiting in memory for the relay. Marks are never saved: one not
 * yet sent when the app quits is lost, as with any unsent NIP-RS mark. */
type HeldIntent = Readonly<{
  /** Queue order, so carryover can tell marks queued before a plan pass. */
  seq: number;
  intent: ReadIntent;
  at: number | undefined;
  previewId: string | null | undefined;
  /** Queued while writes were held behind carryover/NIP-RS settle (retried
   * without the open-write attempt cap). */
  duringHold?: true | undefined;
  attempts?: number | undefined;
}>;

/** The row an intent leaves until the relay answers. */
function optimistic(intent: ReadIntent, row: ActivityRow): ActivityRow {
  switch (intent.type) {
    case "mark_through":
      return { ...row, unread: false };
    case "mark_unread":
      // A muted row is never unread; the flag shows once it is unmuted.
      return { ...row, unread: !row.muted };
    default:
      return row;
  }
}

/** The rows and totals in memory, and every local change to them. Totals
 * move with a row's unread between relay reads; the next read's totals
 * replace the estimate. */
class ActivityList {
  rows: Map<string, ActivityRow>;
  totals: ActivityTotals | null;
  marker: string | null;

  constructor(page?: ActivityPage) {
    this.rows = new Map(page?.rows.map((row) => [activityRowKey(row), row]));
    this.totals = page?.totals ?? null;
    this.marker = page?.marker ?? null;
  }

  put(next: ActivityRow, estimate: boolean) {
    const key = activityRowKey(next);
    if (estimate) this.adjust(this.rows.get(key), next);
    this.rows.set(key, next);
  }

  private adjust(previous: ActivityRow | undefined, next: ActivityRow) {
    const current = this.totals;
    if (!current || previous?.unread === next.unread) return;
    const row = next.unread ? next : previous;
    if (!row) return;
    const count = current[row.kind] + (next.unread ? 1 : -1);
    this.totals = Object.freeze({ ...current, [row.kind]: Math.max(0, count) });
  }

  /** Drops removed rows and any threads belonging to removed conversations in
   * one pass. */
  private drop(removed: ActivityPage["removed"]) {
    if (!removed.length) return;
    const keys = new Set(removed.map(activityRowKey));
    const left = new Set(
      removed
        .filter((entry) => CONVERSATIONS.has(entry.kind))
        .map((entry) => entry.id),
    );
    for (const [key, row] of this.rows) {
      const leftWith = row.kind === "thread" && left.has(row.channelId);
      if (leftWith || keys.has(key)) this.rows.delete(key);
    }
  }

  /** Keeps the list within `LIST_MAX_ROWS`: read and unmuted rows go first,
   * oldest first. Totals stay the relay's. */
  trim() {
    const over = this.rows.size - LIST_MAX_ROWS;
    if (over <= 0) return;
    const kept = (row: ActivityRow) => Number(row.unread || row.muted);
    const order = [...this.rows].sort(
      ([, a], [, b]) => kept(a) - kept(b) || a.at - b.at,
    );
    for (const [key] of order.slice(0, over)) this.rows.delete(key);
  }

  apply(page: ActivityPage) {
    for (const row of page.rows) this.put(row, false);
    this.drop(page.removed);
    this.trim();
    if (page.totals) this.totals = page.totals;
    if (page.marker) this.marker = page.marker;
  }

  conversationKey(channelId: string) {
    return [...CONVERSATIONS]
      .map((kind) => `${kind}:${channelId}`)
      .find((key) => this.rows.has(key));
  }

  private targetKey(intent: ReadIntent) {
    return intent.target.rootId
      ? `thread:${intent.target.rootId}`
      : this.conversationKey(intent.target.channelId);
  }

  /** Applies `intent` to its row, if listed; returns the row it had. */
  intend(intent: ReadIntent) {
    const key = this.targetKey(intent);
    const row = key ? this.rows.get(key) : undefined;
    if (!row) return;
    this.put(optimistic(intent, row), true);
    return row;
  }

  /** The confirmed row targeted by `intent`, if currently listed. */
  rowFor(intent: ReadIntent) {
    const key = this.targetKey(intent);
    return key ? this.rows.get(key) : undefined;
  }

  /** Whether a held intent still applies to the confirmed row for
   * `entry.intent`. Non-`mark_through` intents (such as `mark_unread`) stay
   * active once their row is listed, even if queued before the first read.
   * A `mark_through` stays active when the row's preview is the marked
   * message itself, or still matches the preview captured when queued
   * (falling back to `at` when the row had no preview, since live `observe`
   * writes client `at` while the relay writes its arrival `at`). */
  matches(entry: HeldIntent) {
    const row = this.rowFor(entry.intent);
    if (!row) return false;
    if (entry.intent.type !== "mark_through") return true;
    const previewId = row.preview?.id ?? null;
    if (previewId === entry.intent.messageId) return true;
    if (entry.at === undefined) return previewId === null;
    if (entry.previewId !== null) return previewId === entry.previewId;
    return previewId === null && row.at === entry.at;
  }

  /** A shallow copy with still-applicable held intents overlaid for
   * `snapshot()` without mutating the confirmed list that `persist()` saves. */
  withHeld(entries: readonly HeldIntent[]) {
    if (!entries.length) return this;
    const view = new ActivityList();
    view.rows = new Map(this.rows);
    view.totals = this.totals;
    view.marker = this.marker;
    // Per docs/buzz-v1-activity.md, `mark_through` clears an earlier manual
    // `mark_unread` on the same scope; suppress superseded `mark_unread`
    // overlays even when a later preview change (such as another post or a
    // deleted message leaving `preview: null`) makes the `mark_through` itself
    // no longer match the row's current preview.
    const lastThrough = new Map<string, number>();
    entries.forEach(({ intent }, i) => {
      if (intent.type === "mark_through")
        lastThrough.set(scopeKeyOf(intent.target), i);
    });
    entries.forEach((entry, i) => {
      if (entry.intent.type === "mark_unread") {
        const throughAt = lastThrough.get(scopeKeyOf(entry.intent.target));
        if (throughAt !== undefined && i < throughAt) return;
      }
      if (this.matches(entry)) view.intend(entry.intent);
    });
    return view;
  }

  /** Your own post moves your read position to it; anyone else's makes an
   * unmuted row unread. True when a listed row changed. */
  observe(message: LiveActivityMessage, at: number) {
    const thread =
      !!message.rootId && this.touch(`thread:${message.rootId}`, message, at);
    const timeline = !message.rootId || message.broadcast;
    const conversation =
      timeline &&
      !message.agents &&
      this.touch(this.conversationKey(message.channelId), message, at);
    return thread || conversation;
  }

  private touch(
    key: string | undefined,
    message: LiveActivityMessage,
    at: number,
  ) {
    const row = key ? this.rows.get(key) : undefined;
    if (!row || row.channelId !== message.channelId) return false;
    const { id, pubkey, createdAt } = message;
    const unread = !message.own && (row.unread || !row.muted);
    this.put({ ...row, at, preview: { id, pubkey, createdAt }, unread }, true);
    return true;
  }

  wire() {
    return [...this.rows.values()].map(activityRowWire);
  }
}

/** When a failed read may run again: exponential backoff with jitter, or
 * the relay's `Retry-After` when that is longer. */
function retryDelay(error: unknown, failures: number, random: () => number) {
  const backoff = Math.min(
    BACKOFF_MAX_MS,
    BACKOFF_BASE_MS * 2 ** (failures - 1),
  );
  const asked = error instanceof ActivityReadError ? error.retryAfterMs : 0;
  const capped = Math.min(RETRY_AFTER_MAX_MS, asked);
  return Math.max(capped, backoff * (0.5 + random() / 2));
}

export class ActivityStore {
  private readonly host: ActivityApiHost;
  private readonly storage: ActivityStorage;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly postWriteSyncDebounceMs: number;
  private list: ActivityList;
  private status: ActivityStatus;
  private failures = 0;
  private retryAt = 0;
  private lastReadSuccessAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private reading: Promise<void> | undefined;
  private again = false;
  private closed = false;
  /** Monotonic sequence numbers for `since` reads that started and completed
   * without a reset, used by shadow persistence checks. */
  private sinceStarted = 0;
  private sinceCompleted = 0;
  /** Monotonic sequence incremented whenever any GET (`since` or `fill`) starts,
   * so a pre-write refresh never confirms or retires a post-write settle sample. */
  private readSeq = 0;
  /** Bumped by `clear`, so a read or write begun before it is dropped. */
  private epoch = 0;
  private refreshed = false;
  private carried: boolean;
  private mutesMoved: boolean;
  private readonly _pendingMutes: Map<string, "muted" | "default">;
  private readonly clearedPendingMutes = new Set<string>();
  private flagsOwed = false;
  private nipRsSettled: boolean;
  private heldSeq = 0;
  private held: HeldIntent[] = [];
  private heldInFlight: HeldIntent[] = [];
  private heldDropped = 0;
  private heldFailures = 0;
  private heldRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private postWriteSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private staleSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private staleSyncAt = 0;
  private flushingHeld = false;
  /** Latest `readSeq` (`since` or `fill`) that updated each row key, preventing
   * a slower POST's echoed rows from overwriting a newer `since` read. */
  private readonly rowReadSeq = new Map<string, number>();
  private readonly inFlight = new Set<ReadIntent>();
  /** Intents already counted once toward `writeOutcomes.unknown` so backoff
   * retries during an outage never multiply `unknown` counts. */
  private readonly countedUnknown = new WeakSet<ReadIntent>();
  private readonly writeOutcomes = {
    applied: 0,
    blocked: 0,
    invalid: 0,
    unknown: 0,
  };
  private readonly readCounts = {
    since: 0,
    fill: 0,
    reset: 0,
    failures: 0,
    retryAfter: 0,
  };
  private readonly settleStarted = new Map<
    string,
    { startedAt: number; messageId: string; afterReadSeq: number }[]
  >();
  private readonly settleSamples: number[] = [];
  /** Monotonic counter incremented whenever health metrics (write outcomes,
   * read counts, held queue, or settle samples) change, so subscribers can
   * detect health updates in O(1) without calling `snapshot()`. */
  private healthSeq = 0;
  private writing: Promise<unknown> = Promise.resolve();
  private hydrated: Promise<void> | undefined;
  private state: ActivityState | undefined;
  private readonly lifetime = new AbortController();
  private readonly listeners = new Set<() => void>();

  constructor({
    host,
    storage,
    now,
    random,
    carried,
    nipRsSettled = false,
    postWriteSyncDebounceMs = POST_WRITE_SYNC_DEBOUNCE_MS,
  }: ActivityStoreOptions) {
    this.host = host;
    this.storage = storage;
    this.now = now ?? Date.now;
    this.random = random ?? Math.random;
    this.postWriteSyncDebounceMs = Math.max(0, postWriteSyncDebounceMs);
    const flags = loadFlags(storage.flags);
    this.carried = carried ?? flags.carried;
    this.mutesMoved = flags.mutesMoved;
    this._pendingMutes = flags.pendingMutes;
    this.nipRsSettled = nipRsSettled;
    let rawSaved: unknown;
    try {
      rawSaved = storage.load();
    } catch {
      rawSaved = undefined;
    }
    if (isPromiseLike(rawSaved)) {
      this.list = new ActivityList();
      this.status = "empty";
      const epoch = this.epoch;
      this.hydrated = Promise.resolve(rawSaved)
        .then((loaded) => {
          if (this.closed || epoch !== this.epoch || this.refreshed) return;
          const saved = parseSavedPage(loaded);
          if (!saved || this.list.marker !== null) return;
          this.list = new ActivityList(saved);
          this.status = "ready";
          this.emit();
        })
        .catch(() => {})
        .finally(() => {
          this.hydrated = undefined;
        });
    } else {
      const saved = parseSavedPage(rawSaved);
      this.list = new ActivityList(saved);
      this.status = saved ? "ready" : "empty";
    }
  }

  get relayStatus(): ActivityStatus {
    return this.status;
  }

  get isRefreshed() {
    return this.refreshed;
  }
  get isCarried() {
    return this.carried;
  }

  get isMutesMoved() {
    return this.mutesMoved;
  }

  /** Persisted unsettled or reversed mute states that must survive restarts
   * until confirmed on the relay. */
  get pendingMutes(): ReadonlyMap<string, "muted" | "default"> {
    return this._pendingMutes;
  }

  setPendingMute(channelId: string, state: "muted" | "default") {
    if (this.closed || !isValidActivityChannelId(channelId)) return;
    this.clearedPendingMutes.delete(channelId);
    if (this._pendingMutes.get(channelId) === state) return;
    this._pendingMutes.set(channelId, state);
    this.persistFlags();
  }

  clearPendingMute(channelId: string, expectedState?: "muted" | "default") {
    if (this.closed) return;
    if (
      expectedState !== undefined &&
      this._pendingMutes.get(channelId) !== expectedState
    )
      return;
    if (!this._pendingMutes.delete(channelId)) return;
    this.clearedPendingMutes.add(channelId);
    this.persistFlags();
  }

  get isNipRsSettled() {
    return this.nipRsSettled;
  }

  get writesOpen() {
    return this.carried && this.nipRsSettled;
  }

  get heldCount() {
    return this.heldInFlight.length + this.held.length;
  }

  get droppedHeldCount() {
    return this.heldDropped;
  }

  get hasAnyPendingWrite() {
    return (
      this.held.length > 0 ||
      this.heldInFlight.length > 0 ||
      this.inFlight.size > 0
    );
  }

  /** Precomputed set of target keys with held or in-flight writes (`channelId`
   * for channel-wide writes, `channelId/rootId` for thread writes) so shadow
   * comparison can check pending writes in O(1) per mismatch. */
  pendingWriteKeys(): ReadonlySet<string> {
    const keys = new Set<string>();
    const add = (intent: ReadIntent) => {
      keys.add(
        intent.target.rootId === undefined
          ? intent.target.channelId
          : `${intent.target.channelId}/${intent.target.rootId}`,
      );
    };
    for (const entry of this.heldInFlight) add(entry.intent);
    for (const entry of this.held) add(entry.intent);
    for (const intent of this.inFlight) add(intent);
    return keys;
  }

  get healthVersion(): number {
    return this.healthSeq;
  }

  /** Point-in-time snapshot of write outcomes, read counts, and settle latencies. */
  healthSnapshot(): ActivityHealthSnapshot {
    return Object.freeze({
      writes: Object.freeze({
        ...this.writeOutcomes,
        held: this.heldInFlight.length + this.held.length,
        dropped: this.heldDropped,
      }),
      reads: Object.freeze({ ...this.readCounts }),
      settleSamples: freezeArray([...this.settleSamples]),
    });
  }

  /** Admits `mark_through` dispatch timestamps ONLY once their outcomes are
   * confirmed `"applied"` and not already superseded by a newer unread preview,
   * so a rejected or overtaken mark never enters `settleStarted`. */
  private recordAppliedSettleStart(
    applied: readonly ReadIntent[],
    dispatchedAt: number,
  ) {
    for (const intent of applied) {
      if (intent.type !== "mark_through") continue;
      const current = this.list.rowFor(intent);
      if (
        current?.unread &&
        current.preview &&
        current.preview.id !== intent.messageId
      )
        continue;
      const key = `${intent.target.channelId}/${intent.target.rootId ?? ""}`;
      let queue = this.settleStarted.get(key);
      if (!queue) {
        if (this.settleStarted.size >= SETTLE_PENDING_MAX) {
          const oldest = this.settleStarted.keys().next().value;
          if (oldest !== undefined) this.settleStarted.delete(oldest);
        }
        queue = [];
        this.settleStarted.set(key, queue);
      }
      queue.push({
        startedAt: dispatchedAt,
        messageId: intent.messageId,
        afterReadSeq: this.readSeq,
      });
      if (queue.length > 10) queue.shift();
    }
  }

  private retireSupersededSettle(
    key: string,
    previewId: string | undefined,
    readSeq?: number,
  ) {
    const queue = this.settleStarted.get(key);
    if (!queue?.length || previewId === undefined) return;
    let write = 0;
    for (const item of queue) {
      const preWriteRead =
        readSeq !== undefined && readSeq <= item.afterReadSeq;
      if (preWriteRead || item.messageId === previewId) queue[write++] = item;
    }
    queue.length = write;
    if (!queue.length) this.settleStarted.delete(key);
  }

  private recordSettleDone(rows: Iterable<ActivityRow>, readSeq?: number) {
    if (!this.settleStarted.size) return;
    const t = this.now();
    for (const row of rows) {
      const key =
        row.kind === "thread"
          ? `${row.channelId}/${row.id}`
          : `${row.channelId}/`;
      if (row.unread) {
        this.retireSupersededSettle(key, row.preview?.id, readSeq);
        continue;
      }
      const queue = this.settleStarted.get(key);
      if (!queue?.length) continue;
      const idx =
        readSeq === undefined
          ? 0
          : queue.findIndex((item) => readSeq > item.afterReadSeq);
      if (idx < 0) continue;
      const [started] = queue.splice(idx, 1);
      if (started === undefined) continue;
      if (!queue.length) this.settleStarted.delete(key);
      this.settleSamples.push(Math.max(0, t - started.startedAt));
      if (this.settleSamples.length > SETTLE_SAMPLES_MAX)
        this.settleSamples.shift();
      this.healthSeq++;
    }
  }

  get sinceReadStarted() {
    return this.sinceStarted;
  }

  get sinceReadCompleted() {
    return this.sinceCompleted;
  }

  /** Opens or closes the carryover write gate; flushes held intents once both
   * gates are open. */
  setCarried(value = true) {
    if (this.closed || this.carried === value) return;
    this.carried = value;
    if (this.writesOpen) this.flushHeld();
    this.emit();
  }

  /** Resolves once initial async storage hydration completes (immediately when
   * storage loaded synchronously or has already hydrated). */
  whenHydrated = (): Promise<void> => this.hydrated ?? Promise.resolve();

  /** The newest queued mark so far: carryover reads it as each plan pass
   * pins its read state, so the marks that pass already reflects count as
   * queued before the carry. */
  get heldCursor() {
    return this.heldSeq;
  }

  /** Marks one-time NIP-RS carryover done, drops each held `mark_through` at
   * or before `heldCursor` on a scope the move just carried as unread (the
   * plan already reflected it, so sending it after `carry_unread` would clear
   * the carry), persists the flag, and opens the write hold once NIP-RS has
   * settled. */
  settleCarryover(carriedScopes?: ReadonlySet<string>, heldCursor = 0) {
    if (this.closed || this.carried) return;
    this.carried = true;
    this.held = this.held.filter(
      (entry) =>
        !carriedScopes ||
        entry.seq > heldCursor ||
        entry.intent.type !== "mark_through" ||
        !carriedScopes.has(scopeKeyOf(entry.intent.target)),
    );
    this.persistFlags();
    if (this.writesOpen) this.flushHeld();
    this.emit();
  }

  /** Marks one-time mute move done and persists the flag. */
  settleMutes() {
    if (this.closed || this.mutesMoved) return;
    this.mutesMoved = true;
    this.persistFlags();
    this.emit();
  }
  /** Opens or closes the NIP-RS settled write gate; flushes held intents once
   * both gates are open. */
  setNipRsSettled(value = true) {
    if (this.closed || this.nipRsSettled === value) return;
    this.nipRsSettled = value;
    if (this.writesOpen) this.flushHeld();
    this.emit();
  }

  /** A copy per change, so a consumer can compare snapshots by identity.
   * Held intents are overlaid here only, never written into `this.list`. */
  snapshot = (): ActivityState => {
    if (!this.state) {
      const overlaid =
        this.heldInFlight.length || this.held.length
          ? this.list.withHeld([...this.heldInFlight, ...this.held])
          : undefined;
      this.state = Object.freeze({
        status: this.status,
        rows: overlaid ? overlaid.rows : new Map(this.list.rows),
        totals: (overlaid ?? this.list).totals,
      });
    }
    return this.state;
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private emit() {
    this.state = undefined;
    if (this.closed) return;
    for (const listener of [...this.listeners]) listener();
  }

  private persistFlags() {
    const storage = this.storage.flags;
    if (this.closed || !storage) return;
    // Merge with what another window saved: flags only turn on, and its
    // pending mutes stay unless this window settled them.
    const saved = loadFlags(storage);
    for (const id of this.clearedPendingMutes) saved.pendingMutes.delete(id);
    for (const [id, state] of this._pendingMutes)
      saved.pendingMutes.set(id, state);
    const ok = storage.save({
      v: 1,
      carried: this.carried || saved.carried,
      mutesMoved: this.mutesMoved || saved.mutesMoved,
      ...(saved.pendingMutes.size
        ? { pendingMutes: Object.fromEntries(saved.pendingMutes) }
        : {}),
    });
    this.flagsOwed = !ok;
    if (ok) this.clearedPendingMutes.clear();
  }

  private persist(saveList = true) {
    if (this.closed) return;
    if (this.flagsOwed) this.persistFlags();
    if (!saveList || this.list.marker === null) return;
    void Promise.resolve(
      this.storage.save({
        v: 1,
        marker: this.list.marker,
        rows: this.list.wire(),
        totals: this.list.totals,
      }),
    ).catch(() => false);
  }

  private async request(path: string, body?: unknown) {
    const response = await this.host.request(path, body, this.lifetime.signal);
    if (!response.ok)
      throw new ActivityReadError(
        response.status,
        retryAfter(response, this.now()),
      );
    return response.json() as Promise<unknown>;
  }

  private async readPage(read: Parameters<typeof activityQuery>[0]) {
    return parseActivityPage(await this.request(activityQuery(read)));
  }

  /** Page one and its followers into a fresh list. */
  private async fill() {
    const first = await this.readPage({});
    const list = new ActivityList(first);
    let page = first;
    for (let pages = 1; page.next && pages < FILL_PAGES; pages++) {
      page = await this.readPage({ before: page.next });
      list.apply({ ...page, totals: null, marker: null });
    }
    return list;
  }

  /** The list after one read: `list` with a `since` page applied, or a
   * fresh one from page one (`changedRows` undefined). */
  private async readOnce(list: ActivityList) {
    const readSeq = ++this.readSeq;
    if (list.marker !== null) {
      const sinceSeq = ++this.sinceStarted;
      const page = await this.readPage({ since: list.marker });
      if (!page.reset) {
        list.apply(page);
        return {
          list,
          sinceSeq,
          readSeq,
          kind: "since" as const,
          changedRows: page.rows,
          removedEntries: page.removed,
          dirty:
            page.rows.length > 0 ||
            page.removed.length > 0 ||
            page.totals !== null,
        };
      }
      this.readCounts.reset++;
    }
    return {
      list: await this.fill(),
      sinceSeq: undefined,
      readSeq,
      kind: "fill" as const,
      changedRows: undefined,
      removedEntries: undefined,
      dirty: true,
    };
  }

  private failed(error: unknown) {
    this.failures++;
    this.readCounts.failures++;
    if (error instanceof ActivityReadError && error.retryAfterMs > 0)
      this.readCounts.retryAfter++;
    this.healthSeq++;
    const wait = retryDelay(error, this.failures, this.random);
    this.retryAt = this.now() + wait;
    const known = this.list.rows.size || this.list.marker !== null;
    this.status = known ? "stale" : "empty";
    clearTimeout(this.retryTimer);
    // Timers can fire a little early against the clock: this read is due.
    this.retryTimer = setTimeout(() => {
      this.retryAt = 0;
      void this.sync();
    }, wait);
  }

  private async readAndApply() {
    const epoch = this.epoch;
    if (this.hydrated) {
      await this.hydrated;
      if (this.closed || epoch !== this.epoch) return;
    }
    try {
      const {
        list,
        sinceSeq,
        readSeq,
        kind,
        changedRows,
        removedEntries,
        dirty,
      } = await this.readOnce(this.list);
      // Cleared or closed meanwhile: this read was for what came before.
      if (this.closed || epoch !== this.epoch) return;
      this.list = list;
      if (changedRows) {
        // Removed keys keep their `readSeq` too, so a slower POST echo cannot
        // re-insert a row this read removed.
        for (const row of [...changedRows, ...(removedEntries ?? [])])
          this.rowReadSeq.set(activityRowKey(row), readSeq);
      } else {
        this.rowReadSeq.clear();
        for (const row of this.list.rows.values())
          this.rowReadSeq.set(activityRowKey(row), readSeq);
      }
      this.readCounts[kind]++;
      this.healthSeq++;
      if (sinceSeq !== undefined) this.sinceCompleted = sinceSeq;
      this.recordSettleDone(changedRows ?? this.list.rows.values(), readSeq);
      this.refreshed = true;
      this.failures = 0;
      this.retryAt = 0;
      this.lastReadSuccessAt = this.now();
      this.status = "ready";
      this.persist(dirty);
      if (this.heldRetryTimer === undefined) this.flushHeld();
    } catch (error) {
      if (this.closed || epoch !== this.epoch) return;
      this.failed(error);
      this.again = false;
    }
  }

  private async run() {
    do {
      this.again = false;
      if (this.status === "empty") this.status = "loading";
      this.emit();
      await this.readAndApply();
      this.emit();
    } while (this.again && !this.closed);
  }

  /** Reads `since` (or page one with no marker). Concurrent calls share one
   * read, plus one more after it when asked meanwhile. Waits out a backoff. */
  sync = (): Promise<void> => {
    if (this.closed || this.now() < this.retryAt) return Promise.resolve();
    clearTimeout(this.staleSyncTimer);
    this.staleSyncTimer = undefined;
    this.staleSyncAt = 0;
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = this.run().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  };

  /** Runs `sync()` immediately when no successful read landed within
   * `minAgeMs`; otherwise schedules one trailing read at floor expiry so
   * changes made on another device during the window still arrive without
   * requiring another focus or write. */
  syncIfStale = (minAgeMs: number): Promise<void> => {
    if (this.closed) return Promise.resolve();
    if (this.lastReadSuccessAt > 0) {
      const elapsed = this.now() - this.lastReadSuccessAt;
      if (elapsed < minAgeMs) {
        const wait = Math.max(0, minAgeMs - elapsed);
        const dueAt = this.now() + wait;
        if (this.staleSyncTimer === undefined || dueAt < this.staleSyncAt) {
          clearTimeout(this.staleSyncTimer);
          this.staleSyncAt = dueAt;
          const epoch = this.epoch;
          this.staleSyncTimer = setTimeout(() => {
            this.staleSyncTimer = undefined;
            this.staleSyncAt = 0;
            if (!this.closed && epoch === this.epoch) void this.sync();
          }, wait);
        }
        return Promise.resolve();
      }
    }
    return this.sync();
  };

  private schedulePostWriteSync(epoch: number) {
    if (this.closed || epoch !== this.epoch) return;
    if (this.postWriteSyncDebounceMs <= 0) {
      void this.sync();
      return;
    }
    clearTimeout(this.postWriteSyncTimer);
    this.postWriteSyncTimer = setTimeout(() => {
      this.postWriteSyncTimer = undefined;
      if (!this.closed && epoch === this.epoch) void this.sync();
    }, this.postWriteSyncDebounceMs);
  }

  /** The relay's outcomes, plus any capped `Retry-After` wait from an HTTP
   * 429/503 error. HTTP 400 is terminal (`invalid`) and HTTP 404 is terminal
   * (`unknown`, non-retryable) so malformed or unmounted requests never stall
   * the write queue. */
  private async write(intents: readonly ReadIntent[]) {
    for (const intent of intents) this.inFlight.add(intent);
    try {
      const body = { intents: intents.map(intentWire) };
      const parsed = parseIntentResponse(
        await this.request("/me/read-state", body),
        intents.length,
      );
      for (let i = 0; i < parsed.outcomes.length; i++) {
        const outcome = parsed.outcomes[i];
        if (outcome === "unknown") {
          const intent = intents[i];
          if (intent && !this.countedUnknown.has(intent)) {
            this.countedUnknown.add(intent);
            this.writeOutcomes.unknown++;
          }
        } else if (outcome) {
          this.writeOutcomes[outcome]++;
        }
      }
      this.healthSeq++;
      return {
        ...parsed,
        retryAfterMs: 0,
        failed: false,
        terminal: false,
        error: undefined as unknown,
      };
    } catch (error) {
      const status =
        error instanceof ActivityReadError ? error.status : undefined;
      if (status === 400) {
        this.writeOutcomes.invalid += intents.length;
        this.healthSeq++;
        return {
          outcomes: intents.map(() => "invalid" as const),
          rows: [],
          retryAfterMs: 0,
          failed: true,
          terminal: true,
          error,
        };
      }
      for (const intent of intents) {
        if (!this.countedUnknown.has(intent)) {
          this.countedUnknown.add(intent);
          this.writeOutcomes.unknown++;
        }
      }
      this.healthSeq++;
      const terminal = status === 404;
      const asked = error instanceof ActivityReadError ? error.retryAfterMs : 0;
      return {
        outcomes: intents.map(() => "unknown" as const),
        rows: [],
        retryAfterMs: terminal ? 0 : Math.min(RETRY_AFTER_MAX_MS, asked),
        failed: true,
        terminal,
        error,
      };
    } finally {
      for (const intent of intents) this.inFlight.delete(intent);
    }
  }

  /** Resolves once every dispatched write currently in flight has settled. */
  whenFlushed = (): Promise<void> => this.writing.then(() => {});

  /** Applies echoed rows from a POST response unless a `since`/`fill` read
   * started after dispatch already updated that row. */
  private applyEchoedRows(
    rows: readonly ActivityRow[],
    readSeqAtDispatch: number,
  ): ActivityRow[] {
    const applied: ActivityRow[] = [];
    for (const row of rows) {
      const lastSeq = this.rowReadSeq.get(activityRowKey(row)) ?? 0;
      if (lastSeq > readSeqAtDispatch) continue;
      this.list.put(row, true);
      applied.push(row);
    }
    return applied;
  }

  /** Sends held marks in order once both gates are open: one POST at a time,
   * with everything queued meanwhile batched into the next. */
  private flushHeld() {
    if (
      this.closed ||
      !this.writesOpen ||
      !this.held.length ||
      this.flushingHeld ||
      this.heldRetryTimer !== undefined
    )
      return;
    this.flushingHeld = true;
    const epoch = this.epoch;
    const job = async () => {
      try {
        while (
          !this.closed &&
          epoch === this.epoch &&
          this.writesOpen &&
          this.held.length
        ) {
          const batch = this.held.splice(0, this.batchSize());
          this.heldInFlight = batch;
          const dispatchedAt = this.now();
          const readSeqAtDispatch = this.readSeq;
          const { outcomes, rows, terminal, error } = await this.write(
            batch.map((entry) => entry.intent),
          );
          this.heldInFlight = [];
          if (this.closed || epoch !== this.epoch) return;
          const retry: HeldIntent[] = [];
          const applied: ReadIntent[] = [];
          // Keep send order intact, but do not re-light `this.list` (or totals)
          // when an applied `mark_unread` already has a later same-scope
          // `mark_through` queued whose preview may have moved.
          const laterThrough = new Set(
            this.held
              .filter((queued) => queued.intent.type === "mark_through")
              .map((queued) => scopeKeyOf(queued.intent.target)),
          );
          batch.forEach((entry, at) => {
            const outcome = outcomes[at];
            if (outcome === "unknown") {
              const attempts = (entry.attempts ?? 0) + 1;
              // Marks queued behind the carryover hold retry without limit.
              if (
                !terminal &&
                (entry.duringHold || attempts < MAX_HELD_ATTEMPTS)
              )
                retry.push({ ...entry, attempts });
              else this.heldDropped++;
              return;
            }
            if (outcome !== "applied") return;
            const row = this.list.rowFor(entry.intent);
            const newerRead =
              row !== undefined &&
              (this.rowReadSeq.get(activityRowKey(row)) ?? 0) >
                readSeqAtDispatch;
            if (newerRead || !this.list.matches(entry)) return;
            if (
              entry.intent.type === "mark_unread" &&
              laterThrough.has(scopeKeyOf(entry.intent.target))
            )
              return;
            this.list.intend(entry.intent);
            applied.push(entry.intent);
          });
          this.held.unshift(...retry);
          this.recordAppliedSettleStart(applied, dispatchedAt);
          const appliedRows = this.applyEchoedRows(rows, readSeqAtDispatch);
          this.list.trim();
          this.recordSettleDone(appliedRows);
          if (appliedRows.length || applied.length) this.persist();
          this.healthSeq++;
          this.emit();
          if (retry.length) {
            const delay = retryDelay(error, ++this.heldFailures, this.random);
            this.heldRetryTimer = setTimeout(() => {
              this.heldRetryTimer = undefined;
              this.flushHeld();
            }, delay);
            return;
          }
          this.heldFailures = 0;
        }
        if (!this.closed && epoch === this.epoch && !this.held.length)
          this.schedulePostWriteSync(epoch);
      } finally {
        if (epoch === this.epoch) this.flushingHeld = false;
      }
    };
    const result = this.writing.then(job);
    this.writing = result.catch(() => {});
  }

  /** Up to `ACTIVITY_MAX_INTENTS` held marks, stopping before an opposite-
   * direction change (`mark_through` <-> `mark_unread`) on the same scope so
   * read position settles before a following unread flag (or vice versa). */
  private batchSize() {
    const scopeDir = new Map<string, "read" | "unread">();
    let take = 0;
    for (const { intent } of this.held) {
      if (take === ACTIVITY_MAX_INTENTS) break;
      const dir =
        intent.type === "mark_through"
          ? "read"
          : intent.type === "mark_unread"
            ? "unread"
            : undefined;
      if (dir) {
        const key = scopeKeyOf(intent.target);
        const prev = scopeDir.get(key);
        if (prev && prev !== dir) break;
        scopeDir.set(key, dir);
      }
      take++;
    }
    return Math.max(1, take);
  }

  /** Queues every mark through the single ordered write queue (capped at
   * `MAX_HELD_INTENTS` only while writes are held behind carryover/NIP-RS) and
   * overlays it onto `snapshot()` without mutating the confirmed list before
   * relay confirmation. Once open, a mark goes out at once, or with the next
   * batch while a POST is in flight; `unknown`/transient failures retry
   * (without limit for marks held behind the move, up to `MAX_HELD_ATTEMPTS`
   * otherwise) and terminal HTTP 400/404 responses are dropped. */
  send = async (
    intents: readonly ReadIntent[],
    captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
  ) => {
    if (this.closed || !intents.length) return;
    const duringHold = this.writesOpen ? undefined : true;
    for (const intent of intents) {
      const snap = captured?.get(intent);
      const current = snap ? undefined : this.list.rowFor(intent);
      this.held.push({
        seq: ++this.heldSeq,
        intent,
        at: snap ? snap.at : current?.at,
        previewId: snap
          ? snap.previewId
          : current
            ? (current.preview?.id ?? null)
            : undefined,
        ...(duringHold ? { duringHold } : {}),
      });
    }
    if (!this.writesOpen && this.held.length > MAX_HELD_INTENTS) {
      const drop = this.held.length - MAX_HELD_INTENTS;
      this.held.splice(0, drop);
      this.heldDropped += drop;
    }
    this.healthSeq++;
    this.emit();
    // A running flush picks these up with its next batch.
    if (!this.writesOpen || this.flushingHeld || this.heldRetryTimer) return;
    this.flushHeld();
    await this.writing;
  };

  /** `carry_unread` and `set_state` only: never held by the carryover gate,
   * and returns each intent's outcome plus any `Retry-After` wait so callers
   * stop immediately on rate-limit/error responses and back off cleanly. */
  carry = async (intents: readonly ReadIntent[]): Promise<CarryResult> => {
    if (this.closed || !intents.length)
      return {
        outcomes: [],
        retryAfterMs: 0,
        failed: false,
        sinceReadStarted: this.sinceStarted,
      };
    const early = (intent: ReadIntent) =>
      intent.type === "carry_unread" || intent.type === "set_state";
    if (!intents.every(early))
      throw new Error("Only carryover and mute intents skip the hold");
    const epoch = this.epoch;
    const job = async (): Promise<CarryResult> => {
      const collected: IntentOutcome[] = [];
      for (let at = 0; at < intents.length; at += ACTIVITY_MAX_INTENTS) {
        if (this.closed || epoch !== this.epoch) {
          collected.push(...intents.slice(at).map(() => "unknown" as const));
          return {
            outcomes: collected,
            retryAfterMs: 0,
            failed: true,
            sinceReadStarted: this.sinceStarted,
          };
        }
        const batch = intents.slice(at, at + ACTIVITY_MAX_INTENTS);
        const readSeqAtDispatch = this.readSeq;
        const { outcomes, rows, retryAfterMs, failed } =
          await this.write(batch);
        if (this.closed || epoch !== this.epoch) {
          collected.push(...intents.slice(at).map(() => "unknown" as const));
          return {
            outcomes: collected,
            retryAfterMs,
            failed: true,
            sinceReadStarted: this.sinceStarted,
          };
        }
        const appliedRows = this.applyEchoedRows(rows, readSeqAtDispatch);
        this.list.trim();
        if (appliedRows.length) this.persist();
        this.emit();
        if (failed || retryAfterMs > 0) {
          // Never treat an HTTP error (including request-level 400) as settled
          // carryover: return `unknown` for the failed batch and remaining
          // intents so carryover retries instead of closing without carries.
          collected.push(...batch.map(() => "unknown" as const));
          const remaining = intents.length - (at + batch.length);
          for (let i = 0; i < remaining; i++) collected.push("unknown");
          return {
            outcomes: collected,
            retryAfterMs,
            failed: true,
            sinceReadStarted: this.sinceStarted,
          };
        }
        collected.push(...outcomes);
      }
      return {
        outcomes: collected,
        retryAfterMs: 0,
        failed: false,
        sinceReadStarted: this.sinceStarted,
      };
    };
    const result = this.writing.then(job);
    this.writing = result.catch(() => {});
    const settled = await result;
    if (!this.closed && epoch === this.epoch && !settled.failed)
      void this.sync();
    return settled;
  };

  /** Applies a live message to its rows (the contract's rule), until the
   * next `since` read corrects them. */
  observe(message: LiveActivityMessage) {
    if (this.closed) return;
    if (!message.own && this.settleStarted.size) {
      if (message.rootId)
        this.retireSupersededSettle(
          `${message.channelId}/${message.rootId}`,
          message.id,
        );
      if ((!message.rootId || message.broadcast) && !message.agents)
        this.retireSupersededSettle(`${message.channelId}/`, message.id);
    }
    if (this.list.observe(message, Math.floor(this.now() / 1000))) this.emit();
  }

  private stopTimers() {
    for (const timer of [
      this.retryTimer,
      this.heldRetryTimer,
      this.postWriteSyncTimer,
      this.staleSyncTimer,
    ])
      clearTimeout(timer);
    this.retryTimer = undefined;
    this.heldRetryTimer = undefined;
    this.postWriteSyncTimer = undefined;
    this.staleSyncTimer = undefined;
    this.staleSyncAt = 0;
  }

  /** Forgets the cached list and queued marks, so the next read starts from
   * page one. */
  clear() {
    this.epoch++;
    this.stopTimers();
    this.refreshed = false;
    this.lastReadSuccessAt = 0;
    if (this.held.length || this.heldInFlight.length) this.healthSeq++;
    this.held = [];
    this.heldInFlight = [];
    this.flushingHeld = false;
    this.heldFailures = 0;
    this.rowReadSeq.clear();
    this.settleStarted.clear();
    this.list = new ActivityList();
    this.status = "empty";
    void Promise.resolve(this.storage.clear()).catch(() => {});
    this.failures = 0;
    this.retryAt = 0;
    this.emit();
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stopTimers();
    this.held = [];
    this.heldInFlight = [];
    this.lifetime.abort();
    this.listeners.clear();
    this.storage.close?.();
  }
}

export const createActivityStore = (options: ActivityStoreOptions) =>
  new ActivityStore(options);
