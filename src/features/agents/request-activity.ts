import { isStableArray } from "../../shared/freeze-array.ts";
import type { ActivitySnapshot, ActivityTurn } from "./activity";
import { activityRank, type LocalWork } from "./local-activity";
import { activityRecords, type ActivityRecord } from "./activity-records";
import { terminalOutcome } from "./observer";
import { freshTurnTriggers, turnTriggerIds } from "./turn-triggers";

type Parsed = Readonly<{
  record: ActivityRecord;
  value: {
    kind: string;
    turnId: string;
    seq: number;
    timestamp?: unknown;
    payload?: { triggeringEventIds?: unknown; outcome?: unknown };
  };
}>;
// Snapshot record arrays are immutable and every mounted message row asks about
// the same agent/channel. Admitted record objects are frozen and reused across
// snapshots, and a record's projection depends on no other record, so parse each
// record once per scope and assemble each array from those results.
const parsedRecords = new WeakMap<object, Map<string, readonly Parsed[]>>();
const parsedArrays = new WeakMap<
  object,
  Map<string, Map<string, readonly Parsed[]>>
>();

function parseRecord(
  record: Omit<ActivityRecord, "envelopeId">,
  agent: string,
  channelId: string,
  scope: string,
): readonly Parsed[] {
  // Only a frozen record can be cached by identity.
  let byScope = parsedRecords.get(record);
  if (!byScope && Object.isFrozen(record)) {
    byScope = new Map();
    parsedRecords.set(record, byScope);
  }
  const cached = byScope?.get(scope);
  if (cached) return cached;
  const parsed = activityRecords([record], agent, channelId).flatMap(
    (projected): Parsed[] => {
      try {
        const value = JSON.parse(projected.plaintext);
        if (
          !value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          typeof value.turnId !== "string" ||
          !value.turnId ||
          value.turnId.length > 256
        )
          return [];
        // A frozen projection lets transcripts reuse its parse by identity.
        return [
          { record: byScope ? Object.freeze(projected) : projected, value },
        ];
      } catch {
        return [];
      }
    },
  );
  byScope?.set(scope, parsed);
  return parsed;
}

function parseRecords(
  records: readonly Omit<ActivityRecord, "envelopeId">[],
  agent: string,
  channelId: string,
): readonly Parsed[] {
  let byAgent = parsedArrays.get(records);
  if (!byAgent) {
    byAgent = new Map();
    parsedArrays.set(records, byAgent);
  }
  let byChannel = byAgent.get(agent);
  if (!byChannel) {
    byChannel = new Map();
    byAgent.set(agent, byChannel);
  }
  const cached = byChannel.get(channelId);
  if (cached) return cached;
  const scope = `${agent}\n${channelId}`;
  const parsed: Parsed[] = [];
  for (const record of records)
    if (record.agent === agent)
      parsed.push(...parseRecord(record, agent, channelId, scope));
  byChannel.set(channelId, parsed);
  return parsed;
}

// Most mounted rows have no agent work: index which triggers each snapshot can
// associate so those rows answer without replaying every turn.
const turnTriggers = new WeakMap<
  object,
  ReadonlyMap<string, ReadonlySet<string>>
>();
const anchorTriggers = new WeakMap<object, ReadonlySet<string>>();

/** Agents whose turns name each trigger, keyed by channel and trigger ID. */
export function triggeredAgents(
  turns: readonly Pick<
    ActivityTurn,
    "agent" | "channelId" | "triggeringEventIds"
  >[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const cached = turnTriggers.get(turns);
  if (cached) return cached;
  const index = new Map<string, Set<string>>();
  for (const turn of turns)
    for (const id of turn.triggeringEventIds ?? []) {
      const key = `${turn.channelId}\n${id}`;
      const agents = index.get(key);
      if (agents) agents.add(turn.agent);
      else index.set(key, new Set([turn.agent]));
    }
  if (isStableArray(turns)) turnTriggers.set(turns, index);
  return index;
}

// Every mounted message asks about the same snapshot. Index only live
// presentation here: transcript, outcome and Stop still use exact requests.
const indicators = new WeakMap<ActivitySnapshot, ReadonlySet<string>>();
export function ownsIndicator(
  snapshot: ActivitySnapshot,
  channelId: string,
  agent: string,
  id: string,
) {
  return indicatorKeys(snapshot).has(`${agent}\n${channelId}\n${id}`);
}
function indicatorKeys(snapshot: ActivitySnapshot) {
  const cached = indicators.get(snapshot);
  if (cached) return cached;
  const owners = new Map<string, { key: string; rank: number }>();
  function claim(
    { agent, channelId }: LocalWork | ActivityTurn,
    root: string,
    id: string,
    rank = 0,
  ) {
    const scope = `${agent}\n${channelId}\n${root}`;
    const prior = owners.get(scope);
    if (!prior || rank > prior.rank)
      owners.set(scope, { key: `${agent}\n${channelId}\n${id}`, rank });
  }
  // A delivery can already be "working" while it waits to steer. Keep
  // progress over an empty delivery. Routed siblings have distinct roots.
  for (const row of snapshot.local ?? [])
    if (row.state === "working" || row.state === "waiting")
      claim(
        row,
        row.sourceRootId === null ? "" : row.threadRootId,
        row.messageId,
        activityRank(row),
      );
  // Signed roots separate conversations sharing a turn. Until the messages
  // arrive, use the observed root or the turn itself. Confirmed flat chats
  // share one scope per agent and channel across turns and pending claims.
  for (const turn of snapshot.turns) {
    if (turn.state !== "working" || turn.ambiguous) continue;
    const flatScope =
      !!turn.flat || owners.has(`${turn.agent}\n${turn.channelId}\n`);
    if (turn.requests?.length) {
      // A chat has no thread references. Its top-level messages can all
      // steer one turn, so keep the latest trigger in turn sequence order.
      // Keep signed thread roots when the turn spans threads.
      const flat =
        !turn.threadRootId &&
        turn.requests.every(
          (request) => request.threadRootId === request.messageId,
        );
      if (flat) {
        const resolved = new Set(
          turn.requests.map((request) => request.messageId),
        );
        const latest = (turn.triggerOrder ?? turn.triggeringEventIds)
          ?.filter((id) => resolved.has(id))
          .at(-1);
        if (latest) claim(turn, flatScope ? "" : turn.turnId, latest, 1);
      } else {
        for (const request of turn.requests)
          claim(
            turn,
            flatScope &&
              !turn.threadRootId &&
              request.threadRootId === request.messageId
              ? ""
              : request.threadRootId,
            request.messageId,
            1,
          );
      }
    } else {
      const id =
        turn.pendingTrigger === undefined
          ? turn.triggeringEventIds?.[0]
          : turn.pendingTrigger;
      if (id)
        claim(turn, turn.threadRootId ?? (flatScope ? "" : turn.turnId), id);
    }
  }
  const keys = new Set([...owners.values()].map(({ key }) => key));
  if (Object.isFrozen(snapshot)) indicators.set(snapshot, keys);
  return keys;
}

function anchoredTriggers(parsed: readonly Parsed[]) {
  const cached = anchorTriggers.get(parsed);
  if (cached) return cached;
  const ids = new Set<string>();
  for (const { value } of parsed)
    if (value.kind === "turn_started" || value.kind === "turn_steered")
      for (const id of turnTriggerIds(value.payload?.triggeringEventIds) ?? [])
        ids.add(id);
  anchorTriggers.set(parsed, ids);
  return ids;
}

const isTerminal = (kind: string) =>
  kind === "turn_completed" || kind === "turn_error" || kind === "agent_panic";

type Records = ActivitySnapshot["records"];
const noAnchors: Records = [];
const requestEvidence = new WeakMap<
  Records,
  { channelId: string; records: Records }
>();

// Only anchors and terminal records determine request status, unless a
// malformed or duplicate sequence makes a turn uncertain. In that case
// compare all records. Inspect the same batch children as requestActivity.
function statusRecords(records: Records, channelId: string): Records {
  const cached = requestEvidence.get(records);
  if (cached?.channelId === channelId) return cached.records;
  // Once the raw starts have aged out, only the retained turns can
  // associate a message. A batch may contain starts for several channels.
  if (
    !records.some(
      ({ kind }) =>
        kind === "turn_started" || kind === "turn_steered" || kind === "batch",
    )
  )
    return noAnchors;
  const status: Records[number][] = [];
  const sequences = new Map<string, Set<number>>();
  for (const record of records) {
    const { agent } = record;
    const parsed = parseRecord(
      record,
      agent,
      channelId,
      `${agent}\n${channelId}`,
    );
    let relevant = false;
    for (const { value } of parsed) {
      const { kind, turnId, seq } = value;
      const key = `${agent}\n${turnId}`;
      let seen = sequences.get(key);
      if (!seen) {
        seen = new Set();
        sequences.set(key, seen);
      }
      if (!Number.isSafeInteger(seq) || seq < 0 || seen.has(seq))
        return records;
      seen.add(seq);
      if (
        kind === "turn_started" ||
        kind === "turn_steered" ||
        isTerminal(kind)
      )
        relevant = true;
    }
    if (relevant) status.push(record);
  }
  if (isStableArray(records))
    requestEvidence.set(records, { channelId, records: status });
  return status;
}

function sameEntries<T>(
  before: readonly T[] = [],
  after: readonly T[] = [],
  matches?: (a: T, b: T) => boolean,
) {
  return (
    before === after ||
    (before.length === after.length &&
      before.every((value, i) => {
        const next = after[i];
        return value === next || (next !== undefined && matches?.(value, next));
      }))
  );
}

// A heartbeat can advance a timestamp without changing request state.
// The live preview and Stop controls still follow every step and route.
const sameTurn = (a: ActivityTurn, b: ActivityTurn) =>
  a.agent === b.agent &&
  a.turnId === b.turnId &&
  a.threadRootId === b.threadRootId &&
  a.channelId === b.channelId &&
  !!a.flat === !!b.flat &&
  a.pendingTrigger === b.pendingTrigger &&
  a.triggeringEventIds === b.triggeringEventIds &&
  a.triggerOrder === b.triggerOrder &&
  sameEntries(a.requests, b.requests) &&
  a.ambiguous === b.ambiguous &&
  a.state === b.state &&
  a.outcome === b.outcome;

// Local tool steps and action timestamps update the live preview. Publication
// changes also affect which row owns a reply and when its transcript is ready.
const sameLocalRequest = (a: LocalWork, b: LocalWork) =>
  a.agent === b.agent &&
  a.channelId === b.channelId &&
  a.messageId === b.messageId &&
  a.sourceRootId === b.sourceRootId &&
  a.threadRootId === b.threadRootId &&
  a.state === b.state &&
  a.error === b.error &&
  a.notice === b.notice &&
  a.dismissed === b.dismissed &&
  a.publishing === b.publishing &&
  a.publishedMessageIds === b.publishedMessageIds;

/** Only the evidence used by history groups and message-level request
 * indicators. Readers of live steps, transcripts or controls need all changes. */
export function sameRequestState(
  before: ActivitySnapshot,
  after: ActivitySnapshot,
  channelId: string,
) {
  return (
    before === after ||
    (before.status === after.status &&
      before.trimmed === after.trimmed &&
      !!before.turnsTrimmed === !!after.turnsTrimmed &&
      sameEntries(before.declined, after.declined) &&
      sameEntries(
        before.local,
        after.local,
        (a, b) =>
          sameLocalRequest(a, b) &&
          // A first step can transfer the indicator between busy deliveries.
          (!!a.step === !!b.step ||
            ownsIndicator(before, channelId, a.agent, a.messageId) ===
              ownsIndicator(after, channelId, b.agent, b.messageId)),
      ) &&
      sameEntries(before.turns, after.turns, sameTurn) &&
      (before.records === after.records ||
        sameEntries(
          statusRecords(before.records, channelId),
          statusRecords(after.records, channelId),
        )))
  );
}

// requestWork asks every agent about the same request, and never mutates it.
let lastRequest:
  | { id: string | readonly string[]; wanted: ReadonlySet<string> }
  | undefined;
function wantedTriggers(requestId: string | readonly string[]) {
  if (lastRequest?.id === requestId) return lastRequest.wanted;
  const wanted = new Set(
    (typeof requestId === "string" ? [requestId] : requestId).filter((id) =>
      /^[0-9a-f]{64}$/.test(id),
    ),
  );
  lastRequest = { id: requestId, wanted };
  return wanted;
}

/** Live request association from explicit captured trigger IDs only. No time/name
 * inference, backfill, or broader channel fallback when the start is missing. */
export function requestActivity(
  records: readonly Omit<ActivityRecord, "envelopeId">[],
  agent: string,
  channelId: string,
  requestId: string | readonly string[],
  turns: readonly ActivityTurn[] = [],
) {
  const turnIds = new Set<string>();
  const selected: ActivityRecord[] = [];
  const terminal = new Map<
    string,
    NonNullable<ReturnType<typeof terminalOutcome>>
  >();
  let uncertain = false;
  const result = () => ({ records: selected, turnIds, terminal, uncertain });
  const triggersWanted = wantedTriggers(requestId);
  if (!triggersWanted.size) return result();
  const parsed = parseRecords(records, agent, channelId);
  const anchored = anchoredTriggers(parsed);
  const triggered = triggeredAgents(turns);
  let wanted = false;
  for (const id of triggersWanted)
    if (anchored.has(id) || triggered.get(`${channelId}\n${id}`)?.has(agent)) {
      wanted = true;
      break;
    }
  if (!wanted) return result();
  const ambiguous = new Set(
    turns
      .filter(
        (turn) =>
          turn.agent === agent &&
          turn.channelId === channelId &&
          turn.ambiguous,
      )
      .map((turn) => turn.turnId),
  );
  // The lifecycle's membership of a turn it still holds is authoritative: a
  // start or steer anchors the turn only for messages the lifecycle admitted.
  // A turn it no longer holds, or holds without membership, is replayed from
  // the raw records, admitting each start's and steer's messages in arrival
  // order by the lifecycle's rules, so a list it rejected cannot associate a
  // message here.
  const retained = new Map<string, readonly string[]>();
  for (const turn of turns)
    if (
      turn.agent === agent &&
      turn.channelId === channelId &&
      turn.triggeringEventIds
    )
      retained.set(turn.turnId, turn.triggeringEventIds);
  const replayed = new Map<string, string[]>();
  const anchors: Parsed[] = [];
  for (const anchor of parsed) {
    const { kind, turnId, payload } = anchor.value;
    if (kind !== "turn_started" && kind !== "turn_steered") continue;
    const listed = turnTriggerIds(payload?.triggeringEventIds);
    const members = retained.get(turnId);
    let joined: readonly string[];
    if (members) joined = (listed ?? []).filter((id) => members.includes(id));
    else {
      const known = replayed.get(turnId) ?? [];
      replayed.set(turnId, known);
      joined = freshTurnTriggers(known, listed);
      known.push(...joined);
    }
    if (joined.some((id) => triggersWanted.has(id))) anchors.push(anchor);
  }
  // A steered message joined a turn that started for another message, so it
  // shares that turn's records from its start, or from the steer when the start
  // is not loaded.
  for (const anchor of anchors) {
    if (turnIds.has(anchor.value.turnId)) continue;
    if (ambiguous.has(anchor.value.turnId)) {
      uncertain = true;
      continue;
    }
    const turn = parsed.filter(
      ({ value }) => value.turnId === anchor.value.turnId,
    );
    const starts = turn.filter(({ value }) => value.kind === "turn_started");
    const start =
      anchor.value.kind === "turn_started" ? anchor : (starts[0] ?? anchor);
    // Duplicate starts/sequence resets leave identity ambiguous. Do not mix runs.
    if (
      starts.length > 1 ||
      turn.some(
        ({ value }) => !Number.isSafeInteger(value.seq) || value.seq < 0,
      )
    ) {
      uncertain = true;
      continue;
    }
    const after = turn
      .filter(({ value }) => value.seq >= start.value.seq)
      .sort((a, b) => a.value.seq - b.value.seq);
    if (new Set(after.map(({ value }) => value.seq)).size !== after.length) {
      uncertain = true;
      continue;
    }
    turnIds.add(start.value.turnId);
    selected.push(...after.map(({ record }) => record));
    // Match the lifecycle owner's timestamp admission. Raw future/malformed
    // terminal-looking records remain inspectable but cannot classify outcome.
    const admitted = ({ value, record }: Parsed) =>
      typeof value.timestamp === "string" &&
      Number.isFinite(Date.parse(value.timestamp)) &&
      Date.parse(value.timestamp) <= record.receivedAt + 5000;
    if (!admitted(start)) {
      uncertain = true;
      continue;
    }
    // The lifecycle owner latches the first admitted terminal frame in receipt
    // order, not the largest seq. A later error must not rewrite an earlier end.
    const end = turn.find(
      (item) => isTerminal(item.value.kind) && admitted(item),
    );
    if (end && end.value.seq >= start.value.seq)
      terminal.set(
        start.value.turnId,
        terminalOutcome(end.value.kind, end.value.payload?.outcome) ??
          "unknown",
      );
  }
  // The lifecycle owns bounded request associations and the first terminal
  // receipt. Raw-buffer eviction must not erase either fact.
  for (const turn of turns) {
    if (
      turn.agent !== agent ||
      turn.ambiguous ||
      turn.channelId !== channelId ||
      !turn.triggeringEventIds?.some((id) => triggersWanted.has(id))
    )
      continue;
    turnIds.add(turn.turnId);
    if (turn.outcome) terminal.set(turn.turnId, turn.outcome);
  }
  return result();
}

/** Already scoped lifecycle evidence, never a claim that a reply was delivered.
 * Working dominates; all linked turns must agree before an aggregate end label.
 * Retained request associations survive raw feed trimming. */
export function requestActivityState(
  selected: ReturnType<typeof requestActivity>,
  turns: readonly ActivityTurn[],
  trimmed = 0,
): "waiting" | "working" | "unknown" | "ended" | "error" | "stopped" {
  const linked = [...selected.turnIds].map((id) =>
    turns.find((turn) => turn.turnId === id),
  );
  if (linked.some((turn) => turn?.state === "working")) return "working";
  if (
    (trimmed > 0 &&
      (!linked.length || !linked.every((turn) => turn?.triggeringEventIds))) ||
    selected.uncertain ||
    linked.some((turn) => !turn || turn.state === "unknown")
  )
    return "unknown";
  if (!linked.length) return "waiting";
  if (
    linked.some(
      (turn) => turn?.state !== "ended" || !selected.terminal.has(turn.turnId),
    )
  )
    return "unknown";
  const outcomes = [...selected.terminal.values()];
  if (outcomes.includes("unknown")) return "unknown";
  if (outcomes.includes("error")) return "error";
  return outcomes.includes("stopped") ? "stopped" : "ended";
}
