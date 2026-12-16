import type {
  LocalAgentSource,
  LocalDecline,
  LocalWork,
} from "./local-activity";
import { sameRequestState } from "./request-activity";
import { activityPromptThread } from "./activity-transcript";
import type { EventData } from "../relay/events";
import { threadReference } from "../relay/thread-reference";
import type { LiveSnapshot } from "../relay/live";
import { freshTurnTriggers, turnTriggerIds } from "./turn-triggers";
import {
  ACTIVITY_HISTORY_AGE_MS,
  observerFrame,
  terminalOutcome,
  type ObserverFrame,
} from "./observer";
import { controlResult, type ControlResult } from "./agent-control";
import { freezeArray, publishStable } from "../../shared/freeze-array.ts";
import {
  type Background,
  backgroundLane,
  foreground,
} from "../relay/background-lane";

export const ACTIVITY_RECORD_LIMIT = 200;
export const ACTIVITY_BYTE_LIMIT = 2 * 1024 * 1024;
export const ACTIVITY_TURN_LIMIT = 512;
export const ACTIVITY_FRESH_MS = 30_000;
type RawRecord = ObserverFrame &
  Readonly<{
    receivedAt: number;
    kind: string;
    /** Recognized envelope/child channel metadata; plaintext stays unmodified. */
    channelIds: readonly string[];
  }>;
export type ActivityTurn = Readonly<{
  agent: string;
  turnId: string;
  sessionId?: string;
  threadRootId?: string;
  channelId: string | null;
  timestamp: number;
  state: "working" | "unknown" | "ended";
  /** Retained independently of the bounded raw activity buffer. */
  outcome?: ReturnType<typeof terminalOutcome>;
  triggeringEventIds?: readonly string[];
  /** Admitted triggers ordered by turn sequence for live presentation. */
  triggerOrder?: readonly string[];
  /** First trigger awaiting message admission, or null once all were checked. */
  pendingTrigger?: string | null;
  /** Whether the turn's channel is a confirmed flat conversation (DM or Solo). */
  flat?: boolean;
  /** Multiple distinct starts reused this turn ID; request identity is ambiguous. */
  ambiguous?: boolean;
  /** Roots established from retained signed triggering messages, not typing. */
  requests?: readonly Readonly<{ messageId: string; threadRootId: string }>[];
}>;
/** Published typing: a pulse that only refreshes its clock changes nothing. */
type TypingEntry = Readonly<{
  agent: string;
  channelId: string;
  threadRootId: string | undefined;
  /** First observed working signal in this uninterrupted typing run. */
  startedAt: number;
  working: boolean;
}>;
type Typing = Readonly<{
  entry: TypingEntry;
  timestamp: number;
  expiresAt: number;
}>;
const TYPING_FRESH_MS = 8000;
export type ActivitySnapshot = Readonly<{
  status:
    | "unavailable"
    | "disabled"
    | "connecting"
    | "listening"
    | "interrupted";
  records: readonly RawRecord[];
  turns: readonly ActivityTurn[];
  local?: readonly LocalWork[];
  /** This device's agents' mentions declined for who sent them. */
  declined?: readonly LocalDecline[];
  typing: readonly TypingEntry[];
  trimmed: number;
  /** Unlike raw-record trimming, losing a turn can lose request completeness. */
  turnsTrimmed?: boolean;
}>;
type ChannelEvidence = {
  records: RawRecord[];
  turns: ActivityTurn[];
  local: LocalWork[];
  declined: LocalDecline[];
  typing: TypingEntry[];
};
const sameEntries = <T>(before: readonly T[], after: readonly T[]) =>
  before.length === after.length &&
  before.every((value, index) => value === after[index]);
const keepEntries = <T>(before: readonly T[], after: readonly T[]) =>
  sameEntries(before, after) ? before : freezeArray(after);
const emptyLocal: readonly LocalWork[] = publishStable([]);
const keepStable = <T>(before: readonly T[], after: readonly T[]) =>
  sameEntries(before, after) ? before : publishStable(after);
function sameTypers(
  before: readonly TypingEntry[],
  after: readonly TypingEntry[],
) {
  if (sameEntries(before, after)) return true;
  if (before.length !== after.length) return false;
  const entries = new Set(after);
  return before.every((value) => entries.has(value));
}
type TriggerSeq = Readonly<{ id: string; seq: number; order: number }>;
type Turn = Omit<ActivityTurn, "state" | "requests" | "flat"> & {
  requests?: ActivityTurn["requests"];
  triggeringEventIds?: readonly string[];
  triggerSeqs?: readonly TriggerSeq[];
  triggerOrder?: readonly string[];
  ended: boolean;
  epoch: number;
  unresolvedTriggers?: readonly string[];
  /** A turn_started frame set triggers; a second one makes the turn ambiguous. */
  started?: boolean;
};
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const text = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 256;
const starts = new Set([
  "turn_started",
  // A message the agent's harness added to this running turn (remote steering).
  "turn_steered",
  "turn_liveness",
  "acp_read",
  "acp_write",
  "session_resolved",
]);
const ends = new Set(["turn_completed", "turn_error", "agent_panic"]);
const triggerSeq = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : Number.MAX_SAFE_INTEGER;
function orderedTriggers(
  entries: readonly TriggerSeq[],
  ids: readonly string[],
) {
  const ordered = [...entries]
    .sort((a, b) => a.seq - b.seq || a.order - b.order)
    .map((entry) => entry.id);
  return sameEntries(ordered, ids) ? ids : freezeArray(ordered);
}
/** A start's or steer's messages join the turn's triggers; nothing removes one.
 * Membership stays in arrival order; presentation order follows turn sequence. */
function triggerFields(
  previous: Turn | undefined,
  added: readonly string[] | undefined,
  seq: number,
): Required<
  Pick<
    Turn,
    | "triggeringEventIds"
    | "triggerSeqs"
    | "triggerOrder"
    | "requests"
    | "unresolvedTriggers"
  >
> {
  const known = previous?.triggeringEventIds ?? [];
  const priorSeqs = previous?.triggerSeqs ?? [];
  const fresh = freshTurnTriggers(known, added);
  if (!fresh.length)
    return {
      triggeringEventIds: known,
      triggerSeqs: priorSeqs,
      triggerOrder: previous?.triggerOrder ?? known,
      requests: previous?.requests ?? [],
      unresolvedTriggers: previous?.unresolvedTriggers ?? [],
    };
  const triggeringEventIds = freezeArray([...known, ...fresh]);
  const triggerSeqs = freezeArray([
    ...priorSeqs,
    ...fresh.map((id, offset) =>
      Object.freeze({ id, seq, order: priorSeqs.length + offset }),
    ),
  ]);
  return {
    triggeringEventIds,
    triggerSeqs,
    triggerOrder: orderedTriggers(triggerSeqs, triggeringEventIds),
    requests: previous?.requests ?? [],
    unresolvedTriggers: [...(previous?.unresolvedTriggers ?? []), ...fresh],
  };
}
function withTriggers(
  previous: Turn,
  added: readonly string[],
  seq: number,
): Turn {
  const fields = triggerFields(previous, added, seq);
  return fields.triggeringEventIds.length ===
    (previous.triggeringEventIds?.length ?? 0)
    ? previous
    : { ...previous, ...fields };
}

/** Session-owned live evidence. Plugin activation owns demand, not sockets or keys. */
export function createAgentActivity(
  available: boolean,
  observe: (generation: number | null) => void,
  canAccess: (channel: string) => boolean,
  notify = (listener: () => void) => listener(),
  findMessage?: (id: string) => EventData | undefined,
  local?: { source: LocalAgentSource; scope: string },
  /** Evidence for conversations not shown is folded at once but announced
   * through the background lane, so background agents cost subscribers a
   * fixed rate, not one call per frame. */
  background: Background = foreground(),
  /** Whether a channel is a confirmed flat conversation (DM or Solo). */
  isFlatChannel: (channel: string) => boolean = () => false,
) {
  let closed = false,
    leases = 0,
    generation = 0,
    epoch = 0;
  const liveAgents = new Set<string>();
  let status: ActivitySnapshot["status"] = available
    ? "disabled"
    : "unavailable";
  let records: RawRecord[] = [],
    recordIds = new Set<string>(),
    bytes = 0,
    trimmed = 0,
    evidenceFloor = 0;
  let turnsTrimmed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const lane = backgroundLane({ fold: refresh, announce }, background);
  const publish = lane.now;
  /** What the next announcement owes which subscribers. */
  const owed = { all: false, working: false, channels: new Set<string>() };
  const turns = new Map<string, Turn>();
  const typing = new Map<string, Typing>();
  const listeners = new Set<() => void>();
  const workingListeners = new Set<() => void>();
  const controlListeners = new Set<(result: ControlResult) => void>();
  const channelListeners = new Map<
    string,
    {
      all: Set<() => void>;
      requests: Set<() => void>;
      requestsChanged: boolean;
    }
  >();
  let channels = new Map<string, ActivitySnapshot>();
  const projectedTurns = new WeakMap<Turn, ActivityTurn>();
  let nextExpiry = Infinity;
  let lastCheck = -Infinity;
  let workingChannels = "[]";
  let snapshot: ActivitySnapshot = Object.freeze({
    status,
    records: [],
    turns: [],
    typing: [],
    trimmed,
  });
  let emptyChannel = snapshot;
  function channelSnapshot(channelId: string) {
    return channels.get(channelId) ?? emptyChannel;
  }
  function indexChannels(next: ActivitySnapshot) {
    const evidence = new Map<string, ChannelEvidence>();
    function bucket(id: string) {
      let entry = evidence.get(id);
      if (!entry) {
        entry = { records: [], turns: [], local: [], declined: [], typing: [] };
        evidence.set(id, entry);
      }
      return entry;
    }
    for (const record of next.records)
      for (const id of record.channelIds) bucket(id).records.push(record);
    for (const turn of next.turns)
      if (turn.channelId) bucket(turn.channelId).turns.push(turn);
    for (const row of next.local ?? []) bucket(row.channelId).local.push(row);
    for (const row of next.declined ?? [])
      bucket(row.channelId).declined.push(row);
    for (const row of next.typing) bucket(row.channelId).typing.push(row);

    const before = emptyChannel;
    if (before.status !== next.status)
      emptyChannel = Object.freeze({ ...before, status: next.status });
    const previous = channels;
    const indexed = new Map<string, ActivitySnapshot>();
    const changed = new Set<string>();
    for (const [id, entry] of evidence) {
      const prior = channelSnapshot(id);
      const records = keepStable(prior.records, entry.records);
      const turns = keepStable(prior.turns, entry.turns);
      const local = keepStable(prior.local ?? emptyLocal, entry.local);
      const declined = keepEntries(prior.declined ?? [], entry.declined);
      // Only remote request evidence uses these loss flags. Keep the exact
      // trim count on the global feed, where it is displayed.
      const remote = records.length > 0 || turns.length > 0;
      const lostHistory = Number(remote && next.trimmed > 0);
      const lostTurns = remote && !!next.turnsTrimmed;
      const sameEvidence =
        prior.status === next.status &&
        prior.trimmed === lostHistory &&
        !!prior.turnsTrimmed === lostTurns &&
        prior.records === records &&
        prior.turns === turns &&
        prior.local === local &&
        prior.declined === declined;
      // Typing renewals change eviction order but do not change this view.
      const current =
        sameEvidence && sameTypers(prior.typing, entry.typing)
          ? prior
          : Object.freeze({
              ...emptyChannel,
              trimmed: lostHistory,
              turnsTrimmed: lostTurns,
              records,
              turns,
              local,
              declined,
              typing: keepEntries(prior.typing, entry.typing),
            });
      indexed.set(id, current);
      if ((previous.get(id) ?? before) !== current) changed.add(id);
    }
    channels = indexed;
    for (const id of previous.keys()) if (!indexed.has(id)) changed.add(id);
    if (before !== emptyChannel)
      for (const id of channelListeners.keys())
        if (!indexed.has(id)) changed.add(id);
    // A read may fold several background updates before the next announcement.
    // Keep a state change owed even if a later update is only progress.
    for (const id of changed) {
      const listeners = channelListeners.get(id);
      if (listeners?.requests.size)
        listeners.requestsChanged ||= !sameRequestState(
          previous.get(id) ?? before,
          channelSnapshot(id),
          id,
        );
    }
    return changed;
  }
  function associate(turn: Turn) {
    const unresolved: string[] = [];
    const requests = [...(turn.requests ?? [])];
    for (const id of turn.unresolvedTriggers ?? []) {
      const event = findMessage?.(id);
      if (!event) {
        unresolved.push(id);
        continue;
      }
      if (![9, 40002, 40008].includes(event.kind)) continue;
      const channels = event.tags.filter(([key]) => key === "h");
      if (channels.length !== 1 || channels[0]?.[1] !== turn.channelId)
        continue;
      const reference = threadReference(event);
      if (event.tags.some(([key]) => key === "e") && !reference) continue;
      requests.push(
        Object.freeze({
          messageId: id,
          threadRootId: reference?.rootId ?? event.id,
        }),
      );
    }
    turn.unresolvedTriggers = unresolved;
    turn.requests = freezeArray(requests);
  }
  function refresh() {
    const localWork =
      local && !closed
        ? local.source
            .work()
            .filter(
              (row) => row.scope === local.scope && canAccess(row.channelId),
            )
        : [];
    const declined =
      local && !closed
        ? (local.source.declined?.() ?? []).filter(
            (row) => row.scope === local.scope && canAccess(row.channelId),
          )
        : [];
    const now = Date.now();
    lastCheck = now;
    nextExpiry = Infinity;
    const fresh = records.filter(
      (record) => now - record.receivedAt < ACTIVITY_HISTORY_AGE_MS,
    );
    if (fresh.length !== records.length) {
      trimmed += records.length - fresh.length;
      records = fresh;
      recordIds = new Set(records.map((record) => record.id));
      bytes = records.reduce(
        (total, record) =>
          total + new TextEncoder().encode(record.plaintext).length,
        0,
      );
    }
    const first = records[0];
    if (first) nextExpiry = first.receivedAt + ACTIVITY_HISTORY_AGE_MS;
    const retained = new Set(records.map((record) => record.agent));
    for (const agent of liveAgents)
      if (!retained.has(agent)) liveAgents.delete(agent);
    const known = liveAgents;
    for (const [key, entry] of typing) {
      if (now >= entry.expiresAt || !known.has(entry.entry.agent))
        typing.delete(key);
      else nextExpiry = Math.min(nextExpiry, entry.expiresAt);
    }
    const nextTyping = new Set<TypingEntry>();
    for (const { entry } of typing.values())
      if (entry.working) nextTyping.add(entry);
    // A renewal alone changes the map's eviction order, not visible activity.
    const sameTyping =
      snapshot.typing.length === nextTyping.size &&
      snapshot.typing.every((entry) => nextTyping.has(entry));
    const typers = [...nextTyping];
    const visible = [...turns.values()].map((turn): ActivityTurn => {
      let state: ActivityTurn["state"] = turn.ended ? "ended" : "unknown";
      if (!turn.ended && status === "listening" && turn.epoch === epoch) {
        if (turn.timestamp > now + 5000)
          nextExpiry = Math.min(nextExpiry, turn.timestamp - 5000);
        else if (now - turn.timestamp <= ACTIVITY_FRESH_MS) {
          state = "working";
          nextExpiry = Math.min(
            nextExpiry,
            turn.timestamp + ACTIVITY_FRESH_MS + 1,
          );
        }
      }
      const previous = projectedTurns.get(turn);
      const requests = turn.triggeringEventIds ? turn.requests : undefined;
      const pendingTrigger = turn.triggeringEventIds
        ? (turn.unresolvedTriggers?.[0] ?? null)
        : undefined;
      const flat = !!turn.channelId && isFlatChannel(turn.channelId);
      if (
        previous &&
        previous.state === state &&
        previous.requests === requests &&
        previous.pendingTrigger === pendingTrigger &&
        !!previous.flat === flat
      )
        return previous;
      const value = Object.freeze({
        agent: turn.agent,
        turnId: turn.turnId,
        ...(turn.sessionId ? { sessionId: turn.sessionId } : {}),
        ...(turn.threadRootId ? { threadRootId: turn.threadRootId } : {}),
        ...(turn.ambiguous ? { ambiguous: true } : {}),
        ...(flat ? { flat: true } : {}),
        channelId: turn.channelId,
        timestamp: turn.timestamp,
        ...(turn.outcome ? { outcome: turn.outcome } : {}),
        ...(turn.triggeringEventIds
          ? {
              triggeringEventIds: turn.triggeringEventIds,
              ...(turn.triggerOrder &&
              turn.triggerOrder !== turn.triggeringEventIds
                ? { triggerOrder: turn.triggerOrder }
                : {}),
              requests: turn.requests ?? [],
              pendingTrigger: pendingTrigger ?? null,
            }
          : {}),
        state,
      });
      projectedTurns.set(turn, value);
      return value;
    });
    // A primitive snapshot lets workspace subscribers ignore observer records and
    // refreshed typing timestamps. The existing publish timer also drives expiry.
    const nextWorking = JSON.stringify(
      [
        ...new Set([
          ...localWork
            .filter((row) => row.state === "waiting" || row.state === "working")
            .map((row) => row.channelId),
          ...visible
            .filter((turn) => turn.state === "working")
            .map((turn) => turn.channelId)
            .filter((id): id is string => !!id),
          ...typers
            .filter((entry) => !entry.threadRootId)
            .map((entry) => entry.channelId),
        ]),
      ].sort(),
    );
    const workingChanged = nextWorking !== workingChannels;
    if (workingChanged) workingChannels = nextWorking;
    if (
      !workingChanged &&
      snapshot.status === status &&
      sameEntries(snapshot.local ?? [], localWork) &&
      sameEntries(snapshot.declined ?? [], declined) &&
      snapshot.records === records &&
      snapshot.trimmed === trimmed &&
      !!snapshot.turnsTrimmed === turnsTrimmed &&
      sameEntries(snapshot.turns, visible) &&
      sameTyping
    )
      return;
    snapshot = Object.freeze({
      status,
      records: publishStable(records),
      turns: publishStable(visible),
      local: publishStable(localWork),
      declined: freezeArray(declined),
      typing: freezeArray(typers),
      trimmed,
      turnsTrimmed,
    });
    owed.all = true;
    for (const id of indexChannels(snapshot)) owed.channels.add(id);
    if (workingChanged) owed.working = true;
  }
  function announce() {
    if (!owed.all) return;
    const changedChannels = [...owed.channels];
    const workingChanged = owed.working;
    owed.all = owed.working = false;
    owed.channels.clear();
    for (const listener of listeners) notify(listener);
    for (const id of changedChannels) {
      const group = channelListeners.get(id);
      if (!group) continue;
      const requestsChanged = group.requestsChanged;
      group.requestsChanged = false;
      for (const listener of group.all) notify(listener);
      if (requestsChanged)
        for (const listener of group.requests) notify(listener);
    }
    if (workingChanged)
      for (const listener of workingListeners) notify(listener);
  }
  function reset() {
    records = [];
    recordIds = new Set();
    bytes = 0;
    trimmed = 0;
    evidenceFloor = 0;
    turnsTrimmed = false;
    turns.clear();
    typing.clear();
    liveAgents.clear();
    epoch++;
  }
  function restart() {
    generation++;
    reset();
    if (available && !closed && leases > 0) {
      status = "connecting";
      observe(generation);
    } else status = closed || !available ? "unavailable" : "disabled";
    publish();
  }
  function fold(agent: string, value: unknown) {
    const item = object(value);
    if (
      !item ||
      !text(item.kind) ||
      !text(item.turnId) ||
      !(item.channelId === null || text(item.channelId)) ||
      typeof item.timestamp !== "string"
    )
      return;
    if (item.channelId && !canAccess(item.channelId)) return;
    if (!starts.has(item.kind) && !ends.has(item.kind)) return;
    const timestamp = Date.parse(item.timestamp);
    if (!Number.isFinite(timestamp) || timestamp > Date.now() + 5000) return;
    const key = `${agent}:${item.turnId}`;
    const previous = turns.get(key);
    const payload = object(item.payload);
    const added =
      item.kind === "turn_started" || item.kind === "turn_steered"
        ? turnTriggerIds(payload?.triggeringEventIds)
        : undefined;
    const seq = triggerSeq(item.seq);
    const root = payload?.threadRootEventId;
    const validRoot =
      typeof root === "string" && /^[0-9a-f]{64}$/.test(root)
        ? root
        : undefined;
    // Terminal evidence wins even when a delayed earlier heartbeat arrives later.
    if (
      previous?.ended ||
      (previous && previous.timestamp > timestamp && !ends.has(item.kind))
    ) {
      // Membership is not progress: a late start or steer still names the
      // messages its turn ran for (and fills a missing validated root) without
      // reviving or refreshing it. A late second start makes the turn ambiguous,
      // as one in order would.
      if (!added || !previous) return;
      const fillRoot = (turn: Turn) =>
        !turn.threadRootId && validRoot
          ? { ...turn, threadRootId: validRoot }
          : turn;
      let merged: Turn;
      if (item.kind === "turn_steered")
        merged = fillRoot(withTriggers(previous, added, seq));
      else if (item.kind !== "turn_started") return;
      else if (previous.started)
        merged = previous.ambiguous
          ? previous
          : { ...previous, ambiguous: true };
      else
        merged = {
          ...fillRoot(withTriggers(previous, added, seq)),
          started: true,
        };
      if (merged === previous) return;
      associate(merged);
      turns.set(key, merged);
      return;
    }
    if (!previous && timestamp <= evidenceFloor) return;
    const legacyRoot =
      item.kind === "acp_write" && !previous?.threadRootId
        ? activityPromptThread(payload)
        : undefined;
    const sessionId =
      item.kind === "session_resolved" && text(payload?.sessionId)
        ? payload.sessionId
        : item.sessionId;
    const turn: Turn = {
      ...(previous?.triggeringEventIds || added
        ? triggerFields(previous, added, seq)
        : {}),
      ...(previous?.started || (item.kind === "turn_started" && added)
        ? { started: true }
        : {}),
      agent,
      turnId: item.turnId,
      ...(previous?.ambiguous ||
      (item.kind === "turn_started" && previous?.started)
        ? { ambiguous: true }
        : {}),
      ...(validRoot
        ? { threadRootId: validRoot }
        : previous?.threadRootId
          ? { threadRootId: previous.threadRootId }
          : typeof legacyRoot === "string"
            ? { threadRootId: legacyRoot }
            : {}),
      ...(text(sessionId)
        ? { sessionId }
        : previous?.sessionId
          ? { sessionId: previous.sessionId }
          : {}),
      channelId: item.channelId,
      // Completion may precede liveness on a rolled-back producer clock. Keep
      // the highest observed time so eventual eviction cannot weaken the fence.
      timestamp: Math.max(timestamp, previous?.timestamp ?? timestamp),
      ended: ends.has(item.kind),
      outcome: terminalOutcome(item.kind, payload?.outcome),
      epoch,
    };
    associate(turn);
    turns.set(key, turn);
    if (turns.size > ACTIVITY_TURN_LIMIT) {
      const oldest = [...turns].sort(
        (a, b) => a[1].timestamp - b[1].timestamp,
      )[0];
      if (oldest) {
        turns.delete(oldest[0]);
        // Forgetting a tombstone must not let older evidence resurrect that turn.
        evidenceFloor = Math.max(evidenceFloor, oldest[1].timestamp);
        turnsTrimmed = true;
        trimmed++;
      }
    }
  }
  function channelsAllowed(
    raw: unknown,
    allowed: (channel: string) => boolean,
  ) {
    const envelope = object(raw);
    const children =
      envelope?.kind === "batch" ? object(envelope.payload)?.events : undefined;
    return ![raw, ...(Array.isArray(children) ? children : [])].some(
      (value) => {
        const channel = object(value)?.channelId;
        return text(channel) && !allowed(channel);
      },
    );
  }
  function channelIdsOf(raw: unknown, items: readonly unknown[]) {
    return [
      ...new Set(
        [raw, ...items].flatMap((value) => {
          const channelId = object(value)?.channelId;
          return text(channelId) ? [channelId] : [];
        }),
      ),
    ];
  }
  /** An agent may ship its answer inside a batch with other telemetry. */
  function answer(agent: string, items: readonly unknown[]) {
    for (const item of items) {
      const result = controlResult(agent, item);
      if (result) for (const listener of controlListeners) listener(result);
    }
  }
  function admit(input: ObserverFrame, receivedAt: number, stale: boolean) {
    let frame: ObserverFrame, raw: unknown;
    try {
      frame = observerFrame(input);
      raw = JSON.parse(frame.plaintext);
    } catch {
      return;
    }

    const envelope = object(raw);
    // Management requests belong only to live owner review, never the activity
    // display.
    if (envelope?.kind === "agent_management_request") return;
    const children =
      envelope?.kind === "batch" ? object(envelope.payload)?.events : undefined;
    const items = Array.isArray(children) ? children : [raw];
    // A denied child cannot leak through an otherwise visible raw batch.
    if (!channelsAllowed(raw, canAccess)) return;
    if (stale) {
      // Dated before the route started: only an answer to a stop is read.
      answer(frame.agent, items);
      return;
    }
    if (recordIds.has(frame.id)) {
      lane.touched(channelIdsOf(raw, items));
      return;
    }
    liveAgents.add(frame.agent);
    for (const item of items) fold(frame.agent, item);
    answer(frame.agent, items);
    const record = Object.freeze({
      id: frame.id,
      agent: frame.agent,
      createdAt: frame.createdAt,
      plaintext: frame.plaintext,
      receivedAt,
      kind: text(envelope?.kind) ? envelope.kind : "unknown",
      channelIds: freezeArray(channelIdsOf(raw, items)),
    });
    const last = records.at(-1);
    records = [...records, record];
    // Receipt times only run backwards when the clock does.
    if (last && last.receivedAt > receivedAt)
      records.sort((a, b) => a.receivedAt - b.receivedAt);
    recordIds.add(record.id);
    bytes += new TextEncoder().encode(frame.plaintext).length;
    while (
      records.length > ACTIVITY_RECORD_LIMIT ||
      bytes > ACTIVITY_BYTE_LIMIT
    ) {
      const first = records.shift();
      if (first) {
        bytes -= new TextEncoder().encode(first.plaintext).length;
        recordIds.delete(first.id);
      }
      trimmed++;
    }
    lane.touched(record.channelIds);
  }

  const stopLocal = local?.source.subscribeWork(publish);
  return {
    queries: Object.freeze({
      snapshot: (channelId?: string) => {
        lane.read();
        return channelId === undefined ? snapshot : channelSnapshot(channelId);
      },
      /** Owner-authorized status readback for an exact retained remote task.
       * Never invent raw telemetry or replace an already received terminal. */
      reconcile(turn: ActivityTurn, outcome: "ended" | "error" | "stopped") {
        if (closed || !leases || !turn.channelId || !canAccess(turn.channelId))
          return;
        const current = turns.get(`${turn.agent}:${turn.turnId}`);
        if (
          !current ||
          current.ended ||
          !turn.sessionId ||
          current.sessionId !== turn.sessionId ||
          current.channelId !== turn.channelId
        )
          return;
        turns.set(`${turn.agent}:${turn.turnId}`, {
          ...current,
          ended: true,
          outcome,
        });
        publish();
      },
      /** Display-only local acknowledgement, scoped to this session and access. */
      dismissError(agent: string, channelId: string, messageId: string) {
        if (!local || closed || !canAccess(channelId)) return false;
        local.source.dismissError?.({ scope: local.scope, agent, messageId });
        return true;
      },
      /** Stops the turn a local request is in, scoped to this session and access. */
      interrupt(agent: string, channelId: string, messageId: string) {
        if (!local?.source.interrupt || closed || !canAccess(channelId))
          return Promise.reject(new Error("This work can't be stopped here"));
        return local.source.interrupt({
          scope: local.scope,
          agent,
          messageId,
        });
      },
      /** Asks again for a failed local request, scoped to this session and access. */
      retry(agent: string, channelId: string, messageId: string) {
        if (!local?.source.retry || closed || !canAccess(channelId))
          throw new Error("This request can't be retried here");
        local.source.retry({ scope: local.scope, agent, messageId });
      },
      /** Whether telemetry from `agent` reached this session since it last
       * started listening. The relay sends an agent's telemetry only to its
       * owner, so this proves the viewer owns it. */
      reports: (agent: string) => liveAgents.has(agent),
      /** Hears each answer to a stop an agent sends the viewer. */
      controlResults(listener: (result: ControlResult) => void) {
        if (closed) return () => {};
        controlListeners.add(listener);
        return () => controlListeners.delete(listener);
      },
      workingSnapshot: () => {
        lane.read();
        return workingChannels;
      },
      subscribeWorking(listener: () => void) {
        if (closed) return () => {};
        workingListeners.add(listener);
        return () => workingListeners.delete(listener);
      },
      /** With a channel, "requests" follows request membership and outcomes.
       * Live steps, typing and Stop targets need the full subscription. */
      subscribe(
        listener: () => void,
        channelId?: string,
        changes?: "requests",
      ) {
        if (closed) return () => {};
        if (channelId === undefined) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        }
        let group = channelListeners.get(channelId);
        if (!group) {
          group = {
            all: new Set(),
            requests: new Set(),
            requestsChanged: false,
          };
          channelListeners.set(channelId, group);
        }
        const subscriptions =
          changes === "requests" ? group.requests : group.all;
        subscriptions.add(listener);
        return () => {
          subscriptions.delete(listener);
          if (
            !group.all.size &&
            !group.requests.size &&
            channelListeners.get(channelId) === group
          )
            channelListeners.delete(channelId);
        };
      },
      activate() {
        if (closed || !available) return () => {};
        if (++leases === 1) {
          restart();
          timer = setInterval(() => {
            const now = Date.now();
            if (now >= nextExpiry || now < lastCheck) publish();
          }, 1000);
        }
        let released = false;
        return () => {
          if (released || closed) return;
          released = true;
          if (--leases === 0) {
            observe(null);
            clearInterval(timer);
            restart();
          }
        };
      },
    }),
    receive(input: ObserverFrame, current: number, stale = false) {
      if (closed || !available || leases === 0 || current !== generation)
        return;
      let frame: ObserverFrame, raw: unknown;
      try {
        frame = observerFrame(input);
        raw = JSON.parse(frame.plaintext);
      } catch {
        return;
      }
      const envelope = object(raw);
      const children =
        envelope?.kind === "batch"
          ? object(envelope.payload)?.events
          : undefined;
      const items = Array.isArray(children) ? children : [raw];
      // A denied child cannot leak through an otherwise visible raw batch.
      if (
        [raw, ...items].some((value) => {
          const item = object(value);
          return text(item?.channelId) && !canAccess(item.channelId);
        })
      )
        return;
      if (leases > 0) admit(frame, Date.now(), stale);
    },
    /** Trigger messages may arrive after telemetry. Resolve at content admission,
     * not on the freshness timer, without retaining or fetching more messages. */
    messagesChanged(events: readonly EventData[]) {
      if (closed || !leases) return;
      const ids = new Set(events.map((event) => event.id));
      const affected: (string | null)[] = [];
      for (const turn of turns.values()) {
        if (!turn.unresolvedTriggers?.some((id) => ids.has(id))) continue;
        associate(turn);
        affected.push(turn.channelId);
      }
      if (affected.length) lane.touched(affected);
    },
    /** Channel metadata may confirm or change flat chat kind after turns start. */
    channelsChanged(ids: readonly string[]) {
      if (closed || !leases || !ids.length) return;
      const changed = new Set(ids);
      const affected: string[] = [];
      for (const turn of turns.values())
        if (turn.channelId && changed.has(turn.channelId))
          affected.push(turn.channelId);
      if (affected.length) lane.touched(affected);
    },
    /** Public typing is scope/freshness evidence only, never ownership evidence. */
    channelEvents(events: readonly EventData[]) {
      if (closed || !leases || status !== "listening") return;
      const known = liveAgents;
      const now = Date.now();
      const affected = new Set<string>();
      for (const event of events) {
        if (![9, 20002].includes(event.kind) || !known.has(event.pubkey))
          continue;
        const channels = event.tags.filter(([name]) => name === "h");
        const channelId = channels[0]?.[1];
        const timestamp = event.created_at * 1000;
        if (
          channels.length !== 1 ||
          !text(channelId) ||
          !canAccess(channelId) ||
          !Number.isSafeInteger(event.created_at) ||
          event.created_at * 1000 > now + 5000 ||
          now - timestamp >= TYPING_FRESH_MS
        )
          continue;
        const reference = threadReference(event);
        // Malformed thread tags must not become channel-wide working evidence.
        if (event.tags.some(([name]) => name === "e") && !reference) continue;
        const threadRootId = reference?.rootId;
        // A reply in a thread also ends the agent's channel-level typing: its
        // pulses and replies can be filed apart for the same turn. Other
        // threads keep theirs.
        const scopes =
          event.kind === 9 && threadRootId
            ? [threadRootId, undefined]
            : [threadRootId];
        for (const threadRootId of scopes) {
          const key = JSON.stringify([event.pubkey, channelId, threadRootId]);
          const previous = typing.get(key);
          if (
            previous &&
            (timestamp < previous.timestamp ||
              (event.kind === 20002 &&
                !previous.entry.working &&
                timestamp <= previous.timestamp + 2000))
          )
            continue;
          affected.add(channelId);
          typing.delete(key);
          const working = event.kind === 20002;
          const continued = previous?.entry.working && now < previous.expiresAt;
          typing.set(
            key,
            Object.freeze({
              timestamp,
              entry:
                continued && working
                  ? previous.entry
                  : Object.freeze({
                      agent: event.pubkey,
                      channelId,
                      threadRootId,
                      startedAt: continued
                        ? previous.entry.startedAt
                        : timestamp,
                      working,
                    }),
              expiresAt: Math.min(timestamp, now) + TYPING_FRESH_MS,
            }),
          );
        }
        while (typing.size > ACTIVITY_TURN_LIMIT) {
          const oldest = typing.keys().next().value;
          if (oldest) typing.delete(oldest);
        }
      }
      // Expiry and freshness ride the publish timer; other traffic changes nothing.
      if (affected.size) lane.touched(affected);
    },
    state(live: LiveSnapshot) {
      if (closed || !available || !leases) return;
      const route = live.routes.find((route) => route.id === "observer");
      const next =
        live.status === "connected" && route?.status === "live"
          ? "listening"
          : live.status === "error" ||
              live.status === "retrying" ||
              route?.status === "error"
            ? "interrupted"
            : "connecting";
      if (status === "listening" && next !== status) epoch++;
      if (next !== "listening") typing.clear();
      else
        for (const [key, entry] of typing) {
          const route = live.routes.find(
            (route) => route.channelId === entry.entry.channelId,
          );
          if (route && route.status !== "live") typing.delete(key);
        }
      status = next;
      publish();
    },
    accessChanged() {
      restart();
    },
    refreshLocal() {
      if (!closed && local) publish();
    },
    clear: restart,
    dispose() {
      if (closed) return;
      closed = true;
      stopLocal?.();
      leases = 0;
      observe(null);
      clearInterval(timer);
      restart();
      lane.stop();
      listeners.clear();
      workingListeners.clear();
      controlListeners.clear();
      channelListeners.clear();
    },
  };
}
