// Scheduled sends (NIP-SL): the viewer's own kind:9, signed for its release
// time and carried as plaintext JSON inside an addressable kind:30360
// instruction. Statuses (kind:30361) are verified against the relay's NIP-11
// `self` pubkey. Kinds, tags and NIP-11 fields follow docs/nips/NIP-SL.md.
import type { EventTemplate } from "nostr-tools";
import type { ReadFilter, RelayEvent } from "./events";
import type { OwnFilter, OwnSink } from "./live";
import { PublishRejected } from "./outbox";
import {
  MESSAGE_TOKENS_TAG,
  MESSAGE_TOKENS_TEXT_TAG,
  withoutChipContext,
} from "../messages/message-tokens";
import { retryRead } from "./read-retry";
import { viewRevision, writeView } from "../../shared/view-state";
import {
  SCHEDULE_ALT,
  SCHEDULE_KIND,
  SCHEDULE_MAX_QUERY_LIMIT,
  SCHEDULE_PAST_TOLERANCE_SECS,
  SCHEDULE_STATUS_KIND,
  canonicalSignedMessage,
  isHex64,
  isScheduleId,
  openScheduledInstruction,
  parseDecimal,
  positive,
  record,
  utf8Bytes,
  type ScheduledSendLimits,
} from "./scheduled-sends-protocol";

export {
  SCHEDULE_ALT,
  SCHEDULE_KIND,
  SCHEDULE_MAX_EVENT_BYTES,
  SCHEDULE_MAX_QUERY_LIMIT,
  SCHEDULE_PAST_TOLERANCE_SECS,
  SCHEDULE_STATUS_KIND,
  SCHEDULED_SEND_EXTENSION,
  canonicalSignedMessage,
  isScheduledSendQuery,
  openScheduledInstruction,
  parseScheduledSendLimits,
  scheduledSendLimits,
  validScheduleInstructionTemplate,
  type ScheduledSendLimits,
} from "./scheduled-sends-protocol";

/** Stored copy of a scheduled kind:9 message, stripped of its signature so it
 * can never be republished directly from memory or local storage. */
export type StoredScheduledMessage = Readonly<
  Pick<RelayEvent, "id" | "pubkey" | "created_at" | "kind" | "tags" | "content">
>;
type StoredInstruction = Readonly<
  Pick<RelayEvent, "id" | "pubkey" | "created_at" | "kind" | "tags">
>;

export type ScheduleIntent = Readonly<{
  d: string;
  generation: number;
  createdAt: number;
  /** The own signed kind:9 to schedule; absent for a cancel. */
  message?: RelayEvent;
}>;

export type ScheduledSendState =
  | "pending"
  /** Past its release window with no outcome reported yet. */
  | "overdue"
  | "sent"
  | "failed"
  | "missed"
  | "cancelled"
  /** Ended, or descriptor unavailable, with no known outcome. */
  | "unknown";

export type ScheduledSend = Readonly<{
  /** The `d` coordinate (32 lowercase hex). */
  id: string;
  eventId: string;
  createdAt: number;
  generation: number;
  state: ScheduledSendState;
  /** Release time (`not_before`); absent once the author cancels. */
  sendAt?: number;
  /** The scheduled message, while retained (unsigned copy). */
  message?: StoredScheduledMessage;
  channelId?: string;
  rootId?: string;
  /** The released message id, for `sent`. */
  sentId?: string;
  /** The relay's reason code for `failed` or `cancelled`. */
  reason?: ScheduledSendReason;
  /** The relay cancelled it, not the author. */
  byRelay?: boolean;
  /** A change was sent but the relay's answer was lost; it is being checked. */
  unconfirmed?: true;
  /** Scheduled again, sent or dismissed from here already: it is handled. */
  recovered?: true;
}>;

export type ScheduledSendsState = Readonly<{
  status: "loading" | "ready" | "error";
  schedules: readonly ScheduledSend[];
  /** True when the relay stopped advertising a valid NIP-SL descriptor. */
  unavailable?: true;
  error?: string;
}>;

export type ScheduledSends = Readonly<{
  readonly limits: ScheduledSendLimits;
  snapshot(): ScheduledSendsState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  /** The connection came back: read again if anything was read before. */
  reconnected(): void;
  /** Schedule an unsigned kind:9 template for `at`; resolves with its id. */
  schedule(
    template: Omit<EventTemplate, "created_at">,
    at: number,
  ): Promise<string>;
  /** Replace the message with an unsigned kind:9 template for the same
   * conversation, keeping its send time. `files` are the urls of the
   * attachments it keeps; without them, it keeps every one. `chipTag` is
   * the message's chip tag when the edit opened ("" for none); the edit
   * refuses if another device changed it since. */
  edit(
    id: string,
    template: Omit<EventTemplate, "created_at">,
    files?: readonly string[],
    chipTag?: string,
  ): Promise<void>;
  reschedule(id: string, at: number): Promise<void>;
  sendNow(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  /** A failed, missed or unknown message, scheduled again under a new id. */
  scheduleAgain(id: string, at: number): Promise<string>;
  /** Stop listing a failed, missed or unknown message on this device, as
   * scheduling it again does; `restore` lists it again. */
  dismiss(id: string): void;
  restore(id: string): void;
}>;

/** Reason codes a relay may report; an unknown code is no reason (NIP-SL §Status). */
export const SCHEDULED_SEND_REASONS = [
  "not_permitted",
  "restricted",
  "archived",
  "attachment",
  "rejected",
  "banned",
  "disconnected",
  "channel_deleted",
] as const;
export type ScheduledSendReason = (typeof SCHEDULED_SEND_REASONS)[number];

/** A definite refusal because another device changed this send first. */
export class ScheduleConflict extends Error {}
/** A definite refusal because the send already ended (sent, failed,
 * missed or cancelled); its address is closed. */
export class ScheduleEnded extends Error {}
/** The relay's answer was lost and no read has settled it yet; the send
 * may exist. Its row shows as unconfirmed until a later read decides. */
export class ScheduleUnconfirmed extends Error {
  /** Whether this device kept a copy of it for after a restart. */
  constructor(
    message: string,
    readonly saved = true,
  ) {
    super(message);
  }
}

const now = () => Math.floor(Date.now() / 1000);

function randomD() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function tag(event: Pick<RelayEvent, "tags">, name: string) {
  return event.tags.find(([key]) => key === name)?.[1];
}

function threadRoot(message: Pick<RelayEvent, "tags">) {
  const refs = message.tags.filter(([name]) => name === "e");
  return (refs.find((ref) => ref[3] === "root") ??
    refs.find((ref) => ref[3] === "reply"))?.[1];
}

const stripInstruction = (
  event: Pick<RelayEvent, "id" | "pubkey" | "created_at" | "kind" | "tags">,
): StoredInstruction =>
  Object.freeze({
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    kind: event.kind,
    tags: event.tags,
  });

const stripMessage = (
  message: Pick<
    RelayEvent,
    "id" | "pubkey" | "created_at" | "kind" | "tags" | "content"
  >,
): StoredScheduledMessage =>
  Object.freeze({
    id: message.id,
    pubkey: message.pubkey,
    created_at: message.created_at,
    kind: message.kind,
    tags: message.tags,
    content: message.content,
  });

function limitsEqual(a: ScheduledSendLimits, b: ScheduledSendLimits) {
  return (
    a.accepting === b.accepting &&
    a.maxAhead === b.maxAhead &&
    a.maxPending === b.maxPending &&
    a.window === b.window &&
    a.textRetention === b.textRetention &&
    a.statusRetention === b.statusRetention &&
    a.maxContentLen === b.maxContentLen &&
    a.maxLimit === b.maxLimit &&
    a.relaySelf === b.relaySelf
  );
}

type Status = Readonly<{
  state: Exclude<ScheduledSendState, "pending" | "overdue" | "unknown">;
  generation?: number;
  sentId?: string;
  reason?: ScheduledSendReason;
  createdAt: number;
}>;

/** The most records, and marks, kept on the device; read and written alike. */
const SAVED_CAP = 500;
/** The longest a dismissal is kept, whatever status retention a relay
 * advertises, so marks can't pile up for good. */
const DISMISS_MAX_SECS = 400 * 86_400;
/** Minimum interval between NIP-11 re-reads triggered by unrecognized status signers. */
const UNKNOWN_SIGNER_REFRESH_COOLDOWN_MS = 30_000;
const FOLLOW_DEADLINE_MS = 20_000;
const STATUSES = new Set(["sent", "failed", "missed", "cancelled"]);
const OPEN_STATES: readonly ScheduledSendState[] = [
  "pending",
  "overdue",
  "unknown",
];
const RECOVERABLE_STATES: readonly ScheduledSendState[] = [
  "failed",
  "missed",
  "unknown",
];
const ENDED_ERROR =
  "This scheduled message already ended, so it can't be changed.";
const CONFLICT_ERROR =
  "This scheduled message changed on another device. Review it and try again.";
const LOAD_ERROR = "Scheduled messages could not be loaded.";

/** NIP-SL §Acceptance checks OK prefixes this client classifies. */
const REFUSALS = {
  ended: "",
  conflict: "",
  quota: "You have the most scheduled messages this community allows.",
  far: "That time is further ahead than this community allows.",
  past: "Choose a time in the future.",
  disabled: "Scheduling is turned off in this community right now.",
  denied: "Your session is no longer authorized to schedule messages here.",
  malformedTime: "Choose a valid time to schedule this message.",
  malformedInstruction: "This scheduled message is invalid.",
  invalidMessage: "This message can't be scheduled.",
  restrictedMessage: "You can't post in this conversation right now.",
} as const;

function refusalOf(error: PublishRejected): keyof typeof REFUSALS | undefined {
  const text = (error.reason ?? error.message).trim().toLowerCase();
  if (text.startsWith("invalid: send ended")) return "ended";
  if (
    text.startsWith("invalid: stale generation") ||
    text.startsWith("invalid: stale replacement") ||
    text.startsWith("invalid: no such send")
  )
    return "conflict";
  if (text.startsWith("restricted: send later quota exceeded")) return "quota";
  if (text.startsWith("invalid: not_before too far")) return "far";
  if (text.startsWith("invalid: not_before in the past")) return "past";
  if (text.startsWith("restricted: send later disabled")) return "disabled";
  if (text.startsWith("restricted: authorization denied")) return "denied";
  if (text.startsWith("invalid: malformed not_before")) return "malformedTime";
  if (text.startsWith("invalid: malformed instruction"))
    return "malformedInstruction";
  if (text.startsWith("invalid: message:")) return "invalidMessage";
  if (text.startsWith("restricted: message:")) return "restrictedMessage";
  return undefined;
}

export type ScheduledSendsStorage = Readonly<{
  /** Throws when storage can't be read, which differs from holding nothing. */
  read(): unknown;
  write(value: unknown): boolean;
}>;

/** This device's copy, in the partition's view storage. */
export function deviceScheduledSends(scope: string): ScheduledSendsStorage {
  const key = "scheduled-sends";
  return {
    read() {
      const revision = viewRevision(scope, key);
      if (revision === undefined)
        throw new Error("Saved scheduled messages could not be read.");
      try {
        return JSON.parse(revision ?? "null");
      } catch {
        // Damaged beyond reading: nothing in it can be used.
        return null;
      }
    },
    write: (value) => writeView(scope, key, value),
  };
}

export function createScheduledSends(options: {
  viewer: string;
  limits: ScheduledSendLimits;
  /** Re-read NIP-11 `send_later` limits (used when a status arrives signed by
   * a key other than `limits.relaySelf`, or when a lost descriptor returns). */
  readLimits?(signal: AbortSignal): Promise<ScheduledSendLimits | undefined>;
  sign(template: EventTemplate, signal: AbortSignal): Promise<RelayEvent>;
  query(filters: ReadFilter[], signal: AbortSignal): Promise<RelayEvent[]>;
  /** The live-only own subscription a complete read opens and keeps while
   * sends remain pending; absent where the connection has none. */
  follow(
    filters: readonly OwnFilter[],
    sink: OwnSink,
  ): (() => void) | undefined;
  publish(event: RelayEvent, signal: AbortSignal): Promise<unknown>;
  /** This device's copy of what the relay can't say after a restart. */
  saved: ScheduledSendsStorage;
  signal: AbortSignal;
}) {
  const { viewer, signal } = options;
  let currentLimits = options.limits;
  /** True when the relay's latest NIP-11 stopped serving a valid descriptor. */
  let descriptorLost = false;
  /** Instruction heads by `d`, validated and stripped of publishable sigs. */
  const heads = new Map<
    string,
    Readonly<{
      event: StoredInstruction;
      message?: StoredScheduledMessage;
      generation: number;
    }>
  >();
  const statuses = new Map<string, Status>();
  /** Changes whose acknowledgement was lost (by event id), until a read settles them. */
  const unconfirmed = new Map<string, string>();
  /** Held heads a complete read found neither instruction nor status for. */
  const lost = new Set<string>();
  /** Ended sends already scheduled again from here, until their text expires. */
  const recovered = new Map<string, number>();
  /** Recovery marks this window set by dismissing, and their expiry: only
   * these it may lift. */
  const dismissed = new Map<string, number>();
  const listeners = new Set<() => void>();
  let state: ScheduledSendsState = Object.freeze({
    status: "loading",
    schedules: [],
  });
  let loading: Promise<boolean> | undefined;
  let rereadOnSettle = false;
  let limitsRefresh: Promise<"changed" | "ok" | "lost" | "error"> | undefined;
  let lastUnknownSignerRefreshAt = -Infinity;
  let everRead = false;
  let activeFollow: (() => void) | undefined;
  const pendingLive: RelayEvent[] = [];
  let drainingLive = false;

  const stopFollow = () => {
    const stop = activeFollow;
    activeFollow = undefined;
    stop?.();
  };
  signal.addEventListener(
    "abort",
    () => {
      pendingLive.length = 0;
      stopFollow();
    },
    { once: true },
  );

  const ownFilters = (): readonly OwnFilter[] => [
    { kinds: [SCHEDULE_KIND], authors: [viewer], limit: 0 },
    { kinds: [SCHEDULE_STATUS_KIND], "#p": [viewer], limit: 0 },
  ];

  const drainLive = () => {
    if (drainingLive || signal.aborted) return;
    drainingLive = true;
    void Promise.resolve().then(async () => {
      try {
        while (!signal.aborted && pendingLive.length) {
          const batch = pendingLive.splice(0, pendingLive.length);
          if (await accept(batch)) {
            if (signal.aborted) return;
            publishChange();
          }
        }
      } catch {
        // Live frames are best-effort; completeRead reconciles on reconnect.
      } finally {
        drainingLive = false;
        if (!signal.aborted && pendingLive.length) drainLive();
      }
    });
  };

  const handleLiveEvent = (event: RelayEvent) => {
    if (signal.aborted) return;
    pendingLive.push(event);
    drainLive();
  };

  // A live follow the connection ended, as a renewal does, missed whatever
  // was stored meanwhile: it owes a complete read, which waits for the socket.
  const followEnded = (reason: string) => {
    if (reason.startsWith("disconnected:"))
      queueMicrotask(() => capability.reconnected());
  };

  function ensureFollow() {
    if (signal.aborted || activeFollow || loading) return;
    let stop: (() => void) | undefined;
    stop = options.follow(ownFilters(), {
      event: handleLiveEvent,
      eose: () => {},
      closed: (reason) => {
        if (activeFollow !== stop) return;
        activeFollow = undefined;
        followEnded(reason);
      },
    });
    if (stop) activeFollow = stop;
  }

  function effectiveLimits(): ScheduledSendLimits {
    return descriptorLost
      ? Object.freeze({ ...currentLimits, accepting: false })
      : currentLimits;
  }

  function project(id: string): ScheduledSend | undefined {
    const head = heads.get(id);
    const status = statuses.get(id);
    // The relay deletes sent and relay-cancelled instructions: the status stands alone.
    if (!head) {
      if (!status) return undefined;
      return Object.freeze({
        id,
        eventId: "",
        createdAt: status.createdAt,
        generation: status.generation ?? 0,
        state: status.state,
        ...(status.sentId ? { sentId: status.sentId } : {}),
        ...(status.reason ? { reason: status.reason } : {}),
        ...(status.state === "cancelled" ? { byRelay: true } : {}),
        ...(recovered.has(id) ? { recovered: true as const } : {}),
      });
    }
    const { event, message, generation } = head;
    const sendAt = parseDecimal(tag(event, "not_before"));
    // A status for an older generation describes a version since replaced.
    const ended =
      status &&
      (status.generation === undefined || status.generation >= generation)
        ? status
        : undefined;
    const cancelled = sendAt === undefined;
    // A retained failed or missed head is never pending once its window has
    // passed, even while the relay's status is delayed.
    const overdue =
      sendAt !== undefined && now() > sendAt + currentLimits.window;
    const rootId = message && threadRoot(message);
    const channelId = message && tag(message, "h");
    const derived: ScheduledSendState =
      ended?.state ??
      (lost.has(id)
        ? "unknown"
        : cancelled
          ? "cancelled"
          : descriptorLost
            ? "unknown"
            : overdue
              ? "overdue"
              : "pending");
    return Object.freeze({
      id,
      eventId: event.id,
      createdAt: event.created_at,
      generation,
      state: derived,
      ...(sendAt !== undefined ? { sendAt } : {}),
      ...(message ? { message } : {}),
      ...(channelId ? { channelId } : {}),
      ...(rootId ? { rootId } : {}),
      ...(ended?.sentId ? { sentId: ended.sentId } : {}),
      ...(ended?.reason ? { reason: ended.reason } : {}),
      ...(ended?.state === "cancelled" ? { byRelay: true } : {}),
      ...(unconfirmed.has(id) ? { unconfirmed: true as const } : {}),
      // A late commit can make a recovered row pending again: it counts.
      ...(recovered.has(id) && derived !== "pending" && derived !== "overdue"
        ? { recovered: true as const }
        : {}),
    });
  }

  /** A new send whose answer was lost, or a held one the relay no longer
   * reports, has its text only here: it is kept on this device. */
  function keep(id: string) {
    const head = heads.get(id);
    return (
      !!head?.message &&
      !statuses.has(id) &&
      (lost.has(id) || unconfirmed.get(id) === head.event.id)
    );
  }
  const expiry = (sendAt: number) =>
    sendAt + currentLimits.window + currentLimits.textRetention;
  const strings = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  const validOwnBase = (
    value: unknown,
    kind: number,
  ): Record<string, unknown> | undefined => {
    const item = record(value);
    return item &&
      isHex64(item.id) &&
      item.pubkey === viewer &&
      item.kind === kind &&
      Number.isSafeInteger(item.created_at) &&
      Array.isArray(item.tags) &&
      item.tags.every(strings)
      ? item
      : undefined;
  };
  const storedInstruction = (value: unknown): StoredInstruction | undefined => {
    const item = validOwnBase(value, SCHEDULE_KIND);
    return item
      ? stripInstruction(
          item as Pick<
            RelayEvent,
            "id" | "pubkey" | "created_at" | "kind" | "tags"
          >,
        )
      : undefined;
  };
  const storedMessage = (
    value: unknown,
  ): StoredScheduledMessage | undefined => {
    const item = validOwnBase(value, 9);
    return item && typeof item.content === "string"
      ? stripMessage(
          item as Pick<
            RelayEvent,
            "id" | "pubkey" | "created_at" | "kind" | "tags" | "content"
          >,
        )
      : undefined;
  };
  type Kept = Readonly<{
    event: StoredInstruction;
    message: StoredScheduledMessage;
    generation: number;
    lost: boolean;
  }>;
  /** What this device holds now, possibly from another window; a damaged or
   * expired record is skipped. */
  function stored() {
    const kept = new Map<string, Kept>();
    const marks = new Map<string, number>();
    let raw: unknown = null;
    let intact = false;
    try {
      raw = options.saved.read() ?? null;
      intact = true;
      const value = record(raw);
      if (value?.v !== 1) return { raw, intact, kept, marks };
      const bound = SAVED_CAP;
      for (const [id, until] of Object.entries(
        record(value.recovered) ?? {},
      ).slice(0, bound))
        if (positive(until) && (until as number) > now())
          marks.set(id, until as number);
      const items = Array.isArray(value.kept) ? value.kept : [];
      for (const item of items.slice(0, bound)) {
        const entry = record(item) ?? {};
        const event = storedInstruction(entry.event);
        const message = storedMessage(entry.message);
        if (!event || !message) continue;
        const d = tag(event, "d");
        const sendAt = parseDecimal(tag(event, "not_before"));
        const generation = parseDecimal(tag(event, "generation"));
        if (
          !isScheduleId(d) ||
          !sendAt ||
          !generation ||
          expiry(sendAt) <= now()
        )
          continue;
        kept.set(d, {
          event,
          message,
          generation,
          lost: entry.lost === true,
        });
      }
    } catch {
      /* Unreadable storage holds nothing usable. */
    }
    return { raw, intact, kept, marks };
  }
  /** Heads this window is settling: another window's cleanup can't drop
   * them before its own read decides. */
  const writing = new Set<string>();
  /** Records this window last saw in storage: its own to change. */
  const seen = new Set<string>();
  /** This window's mark changes not yet stored: an expiry, or null to
   * remove. Other windows' marks are read, never written back. */
  const marking = new Map<string, number | null>();
  /** The last save kept every record, and every mark, on this device. */
  let persisted = true;
  let marked = true;
  function save() {
    // A left community's storage was cleared: nothing refills it.
    if (signal.aborted) return;
    const current = stored();
    // Unreadable storage: writing would overwrite what it may hold.
    if (!current.intact) {
      persisted = marked = false;
      return;
    }
    const cap = SAVED_CAP;
    const marks = new Map(current.marks);
    let marksFit = true;
    for (const [id, until] of marking)
      if (until === null) marks.delete(id);
      else if (marks.has(id) || marks.size < cap) marks.set(id, until);
      else marksFit = false;
    const kept = new Map(
      [...current.kept].map(([d, { event, message, lost: wasLost }]) => [
        d,
        { event, message, lost: wasLost },
      ]),
    );
    const settled = [...seen].filter((id) => !keep(id));
    for (const id of settled) kept.delete(id);
    const written: string[] = [];
    let keptFit = true;
    for (const [id, head] of [...heads]) {
      if (!keep(id) || !head.message) continue;
      // Another window settled it: this copy is out of date.
      if (seen.has(id) && !current.kept.has(id) && !writing.has(id)) {
        heads.delete(id);
        lost.delete(id);
        unconfirmed.delete(id);
        seen.delete(id);
        continue;
      }
      if (!kept.has(id) && kept.size >= cap) {
        keptFit = false;
        continue;
      }
      kept.set(id, {
        event: stripInstruction(head.event),
        message: stripMessage(head.message),
        lost: lost.has(id),
      });
      written.push(id);
    }
    const value =
      kept.size || marks.size
        ? {
            v: 1,
            kept: [...kept.values()],
            recovered: Object.fromEntries(marks),
          }
        : null;
    const ok =
      JSON.stringify(value) === JSON.stringify(current.raw) ||
      options.saved.write(value);
    if (ok) {
      for (const id of settled) seen.delete(id);
      for (const id of written) seen.add(id);
      marking.clear();
    }
    recovered.clear();
    for (const [id, until] of marks) recovered.set(id, until);
    persisted = ok && keptFit;
    marked = ok && marksFit;
  }
  /** Text and marks last only as long as the relay keeps the text. */
  function prune() {
    for (const [id, until] of marking)
      if (until !== null && until <= now()) marking.delete(id);
    for (const [id, head] of heads) {
      const sendAt = parseDecimal(tag(head.event, "not_before"));
      if (!keep(id) || !sendAt || expiry(sendAt) > now()) continue;
      heads.delete(id);
      lost.delete(id);
      unconfirmed.delete(id);
    }
  }
  function load() {
    const { kept, marks } = stored();
    for (const [id, until] of marks) recovered.set(id, until);
    for (const [d, { event, message, generation, lost: wasLost }] of kept) {
      heads.set(d, Object.freeze({ event, message, generation }));
      seen.add(d);
      // Until a complete read decides, as before the restart.
      if (wasLost) lost.add(d);
      else unconfirmed.set(d, event.id);
    }
  }
  load();
  publishState({ status: "loading" });

  function publishState(next: Omit<ScheduledSendsState, "schedules">) {
    prune();
    save();
    const ids = new Set([...heads.keys(), ...statuses.keys()]);
    const schedules = [...ids].flatMap((id) => project(id) ?? []);
    // Keep the limit:0 live own REQ open for the session once read so sends
    // scheduled on another device arrive live (NIP-SL §Complete read).
    if (!loading && !rereadOnSettle && next.status !== "loading") {
      if (everRead && !descriptorLost) ensureFollow();
      else if (activeFollow) stopFollow();
    }
    state = Object.freeze({
      ...next,
      ...(descriptorLost ? { unavailable: true as const } : {}),
      schedules: Object.freeze(schedules),
    });
    for (const listener of listeners) listener();
  }
  const publishChange = () =>
    publishState({
      status: state.status === "error" ? "ready" : state.status,
      ...(state.error ? { error: state.error } : {}),
    });

  // The relay's replaceable rule (NIP-01): newest created_at wins, then lowest id.
  function newer(
    event: Pick<RelayEvent, "created_at" | "id">,
    current?: Pick<RelayEvent, "created_at" | "id">,
  ) {
    return (
      !current ||
      event.created_at > current.created_at ||
      (event.created_at === current.created_at && event.id < current.id)
    );
  }

  /** Singleflight owner for keeping NIP-11 `send_later` limits current across
   * complete reads, reconnects, refusals, sign failures, and unknown signers. */
  function refreshLimits(): Promise<"changed" | "ok" | "lost" | "error"> {
    if (!options.readLimits) return Promise.resolve("ok");
    if (limitsRefresh) return limitsRefresh;
    const read = options.readLimits;
    const flight = (async (): Promise<"changed" | "ok" | "lost" | "error"> => {
      try {
        const fresh = await read(signal);
        if (signal.aborted) return "error";
        if (!fresh) {
          descriptorLost = true;
          return "lost";
        }
        const changed = descriptorLost || !limitsEqual(currentLimits, fresh);
        currentLimits = fresh;
        descriptorLost = false;
        return changed ? "changed" : "ok";
      } catch {
        return "error";
      }
    })().finally(() => {
      if (limitsRefresh === flight) limitsRefresh = undefined;
    });
    limitsRefresh = flight;
    return flight;
  }

  /** Validate incoming kind:30360 instructions and kind:30361 statuses. */
  async function accept(
    events: readonly RelayEvent[],
    alreadyRefreshed = false,
  ) {
    let changed = false;
    let refreshedInBatch = alreadyRefreshed;
    const prefix = `${viewer}:`;
    for (const event of events) {
      if (event.kind === SCHEDULE_STATUS_KIND) {
        const d = tag(event, "d");
        const value = tag(event, "status");
        if (
          !d?.startsWith(prefix) ||
          !isScheduleId(d.slice(prefix.length)) ||
          !value ||
          !STATUSES.has(value) ||
          !event.tags.some(([name, key]) => name === "p" && key === viewer)
        )
          continue;
        if (event.pubkey !== currentLimits.relaySelf) {
          if (
            !refreshedInBatch &&
            !descriptorLost &&
            options.readLimits &&
            Date.now() - lastUnknownSignerRefreshAt >=
              UNKNOWN_SIGNER_REFRESH_COOLDOWN_MS
          ) {
            refreshedInBatch = true;
            lastUnknownSignerRefreshAt = Date.now();
            const wasLost = descriptorLost;
            const result = await refreshLimits();
            if (result === "changed" || (result === "lost" && !wasLost))
              changed = true;
          }
          if (descriptorLost || event.pubkey !== currentLimits.relaySelf)
            continue;
        }
        const id = d.slice(prefix.length);
        const current = statuses.get(id);
        if (current && current.createdAt >= event.created_at) continue;
        const rawGen = parseDecimal(tag(event, "generation"));
        const generation = rawGen && rawGen >= 1 ? rawGen : undefined;
        const sentId = tag(event, "e");
        const code = tag(event, "reason");
        const reason =
          value === "failed" || value === "cancelled"
            ? SCHEDULED_SEND_REASONS.find((known) => known === code)
            : undefined;
        statuses.set(
          id,
          Object.freeze({
            state: value as Status["state"],
            createdAt: event.created_at,
            ...(generation !== undefined ? { generation } : {}),
            ...(value === "sent" && isHex64(sentId) ? { sentId } : {}),
            ...(reason ? { reason } : {}),
          }),
        );
        changed = true;
        continue;
      }
      if (event.kind !== SCHEDULE_KIND || event.pubkey !== viewer) continue;
      const opened = openScheduledInstruction(event, viewer);
      if (!opened) continue;
      if (!newer(event, heads.get(opened.d)?.event)) continue;
      lost.delete(opened.d);
      heads.set(
        opened.d,
        Object.freeze({
          event: stripInstruction(event),
          generation: opened.generation,
          ...(opened.message ? { message: stripMessage(opened.message) } : {}),
        }),
      );
      changed = true;
    }
    return changed;
  }

  function buildInstructionTemplate(intent: ScheduleIntent): EventTemplate {
    const tags: string[][] = [["d", intent.d]];
    let content = "";
    if (intent.message) {
      tags.push(["not_before", String(intent.message.created_at)]);
      content = JSON.stringify(canonicalSignedMessage(intent.message));
      if (utf8Bytes(content) > currentLimits.maxContentLen)
        throw new Error("This message is too long to schedule.");
    }
    tags.push(["generation", String(intent.generation)]);
    tags.push(["alt", SCHEDULE_ALT]);
    return {
      kind: SCHEDULE_KIND,
      created_at: intent.createdAt,
      content,
      tags,
    };
  }

  async function readAddress(id: string) {
    const events = await retryRead(
      (readSignal) =>
        options.query(
          [
            {
              kinds: [SCHEDULE_KIND],
              authors: [viewer],
              "#d": [id],
              limit: 1,
              consistency: "strong",
            },
            {
              kinds: [SCHEDULE_STATUS_KIND],
              "#p": [viewer],
              "#d": [`${viewer}:${id}`],
              limit: 1,
              consistency: "strong",
            },
          ],
          readSignal,
        ),
      signal,
    );
    const changed = await accept(events);
    unconfirmed.delete(id);
    return changed;
  }

  /** A lost answer, or the relay's `error:` prefix, leaves the outcome open. */
  const uncertain = (error: unknown) =>
    !(error instanceof PublishRejected) ||
    (error.reason ?? error.message).trim().toLowerCase().startsWith("error:");

  async function write(id: string, intent: ScheduleIntent) {
    const template = buildInstructionTemplate(intent);
    let event: RelayEvent;
    try {
      event = await options.sign(template, signal);
    } catch (error) {
      if (options.readLimits && !signal.aborted) {
        const wasLost = descriptorLost;
        const result = await refreshLimits();
        if (result === "changed" || (result === "lost" && !wasLost))
          publishChange();
        if (descriptorLost || (intent.message && !currentLimits.accepting))
          throw new Error(REFUSALS.disabled);
      }
      throw error;
    }
    const send = () =>
      options.publish(event, signal).then(
        () => undefined,
        (error: unknown) => error ?? new Error("Publish failed"),
      );
    let error = await send();
    if (error instanceof PublishRejected && !uncertain(error))
      return refused(id, error);
    // Resubmitting the identical event is safe: the relay keeps one copy.
    if (error !== undefined) error = await send();
    if (error === undefined) {
      if (adopt(id, event, intent)) publishChange();
      return;
    }
    writing.add(id);
    try {
      await settle(id, event, intent, error);
    } finally {
      writing.delete(id);
    }
  }

  /** The relay holds `event` (or may): adopt it from the intent we signed. */
  function adopt(id: string, event: RelayEvent, intent: ScheduleIntent) {
    if (!newer(event, heads.get(id)?.event)) return false;
    lost.delete(id);
    heads.set(
      id,
      Object.freeze({
        event: stripInstruction(event),
        generation: intent.generation,
        ...(intent.message ? { message: stripMessage(intent.message) } : {}),
      }),
    );
    return true;
  }

  /** Whether the signed message is readable: it was released, and the row says so. */
  async function readable(id: string, message: Pick<RelayEvent, "id">) {
    const found = await retryRead(
      (readSignal) =>
        options.query(
          [{ ids: [message.id], limit: 1, consistency: "strong" }],
          readSignal,
        ),
      signal,
    );
    if (!found.some((event) => event.id === message.id)) return false;
    lost.delete(id);
    // Any status the relay stores later replaces this one.
    statuses.set(
      id,
      Object.freeze({
        state: "sent",
        createdAt: 0,
        generation: heads.get(id)?.generation ?? 1,
        sentId: message.id,
      }),
    );
    publishChange();
    return true;
  }

  async function refused(id: string, error: PublishRejected): Promise<void> {
    const refusal = refusalOf(error);
    if (refusal === "ended") {
      await readAddress(id).catch(() => {});
      // Closed, yet no status says how: a readable message means sent,
      // otherwise ended with outcome unknown.
      const held = project(id);
      if (["pending", "overdue"].includes(held?.state ?? "")) {
        const sent =
          !!held?.message &&
          (await readable(id, held.message).catch(() => false));
        if (!sent) lost.add(id);
      }
      publishChange();
      throw new ScheduleEnded(ENDED_ERROR);
    }
    if (refusal === "conflict") {
      await readAddress(id).catch(() => {});
      publishChange();
      throw new ScheduleConflict(CONFLICT_ERROR);
    }
    if (refusal === "disabled") {
      await refreshLimits();
      publishChange();
      throw new Error(REFUSALS.disabled);
    }
    if (refusal) throw new Error(REFUSALS[refusal]);
    throw error;
  }

  const unsettled = () =>
    persisted
      ? new ScheduleUnconfirmed(
          "Couldn't confirm the change. It may still apply; check again shortly.",
        )
      : new ScheduleUnconfirmed(
          "Couldn't confirm the change, and this device couldn't keep a copy. It may still apply; check the scheduled messages before sending it again.",
          false,
        );

  /** The relay may or may not hold `event`: a complete read begun after it
   * decides, and until one does its row shows as unconfirmed. */
  async function settle(
    id: string,
    event: RelayEvent,
    intent: ScheduleIntent,
    error: unknown,
  ) {
    const { generation, message } = intent;
    unconfirmed.set(id, event.id);
    if (!heads.has(id)) adopt(id, event, intent);
    publishChange();
    await loading;
    await completeRead();
    if (unconfirmed.get(id) === event.id) throw unsettled();
    const head = heads.get(id);
    const status = statuses.get(id);
    if (head?.event.id === event.id && !lost.has(id)) return;
    // It took effect and was released as this change asked; the row shows it.
    if (
      message &&
      status?.generation === generation &&
      status.state === "sent" &&
      status.sentId === message.id
    )
      return;
    // A new send with neither record: released already, or never held.
    // Only an unreadable message lets the draft stay for another try.
    if (generation === 1 && lost.has(id) && head?.event.id === event.id) {
      const sent = await (message
        ? readable(id, message)
        : Promise.resolve(false)
      ).catch(() => {
        throw unsettled();
      });
      if (sent) return;
      heads.delete(id);
      lost.delete(id);
      publishChange();
    } else if (head && head.generation >= generation)
      throw new ScheduleConflict(CONFLICT_ERROR);
    if (status || lost.has(id)) throw new ScheduleEnded(ENDED_ERROR);
    // A definite refusal of the resubmission says why.
    if (error instanceof PublishRejected && !uncertain(error))
      return refused(id, error);
    throw new Error("The change didn't reach the relay. Try again.");
  }

  // Changes to one send run in order, each building on the last result.
  const queues = new Map<string, Promise<void>>();
  function replace(
    id: string,
    next: (current: ScheduledSend) => Promise<RelayEvent | undefined>,
    states: readonly ScheduledSendState[] = ["pending"],
  ) {
    const run = (queues.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const current = project(id);
        if (!current) throw new Error("Scheduled message not found");
        if (!states.includes(current.state))
          throw new ScheduleEnded(ENDED_ERROR);
        if (current.unconfirmed)
          throw new Error("The last change is still being confirmed.");
        const message = await next(current);
        await write(id, {
          d: id,
          generation: current.generation + 1,
          createdAt: Math.max(now(), current.createdAt + 1),
          ...(message ? { message } : {}),
        });
      });
    queues.set(id, run);
    void run
      .finally(() => {
        if (queues.get(id) === run) queues.delete(id);
      })
      .catch(() => {});
    return run;
  }

  const sign = (template: EventTemplate) => options.sign(template, signal);
  const requireAccepting = () => {
    if (descriptorLost || !currentLimits.accepting)
      throw new Error(REFUSALS.disabled);
  };
  const resign = (
    current: ScheduledSend,
    at: number,
    template?: Omit<EventTemplate, "created_at">,
  ) => {
    requireAccepting();
    const message = current.message;
    if (!message)
      throw new Error("This scheduled message can't be changed here.");
    return sign({
      kind: 9,
      created_at: at,
      content: template?.content ?? message.content,
      tags: (template?.tags ?? message.tags).map((value) => [...value]),
    });
  };
  const checkTime = (at: number) => {
    const current = now();
    if (
      !Number.isSafeInteger(at) ||
      at < current - SCHEDULE_PAST_TOLERANCE_SECS
    )
      throw new Error("Choose a time in the future.");
    if (at > current + currentLimits.maxAhead)
      throw new Error(
        `Choose a time within ${Math.floor(currentLimits.maxAhead / 86_400)} days.`,
      );
  };

  /** Resolves whether it completed. */
  function completeRead(): Promise<boolean> {
    if (loading) return loading;
    everRead = true;
    if (state.status !== "loading") publishState({ status: "loading" });
    const read = (async () => {
      let stop: (() => void) | undefined;
      let keepFollow = false;
      // What the read can speak for: heads and uncertain changes held before it.
      const before = new Map(
        [...heads].map(([id, head]) => [id, head.event.id]),
      );
      const settling = new Map(unconfirmed);
      try {
        // Re-check NIP-11 on every complete read so `accepting` flips and
        // descriptor withdrawal/restoration reach open sessions.
        let refreshedLimits = false;
        if (options.readLimits) {
          const result = await refreshLimits();
          signal.throwIfAborted();
          refreshedLimits = result === "ok" || result === "changed";
          if (result === "lost" || (result === "error" && descriptorLost)) {
            stopFollow();
            loading = undefined;
            publishState({ status: "ready" });
            return false;
          }
        }
        // A complete read (NIP-SL §Complete read): open the live subscription,
        // wait for its EOSE, run the unpaged instruction request and status
        // requests by `d`, then keep the live subscription open for the session
        // so releases and multi-device sends arrive live.
        stopFollow();
        const live: RelayEvent[] = [];
        let liveReady = false;
        let lostLive: string | undefined;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        let onAbort: (() => void) | undefined;
        await new Promise<void>((resolve, reject) => {
          const failed = () => reject(new Error(LOAD_ERROR));
          if (signal.aborted) return failed();
          onAbort = failed;
          signal.addEventListener("abort", onAbort, { once: true });
          // An offline connection never answers the live part.
          deadline = setTimeout(failed, FOLLOW_DEADLINE_MS);
          stop = options.follow(ownFilters(), {
            event: (event) => {
              if (!liveReady) {
                live.push(event);
                return;
              }
              handleLiveEvent(event);
            },
            eose: resolve,
            closed: (reason) => {
              if (!liveReady) {
                lostLive = reason;
                failed();
              } else if (activeFollow === stop) {
                activeFollow = undefined;
                followEnded(reason);
              }
            },
          });
          if (!stop) failed();
        }).finally(() => {
          clearTimeout(deadline);
          if (onAbort) signal.removeEventListener("abort", onAbort);
        });
        const runQuery = (filter: ReadFilter) =>
          retryRead(
            (readSignal) => options.query([filter], readSignal),
            signal,
          );
        const maxLimit = Math.min(
          currentLimits.maxLimit,
          SCHEDULE_MAX_QUERY_LIMIT,
        );
        // The unnamed status read is incremental: it only adds outcomes,
        // such as those of sends made on another device.
        const [found, recent] = await Promise.all([
          // Strong: a read may settle a change whose answer was lost.
          runQuery({
            kinds: [SCHEDULE_KIND],
            authors: [viewer],
            limit: maxLimit,
            consistency: "strong",
          }),
          runQuery({
            kinds: [SCHEDULE_STATUS_KIND],
            "#p": [viewer],
            limit: maxLimit,
          }),
        ]);
        const instructions = found.filter(
          (event) => event.kind === SCHEDULE_KIND,
        );
        const statusEvents = recent.filter(
          (event) => event.kind === SCHEDULE_STATUS_KIND,
        );
        // Only the viewer's own valid instructions speak for a send.
        const ownD = (event: RelayEvent) =>
          openScheduledInstruction(event, viewer)?.d;
        const returned = new Set(
          instructions.flatMap((event) => {
            const d = ownD(event);
            return d ? [d] : [];
          }),
        );
        // Every send held as pending/overdue/unknown, and every returned one.
        const ids = [
          ...new Set([
            ...[...heads.keys()].filter((id) => {
              const rowState = project(id)?.state;
              return rowState !== undefined && OPEN_STATES.includes(rowState);
            }),
            ...returned,
          ]),
        ];
        for (let at = 0; at < ids.length; at += maxLimit) {
          const names = ids
            .slice(at, at + maxLimit)
            .map((id) => `${viewer}:${id}`);
          statusEvents.push(
            ...(
              await runQuery({
                kinds: [SCHEDULE_STATUS_KIND],
                "#p": [viewer],
                "#d": names,
                limit: names.length,
                consistency: "strong",
              })
            ).filter((event) => event.kind === SCHEDULE_STATUS_KIND),
          );
        }
        if (lostLive !== undefined) throw new Error(LOAD_ERROR);
        for (const event of live) {
          const d = ownD(event);
          if (d) returned.add(d);
        }
        await accept(
          [...statusEvents, ...instructions, ...live],
          refreshedLimits,
        );
        // Neither instruction nor status: ended, outcome unknown. A head
        // written here after the read began is not the read's to judge.
        for (const id of ids)
          if (returned.has(id) || statuses.has(id)) lost.delete(id);
          else if (heads.has(id) && heads.get(id)?.event.id === before.get(id))
            lost.add(id);
        // A new send with neither record stays, with its text, as ended/unknown.
        for (const [id, eventId] of settling)
          if (unconfirmed.get(id) === eventId) unconfirmed.delete(id);
        liveReady = true;
        if (!signal.aborted && !descriptorLost && stop) {
          activeFollow = stop;
          keepFollow = true;
        }
        loading = undefined;
        publishState({ status: "ready" });
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        loading = undefined;
        publishState({
          status: heads.size ? "ready" : "error",
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      } finally {
        if (!keepFollow) stop?.();
        loading = undefined;
        if (rereadOnSettle && !signal.aborted) {
          rereadOnSettle = false;
          void completeRead();
        }
      }
    })();
    loading = read;
    return read;
  }

  const capability: ScheduledSends = Object.freeze({
    get limits() {
      return effectiveLimits();
    },
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh: () => completeRead().then(() => {}),
    reconnected() {
      if (!everRead || signal.aborted) return;
      if (loading) {
        rereadOnSettle = true;
        return;
      }
      void completeRead();
    },
    dismiss(id) {
      const current = project(id);
      if (!current || !RECOVERABLE_STATES.includes(current.state))
        throw new ScheduleEnded("This message can't be dismissed now.");
      const untracked = () =>
        new Error("This device couldn't keep track of it. Try again.");
      // Read every window's marks first: one scheduled again elsewhere is
      // already handled, and its mark is not this window's to lift.
      publishChange();
      if (!marked) throw untracked();
      if (recovered.has(id))
        throw new ScheduleEnded("This message was already handled.");
      // As long as the relay may still hold its status, so it doesn't come
      // back once the text expires. Counted from now: one counted from the
      // send time may already be over, and would be pruned unsaved.
      const until =
        now() + Math.min(currentLimits.statusRetention, DISMISS_MAX_SECS);
      marking.set(id, until);
      publishChange();
      if (!marked) {
        marking.delete(id);
        publishChange();
        throw untracked();
      }
      dismissed.set(id, until);
    },
    restore(id) {
      const until = dismissed.get(id);
      if (until === undefined) return;
      dismissed.delete(id);
      // Only this window's own dismissal, still as it left it: any other
      // mark stops a second copy.
      publishChange();
      // Unreadable storage leaves `recovered` stale: lift nothing then.
      if (!marked || recovered.get(id) !== until) return;
      marking.set(id, null);
      publishChange();
    },
    async scheduleAgain(id, at) {
      requireAccepting();
      checkTime(at);
      const current = project(id);
      const message = current?.message;
      if (!message) throw new Error("This message is no longer available.");
      // Its state may have changed since it was offered.
      if (!RECOVERABLE_STATES.includes(current.state))
        throw new ScheduleEnded("This message can't be scheduled again now.");
      const untracked = () =>
        new Error(
          "This device couldn't keep track of it, so it wasn't scheduled again. Try again.",
        );
      // One ended send gives at most one new one, in any window: the
      // save reads every window's marks first, and unread marks prove nothing.
      publishChange();
      if (!marked) throw untracked();
      if (recovered.has(id))
        throw new ScheduleEnded("This message was already scheduled again.");
      marking.set(id, expiry(current.sendAt ?? now()));
      publishChange();
      // Unless the mark outlasts a restart, a second copy could follow.
      if (!marked) {
        marking.delete(id);
        publishChange();
        throw untracked();
      }
      try {
        // An unknown outcome may have been a release: don't send it twice.
        if (current.state === "unknown" && (await readable(id, message)))
          throw new ScheduleEnded("This message was already sent.");
        // A read meanwhile may have changed it.
        const latestState = project(id)?.state;
        if (!latestState || !RECOVERABLE_STATES.includes(latestState))
          throw new ScheduleEnded("This message can't be scheduled again now.");
        return await capability.schedule(
          {
            kind: 9,
            content: message.content,
            tags: message.tags.map((value) => [...value]),
          },
          at,
        );
      } catch (error) {
        // An unconfirmed new send may exist: it stays recovered.
        if (!(error instanceof ScheduleUnconfirmed)) {
          marking.set(id, null);
          publishChange();
        }
        throw error;
      }
    },
    async schedule(template, at) {
      checkTime(at);
      if (template.kind !== 9)
        throw new Error("Only messages can be scheduled.");
      requireAccepting();
      const pending = state.schedules.filter(
        (item) => item.state === "pending",
      ).length;
      if (pending >= currentLimits.maxPending)
        throw new Error(
          `You can have up to ${currentLimits.maxPending} scheduled messages.`,
        );
      const id = randomD();
      const message = await sign({
        ...template,
        tags: withoutChipContext(template.tags),
        created_at: at,
      });
      await write(id, { d: id, generation: 1, createdAt: now(), message });
      return id;
    },
    edit: (id, template, files, chipTag) =>
      replace(id, async (current) => {
        if (template.kind !== 9)
          throw new Error("Only messages can be scheduled.");
        if (!template.content.trim()) throw new Error("Message is empty");
        // An edit keeps the message's conversation, thread and reply parent.
        const where = (event: Pick<RelayEvent, "tags">) =>
          JSON.stringify([
            tag(event, "h"),
            threadRoot(event),
            event.tags.find((ref) => ref[0] === "e" && ref[3] === "reply")?.[1],
          ]);
        if (!current.message || where(template) !== where(current.message))
          throw new Error("An edit can't move a scheduled message.");
        // Chips can change on another device without changing the text the
        // edit shows, so a save over them would quietly undo that change.
        if (
          chipTag !== undefined &&
          (tag(current.message, MESSAGE_TOKENS_TAG) ?? "") !== chipTag
        )
          throw new Error(
            "This message's chips changed on another device. Close the edit and open it again.",
          );
        // As a message edit keeps its source's metadata, it keeps the tags it
        // was scheduled with (recipients, attachments, routing): only its
        // custom emoji and chips follow the new text, a removed file goes and
        // an added file joins. The editor signs the chips the edit kept, so a
        // removed chip's context never sends.
        const followsText = (value: readonly string[]) =>
          value[0] === "emoji" ||
          value[0] === MESSAGE_TOKENS_TAG ||
          value[0] === MESSAGE_TOKENS_TEXT_TAG;
        const removed = (value: readonly string[]) =>
          !!files &&
          value[0] === "imeta" &&
          !files.some((url) => value.includes(`url ${url}`));
        const imetaUrl = (value: readonly string[]) =>
          value[0] === "imeta"
            ? value.find((field) => field.startsWith("url "))
            : undefined;
        const held = new Set(current.message.tags.map(imetaUrl));
        const added = (value: readonly string[]) =>
          !!imetaUrl(value) && !held.has(imetaUrl(value));
        const currentNow = now();
        return resign(
          current,
          Math.max(current.sendAt ?? currentNow, currentNow),
          {
            ...template,
            tags: [
              ...current.message.tags.filter(
                (value) => !followsText(value) && !removed(value),
              ),
              ...withoutChipContext(template.tags).filter(
                (value) => followsText(value) || added(value),
              ),
            ],
          },
        );
      }),
    reschedule: (id, at) =>
      replace(id, async (current) => {
        checkTime(at);
        return resign(current, at);
      }),
    sendNow: (id) => replace(id, async (current) => resign(current, now())),
    // The relay decides whether an overdue or unknown send still holds.
    cancel: (id) =>
      replace(
        id,
        async () => {
          if (descriptorLost) throw new Error(REFUSALS.disabled);
          return undefined;
        },
        OPEN_STATES,
      ),
  });

  return capability;
}
