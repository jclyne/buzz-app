import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { isStableArray } from "../../shared/freeze-array.ts";
import type { ChannelMessage } from "../relay/contracts";
import { useChannelActivitySubscription } from "../agents/use-channel-agent-activity";
import type { RelaySession } from "../relay/session";
import { sameRequestState } from "../agents/request-activity";
import { requestWork, isSettledWork } from "../agents/request-work";
import { continuesMessageGroup } from "./message-grouping";
import { activityRuns, effectiveMessageAuthor } from "./activity-groups";

type Activity = RelaySession["agentActivity"];
type Snapshot = ReturnType<Activity["snapshot"]>;
type ActivityRun = {
  ids: string[];
  history: ChannelMessage[];
  latest: ChannelMessage;
  participants: string[];
  requestId: string | undefined;
  followingMessage: ChannelMessage | undefined;
};
export type ActivityPresentation = ActivityRun & {
  /** Retires the live treatment only; coordination history remains readable. */
  retired: boolean;
  outcomes: Pick<
    ReturnType<typeof requestWork>[number],
    "agent" | "state" | "reason"
  >[];
  /** Only the latest update run for an agent/request owns live work and Stop. */
  liveParticipants: string[];
  /** Agents whose current work or outcome this group can actually present. */
  presentedParticipants: string[];
  /** Agents whose current work this group presents as their working cue. */
  workingParticipants: string[];
  working: boolean;
  /** Latest recorded update belonging to a participant still working here. */
  workingUpdate: ChannelMessage | undefined;
  standalone: boolean;
};
export type ActivityRowPresentation = {
  requestId: string | undefined;
  active: boolean;
  ownsLive: boolean;
  /** A newer message follows this row's run, so the conversation keeps its cue. */
  followed?: boolean;
  /** Keep a failure's author visible in history shared with other agents. */
  showAuthor?: boolean;
  container: "history" | "bubble" | "standalone";
};
// Local work arrays are replaced on change, so index each one's published
// messages once: every activity tick re-asks about every row.
const publishedIndex = new WeakMap<
  object,
  Map<string, NonNullable<Snapshot["local"]>[number][]>
>();
function publishers(local: NonNullable<Snapshot["local"]>) {
  const stable = isStableArray(local);
  if (stable) {
    const known = publishedIndex.get(local);
    if (known) return known;
  }
  const index = new Map<string, NonNullable<Snapshot["local"]>[number][]>();
  for (const entry of local)
    for (const id of entry.publishedMessageIds ?? []) {
      const entries = index.get(id);
      if (!entries) index.set(id, [entry]);
      else if (entries[entries.length - 1] !== entry) entries.push(entry);
    }
  if (stable) publishedIndex.set(local, index);
  return index;
}

/** Requests whose local run published each row: exact causal evidence that
 * the root-flattened reply link of a thread reply cannot carry. */
function publishedRequests(
  rows: readonly ChannelMessage[],
  snapshot: Snapshot | undefined,
) {
  const local = snapshot?.local ?? [];
  const published = new Map<string, string>();
  if (!local.length) return published;
  const index = publishers(local);
  for (const row of rows) {
    const work = index
      .get(row.id)
      ?.find(
        (entry) =>
          entry.agent === row.authorId && entry.channelId === row.channelId,
      );
    if (work) published.set(row.id, work.messageId);
  }
  return published;
}

/** Status belongs to the triggering request, never to all work in its thread. */
function activityStatus(
  group: ActivityRun,
  snapshot: Snapshot | undefined,
  agents: ReadonlySet<string> | undefined,
  requests: ReadonlyMap<string, string>,
  causes: ReadonlyMap<string, string>,
) {
  const { latest, participants, followingMessage: response, requestId } = group;
  const followedByReply =
    !!response &&
    response.audience !== "agents" &&
    !response.membership &&
    response.channelId === latest.channelId &&
    response.threadRootId === latest.threadRootId &&
    response.createdAt >= latest.createdAt &&
    requests.get(response.id) === requestId &&
    (participants.includes(response.authorId) ||
      // A helper can hand its result back to the replying coordinator without
      // the coordinator having authored a message in this activity run.
      ((response.agentEnvelope || agents?.has(response.authorId)) &&
        latest.mentions.includes(response.authorId)));
  // Only causal evidence, signed immediate reply links and activity IDs bind
  // lifecycle evidence. The preceding human message/thread root is useful for
  // layout, not proof that these updates came from that request's turn.
  const work = snapshot
    ? participants.flatMap((agent) => {
        const ids = group.history
          .filter((row) => effectiveMessageAuthor(row) === agent)
          .flatMap((row) => {
            const link = causes.get(row.id) ?? row.replyParentId;
            return [row.id, ...(link ? [link] : [])];
          });
        return requestWork(snapshot, latest.channelId, ids).filter(
          (entry) => entry.agent === agent,
        );
      })
    : [];
  // A layout-associated request may prove ongoing work, but cannot prove
  // completion for an unlinked update. Keep those two evidence paths separate.
  const pending =
    snapshot && requestId
      ? requestWork(snapshot, latest.channelId, requestId).filter(
          (entry) =>
            participants.includes(entry.agent) && !isSettledWork(entry),
        )
      : [];
  const complete = participants.every((agent) =>
    work.some((entry) => entry.agent === agent && isSettledWork(entry)),
  );
  // Known pending, failed or uncertain work wins over the historical fallback.
  // Without lifecycle evidence, a related public reply only retires the live treatment.
  const retired =
    !pending.length &&
    (complete || (!!followedByReply && work.every(isSettledWork)));
  const working = new Set(
    [...work, ...pending]
      .filter((entry) => entry.working)
      .map((entry) => entry.agent),
  );
  const known = new Map(
    [...work, ...pending].map((entry) => [entry.agent, entry]),
  );
  const outcomes: ActivityPresentation["outcomes"] = [...known.values()].filter(
    (entry) => !entry.dismissed && ["error", "stopped"].includes(entry.state),
  );
  // The signed failure message remains evidence after live lifecycle data expires.
  for (const row of group.history)
    if (
      row.notice === "execution-failure" &&
      !row.edited &&
      !row.attachments.length &&
      (!known.has(row.authorId) || known.get(row.authorId)?.state === "unknown")
    )
      outcomes.push({
        agent: row.authorId,
        state: "error",
        reason: row.content,
      });
  return { retired, working, outcomes };
}

/** Authors that loaded evidence shows acting as an agent. */
const authorsOf = (list: readonly ChannelMessage[]) =>
  new Set(
    list
      .filter((row) => row.audience === "agents" || row.agentEnvelope)
      .map(effectiveMessageAuthor),
  );

/** An agent's notice that its work failed, shown as a caption: no activity
 * is drawn under it. */
const failureCaption = (row: ChannelMessage) =>
  row.notice === "execution-failure" && !row.edited && !row.attachments.length;

/** For each message, the agents with a public message after it, whichever
 * request that message answers. `rows` is one whole conversation in the order
 * it was posted, a thread's with its root and every branch: a thread reply's
 * link is flattened to the thread's root, so neither the link nor the level a
 * reply is displayed at says which request it answers. */
export function agentsPostingAfter(
  rows: readonly ChannelMessage[],
  agents: ReadonlySet<string> | undefined,
) {
  const authors = authorsOf(rows);
  const after = new Map<string, readonly string[]>();
  let following: readonly string[] = [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (!row || row.membership || row.audience === "agents") continue;
    if (following.length) after.set(row.id, following);
    if (
      (authors.has(row.authorId) || agents?.has(row.authorId)) &&
      !following.includes(row.authorId)
    )
      // Sorted, so agents taking turns to post leave each earlier message's
      // list equal and its memoized row alone.
      following = [...following, row.authorId].sort();
  }
  return after;
}

/** Where a thread shows the running work of each agent that has posted after
 * a request. `places` maps the request to, for each such agent, the agent's
 * latest message that is both posted after the request and displayed below
 * it; `rows` holds those messages. `after` is `agentsPostingAfter`.
 *
 * `displayed` is the ids of the rows the thread mounts, from top to bottom. A
 * branch shows under its parent, so a reply posted later can be displayed
 * above the request, and a closed branch or a folded run mounts no row. Such a
 * message is no place for the work: an earlier message of the agent's that is
 * shown below the request is, and with none the agent has no entry, so its
 * work stays under the request. */
export function workAnchors(
  rows: readonly ChannelMessage[],
  agents: ReadonlySet<string> | undefined,
  displayed: readonly string[],
) {
  const after = agentsPostingAfter(rows, agents);
  const position = new Map(displayed.map((id, index) => [id, index]));
  const places = new Map<string, ReadonlyMap<string, string>>();
  const anchors = new Set<string>();
  // Each author's displayed messages posted after the row at hand, latest
  // first.
  const posted = new Map<string, { id: string; position: number }[]>();
  let shared: ReadonlyMap<string, string> | undefined;
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    const at = row && position.get(row.id);
    if (!row || at === undefined) continue;
    const place = new Map<string, string>();
    for (const agent of after.get(row.id) ?? []) {
      const anchor = posted
        .get(agent)
        ?.find((message) => message.position > at);
      if (anchor) place.set(agent, anchor.id);
    }
    if (place.size) {
      // Neighbouring requests mostly share their places: one map for them.
      const prior = shared;
      if (
        prior?.size !== place.size ||
        [...place].some(([agent, id]) => prior.get(agent) !== id)
      ) {
        shared = place;
        for (const id of place.values()) anchors.add(id);
      }
      places.set(row.id, shared ?? place);
    }
    if (row.membership || row.audience === "agents" || failureCaption(row))
      continue;
    const messages = posted.get(row.authorId) ?? [];
    messages.push({ id: row.id, position: at });
    posted.set(row.authorId, messages);
  }
  return { after, places, rows: anchors };
}

/** Shared projection for timeline and thread; hosts own scrolling and disclosure state. */
export function activityPresentation(
  rows: readonly ChannelMessage[],
  snapshot: Snapshot | undefined,
  agents: ReadonlySet<string> | undefined,
  rootId?: string,
  canAbsorbFailure: (failure: ChannelMessage) => boolean = () => true,
  /** The whole loaded conversation, when rows are one displayed level of it:
   * a signed claim may name a request loaded at another level. */
  loaded: readonly ChannelMessage[] = rows,
) {
  if (
    !rows.some(
      (row) =>
        row.audience === "agents" ||
        row.agentEnvelope ||
        agents?.has(row.authorId),
    )
  )
    return {
      groups: [] as ActivityPresentation[],
      byRow: new Map<string, ActivityRowPresentation>(),
      representedAgents: new Map<string, string[]>(),
      repliedAgents: new Map<string, string[]>(),
      replyRequests: new Map<string, string>(),
      bubbleAnchors: new Set<string>(),
    };
  let positions: Map<string, number> | undefined;
  const neighbor = (id: string, offset: -1 | 1) => {
    positions ??= new Map(rows.map((row, index) => [row.id, index]));
    const index = positions.get(id);
    return index === undefined ? undefined : rows[index + offset];
  };
  /** The first row after `id` that is not a membership note: a note about who
   * joined or left sits beside the work, so it does not follow it. */
  const nextMessage = (id: string) => {
    positions ??= new Map(rows.map((row, index) => [row.id, index]));
    const index = positions.get(id);
    if (index === undefined) return undefined;
    for (let next = index + 1; next < rows.length; next++)
      if (!rows[next]?.membership) return rows[next];
    return undefined;
  };
  // Each agent row's exact request: its publishing run, else a signed claim
  // naming a loaded human request in the same conversation.
  const causes = publishedRequests(rows, snapshot);
  const requests = new Map<string, string>();
  if (rootId) requests.set(rootId, rootId);
  const representedAgents = new Map<string, string[]>();
  // Each request's latest public reply row per agent.
  const publicReplies = new Map<string, Map<string, string>>();
  const activityAuthors = authorsOf(rows);
  const isAgent = (row: ChannelMessage) => {
    const author = effectiveMessageAuthor(row);
    return activityAuthors.has(author) || agents?.has(author);
  };
  const isRequest = (row: ChannelMessage) =>
    row.audience !== "agents" &&
    !row.relayedFrom?.verified &&
    !isAgent(row) &&
    !row.membership &&
    !!agents &&
    !agents.has(row.authorId);
  // Indexed up front: a skewed clock can order a claim before its request.
  // An author is an agent if loaded evidence anywhere shows it acting as one.
  const loadedAuthors = loaded === rows ? activityAuthors : authorsOf(loaded);
  const humanRequests = new Map(
    loaded
      .filter((row) => isRequest(row) && !loadedAuthors.has(row.authorId))
      .map((row) => [row.id, row]),
  );
  let request = rootId;
  for (const row of rows) {
    const author = effectiveMessageAuthor(row);
    const isAgentRow = isAgent(row);
    if (isRequest(row)) request = row.id;
    const claimed = row.request && humanRequests.get(row.request);
    if (
      isAgentRow &&
      claimed &&
      !causes.has(row.id) &&
      claimed.channelId === row.channelId &&
      // The same thread, the thread's own root, or both top-level.
      (claimed.threadRootId === row.threadRootId ||
        claimed.id === row.threadRootId)
    )
      causes.set(row.id, claimed.id);
    // A thread root is a scope, not necessarily the latest triggering request.
    // Prefer causal evidence, then explicit reply links; otherwise follow the
    // preceding request. An unclaimed public verified relay from another chat
    // does not represent the preceding local human request.
    const parentRequest =
      causes.get(row.id) ??
      (row.replyParentId
        ? (requests.get(row.replyParentId) ?? row.replyParentId)
        : undefined);
    const unclaimedPublicRelay =
      !!row.relayedFrom?.verified &&
      row.audience !== "agents" &&
      !claimed &&
      !causes.has(row.id);
    const rowRequest = isAgentRow
      ? unclaimedPublicRelay
        ? undefined
        : (parentRequest ?? request)
      : request;
    if (rowRequest) requests.set(row.id, rowRequest);
    if (rowRequest && !row.membership && isAgentRow) {
      const represented = representedAgents.get(rowRequest) ?? [];
      if (!represented.includes(author)) represented.push(author);
      representedAgents.set(rowRequest, represented);
      // Relayed rows render as RelayedMessageRow without ActivityAccessory, so
      // they never take over publicReplies / stopped-notice handoff.
      if (row.audience !== "agents" && !row.relayedFrom?.verified) {
        const replies = publicReplies.get(rowRequest) ?? new Map();
        replies.set(author, row.id);
        publicReplies.set(rowRequest, replies);
      }
    }
  }
  const repliedAgents = new Map<string, string[]>();
  const replyRequests = new Map<string, string>();
  for (const [requestId, replies] of publicReplies) {
    repliedAgents.set(requestId, [...replies.keys()]);
    for (const id of replies.values()) replyRequests.set(id, requestId);
  }
  const groups: ActivityPresentation[] = [];
  const activityKey = (row: ChannelMessage) =>
    JSON.stringify([
      row.channelId,
      row.threadRootId,
      requests.get(row.id) ?? row.threadRootId,
      effectiveMessageAuthor(row),
    ]);
  const latestUpdates = new Map(
    rows
      .filter((row) => row.audience === "agents" && !row.membership)
      .map((row) => [activityKey(row), row.id]),
  );
  const bubbleAnchors = new Set<string>();
  const byRow = new Map<string, ActivityRowPresentation>();
  for (const run of activityRuns(rows, requests)) {
    const end = run.at(-1);
    const failure = end && neighbor(end.id, 1);
    const history =
      failure?.notice === "execution-failure" &&
      !failure.edited &&
      !failure.attachments.length &&
      failure.replyParentId &&
      canAbsorbFailure(failure) &&
      end &&
      run.some((row) => row.authorId === failure.authorId) &&
      failure.channelId === end.channelId &&
      failure.threadRootId === end.threadRootId &&
      new Date(failure.createdAt * 1000).toDateString() ===
        new Date(end.createdAt * 1000).toDateString() &&
      requests.get(failure.id) === requests.get(end.id)
        ? [...run, failure]
        : run;
    const first = history[0];
    const latest = history.at(-1);
    if (!first || !latest) continue;
    const participants = [...new Set(history.map(effectiveMessageAuthor))];
    const liveParticipants = participants.filter((agent) =>
      history.some(
        (row) =>
          effectiveMessageAuthor(row) === agent &&
          latestUpdates.get(activityKey(row)) === row.id,
      ),
    );
    const group: ActivityRun = {
      ids: history.map((row) => row.id),
      history,
      latest,
      participants,
      requestId: requests.get(first.id) ?? first.threadRootId,
      followingMessage: nextMessage(latest.id),
    };
    const { retired, working, outcomes } = activityStatus(
      group,
      snapshot,
      agents,
      requests,
      causes,
    );
    const anchor = neighbor(first.id, -1);
    const standalone =
      !anchor ||
      !!anchor.membership ||
      anchor.audience === "agents" ||
      anchor.authorId !== first.authorId ||
      anchor.threadRootId !== first.threadRootId ||
      !continuesMessageGroup(anchor, first);
    if (!standalone && anchor) bubbleAnchors.add(anchor.id);
    const lastByAgent = new Map(
      history.map((row) => [effectiveMessageAuthor(row), row.id]),
    );
    for (const row of history) {
      const author = effectiveMessageAuthor(row);
      const last = lastByAgent.get(author) === row.id;
      byRow.set(row.id, {
        requestId: group.requestId,
        active:
          last && liveParticipants.includes(author) && working.has(author),
        ownsLive:
          last &&
          liveParticipants.includes(author) &&
          !retired &&
          (working.has(author) || !group.followingMessage),
        followed: !!group.followingMessage,
        container: row.id === first.id && standalone ? "standalone" : "bubble",
        showAuthor:
          participants.length > 1 && row.notice === "execution-failure",
      });
    }
    groups.push({
      ...group,
      retired,
      liveParticipants,
      outcomes: outcomes.filter((entry) =>
        liveParticipants.includes(entry.agent),
      ),
      presentedParticipants: liveParticipants.filter(
        (agent) =>
          working.has(agent) || outcomes.some((entry) => entry.agent === agent),
      ),
      workingParticipants: liveParticipants.filter((agent) =>
        working.has(agent),
      ),
      working: liveParticipants.some((agent) => working.has(agent)),
      workingUpdate: history
        .filter((row) => {
          const author = effectiveMessageAuthor(row);
          return (
            row.audience === "agents" &&
            liveParticipants.includes(author) &&
            working.has(author)
          );
        })
        .at(-1),
      standalone,
    });
  }
  return {
    groups,
    byRow,
    representedAgents,
    repliedAgents,
    replyRequests,
    bubbleAnchors,
  };
}
/** Live typing belongs to the indicators. History groups only use request evidence. */
export function useActivityHistorySnapshot(
  activity: Activity | undefined,
  channelId: string | undefined,
) {
  const subscribe = useChannelActivitySubscription(
    activity,
    channelId,
    "requests",
  );
  const read = useMemo(() => {
    let previous: Snapshot | undefined;
    return () => {
      if (!activity || channelId === undefined) return undefined;
      const next = activity.snapshot(channelId);
      if (!previous || !sameRequestState(previous, next, channelId))
        previous = next;
      return previous;
    };
  }, [activity, channelId]);
  return useSyncExternalStore(subscribe, read, read);
}

export function useActivityPresentation(
  rows: readonly ChannelMessage[],
  activity: Activity | undefined,
  agents: ReadonlySet<string> | undefined,
  rootId?: string,
) {
  const snapshot = useActivityHistorySnapshot(activity, rows[0]?.channelId);
  return useMemo(
    () => activityPresentation(rows, snapshot, agents, rootId),
    [rows, snapshot, agents, rootId],
  );
}

/** Each activity projection allocates fresh row values. Reuse the previous ones
 * while they are equal, so memoized rows skip unrelated activity updates. Once
 * `rows` changes, values for rows it no longer has (trimmed from history) go. */
export function useStableRowActivity(rows?: readonly { id: string }[]) {
  const [stable] = useState(() => {
    const activities = new Map<string, ActivityRowPresentation>();
    const agents = new Map<string, readonly string[]>();
    return {
      activity(
        id: string,
        next: ActivityRowPresentation | undefined,
        container = next?.container,
      ) {
        if (!next || !container) {
          activities.delete(id);
          return undefined;
        }
        const prior = activities.get(id);
        if (
          prior &&
          prior.requestId === next.requestId &&
          prior.active === next.active &&
          prior.ownsLive === next.ownsLive &&
          prior.followed === next.followed &&
          prior.showAuthor === next.showAuthor &&
          prior.container === container
        )
          return prior;
        const value = { ...next, container };
        activities.set(id, value);
        return value;
      },
      agents(id: string, next: readonly string[] | undefined) {
        if (!next) {
          agents.delete(id);
          return undefined;
        }
        const prior = agents.get(id);
        if (
          prior &&
          prior.length === next.length &&
          prior.every((agent, index) => agent === next[index])
        )
          return prior;
        agents.set(id, next);
        return next;
      },
      keep(rows: readonly { id: string }[]) {
        if (!activities.size && !agents.size) return;
        const ids = new Set(rows.map((row) => row.id));
        for (const values of [activities, agents])
          for (const id of values.keys())
            if (!ids.has(id.replace(/^(replied|following|anchored):/, "")))
              values.delete(id);
      },
    };
  });
  useEffect(() => {
    if (rows) stable.keep(rows);
  }, [rows, stable]);
  return stable;
}
