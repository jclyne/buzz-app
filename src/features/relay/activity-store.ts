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

/** The saved list, parsed again as a relay page, or undefined when it is
 * missing or unreadable (the next start reads page one). */
function loadSaved(storage: ActivityStorage): ActivityPage | undefined {
  try {
    const raw = storage.load() as Record<string, unknown> | undefined;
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

const HEX_64 = /^[0-9a-f]{64}$/;
/** Restored persisted held marks older than 24 hours are dropped at startup so
 * stale offline marks never replay days later. */
export const HELD_MAX_AGE_MS = 24 * 60 * 60_000;
/** Reject persisted `queuedAt` timestamps further than 5 minutes in the future. */
const FUTURE_CLOCK_SKEW_MS = 5 * 60_000;
const HELD_ID_MAX_LEN = 128;
/** Persist only monotonic read marks (`mark_through`, `mark_read`). Non-monotonic
 * `mark_unread` is kept in memory only so a stale restored `mark_unread` cannot
 * undo a read made on another device; before carryover, NIP-RS overrides already
 * restore unread flags (the rare post-carryover backlog restart gap is tracked
 * for follow-up). */
const isPersistableHeld = (intent: ReadIntent) =>
  intent.type === "mark_through" || intent.type === "mark_read";
let heldNonce = 0;
const nextHeldId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `h-${Date.now()}-${++heldNonce}-${Math.random().toString(36).slice(2, 10)}`;

const heldIntentKey = (intent: ReadIntent) =>
  `${intent.type}:${intent.target.channelId}:${intent.target.rootId ?? ""}:${"messageId" in intent ? (intent.messageId ?? "") : ""}`;

const scopeKeyOf = (target: ActivityTarget) =>
  `${target.channelId}/${target.rootId ?? ""}`;

function parseHeldIntent(raw: unknown): HeldIntent | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const entry = raw as Record<string, unknown>;
  if (
    typeof entry.id !== "string" ||
    !entry.id ||
    entry.id.length > HELD_ID_MAX_LEN
  )
    return;
  const rawIntent = entry.intent;
  if (!rawIntent || typeof rawIntent !== "object" || Array.isArray(rawIntent))
    return;
  const intentObj = rawIntent as Record<string, unknown>;
  const rawTarget = intentObj.target;
  if (!rawTarget || typeof rawTarget !== "object" || Array.isArray(rawTarget))
    return;
  const targetObj = rawTarget as Record<string, unknown>;
  if (
    typeof targetObj.channelId !== "string" ||
    !isValidActivityChannelId(targetObj.channelId)
  )
    return;
  let rootId: string | undefined;
  if (targetObj.rootId !== undefined) {
    if (typeof targetObj.rootId !== "string" || !HEX_64.test(targetObj.rootId))
      return;
    rootId = targetObj.rootId;
  }
  const target = rootId
    ? { channelId: targetObj.channelId, rootId }
    : { channelId: targetObj.channelId };
  if (intentObj.type !== "mark_through" && intentObj.type !== "mark_read")
    return;
  if (
    typeof intentObj.messageId !== "string" ||
    !HEX_64.test(intentObj.messageId)
  )
    return;
  const intent: ReadIntent = {
    type: intentObj.type,
    target,
    messageId: intentObj.messageId,
  };
  if (
    typeof entry.queuedAt !== "number" ||
    !Number.isFinite(entry.queuedAt) ||
    entry.queuedAt < 0
  )
    return;
  const at =
    typeof entry.at === "number" && Number.isFinite(entry.at)
      ? entry.at
      : undefined;
  const previewId =
    entry.previewId === null ||
    (typeof entry.previewId === "string" && HEX_64.test(entry.previewId))
      ? entry.previewId
      : undefined;
  return {
    id: entry.id,
    intent,
    at,
    previewId,
    queuedAt: entry.queuedAt,
  };
}

function loadFlags(
  storage?: ActivityFlagStorage,
  startupNow?: number,
): {
  carried: boolean;
  mutesMoved: boolean;
  pendingMutes: Map<string, "muted" | "default">;
  held: HeldIntent[];
  droppedIds: string[];
} {
  const empty = {
    carried: false,
    mutesMoved: false,
    pendingMutes: new Map<string, "muted" | "default">(),
    held: [] as HeldIntent[],
    droppedIds: [] as string[],
  };
  try {
    const raw = storage?.load() as Record<string, unknown> | null | undefined;
    if (raw?.v !== 1) return empty;
    const pendingMutes = new Map<string, "muted" | "default">();
    if (
      raw.pendingMutes &&
      typeof raw.pendingMutes === "object" &&
      !Array.isArray(raw.pendingMutes)
    ) {
      for (const [id, state] of Object.entries(
        raw.pendingMutes as Record<string, unknown>,
      )) {
        if (
          isValidActivityChannelId(id) &&
          (state === "muted" || state === "default")
        ) {
          pendingMutes.set(id, state);
        }
      }
    }
    const held: HeldIntent[] = [];
    const droppedIds: string[] = [];
    if (Array.isArray(raw.held)) {
      for (const item of raw.held) {
        const parsed = parseHeldIntent(item);
        if (!parsed) continue;
        if (startupNow !== undefined) {
          if (
            parsed.queuedAt > startupNow + FUTURE_CLOCK_SKEW_MS ||
            startupNow - parsed.queuedAt > HELD_MAX_AGE_MS
          ) {
            droppedIds.push(parsed.id);
            continue;
          }
          held.push({ ...parsed, restored: true });
        } else {
          held.push(parsed);
        }
      }
      if (held.length > MAX_HELD_INTENTS)
        held.splice(0, held.length - MAX_HELD_INTENTS);
    }
    return {
      carried: raw.carried === true,
      mutesMoved: raw.mutesMoved === true,
      pendingMutes,
      held,
      droppedIds,
    };
  } catch {
    return empty;
  }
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

type HeldIntent = Readonly<{
  id: string;
  intent: ReadIntent;
  at: number | undefined;
  previewId: string | null | undefined;
  queuedAt: number;
  /** In-memory flag marking entries loaded from storage at startup (never saved). */
  restored?: true | undefined;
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
    for (let i = 0; i < entries.length; i++) {
      const intent = entries[i]?.intent;
      if (intent?.type === "mark_through") {
        lastThrough.set(
          `${intent.target.channelId}/${intent.target.rootId ?? ""}`,
          i,
        );
      }
    }
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      if (entry.intent.type === "mark_unread") {
        const throughAt = lastThrough.get(
          `${entry.intent.target.channelId}/${entry.intent.target.rootId ?? ""}`,
        );
        if (throughAt !== undefined && i < throughAt) continue;
      }
      if (this.matches(entry)) view.intend(entry.intent);
    }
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
    if (!row) return false;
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
  private list: ActivityList;
  private status: ActivityStatus;
  private failures = 0;
  private retryAt = 0;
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
  private readonly _pendingMutes = new Map<string, "muted" | "default">();
  private readonly clearedPendingMutes = new Set<string>();
  private flagsOwed = false;
  private nipRsSettled: boolean;
  private readonly pendingPersistAdded: HeldIntent[] = [];
  private readonly pendingPersistRemoved = new Set<string>();
  private heldPersistScheduled = false;
  private held: HeldIntent[] = [];
  private heldInFlight: HeldIntent[] = [];
  private heldDropped = 0;
  private heldFailures = 0;
  private heldRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private flushingHeld = false;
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
  }: ActivityStoreOptions) {
    this.host = host;
    this.storage = storage;
    this.now = now ?? Date.now;
    this.random = random ?? Math.random;
    const flags = loadFlags(storage.flags, this.now());
    this.carried = carried ?? flags.carried;
    this.mutesMoved = flags.mutesMoved;
    for (const [id, state] of flags.pendingMutes)
      this._pendingMutes.set(id, state);
    this.held = flags.held;
    this.heldDropped = flags.droppedIds.length;
    if (flags.droppedIds.length)
      this.persistFlags({ removeHeldIds: new Set(flags.droppedIds) });
    this.nipRsSettled = nipRsSettled;
    const saved = loadSaved(storage);
    this.list = new ActivityList(saved);
    this.status = saved ? "ready" : "empty";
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

  /** Whether any held or in-flight write currently targets this scope. */
  hasPendingWrite(channelId: string, rootId?: string): boolean {
    const keys = this.pendingWriteKeys();
    return (
      keys.has(channelId) ||
      (rootId !== undefined && keys.has(`${channelId}/${rootId}`))
    );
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
    intents: readonly ReadIntent[],
    outcomes: readonly IntentOutcome[],
    dispatchedAt: number,
  ) {
    for (let at = 0; at < intents.length; at++) {
      const intent = intents[at];
      if (intent?.type !== "mark_through" || outcomes[at] !== "applied")
        continue;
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

  /** Marks one-time NIP-RS carryover done, drops any startup-restored
   * `mark_through` whose scope carryover just carried as unread, persists the
   * flag, and opens the write hold once NIP-RS has settled. */
  settleCarryover(carriedScopes?: ReadonlySet<string>) {
    if (this.closed || this.carried) return;
    this.carried = true;
    const droppedRestored = new Set<string>();
    if (carriedScopes?.size && this.held.length) {
      this.held = this.held.filter((entry) => {
        if (
          entry.restored &&
          entry.intent.type === "mark_through" &&
          carriedScopes.has(scopeKeyOf(entry.intent.target))
        ) {
          droppedRestored.add(entry.id);
          return false;
        }
        return true;
      });
    }
    this.persistFlags(
      droppedRestored.size ? { removeHeldIds: droppedRestored } : undefined,
    );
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

  /** Coalesces rapid held `send()` calls in the same microtask into one
   * flag-storage write so a burst of dwell reads does not re-serialize the
   * entire held queue synchronously on every call. */
  private scheduleHeldPersist(
    added: readonly HeldIntent[],
    removed: ReadonlySet<string>,
  ) {
    if (this.closed || !this.storage.flags) return;
    for (const entry of added) {
      if (isPersistableHeld(entry.intent)) this.pendingPersistAdded.push(entry);
    }
    for (const id of removed) this.pendingPersistRemoved.add(id);
    if (!this.pendingPersistAdded.length && !this.pendingPersistRemoved.size)
      return;
    if (this.heldPersistScheduled) return;
    this.heldPersistScheduled = true;
    queueMicrotask(() => {
      this.heldPersistScheduled = false;
      this.flushPendingHeldPersist();
    });
  }

  private flushPendingHeldPersist() {
    if (
      this.closed ||
      !this.storage.flags ||
      (!this.pendingPersistAdded.length && !this.pendingPersistRemoved.size)
    )
      return;
    const added = this.pendingPersistAdded.splice(0);
    const removed = new Set(this.pendingPersistRemoved);
    this.pendingPersistRemoved.clear();
    this.persistFlags({ addedHeld: added, removeHeldIds: removed });
  }

  private persistFlags(options?: {
    addedHeld?: readonly HeldIntent[];
    removeHeldIds?: ReadonlySet<string>;
    clearAllHeld?: boolean;
  }) {
    if (this.closed || !this.storage.flags) return;
    const bufferedAdded = this.pendingPersistAdded.splice(0);
    const bufferedRemoved = new Set(this.pendingPersistRemoved);
    this.pendingPersistRemoved.clear();
    const saved = loadFlags(this.storage.flags);
    // Merge pendingMutes against shared storage with explicit removals so
    // another window's queued mute is never overwritten by a held-read save.
    const mergedMutes = new Map<string, "muted" | "default">(
      saved.pendingMutes,
    );
    for (const id of this.clearedPendingMutes) mergedMutes.delete(id);
    for (const [id, state] of this._pendingMutes) mergedMutes.set(id, state);
    const pendingMutes =
      mergedMutes.size > 0 ? Object.fromEntries(mergedMutes) : undefined;
    const stripRestored = ({ restored: _r, ...rest }: HeldIntent) => rest;
    let nextHeld: Omit<HeldIntent, "restored">[];
    if (options?.clearAllHeld) {
      nextHeld = [];
    } else {
      const merged: Omit<HeldIntent, "restored">[] = [];
      const seenIds = new Set<string>();
      const seenKeys = new Set<string>();
      const now = this.now();
      const localIds = new Set(
        [...this.heldInFlight, ...this.held].map((entry) => entry.id),
      );
      const removed = (id: string) =>
        bufferedRemoved.has(id) || options?.removeHeldIds?.has(id) === true;
      for (const entry of saved.held) {
        if (
          removed(entry.id) ||
          entry.queuedAt > now + FUTURE_CLOCK_SKEW_MS ||
          (!localIds.has(entry.id) && now - entry.queuedAt > HELD_MAX_AGE_MS)
        )
          continue;
        const key = heldIntentKey(entry.intent);
        if (seenIds.has(entry.id) || seenKeys.has(key)) continue;
        merged.push(stripRestored(entry));
        seenIds.add(entry.id);
        seenKeys.add(key);
      }
      const additions = [
        ...(this.flagsOwed
          ? [...this.heldInFlight, ...this.held].filter((entry) =>
              isPersistableHeld(entry.intent),
            )
          : []),
        ...bufferedAdded,
        ...(options?.addedHeld ?? []),
      ];
      for (const entry of additions) {
        if (!isPersistableHeld(entry.intent) || removed(entry.id)) continue;
        const key = heldIntentKey(entry.intent);
        if (seenIds.has(entry.id) || seenKeys.has(key)) continue;
        merged.push(stripRestored(entry));
        seenIds.add(entry.id);
        seenKeys.add(key);
      }
      if (merged.length > MAX_HELD_INTENTS)
        merged.splice(0, merged.length - MAX_HELD_INTENTS);
      nextHeld = merged;
    }
    const ok = this.storage.flags.save({
      v: 1,
      carried: this.carried || saved.carried,
      mutesMoved: this.mutesMoved || saved.mutesMoved,
      ...(pendingMutes ? { pendingMutes } : {}),
      ...(nextHeld.length ? { held: nextHeld } : {}),
    });
    this.flagsOwed = !ok;
    if (ok) this.clearedPendingMutes.clear();
  }

  private persist() {
    if (this.closed) return;
    if (this.flagsOwed) this.persistFlags();
    if (this.list.marker === null) return;
    this.storage.save({
      v: 1,
      marker: this.list.marker,
      rows: this.list.wire(),
      totals: this.list.totals,
    });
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
   * fresh one from page one. */
  private async readOnce(list: ActivityList) {
    const readSeq = ++this.readSeq;
    if (list.marker !== null) {
      const seq = ++this.sinceStarted;
      const page = await this.readPage({ since: list.marker });
      if (!page.reset) {
        list.apply(page);
        return {
          list,
          sinceSeq: seq,
          readSeq,
          kind: "since" as const,
          resets: 0,
          changedRows: page.rows,
        };
      }
      return {
        list: await this.fill(),
        sinceSeq: undefined,
        readSeq,
        kind: "fill" as const,
        resets: 1,
        changedRows: undefined,
      };
    }
    return {
      list: await this.fill(),
      sinceSeq: undefined,
      readSeq,
      kind: "fill" as const,
      resets: 0,
      changedRows: undefined,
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
    try {
      const {
        list: next,
        sinceSeq,
        readSeq,
        kind,
        resets,
        changedRows,
      } = await this.readOnce(this.list);
      // Cleared or closed meanwhile: this read was for what came before.
      if (this.closed || epoch !== this.epoch) return;
      this.list = next;
      this.readCounts.reset += resets;
      this.readCounts[kind]++;
      this.healthSeq++;
      if (sinceSeq !== undefined) this.sinceCompleted = sinceSeq;
      this.recordSettleDone(changedRows ?? this.list.rows.values(), readSeq);
      this.refreshed = true;
      this.failures = 0;
      this.retryAt = 0;
      this.status = "ready";
      this.persist();
      if (
        this.writesOpen &&
        this.held.length &&
        this.heldRetryTimer === undefined
      )
        this.flushHeld();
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
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = this.run().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  };

  /** The relay's outcomes, every one unknown when the request failed, plus
   * any capped `Retry-After` wait from an HTTP 429/503 error. */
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
        error: undefined as unknown,
      };
    } catch (error) {
      for (const intent of intents) {
        if (!this.countedUnknown.has(intent)) {
          this.countedUnknown.add(intent);
          this.writeOutcomes.unknown++;
        }
      }
      this.healthSeq++;
      const asked = error instanceof ActivityReadError ? error.retryAfterMs : 0;
      return {
        outcomes: intents.map(() => "unknown" as const),
        rows: [],
        retryAfterMs: Math.min(RETRY_AFTER_MAX_MS, asked),
        failed: true,
        error,
      };
    } finally {
      for (const intent of intents) this.inFlight.delete(intent);
    }
  }

  /** Sends one batch and settles it: a mark the relay did not apply gives its
   * row back, and the rows the relay answers with replace the estimates. */
  private async post(
    batch: readonly ReadIntent[],
    before: readonly (ActivityRow | undefined)[],
  ) {
    const epoch = this.epoch;
    const dispatchedAt = this.now();
    const { outcomes, rows } = await this.write(batch);
    if (this.closed || epoch !== this.epoch) return;
    for (let at = batch.length - 1; at >= 0; at--) {
      const row = before[at];
      if (row && outcomes[at] !== "applied") this.list.put(row, true);
    }
    this.recordAppliedSettleStart(batch, outcomes, dispatchedAt);
    for (const row of rows) this.list.put(row, true);
    this.recordSettleDone(rows);
    this.list.trim();
    this.persist();
    this.emit();
  }

  /** Resolves once every dispatched write currently in flight has settled. */
  whenFlushed = (): Promise<void> => this.writing.then(() => {});

  private applyIfCurrent(
    intent: ReadIntent,
    captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
  ) {
    const snap = captured?.get(intent);
    if (
      snap &&
      intent.type === "mark_through" &&
      !this.list.matches({ intent, at: snap.at, previewId: snap.previewId })
    )
      return undefined;
    return this.list.intend(intent);
  }

  private enqueueWrite(
    epoch: number,
    intents: readonly ReadIntent[],
    captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
  ) {
    const job = async () => {
      for (let at = 0; at < intents.length; at += ACTIVITY_MAX_INTENTS) {
        if (this.closed || epoch !== this.epoch) return;
        const batch = intents.slice(at, at + ACTIVITY_MAX_INTENTS);
        // Capture `before` right before each batch so an earlier batch or live
        // update is never overwritten by a stale pre-flush row snapshot.
        const before = batch.map((intent) =>
          this.applyIfCurrent(intent, captured),
        );
        this.emit();
        await this.post(batch, before);
      }
    };
    const result = this.writing.then(job);
    this.writing = result.catch(() => {});
    return result;
  }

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
          this.flushPendingHeldPersist();
          // Detach up to `ACTIVITY_MAX_INTENTS`, stopping before an opposite-
          // direction state change (`mark_through` <-> `mark_unread`) on the
          // same scope so read position settles before a following unread flag
          // (or vice versa). Same-direction marks and independent `mark_read`
          // receipts still batch up to `ACTIVITY_MAX_INTENTS`.
          const scopeDir = new Map<string, "read" | "unread">();
          let take = 0;
          while (take < this.held.length && take < ACTIVITY_MAX_INTENTS) {
            const entry = this.held[take] as HeldIntent;
            const dir =
              entry.intent.type === "mark_through"
                ? "read"
                : entry.intent.type === "mark_unread"
                  ? "unread"
                  : undefined;
            if (dir) {
              const scopeKey = scopeKeyOf(entry.intent.target);
              const prev = scopeDir.get(scopeKey);
              if (prev && prev !== dir) break;
              scopeDir.set(scopeKey, dir);
            }
            take++;
          }
          const batch = this.held.splice(0, Math.max(1, take));
          this.heldInFlight = batch;
          const intents = batch.map((entry) => entry.intent);
          const dispatchedAt = this.now();
          const { outcomes, rows, error } = await this.write(intents);
          if (this.closed || epoch !== this.epoch) {
            this.heldInFlight = [];
            return;
          }
          const retry: HeldIntent[] = [];
          const settledIds = new Set<string>();
          const settledApplied: ReadIntent[] = [];
          // Keep send order intact, but do not re-light `this.list` (or totals)
          // when an applied `mark_unread` already has a later same-scope
          // `mark_through` queued in `this.held` whose preview may have moved.
          const laterThrough = new Set<string>();
          for (const queued of this.held) {
            if (queued.intent.type === "mark_through") {
              laterThrough.add(scopeKeyOf(queued.intent.target));
            }
          }
          for (let at = 0; at < batch.length; at++) {
            const entry = batch[at] as HeldIntent;
            const outcome = outcomes[at];
            if (outcome === "unknown") {
              retry.push(entry);
            } else {
              settledIds.add(entry.id);
              if (outcome === "applied" && this.list.matches(entry)) {
                const suppressedUnread =
                  entry.intent.type === "mark_unread" &&
                  laterThrough.has(scopeKeyOf(entry.intent.target));
                if (!suppressedUnread) {
                  this.list.intend(entry.intent);
                  settledApplied.push(entry.intent);
                }
              }
            }
          }
          this.heldInFlight = [];
          if (retry.length) {
            this.held.unshift(...retry);
            if (this.held.length > MAX_HELD_INTENTS) {
              const drop = this.held.length - MAX_HELD_INTENTS;
              const dropped = this.held.splice(0, drop);
              this.heldDropped += drop;
              for (const entry of dropped) settledIds.add(entry.id);
            }
          }
          if (settledIds.size) this.persistFlags({ removeHeldIds: settledIds });
          if (settledApplied.length) {
            this.recordAppliedSettleStart(
              settledApplied,
              settledApplied.map(() => "applied" as const),
              dispatchedAt,
            );
          }
          for (const row of rows) this.list.put(row, true);
          this.list.trim();
          this.recordSettleDone(rows);
          this.persist();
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
        if (
          !this.closed &&
          epoch === this.epoch &&
          !this.held.length &&
          !this.heldInFlight.length
        )
          void this.sync();
      } finally {
        if (epoch === this.epoch) {
          this.heldInFlight = [];
          this.flushingHeld = false;
        }
        if (
          !this.closed &&
          this.writesOpen &&
          this.held.length &&
          !this.flushingHeld &&
          this.heldRetryTimer === undefined
        ) {
          this.flushHeld();
        }
      }
    };
    const result = this.writing.then(job);
    this.writing = result.catch(() => {});
  }

  /** Sends marks one request at a time, in the order asked: their rows change
   * at once, and a mark the relay did not apply is undone. Until both
   * `carried` and `nipRsSettled` are true (or while earlier held marks are
   * still draining), intents wait in an ordered bounded queue (cap
   * `MAX_HELD_INTENTS`, dropping oldest) and only overlay `snapshot()`, never
   * mutating the persisted list; `send` returns right after queueing. A `since`
   * read afterwards brings the totals the write changed. A mark asked for
   * before a `clear` sends nothing after it. */
  send = async (
    intents: readonly ReadIntent[],
    captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
  ) => {
    if (this.closed || !intents.length) return;
    const epoch = this.epoch;
    if (
      !this.writesOpen ||
      this.held.length > 0 ||
      this.heldInFlight.length > 0
    ) {
      const added: HeldIntent[] = [];
      const queuedAt = this.now();
      for (const intent of intents) {
        const snap = captured?.get(intent);
        const current = snap ? undefined : this.list.rowFor(intent);
        added.push({
          id: nextHeldId(),
          intent,
          at: snap ? snap.at : current?.at,
          previewId: snap
            ? snap.previewId
            : current
              ? (current.preview?.id ?? null)
              : undefined,
          queuedAt,
        });
      }
      this.held.push(...added);
      const droppedIds = new Set<string>();
      if (this.held.length > MAX_HELD_INTENTS) {
        const drop = this.held.length - MAX_HELD_INTENTS;
        const dropped = this.held.splice(0, drop);
        this.heldDropped += drop;
        for (const entry of dropped) droppedIds.add(entry.id);
      }
      this.scheduleHeldPersist(added, droppedIds);
      this.healthSeq++;
      this.emit();
      if (this.writesOpen && this.heldRetryTimer === undefined)
        this.flushHeld();
      return;
    }
    if (intents.length <= ACTIVITY_MAX_INTENTS) {
      const before = intents.map((intent) =>
        this.applyIfCurrent(intent, captured),
      );
      this.emit();
      const job = async () => {
        if (this.closed || epoch !== this.epoch) return;
        await this.post(intents, before);
      };
      const result = this.writing.then(job);
      this.writing = result.catch(() => {});
      await result;
    } else {
      await this.enqueueWrite(epoch, intents, captured);
    }
    if (!this.closed && epoch === this.epoch) void this.sync();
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
        for (const row of rows) this.list.put(row, true);
        this.list.trim();
        this.persist();
        this.emit();
        collected.push(...outcomes);
        if (failed || retryAfterMs > 0) {
          const remaining = intents.length - (at + batch.length);
          for (let i = 0; i < remaining; i++) collected.push("unknown");
          return {
            outcomes: collected,
            retryAfterMs,
            failed: true,
            sinceReadStarted: this.sinceStarted,
          };
        }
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

  /** Access changed: forget the list and any held marks. Reads and writes in
   * flight are dropped when they land, and the next read starts from page one. */
  clear() {
    this.epoch++;
    this.refreshed = false;
    if (this.held.length) this.healthSeq++;
    this.held = [];
    this.heldInFlight = [];
    this.flushingHeld = false;
    this.heldFailures = 0;
    clearTimeout(this.heldRetryTimer);
    this.heldRetryTimer = undefined;
    this.settleStarted.clear();
    this.list = new ActivityList();
    this.status = "empty";
    this.storage.clear();
    this.persistFlags({ clearAllHeld: true });
    this.failures = 0;
    this.retryAt = 0;
    clearTimeout(this.retryTimer);
    this.emit();
  }

  dispose() {
    if (this.closed) return;
    this.flushPendingHeldPersist();
    this.closed = true;
    this.held = [];
    this.heldInFlight = [];
    clearTimeout(this.heldRetryTimer);
    this.heldRetryTimer = undefined;
    this.settleStarted.clear();
    clearTimeout(this.retryTimer);
    this.lifetime.abort();
    this.listeners.clear();
  }
}

export const createActivityStore = (options: ActivityStoreOptions) =>
  new ActivityStore(options);
