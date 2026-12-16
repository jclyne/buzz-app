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
/** Coalescing window for rapid `send()` bursts once the write hold is open, so
 * consecutive marks share a single `POST /me/read-state` batch. */
export const WRITE_COALESCE_MS = 250;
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

const HEX_64 = /^[0-9a-f]{64}$/;
/** Restored persisted held marks older than 24 hours are dropped at startup so
 * stale offline marks never replay days later. */
export const HELD_MAX_AGE_MS = 24 * 60 * 60_000;
/** Reject persisted `queuedAt` timestamps further than 5 minutes in the future. */
const FUTURE_CLOCK_SKEW_MS = 5 * 60_000;
const HELD_ID_MAX_LEN = 128;
/** Persist only marks queued while writes are held behind carryover/NIP-RS
 * (`duringHold`). Marks made with writes open run through the unified
 * in-memory retrying queue and are never persisted to disk, avoiding
 * cross-window/restart replay races on open writes. */
const isPersistableHeld = (intent: ReadIntent) =>
  intent.type === "mark_through" ||
  intent.type === "mark_read" ||
  intent.type === "mark_unread";
const shouldPersistHeld = (entry: HeldIntent) =>
  entry.duringHold === true && isPersistableHeld(entry.intent);
let heldNonce = 0;
const nextHeldId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `h-${Date.now()}-${++heldNonce}-${Math.random().toString(36).slice(2, 10)}`;

const scopeKeyOf = (target: ActivityTarget) =>
  `${target.channelId}/${target.rootId ?? ""}`;

/** Leading write-counter segment of a `/buzz/v1` marker (`<seq>.<micros>`):
 * advances when any device commits a read-state write, stays unchanged when a
 * `since` read merely repeats a row inside the 30 s commit-skew window. */
function parseMarkerSeq(marker: string | null): string | undefined {
  if (!marker) return undefined;
  const dot = marker.indexOf(".");
  return dot >= 0 ? marker.slice(0, dot) : marker;
}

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
  let intent: ReadIntent;
  if (intentObj.type === "mark_through" || intentObj.type === "mark_read") {
    if (
      typeof intentObj.messageId !== "string" ||
      !HEX_64.test(intentObj.messageId)
    )
      return;
    intent = {
      type: intentObj.type,
      target,
      messageId: intentObj.messageId,
    };
  } else if (intentObj.type === "mark_unread") {
    if (
      intentObj.messageId !== undefined &&
      (typeof intentObj.messageId !== "string" ||
        !HEX_64.test(intentObj.messageId))
    )
      return;
    intent =
      typeof intentObj.messageId === "string"
        ? { type: "mark_unread", target, messageId: intentObj.messageId }
        : { type: "mark_unread", target };
  } else {
    return;
  }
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
  const unread = typeof entry.unread === "boolean" ? entry.unread : undefined;
  const duringHold = entry.duringHold === true ? true : undefined;
  const postWritePending = entry.postWritePending === true ? true : undefined;
  const attempts =
    typeof entry.attempts === "number" &&
    Number.isInteger(entry.attempts) &&
    entry.attempts > 0 &&
    entry.attempts < MAX_HELD_ATTEMPTS
      ? entry.attempts
      : undefined;
  return {
    id: entry.id,
    intent,
    at,
    previewId,
    ...(unread !== undefined ? { unread } : {}),
    ...(duringHold ? { duringHold } : {}),
    ...(postWritePending ? { postWritePending } : {}),
    queuedAt: entry.queuedAt,
    ...(attempts !== undefined ? { attempts } : {}),
  };
}

function loadFlags(storage?: ActivityFlagStorage): {
  carried: boolean;
  mutesMoved: boolean;
} {
  try {
    const raw = storage?.load() as Record<string, unknown> | null | undefined;
    if (raw?.v !== 1) return { carried: false, mutesMoved: false };
    return {
      carried: raw.carried === true,
      mutesMoved: raw.mutesMoved === true,
    };
  } catch {
    return { carried: false, mutesMoved: false };
  }
}

function loadQueue(
  queueStorage?: ActivityFlagStorage,
  legacyFlagsStorage?: ActivityFlagStorage,
  startupNow?: number,
): {
  pendingMutes: Map<string, "muted" | "default">;
  held: HeldIntent[];
  droppedIds: string[];
  migratedLegacy: boolean;
} {
  const empty = {
    pendingMutes: new Map<string, "muted" | "default">(),
    held: [] as HeldIntent[],
    droppedIds: [] as string[],
    migratedLegacy: false,
  };
  try {
    const queueRaw = queueStorage?.load() as
      | Record<string, unknown>
      | null
      | undefined;
    let raw = queueRaw?.v === 1 ? queueRaw : undefined;
    let migratedLegacy = false;
    if (!raw && legacyFlagsStorage) {
      const legacy = legacyFlagsStorage.load() as
        | Record<string, unknown>
        | null
        | undefined;
      if (
        legacy?.v === 1 &&
        (legacy.pendingMutes !== undefined || legacy.held !== undefined)
      ) {
        raw = legacy;
        migratedLegacy = !!queueStorage;
      }
    }
    if (!raw) return empty;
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
          held.push({ ...parsed, duringHold: true, restored: true });
        } else {
          held.push(parsed);
        }
      }
      if (held.length > LIST_MAX_ROWS)
        held.splice(0, held.length - LIST_MAX_ROWS);
    }
    return {
      pendingMutes,
      held,
      droppedIds,
      migratedLegacy,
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
  /** Coalescing delay before flushing queued writes once open (default
   * `WRITE_COALESCE_MS`; 0 flushes immediately). */
  writeCoalesceMs?: number;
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

type HeldIntent = Readonly<{
  id: string;
  intent: ReadIntent;
  at: number | undefined;
  previewId: string | null | undefined;
  unread?: boolean | undefined;
  /** True when queued while writes were held behind carryover/NIP-RS settle
   * (retried without the open-write attempt cap). */
  duringHold?: true | undefined;
  /** True when an earlier local write had not yet been folded into the saved
   * `since` marker when this mark was queued. */
  postWritePending?: true | undefined;
  queuedAt: number;
  attempts?: number | undefined;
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
  private readonly writeCoalesceMs: number;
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
  private readonly _pendingMutes = new Map<string, "muted" | "default">();
  private readonly clearedPendingMutes = new Set<string>();
  private flagsOwed = false;
  private queueOwed = false;
  private nipRsSettled: boolean;
  private readonly pendingPersistAdded: HeldIntent[] = [];
  private readonly pendingPersistRemoved = new Set<string>();
  private heldPersistScheduled = false;
  private held: HeldIntent[] = [];
  private heldInFlight: HeldIntent[] = [];
  private heldDropped = 0;
  private heldFailures = 0;
  private heldRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  private postWriteSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private staleSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private staleSyncAt = 0;
  private flushingHeld = false;
  /** IDs of held entries known to be persisted in shared queue storage (either
   * restored at startup or saved by this window), so another window removing an
   * ID after acknowledging it prevents duplicate sends here. */
  private readonly persistedHeldIds = new Set<string>();
  /** Scope keys (`channelId/rootId`) reported changed by `since` reads since
   * startup while restored marks remain unchecked. */
  private readonly restoredSinceChanged = new Set<string>();
  /** Scope keys explicitly removed via `page.removed` since startup. */
  private readonly restoredRemovedScopes = new Set<string>();
  /** True only when a non-reset `since` read from the saved marker has landed
   * since startup, so restored marks can be verified against relay changes
   * (restored marks are dropped after a full fill or reset). */
  private restoredRefreshedBySince = false;
  /** Latest `readSeq` (`since` or `fill`) that updated each row key, preventing
   * a slower POST's echoed rows from overwriting a newer `since` read. */
  private readonly rowReadSeq = new Map<string, number>();
  /** True after a local write succeeds until the next `since` read refreshes
   * `this.list.marker`. */
  private dirtySinceMarker = false;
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
    writeCoalesceMs = WRITE_COALESCE_MS,
    postWriteSyncDebounceMs = POST_WRITE_SYNC_DEBOUNCE_MS,
  }: ActivityStoreOptions) {
    this.host = host;
    this.storage = storage;
    this.now = now ?? Date.now;
    this.random = random ?? Math.random;
    this.writeCoalesceMs = Math.max(0, writeCoalesceMs);
    this.postWriteSyncDebounceMs = Math.max(0, postWriteSyncDebounceMs);
    const flags = loadFlags(storage.flags);
    const queue = loadQueue(storage.queue, storage.flags, this.now());
    this.carried = carried ?? flags.carried;
    this.mutesMoved = flags.mutesMoved;
    for (const [id, state] of queue.pendingMutes)
      this._pendingMutes.set(id, state);
    this.held = queue.held;
    for (const entry of queue.held) this.persistedHeldIds.add(entry.id);
    this.heldDropped = queue.droppedIds.length;
    if (queue.droppedIds.length || queue.migratedLegacy) {
      this.persistQueue(
        queue.droppedIds.length
          ? { removeHeldIds: new Set(queue.droppedIds) }
          : undefined,
      );
      if (queue.migratedLegacy) this.persistFlags();
    }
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
    this.persistQueue();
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
    this.persistQueue();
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

  /** Resolves once initial async storage hydration completes (immediately when
   * storage loaded synchronously or has already hydrated). */
  whenHydrated = (): Promise<void> => this.hydrated ?? Promise.resolve();

  /** Snapshot of all currently held intent IDs (in-flight and queued) so
   * carryover can drop any `mark_through` queued before carry was computed,
   * whether restored or queued in the same session, without dropping a read
   * made after carry was computed. */
  currentHeldIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const entry of this.heldInFlight) ids.add(entry.id);
    for (const entry of this.held) ids.add(entry.id);
    return ids;
  }

  /** Marks one-time NIP-RS carryover done, drops any held `mark_through` on a
   * scope carryover just carried as unread when queued before the carry was
   * computed (restored or same-session), persists the flag, and opens the
   * write hold once NIP-RS has settled. */
  settleCarryover(
    carriedScopes?: ReadonlySet<string>,
    preCarryHeldIds?: ReadonlySet<string>,
  ) {
    if (this.closed || this.carried) return;
    this.carried = true;
    const dropped = new Set<string>();
    if (carriedScopes?.size && this.held.length) {
      this.held = this.held.filter((entry) => {
        const queuedBeforeCarry =
          preCarryHeldIds === undefined ||
          entry.restored === true ||
          preCarryHeldIds.has(entry.id);
        if (
          queuedBeforeCarry &&
          entry.intent.type === "mark_through" &&
          carriedScopes.has(scopeKeyOf(entry.intent.target))
        ) {
          dropped.add(entry.id);
          return false;
        }
        return true;
      });
    }
    this.persistFlags();
    if (dropped.size) this.persistQueue({ removeHeldIds: dropped });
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

  private queueStorage(): ActivityFlagStorage | undefined {
    return this.storage.queue ?? this.storage.flags;
  }

  /** Coalesces rapid held `send()` calls in the same microtask into one
   * queue-storage write so a burst of dwell reads does not re-serialize the
   * entire held queue synchronously on every call. */
  private scheduleHeldPersist(
    added: readonly HeldIntent[],
    removed: ReadonlySet<string>,
  ) {
    if (this.closed || !this.queueStorage()) return;
    for (const entry of added) {
      if (shouldPersistHeld(entry)) this.pendingPersistAdded.push(entry);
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
      !this.queueStorage() ||
      (!this.pendingPersistAdded.length && !this.pendingPersistRemoved.size)
    )
      return;
    const added = this.pendingPersistAdded.splice(0);
    const removed = new Set(this.pendingPersistRemoved);
    this.pendingPersistRemoved.clear();
    this.persistQueue({ addedHeld: added, removeHeldIds: removed });
  }

  private persistFlags() {
    if (this.closed || !this.storage.flags) return;
    const saved = loadFlags(this.storage.flags);
    // When `storage.queue` is absent (legacy test mocks), preserve queue fields
    // on `storage.flags`; otherwise keep `flags` strictly `{ v, carried, mutesMoved }`.
    const legacy = !this.storage.queue
      ? loadQueue(undefined, this.storage.flags)
      : undefined;
    const pendingMutes =
      legacy && legacy.pendingMutes.size > 0
        ? Object.fromEntries(legacy.pendingMutes)
        : undefined;
    const ok = this.storage.flags.save({
      v: 1,
      carried: this.carried || saved.carried,
      mutesMoved: this.mutesMoved || saved.mutesMoved,
      ...(pendingMutes ? { pendingMutes } : {}),
      ...(legacy?.held.length ? { held: legacy.held } : {}),
    });
    this.flagsOwed = !ok;
  }

  private persistQueue(options?: {
    addedHeld?: readonly HeldIntent[];
    updatedHeld?: readonly HeldIntent[];
    removeHeldIds?: ReadonlySet<string>;
  }) {
    const target = this.queueStorage();
    if (this.closed || !target) return;
    const bufferedAdded = this.pendingPersistAdded.splice(0);
    const bufferedRemoved = new Set(this.pendingPersistRemoved);
    this.pendingPersistRemoved.clear();
    const saved = loadQueue(this.storage.queue, this.storage.flags);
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
    const updatedById = new Map<string, HeldIntent>();
    for (const entry of options?.updatedHeld ?? []) {
      if (shouldPersistHeld(entry)) updatedById.set(entry.id, entry);
    }
    const merged: Omit<HeldIntent, "restored">[] = [];
    const seenIds = new Set<string>();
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
      const effective = updatedById.get(entry.id) ?? entry;
      if (seenIds.has(effective.id)) continue;
      merged.push(stripRestored(effective));
      seenIds.add(effective.id);
    }
    const additions = [
      ...(this.queueOwed
        ? [...this.heldInFlight, ...this.held].filter(shouldPersistHeld)
        : []),
      ...bufferedAdded,
      ...(options?.addedHeld ?? []),
      // Only append `updatedHeld` entries that were never persisted before;
      // an already-persisted ID missing from `saved.held` was settled by
      // another window and must never be recreated by a late retry.
      ...(options?.updatedHeld ?? []).filter(
        (entry) => !this.persistedHeldIds.has(entry.id),
      ),
    ];
    for (const entry of additions) {
      if (!shouldPersistHeld(entry) || removed(entry.id)) continue;
      if (seenIds.has(entry.id)) continue;
      merged.push(stripRestored(entry));
      seenIds.add(entry.id);
    }
    // Cap persisted held-behind-move entries at MAX_HELD_INTENTS.
    if (merged.length > MAX_HELD_INTENTS)
      merged.splice(0, merged.length - MAX_HELD_INTENTS);
    const payload = this.storage.queue
      ? {
          v: 1,
          ...(pendingMutes ? { pendingMutes } : {}),
          ...(merged.length ? { held: merged } : {}),
        }
      : {
          v: 1,
          carried: this.carried || loadFlags(this.storage.flags).carried,
          mutesMoved:
            this.mutesMoved || loadFlags(this.storage.flags).mutesMoved,
          ...(pendingMutes ? { pendingMutes } : {}),
          ...(merged.length ? { held: merged } : {}),
        };
    const ok = target.save(payload);
    this.queueOwed = !ok;
    if (ok) {
      this.clearedPendingMutes.clear();
      for (const id of bufferedRemoved) this.persistedHeldIds.delete(id);
      if (options?.removeHeldIds) {
        for (const id of options.removeHeldIds)
          this.persistedHeldIds.delete(id);
      }
      for (const entry of merged) this.persistedHeldIds.add(entry.id);
    }
  }

  private persist(saveList = true) {
    if (this.closed) return;
    if (this.flagsOwed) this.persistFlags();
    if (this.queueOwed) this.persistQueue();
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
   * fresh one from page one. */
  private async readOnce(list: ActivityList) {
    const readSeq = ++this.readSeq;
    if (list.marker !== null) {
      const prevMarkerSeq = parseMarkerSeq(list.marker);
      const seq = ++this.sinceStarted;
      const page = await this.readPage({ since: list.marker });
      if (!page.reset) {
        const dirty =
          page.rows.length > 0 ||
          page.removed.length > 0 ||
          page.totals !== null;
        const nextMarkerSeq = parseMarkerSeq(page.marker);
        const markerSeqChanged =
          prevMarkerSeq === undefined ||
          nextMarkerSeq === undefined ||
          prevMarkerSeq !== nextMarkerSeq;
        list.apply(page);
        return {
          list,
          sinceSeq: seq,
          readSeq,
          kind: "since" as const,
          resets: 0,
          changedRows: page.rows,
          removedEntries: page.removed,
          markerSeqChanged,
          dirty,
        };
      }
      return {
        list: await this.fill(),
        sinceSeq: undefined,
        readSeq,
        kind: "fill" as const,
        resets: 1,
        changedRows: undefined,
        removedEntries: undefined,
        markerSeqChanged: false,
        dirty: true,
      };
    }
    return {
      list: await this.fill(),
      sinceSeq: undefined,
      readSeq,
      kind: "fill" as const,
      resets: 0,
      changedRows: undefined,
      removedEntries: undefined,
      markerSeqChanged: false,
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
        list: next,
        sinceSeq,
        readSeq,
        kind,
        resets,
        changedRows,
        removedEntries,
        markerSeqChanged,
        dirty,
      } = await this.readOnce(this.list);
      // Cleared or closed meanwhile: this read was for what came before.
      if (this.closed || epoch !== this.epoch) return;
      this.list = next;
      if (changedRows) {
        for (const row of changedRows) {
          this.rowReadSeq.set(activityRowKey(row), readSeq);
        }
        if (removedEntries?.length) {
          for (const entry of removedEntries) {
            // Keep `readSeq` on removed keys so a slower POST echo cannot
            // re-insert a row that a newer `since` read already removed.
            this.rowReadSeq.set(activityRowKey(entry), readSeq);
          }
        }
        if (this.held.some((entry) => entry.restored)) {
          this.restoredRefreshedBySince = true;
          // Only mark rows as changed by another device when the relay write
          // counter (`seq`) advanced; rows repeated inside the 30 s commit-skew
          // overlap with an unchanged `seq` are decided by row field comparison.
          if (markerSeqChanged) {
            for (const row of changedRows) {
              this.restoredSinceChanged.add(
                row.kind === "thread"
                  ? `${row.channelId}/${row.id}`
                  : `${row.channelId}/`,
              );
            }
          }
          for (const entry of removedEntries ?? []) {
            const removedKey =
              entry.kind === "thread" ? `*/${entry.id}` : `${entry.id}/`;
            this.restoredSinceChanged.add(removedKey);
            this.restoredRemovedScopes.add(removedKey);
          }
        }
      } else {
        this.restoredRefreshedBySince = false;
        this.rowReadSeq.clear();
        for (const row of this.list.rows.values()) {
          this.rowReadSeq.set(activityRowKey(row), readSeq);
        }
      }
      this.dirtySinceMarker = false;
      this.readCounts.reset += resets;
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
      if (
        this.writesOpen &&
        this.held.length &&
        this.heldRetryTimer === undefined &&
        this.coalesceTimer === undefined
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

  /** Immediately persists buffered queue entries and dispatches any queued
   * open writes (used on `pagehide` so marks waiting in the coalesce window go
   * out before the tab closes). */
  flushNow = () => {
    if (this.closed) return;
    this.flushPendingHeldPersist();
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
    if (
      this.writesOpen &&
      this.held.length &&
      !this.flushingHeld &&
      this.heldRetryTimer === undefined
    ) {
      this.flushHeld();
    }
  };

  /** Whether a startup-restored mark is superseded by newer relay state
   * observed on this session's fresh `since` read. Drops restored marks after a
   * full fill or reset (where no `since` diff exists) or when `postWritePending`
   * was set, and tracks projected per-scope state `{ unread, throughId }` so
   * both distinct `mark_through` anchors and ordered `mark_through ->
   * mark_unread` pairs survive. */
  private isRestoredStale(
    entry: HeldIntent,
    projected: ReadonlyMap<string, { unread: boolean; throughId?: string }>,
  ): boolean {
    if (!this.restoredRefreshedBySince || entry.postWritePending) return true;
    const scopeKey = scopeKeyOf(entry.intent.target);
    const threadRemovedKey = entry.intent.target.rootId
      ? `*/${entry.intent.target.rootId}`
      : undefined;
    const row = this.list.rowFor(entry.intent);
    const wasRemoved =
      this.restoredRemovedScopes.has(scopeKey) ||
      (threadRemovedKey !== undefined &&
        this.restoredRemovedScopes.has(threadRemovedKey));
    if (entry.intent.type === "mark_read") {
      // A per-message mention receipt is independent of later unrelated posts
      // in the same channel; drop only when the scope was removed or read as a
      // whole on another device.
      if (wasRemoved || (!row && entry.at !== undefined)) return true;
      if (row && !row.unread && entry.unread === true) return true;
      return false;
    }
    if (
      this.restoredSinceChanged.has(scopeKey) ||
      (threadRemovedKey !== undefined &&
        this.restoredSinceChanged.has(threadRemovedKey))
    )
      return true;
    if (!row) return entry.at !== undefined;
    const prev = projected.get(scopeKey);
    const effectiveUnread = prev ? prev.unread : row.unread;
    if (entry.intent.type === "mark_through") {
      // Drop as already read only when no earlier surviving restored mark_through
      // put the scope in read state, or when the exact same anchor was already kept.
      if (
        !effectiveUnread &&
        (prev?.throughId === undefined ||
          prev.throughId === entry.intent.messageId)
      )
        return true;
    }
    if (entry.intent.type === "mark_unread" && effectiveUnread) return true;
    if (entry.at !== undefined) {
      if (row.at !== entry.at) return true;
    } else if (row.at > Math.floor(entry.queuedAt / 1000)) {
      return true;
    }
    if (
      entry.previewId !== undefined &&
      (row.preview?.id ?? null) !== entry.previewId
    )
      return true;
    if (entry.unread !== undefined && row.unread !== entry.unread) return true;
    return false;
  }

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

  /** Drops any locally queued entry whose already-persisted ID is no longer in
   * shared queue storage (settled or dropped by another window). */
  private prunePeerSettledHeld() {
    if (!this.queueStorage()) return;
    const saved = loadQueue(this.storage.queue, this.storage.flags);
    const storedIds = new Set(saved.held.map((entry) => entry.id));
    const beforeLen = this.held.length;
    this.held = this.held.filter(
      (entry) =>
        !this.persistedHeldIds.has(entry.id) || storedIds.has(entry.id),
    );
    if (this.held.length !== beforeLen) {
      this.healthSeq++;
      this.emit();
    }
  }

  private flushHeld() {
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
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
      let waitForRefresh = false;
      try {
        while (
          !this.closed &&
          epoch === this.epoch &&
          this.writesOpen &&
          this.held.length
        ) {
          this.flushPendingHeldPersist();
          // Re-read shared queue storage before each batch so entries already
          // settled or dropped by another window are never sent a second time.
          this.prunePeerSettledHeld();
          if (!this.held.length) break;
          // Before sending any startup-restored mark, make sure a fresh relay
          // read has landed this session and drop any mark whose row changed
          // on the relay after it was queued.
          if (this.held.some((entry) => entry.restored)) {
            if (this.reading) await this.reading;
            if (!this.refreshed && !this.closed && epoch === this.epoch)
              await this.sync();
            if (this.closed || epoch !== this.epoch || !this.writesOpen) return;
            if (!this.refreshed) {
              // Yield until `readAndApply()` succeeds after backoff instead of
              // immediately re-entering `flushHeld()` from `finally`.
              waitForRefresh = true;
              return;
            }
            // Re-check shared queue storage after awaiting the refresh so an
            // ID settled by another window while our refresh was in flight is
            // dropped before dispatch.
            this.prunePeerSettledHeld();
            if (!this.held.length) break;
            const staleIds = new Set<string>();
            const projected = new Map<
              string,
              { unread: boolean; throughId?: string }
            >();
            this.held = this.held
              .filter((entry) => {
                if (!entry.restored) return true;
                if (this.isRestoredStale(entry, projected)) {
                  staleIds.add(entry.id);
                  return false;
                }
                if (entry.intent.type === "mark_through") {
                  projected.set(scopeKeyOf(entry.intent.target), {
                    unread: false,
                    throughId: entry.intent.messageId,
                  });
                } else if (entry.intent.type === "mark_unread") {
                  projected.set(scopeKeyOf(entry.intent.target), {
                    unread: true,
                  });
                }
                return true;
              })
              .map((entry) =>
                entry.restored ? { ...entry, restored: undefined } : entry,
              );
            this.restoredSinceChanged.clear();
            this.restoredRemovedScopes.clear();
            this.restoredRefreshedBySince = false;
            if (staleIds.size) {
              this.persistQueue({ removeHeldIds: staleIds });
              this.healthSeq++;
              this.emit();
            }
            if (!this.held.length) break;
          }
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
          const readSeqAtDispatch = this.readSeq;
          const { outcomes, rows, terminal, error } = await this.write(intents);
          if (this.closed || epoch !== this.epoch) {
            this.heldInFlight = [];
            return;
          }
          const retry: HeldIntent[] = [];
          const settledIds = new Set<string>();
          const settledApplied: ReadIntent[] = [];
          let anyApplied = false;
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
              if (terminal) {
                settledIds.add(entry.id);
                this.heldDropped++;
                this.healthSeq++;
              } else if (entry.duringHold) {
                // Marks queued behind the carryover hold retry without limit.
                retry.push(entry);
              } else {
                const attempts = (entry.attempts ?? 0) + 1;
                if (attempts >= MAX_HELD_ATTEMPTS) {
                  settledIds.add(entry.id);
                  this.heldDropped++;
                  this.healthSeq++;
                } else {
                  retry.push({ ...entry, attempts });
                }
              }
            } else {
              settledIds.add(entry.id);
              if (outcome === "applied") {
                anyApplied = true;
                const currentRow = this.list.rowFor(entry.intent);
                const newerRead =
                  currentRow !== undefined &&
                  (this.rowReadSeq.get(activityRowKey(currentRow)) ?? 0) >
                    readSeqAtDispatch;
                if (!newerRead && this.list.matches(entry)) {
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
          }
          if (anyApplied || rows.length) this.dirtySinceMarker = true;
          this.heldInFlight = [];
          // Drop any retry entry whose ID was already settled and removed from
          // shared storage by another window while our request was in flight.
          let liveRetry = retry;
          if (liveRetry.length && this.queueStorage()) {
            const saved = loadQueue(this.storage.queue, this.storage.flags);
            const storedIds = new Set(saved.held.map((entry) => entry.id));
            liveRetry = liveRetry.filter(
              (entry) =>
                !this.persistedHeldIds.has(entry.id) || storedIds.has(entry.id),
            );
          }
          if (liveRetry.length) {
            this.held.unshift(...liveRetry);
            if (!this.writesOpen && this.held.length > MAX_HELD_INTENTS) {
              const drop = this.held.length - MAX_HELD_INTENTS;
              const dropped = this.held.splice(0, drop);
              this.heldDropped += drop;
              for (const entry of dropped) settledIds.add(entry.id);
            }
          }
          if (settledIds.size || liveRetry.length) {
            this.persistQueue({
              ...(settledIds.size ? { removeHeldIds: settledIds } : {}),
              ...(liveRetry.length ? { updatedHeld: liveRetry } : {}),
            });
          }
          if (settledApplied.length) {
            this.recordAppliedSettleStart(
              settledApplied,
              settledApplied.map(() => "applied" as const),
              dispatchedAt,
            );
          }
          const appliedRows = this.applyEchoedRows(rows, readSeqAtDispatch);
          this.list.trim();
          this.recordSettleDone(appliedRows);
          if (appliedRows.length || settledApplied.length) this.persist();
          this.emit();
          if (liveRetry.length) {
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
          this.schedulePostWriteSync(epoch);
      } finally {
        if (epoch === this.epoch) {
          this.heldInFlight = [];
          this.flushingHeld = false;
        }
        if (
          !this.closed &&
          !waitForRefresh &&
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

  /** Queues every mark through the single ordered write queue (capped at
   * `MAX_HELD_INTENTS` only while writes are held behind carryover/NIP-RS) and
   * overlays it onto `snapshot()` without mutating the confirmed list before
   * relay confirmation. Once open, `mark_unread` dispatches immediately while
   * rapid read marks coalesce within `writeCoalesceMs` (flushing at once at
   * `ACTIVITY_MAX_INTENTS`), retry `unknown`/transient failures (without limit
   * for held-behind-move marks, up to `MAX_HELD_ATTEMPTS` for open marks), and
   * drop terminal HTTP 400/404 responses without stalling later marks. */
  send = async (
    intents: readonly ReadIntent[],
    captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
  ) => {
    if (this.closed || !intents.length) return;
    const added: HeldIntent[] = [];
    const queuedAt = this.now();
    const duringHold = !this.writesOpen ? true : undefined;
    const postWritePending = this.dirtySinceMarker ? true : undefined;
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
        ...(current !== undefined ? { unread: current.unread } : {}),
        ...(duringHold ? { duringHold } : {}),
        ...(postWritePending ? { postWritePending } : {}),
        queuedAt,
      });
    }
    this.held.push(...added);
    const droppedIds = new Set<string>();
    if (!this.writesOpen && this.held.length > MAX_HELD_INTENTS) {
      const drop = this.held.length - MAX_HELD_INTENTS;
      const dropped = this.held.splice(0, drop);
      this.heldDropped += drop;
      for (const entry of dropped) droppedIds.add(entry.id);
    }
    this.scheduleHeldPersist(added, droppedIds);
    this.healthSeq++;
    this.emit();
    if (!this.writesOpen || this.heldRetryTimer !== undefined) return;
    const immediate =
      this.writeCoalesceMs <= 0 ||
      this.held.length >= ACTIVITY_MAX_INTENTS ||
      intents.some((intent) => intent.type === "mark_unread");
    if (immediate) {
      const alreadyFlushing = this.flushingHeld;
      this.flushHeld();
      if (this.writeCoalesceMs <= 0 && !alreadyFlushing) await this.writing;
      return;
    }
    if (!this.flushingHeld && this.coalesceTimer === undefined) {
      this.coalesceTimer = setTimeout(() => {
        this.coalesceTimer = undefined;
        this.flushHeld();
      }, this.writeCoalesceMs);
    }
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
        if (outcomes.some((outcome) => outcome === "applied") || rows.length)
          this.dirtySinceMarker = true;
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

  /** Forgets the cached list so the next read starts from page one. By default
   * (access revocation / reset) also drops this window's queued marks while
   * keeping peer windows' persisted marks intact; pass `{ keepQueued: true }`
   * for user Clear cache so unsent marks survive and keep retrying. */
  clear(options?: Readonly<{ keepQueued?: boolean }>) {
    const keepQueued = options?.keepQueued === true;
    this.epoch++;
    this.refreshed = false;
    this.lastReadSuccessAt = 0;
    const ownIds = keepQueued
      ? new Set<string>()
      : new Set([...this.heldInFlight, ...this.held].map((entry) => entry.id));
    if (keepQueued) {
      if (this.heldInFlight.length) {
        this.held.unshift(...this.heldInFlight);
        this.heldInFlight = [];
      }
      this.flushPendingHeldPersist();
    } else {
      if (this.held.length) this.healthSeq++;
      this.held = [];
      this.heldInFlight = [];
    }
    this.flushingHeld = false;
    this.heldFailures = 0;
    clearTimeout(this.heldRetryTimer);
    this.heldRetryTimer = undefined;
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
    clearTimeout(this.postWriteSyncTimer);
    this.postWriteSyncTimer = undefined;
    clearTimeout(this.staleSyncTimer);
    this.staleSyncTimer = undefined;
    this.staleSyncAt = 0;
    this.rowReadSeq.clear();
    this.restoredSinceChanged.clear();
    this.restoredRemovedScopes.clear();
    this.restoredRefreshedBySince = false;
    this.dirtySinceMarker = false;
    this.settleStarted.clear();
    this.list = new ActivityList();
    this.status = "empty";
    void Promise.resolve(this.storage.clear()).catch(() => {});
    if (!keepQueued && (ownIds.size || this.pendingPersistAdded.length)) {
      for (const entry of this.pendingPersistAdded) ownIds.add(entry.id);
      this.pendingPersistAdded.length = 0;
      for (const id of ownIds) this.persistedHeldIds.delete(id);
      this.persistQueue({ removeHeldIds: ownIds });
    }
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
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
    clearTimeout(this.postWriteSyncTimer);
    this.postWriteSyncTimer = undefined;
    clearTimeout(this.staleSyncTimer);
    this.staleSyncTimer = undefined;
    this.staleSyncAt = 0;
    this.rowReadSeq.clear();
    this.restoredSinceChanged.clear();
    this.restoredRemovedScopes.clear();
    this.restoredRefreshedBySince = false;
    this.persistedHeldIds.clear();
    this.settleStarted.clear();
    clearTimeout(this.retryTimer);
    this.lifetime.abort();
    this.listeners.clear();
    this.storage.close?.();
  }
}

export const createActivityStore = (options: ActivityStoreOptions) =>
  new ActivityStore(options);
