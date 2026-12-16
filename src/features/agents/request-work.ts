import { isStableArray } from "../../shared/freeze-array.ts";
import type { WorkStep } from "./local-activity";
import type { LocalWorkState } from "./local-activity";
import type { RelaySession } from "../relay/session";
import {
  requestActivity,
  requestActivityState,
  triggeredAgents,
  indicatorKeys,
} from "./request-activity";

type Snapshot = ReturnType<RelaySession["agentActivity"]["snapshot"]>;
export type RequestWork = {
  agent: string;
  state: LocalWorkState | ReturnType<typeof requestActivityState>;
  reason: string | undefined;
  /** The whole error behind a cut `reason`, on this device only. */
  detail?: string;
  /** Latest live local step, such as a tool name. */
  step?: WorkStep;
  lifecycle: boolean;
  /** Exact session root once a request has been routed inside a thread. */
  invocationRootId?: string;
  /** A settled error the owner dismissed on this device. */
  dismissed?: boolean;
  /** Its harness can stop the turn this local request is in. */
  stoppable?: boolean;
  /** This local request can be asked again once it fails. */
  retryable?: boolean;
  /** How this local request's turn ran, such as without its gateway. */
  notice?: string;
  selected: ReturnType<typeof requestActivity>;
  turns: Snapshot["turns"];
  working: boolean;
};
/** Work that no longer needs a pending activity presentation. Errors remain visible. */
export function isSettledWork(entry: Pick<RequestWork, "state">): boolean {
  return ["done", "ended", "superseded", "stopped"].includes(entry.state);
}

// Snapshot record arrays are published through publishStable (immutable by
// contract, not engine-frozen in production) and replaced on change, and every
// mounted row asks about the same channels: index each array's agents once.
const recordAgents = new WeakMap<object, Map<string, string[]>>();
function channelAgents(records: Snapshot["records"], channelId: string) {
  let byChannel = recordAgents.get(records);
  if (!byChannel) {
    if (!isStableArray(records))
      return records
        .filter((record) => record.channelIds.includes(channelId))
        .map((record) => record.agent);
    byChannel = new Map();
    for (const record of records)
      for (const id of record.channelIds) {
        const agents = byChannel.get(id);
        if (!agents) byChannel.set(id, [record.agent]);
        else if (!agents.includes(record.agent)) agents.push(record.agent);
      }
    recordAgents.set(records, byChannel);
  }
  return byChannel.get(channelId) ?? [];
}

// Local work arrays are published whole and replaced on change, and a busy
// channel asks about the same array once per activity run and participant:
// index each array by triggering message once it is asked about again. A
// single ask is cheaper as a plain filter than as an index build.
type LocalWorkEntry = NonNullable<Snapshot["local"]>[number];
type LocalHit = { entry: LocalWorkEntry; index: number };
const localByMessage = new WeakMap<object, Map<string, LocalHit[]> | null>();
function localRequests(
  local: NonNullable<Snapshot["local"]>,
  channelId: string,
  ids: ReadonlySet<string>,
) {
  let byMessage = localByMessage.get(local);
  if (byMessage === undefined) {
    if (isStableArray(local)) localByMessage.set(local, null);
    return local.filter(
      (request) =>
        request.channelId === channelId && ids.has(request.messageId),
    );
  }
  if (byMessage === null) {
    byMessage = new Map();
    for (const [index, entry] of local.entries()) {
      const hits = byMessage.get(entry.messageId);
      if (hits) hits.push({ entry, index });
      else byMessage.set(entry.messageId, [{ entry, index }]);
    }
    localByMessage.set(local, byMessage);
  }
  const hits: LocalHit[] = [];
  for (const id of ids)
    for (const hit of byMessage.get(id) ?? [])
      if (hit.entry.channelId === channelId) hits.push(hit);
  // Several IDs can match: keep the snapshot's own order.
  if (ids.size > 1) hits.sort((a, b) => a.index - b.index);
  return hits.map((hit) => hit.entry);
}

/** Keep exact request evidence for outcomes and control, but give each
 * local session or observed turn just one live row in its thread. */
export function indicatorWork(
  snapshot: Snapshot,
  channelId: string,
  messageId: string | readonly string[],
) {
  return requestWork(snapshot, channelId, messageId).filter((work) => {
    if (work.state !== "working" && work.state !== "waiting") return true;
    // Older observers can carry the triggers only in the raw start record.
    if (
      work.turns.some(
        (turn) => turn.state === "working" && !turn.triggeringEventIds?.length,
      )
    )
      return true;
    const keys = indicatorKeys(snapshot);
    const matches = (id: string) => keys.has(`${work.agent}\n${id}`);
    return typeof messageId === "string"
      ? matches(messageId)
      : messageId.some(matches);
  });
}

/** Only explicit triggering IDs associate work with a message. Typing is not
 * message evidence, and a sibling request must never inherit the same bubble. */
export function requestWork(
  snapshot: Snapshot,
  channelId: string,
  messageId: string | readonly string[],
) {
  const { records } = snapshot;
  const ids = new Set(typeof messageId === "string" ? [messageId] : messageId);
  const requests = localRequests(snapshot.local ?? [], channelId, ids);
  const agents = new Set([
    ...channelAgents(records, channelId),
    ...requests.map((request) => request.agent),
    ...[...ids].flatMap((id) => [
      ...(triggeredAgents(snapshot.turns).get(`${channelId}\n${id}`) ?? []),
    ]),
  ]);
  return [...agents].sort().flatMap<RequestWork>((agent) => {
    const local = requests.filter((entry) => entry.agent === agent);
    if (local.length) {
      const chosen =
        local.find((row) => row.state === "working") ??
        local.find((row) => row.state === "waiting") ??
        local.find((row) => row.state === "error") ??
        local[0];
      if (!chosen) return [];
      return [
        {
          agent,
          state: chosen.state,
          reason: chosen.error,
          ...(chosen.detail ? { detail: chosen.detail } : {}),
          ...(chosen.step ? { step: chosen.step } : {}),
          turns: [],
          selected: {
            records: [],
            turnIds: new Set<string>(),
            terminal: new Map<string, "ended" | "error">(),
            uncertain: false,
          },
          working: chosen.state === "working",
          lifecycle: true,
          ...(chosen.physicalThreadRootId
            ? { invocationRootId: chosen.threadRootId }
            : {}),
          ...(chosen.dismissed ? { dismissed: true } : {}),
          ...(chosen.stoppable ? { stoppable: true } : {}),
          ...(chosen.retryable ? { retryable: true } : {}),
          ...(chosen.notice ? { notice: chosen.notice } : {}),
        },
      ];
    }
    const selected = requestActivity(
      records,
      agent,
      channelId,
      messageId,
      snapshot.turns,
    );
    if (!selected.turnIds.size) return [];
    if (snapshot.turnsTrimmed) selected.uncertain = true;
    const turns = snapshot.turns.filter(
      (turn) =>
        turn.agent === agent &&
        turn.channelId === channelId &&
        selected.turnIds.has(turn.turnId),
    );
    const state = requestActivityState(selected, turns, snapshot.trimmed);
    return [
      {
        agent,
        state,
        reason: undefined,
        lifecycle: false,
        selected,
        turns,
        working: snapshot.status === "listening" && state === "working",
      },
    ];
  });
}
