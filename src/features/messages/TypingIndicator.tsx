import { useChannelActivitySubscription } from "../agents/use-channel-agent-activity";
import {
  channelTyping,
  useChannelTyping,
  useChannelTypingSubscription,
} from "../relay/use-channel-typing";
import { selectProfiles } from "../relay/profile-selection";
import { useActivityFocusHandoff } from "./use-activity-focus-handoff";
import { liveAgentsStackWithPrevious } from "./message-grouping";
import messageStyles from "./Messages.module.css";
import {
  useEndCue,
  useNamedLatestMessage,
  usePresentedAgents,
  usePresentedRequests,
  useReplacedTypers,
} from "../conversation/typing-presentation";
import { useChannelIdentityNames } from "../identity-names/react";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  openProfileTranscript,
  profileActivityViewKey,
  profileActivityViewTarget,
  type TranscriptInvocation,
} from "../profiles/target";
import {
  currentActivity,
  remoteOwnerTurnId,
  workingIndicators,
  type CurrentActivity,
} from "../agents/current-activity";
import { ownsIndicator } from "../agents/request-activity";
import {
  localActivity,
  localWorkLabel,
  localWorkMatchesThread,
  localWorkRoot,
  type LocalWork,
} from "../agents/local-activity";
import { AgentResponsePreview } from "./AgentResponsePreview";
import {
  AgentOwnerHint,
  RemoteAgentHint,
  RemoteWorkIcon,
} from "./RemoteAgentHint";
import { remoteWorkDetail } from "../agents/execution-location";
import { ActivityStepPreview, activityStepLabel } from "./ActivityStepPreview";
import { AgentActivityRow } from "../agents/AgentActivityRow";
import { NavigationCard } from "../../shared/design-system/ui/NavigationItem";
import { OctagonIcon } from "../../shared/design-system/icons";
import { Button } from "../../shared/design-system/ui/Button";
import { AgentsContext, useAgentsSnapshot } from "../agents/react";
import { conversationWorkStops, type WorkStop } from "../agents/work-stop";
import { useWorkStops } from "../agents/use-work-stops";
import activityStyles from "../agents/ActivityRows.module.css";
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPopup,
} from "../../shared/design-system/ui/Popover";
import type { RelaySession } from "../relay/session";
import type { ComposerSession } from "./composer-session";
import type { MessageLinkOrigin } from "./MessageRow";
import { useComposerScope } from "./composer-overlay";
import styles from "./TypingIndicator.module.css";
import { avatarMedia } from "../../shared/avatar-source";

const noRows: readonly never[] = [];
/** A mounted indicator covers the other mentions in its session too. */
const presentsAllWork = (
  presented: ReadonlySet<string>,
  ...[snapshot, agent, ...scope]: Parameters<typeof workingIndicators>
) => {
  if (!presented.size) return false;
  const work = workingIndicators(snapshot, agent, ...scope);
  return (
    !!work.length &&
    work.every((ids) => ids.some((id) => presented.has(`${agent}\n${id}`)))
  );
};
const sameActivity = (
  a: ReadonlyMap<string, CurrentActivity>,
  b: ReadonlyMap<string, CurrentActivity>,
) =>
  a.size === b.size &&
  [...a].every(([agent, value]) => {
    const other = b.get(agent);
    return (
      other?.label === value.label &&
      other.detailAvailability === value.detailAvailability &&
      other.roots.length === value.roots.length &&
      other.roots.every((root, i) => root === value.roots[i])
    );
  });

type AgentSession = ComposerSession &
  Partial<Pick<RelaySession, "agentActivity">>;
// Public identity classifies typing only; it grants no access to step details.
function knownAgentsOf(
  choices: ReturnType<AgentSession["agentChoices"]["snapshot"]>,
  entries: ReturnType<AgentSession["typing"]["snapshot"]>,
  profiles: ReturnType<AgentSession["profiles"]["snapshot"]>,
) {
  const known = new Set(choices.identities.map(({ pubkey }) => pubkey));
  for (const entry of entries)
    if (profiles.get(entry.pubkey)?.isAgent) known.add(entry.pubkey);
  return known;
}
/** The owner's agents, and which of these typers say they are agents. Reads
 * only these typers' profiles. */
function useKnownAgents(
  session: AgentSession,
  entries: ReturnType<AgentSession["typing"]["snapshot"]>,
) {
  const choices = useSyncExternalStore(
    session.agentChoices.subscribe,
    session.agentChoices.snapshot,
  );
  const readAgentTypers = () => {
    const profiles = session.profiles.snapshot();
    return entries
      .filter((entry) => profiles.get(entry.pubkey)?.isAgent)
      .map((entry) => entry.pubkey)
      .join(",");
  };
  const agentTypers = useSyncExternalStore(
    session.profiles.subscribe,
    readAgentTypers,
    readAgentTypers,
  );
  const knownAgents = useMemo(() => {
    const known = new Set(choices.identities.map(({ pubkey }) => pubkey));
    for (const pubkey of agentTypers ? agentTypers.split(",") : [])
      known.add(pubkey);
    return known;
  }, [choices, agentTypers]);
  return { choices, knownAgents };
}
const threadRootsByRows = new WeakMap<readonly object[], ReadonlySet<string>>();
/** Store snapshots call this on every notification; rows only change by identity. */
const threadRootsOf = (rows: readonly { id: string; replyCount: number }[]) => {
  let roots = threadRootsByRows.get(rows);
  if (!roots) {
    const found = new Set<string>();
    for (const row of rows) if (row.replyCount > 0) found.add(row.id);
    roots = found;
    threadRootsByRows.set(rows, roots);
  }
  return roots;
};
function channelRowsOf(
  session: AgentSession,
  channelId: string,
  watchChannel: boolean,
) {
  return watchChannel
    ? (session.channels?.window?.(channelId).rows ?? noRows)
    : noRows;
}

/** The working agents' keys only, for hosts that do not show their details:
 * re-render when that list changes, not on every typing or profile update. */
export function useLiveConversationAgents(
  session: AgentSession,
  channelId: string,
  threadRootId: string | undefined,
  includeThreads = true,
  latestMessageId?: string,
): readonly string[] {
  const presented = usePresentedAgents(
    session,
    channelId,
    threadRootId,
    latestMessageId,
  );
  const presentedRequests = usePresentedRequests(
    session,
    channelId,
    threadRootId,
    latestMessageId,
  );
  const watchChannel = !threadRootId && !includeThreads;
  const subscribeTyping = useChannelTypingSubscription(
    session.typing,
    channelId,
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = [
        subscribeTyping(listener),
        session.agentChoices.subscribe(listener),
        session.profiles.subscribe(listener),
        session.agentActivity?.subscribe(listener, channelId),
        watchChannel
          ? session.channels?.subscribeWindow?.(channelId, listener)
          : undefined,
      ];
      return () => {
        for (const stop of stops) stop?.();
      };
    },
    [session, channelId, watchChannel, subscribeTyping],
  );
  const getKey = () => {
    const entries = channelTyping(session.typing, channelId);
    const activity = session.agentActivity?.snapshot(channelId);
    const details = currentActivity(
      activity,
      entries,
      knownAgentsOf(
        session.agentChoices.snapshot(),
        entries,
        session.profiles.snapshot(),
      ),
      channelId,
      threadRootId,
      includeThreads,
      threadRootsOf(channelRowsOf(session, channelId, watchChannel)),
    );
    return [...details.keys()]
      .filter(
        (key) =>
          !presented.has(key) &&
          !presentsAllWork(
            presentedRequests,
            activity,
            key,
            channelId,
            threadRootId,
            includeThreads,
          ),
      )
      .sort()
      .join(",");
  };
  const key = useSyncExternalStore(subscribe, getKey, getKey);
  return useMemo(() => (key ? key.split(",") : []), [key]);
}

/** Agents working in one conversation, over existing stores; no reads or capture. */
export function useConversationAgents(
  session: AgentSession,
  channelId: string,
  threadRootId: string | undefined,
  includeThreads = true,
  latestMessageId?: string,
) {
  const replaced = useReplacedTypers(
    session,
    channelId,
    threadRootId,
    latestMessageId,
  );
  const presented = usePresentedAgents(
    session,
    channelId,
    threadRootId,
    latestMessageId,
  );
  const presentedRequests = usePresentedRequests(
    session,
    channelId,
    threadRootId,
    latestMessageId,
  );
  // Typing and profiles elsewhere leave the open conversation alone.
  const entries = useChannelTyping(session.typing, channelId);
  const { choices, knownAgents } = useKnownAgents(session, entries);
  const watchChannel = !threadRootId && !includeThreads;
  const subscribeChannel = useCallback(
    (listener: () => void) =>
      watchChannel
        ? (session.channels?.subscribeWindow?.(channelId, listener) ??
          (() => {}))
        : () => {},
    [session, channelId, watchChannel],
  );
  const channelRows = useSyncExternalStore(subscribeChannel, () =>
    channelRowsOf(session, channelId, watchChannel),
  );
  const channelThreadRoots = useMemo(
    () => threadRootsOf(channelRows),
    [channelRows],
  );
  // Subscribe to what this indicator shows, not every observer frame.
  const subscribeActivity = useChannelActivitySubscription(
    session.agentActivity,
    channelId,
  );
  const last = useRef<ReadonlyMap<string, CurrentActivity>>(new Map());
  const getDetails = () => {
    const next = currentActivity(
      session.agentActivity?.snapshot(channelId),
      entries,
      knownAgents,
      channelId,
      threadRootId,
      includeThreads,
      channelThreadRoots,
    );
    if (!sameActivity(last.current, next)) last.current = next;
    return last.current;
  };
  const details = useSyncExternalStore(
    subscribeActivity,
    getDetails,
    getDetails,
  );
  // The latest message's live bubble is the agent's working indicator, as is
  // mounted history presenting every request it is working on here. Uncovered
  // work keeps the conversation's busy cue.
  const readCovered = () => {
    const snapshot = session.agentActivity?.snapshot(channelId);
    return [...details.keys()]
      .filter((key) =>
        presentsAllWork(
          presentedRequests,
          snapshot,
          key,
          channelId,
          threadRootId,
          includeThreads,
        ),
      )
      .join(",");
  };
  const covered = useSyncExternalStore(
    subscribeActivity,
    readCovered,
    readCovered,
  );
  const activity = session.agentActivity?.snapshot(channelId);
  const agents = [...details.keys()]
    .filter((key) => !presented.has(key) && !covered.split(",").includes(key))
    .sort();
  return {
    activity,
    details,
    entries,
    presentedRequests,
    replaced,
    agents,
    knownAgents,
    choices,
  };
}

// Base UI mounts popup content only while open; building the rows inside a
// component keeps their per-request activity lookups off closed renders.
function ChooserItems({ items }: { items: () => ReactNode }) {
  return items();
}

/** Incoming conversation activity over existing stores. It reads only the
 * missing profiles of the people it names; no capture. */
export const TypingIndicator = memo(function TypingIndicator({
  session,
  channelId,
  threadRootId,
  canOpenActivity,
  openActivity,
  previousAuthor,
  latestMessageId,
  inFlow = false,
  audience = "all",
  presented = true,
}: {
  audience?: "all" | "humans" | "agents";
  /** False while a covered tab keeps this mounted: nobody sees the label. */
  presented?: boolean | undefined;
  previousAuthor?: string | undefined;
  /** For a cue in flow, the conversation's latest message. A live bubble on an
   * earlier message then leaves this cue in place: newer messages sit between
   * the two. A cue outside the timeline ignores it. */
  latestMessageId?: string | undefined;
  inFlow?: boolean;
  session: ComposerSession & Partial<Pick<RelaySession, "agentActivity">>;
  channelId: string;
  threadRootId?: string | undefined;
  canOpenActivity?: ((target: string) => boolean) | undefined;
  openActivity?:
    | ((target: string, origin?: MessageLinkOrigin) => boolean)
    | undefined;
}) {
  const view = useComposerScope();
  const named = useNamedLatestMessage(
    session,
    channelId,
    threadRootId,
    !inFlow,
  );
  const {
    activity,
    details,
    entries,
    presentedRequests,
    replaced,
    agents: activeAgents,
    knownAgents,
    choices,
  } = useConversationAgents(
    session,
    channelId,
    threadRootId,
    !inFlow && audience !== "humans",
    // A cue in flow takes the latest message from its timeline's render, so it
    // never lags a render behind its rows. A cue outside the timeline, such as
    // the composer's status, has no rows of its own: it follows the latest
    // message the timeline names, so it says what the timeline's cue shows.
    inFlow ? latestMessageId : named,
  );
  const subscribeActivity = useChannelActivitySubscription(
    session.agentActivity,
    channelId,
  );
  const lastLocal = useRef(activity?.local ?? noRows);
  const getLocal = () => {
    const next = session.agentActivity?.snapshot(channelId).local ?? noRows;
    if (
      next.length !== lastLocal.current.length ||
      next.some((work, index) => work !== lastLocal.current[index])
    )
      lastLocal.current = next;
    return lastLocal.current;
  };
  useSyncExternalStore(subscribeActivity, getLocal, getLocal);
  const agents = audience === "humans" ? [] : activeAgents;
  const remoteOwnerTurn = useSyncExternalStore(
    subscribeActivity,
    () => {
      const agent = agents.length === 1 ? agents[0] : undefined;
      return agent
        ? remoteOwnerTurnId(
            session.agentActivity?.snapshot(channelId),
            agent,
            channelId,
            threadRootId,
            presentedRequests,
          )
        : undefined;
    },
    () => undefined,
  );
  // The cue in flow shows these agents working below the conversation's
  // messages, so a request they have since replied to leaves them to it.
  useEndCue(session, channelId, threadRootId, inFlow ? agents : noRows);
  const hostedAgents = useContext(AgentsContext);
  useAgentsSnapshot(hostedAgents);
  const controls = new Map(
    agents.map((agent) => [
      agent,
      conversationWorkStops(
        activity,
        agent,
        channelId,
        threadRootId,
        session.agentActivity,
        hostedAgents,
        entries,
      ).filter(
        ({ work }) =>
          !work || !presentedRequests.has(`${agent}\n${work.messageId}`),
      ),
    ]),
  );
  const singleInvocation = (agent: string) => {
    const requests = activity?.local?.filter(
      (work) =>
        work.agent === agent &&
        work.channelId === channelId &&
        (work.state === "working" || work.state === "waiting") &&
        (threadRootId
          ? localWorkMatchesThread(work, threadRootId)
          : !inFlow || !work.thread) &&
        !presentedRequests.has(`${agent}\n${work.messageId}`),
    );
    const work = requests?.length === 1 ? requests[0] : undefined;
    return work?.physicalThreadRootId ? work : undefined;
  };
  const { pending, stop } = useWorkStops(
    [...controls.values()].flatMap((rows) => rows.map((row) => row.control)),
  );
  const resolveName = useChannelIdentityNames(session, channelId);
  // Only the profiles of the people this cue can name.
  const nameable = [
    ...new Set([
      ...entries.map((entry) => entry.pubkey),
      ...details.keys(),
      ...activeAgents,
    ]),
  ]
    .sort()
    .join(",");
  const selection = useMemo(
    () => selectProfiles(session.profiles, nameable ? nameable.split(",") : []),
    [session.profiles, nameable],
  );
  const profiles = useSyncExternalStore(
    selection.subscribe,
    selection.snapshot,
    selection.snapshot,
  );
  // Read only the already-loaded channel window to name threads. No ensure/read.
  const needsRows = agents.length > 0 && !threadRootId;
  const subscribeRows = useCallback(
    (listener: () => void) =>
      needsRows
        ? (session.channels.subscribeWindow?.(channelId, listener) ??
          (() => {}))
        : () => {},
    [session, channelId, needsRows],
  );
  const getRows = useCallback(
    () =>
      needsRows
        ? (session.channels.window?.(channelId).rows ?? noRows)
        : noRows,
    [session, channelId, needsRows],
  );
  const rows = useSyncExternalStore(subscribeRows, getRows);
  const firstAgent = agents[0];
  const humans = entries.filter(
    (entry) =>
      audience !== "agents" &&
      entry.channelId === channelId &&
      entry.threadRootId === threadRootId &&
      !knownAgents.has(entry.pubkey) &&
      !details.has(entry.pubkey) &&
      !replaced.has(entry.pubkey),
  );
  // A typer need not have a loaded message here. While the label is shown,
  // read the named typers' profiles as a live want, so a fleet seeing one pulse
  // staggers its reads. A cancelled background read counts as an eviction.
  const readEvictions = () => session.profiles.evictions?.() ?? 0;
  const evictions = useSyncExternalStore(
    session.profiles.subscribe,
    readEvictions,
    readEvictions,
  );
  const unloaded = presented
    ? humans
        .slice(0, 2)
        .map((entry) => entry.pubkey)
        .filter((pubkey) => !profiles.has(pubkey))
        .sort()
        .join(":")
    : "";
  useEffect(() => {
    void evictions;
    if (unloaded)
      void session.profiles
        .ensure(unloaded.split(":"), "background", { live: true })
        .catch(() => {});
  }, [session, unloaded, evictions]);
  const name = (pubkey: string) =>
    resolveName(pubkey, profiles.get(pubkey)?.name ?? pubkey.slice(0, 10));
  const scopeLabel = (pubkey: string, workRoot?: string) => {
    if (threadRootId) return undefined;
    // Work whose conversation is unknown has no scope to name.
    const roots = (
      workRoot ? [workRoot] : (details.get(pubkey)?.roots ?? [])
    ).filter((root): root is string | null => root === null || !!root);
    // The channel alone is the conversation already shown.
    if (!roots.some(Boolean)) return undefined;
    const labels = roots.slice(0, 2).map((root) => {
      if (root === null) return "Channel conversation";
      const text = rows
        .find((row) => row.id === root)
        ?.content.replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      return `Thread · ${text || root.slice(0, 8)}`;
    });
    return [
      ...labels,
      ...(roots.length > 2 ? [`+${roots.length - 2} more`] : []),
    ].join(" / ");
  };
  // Unknown or multiple scopes open channel activity, never an inferred transcript.
  const activityOrigin = (pubkey: string): MessageLinkOrigin | undefined => {
    const roots = details.get(pubkey)?.roots ?? [];
    const rootId = threadRootId ?? (roots.length === 1 ? roots[0] : undefined);
    return rootId ? { rootId } : undefined;
  };
  // Only work in one known conversation opens straight to its transcript.
  const knownConversation = (pubkey: string) => {
    const roots = details.get(pubkey)?.roots ?? [];
    return (
      !!threadRootId ||
      (roots.length === 1 && (roots[0] === null || !!roots[0]))
    );
  };
  const directTarget = firstAgent
    ? profileActivityViewTarget(firstAgent)
    : undefined;
  // The agent's Activity, opened on this work's transcript.
  const activityRequest = (
    pubkey: string,
    work?: LocalWork,
    workRoot?: string,
  ): Parameters<NavigateActivity> | undefined => {
    const target = profileActivityViewTarget(pubkey);
    if (!target || !openActivity || !canOpenActivity?.(target)) return;
    return [
      target,
      work?.physicalThreadRootId
        ? { rootId: work.threadRootId }
        : workRoot
          ? { rootId: workRoot }
          : activityOrigin(pubkey),
      work?.physicalThreadRootId
        ? { channelId, rootId: work.threadRootId }
        : undefined,
    ];
  };
  const agentStatus = (
    pubkey: string,
    navigate: NavigateActivity,
    work?: LocalWork,
    workRoot?: string,
  ) => {
    const detail = workRoot
      ? currentActivity(
          activity,
          entries,
          knownAgents,
          channelId,
          workRoot,
        ).get(pubkey)
      : details.get(pubkey);
    if (!detail) return null;
    const request = activityRequest(pubkey, work, workRoot);
    const knownRoots = detail.roots.filter(
      (value) => typeof value === "string",
    );
    const conversationRoot =
      workRoot ??
      (work ? localWorkRoot(work) : undefined) ??
      threadRootId ??
      (knownRoots.length === 1 ? knownRoots[0] : undefined);
    const conversation = conversationRoot
      ? `buzz://message?${new URLSearchParams({ channel: channelId, id: conversationRoot, thread: conversationRoot })}`
      : `buzz://channel/${encodeURIComponent(channelId)}`;
    const picture = profiles.get(pubkey)?.picture;
    const agent = choices.identities.find((choice) => choice.pubkey === pubkey);
    const remoteDetail = session.viewer
      ? remoteWorkDetail(agent?.execution, agent?.runtime)
      : undefined;
    const status = work
      ? localWorkLabel(work)
      : detail.detailAvailability === "available"
        ? detail.label
        : detail.detailAvailability === "no-current-step"
          ? (remoteDetail ?? "No current step details received.")
          : "Only typing updates are reaching this app.";
    const scope = scopeLabel(pubkey, workRoot);
    // The row is the way into an agent's transcript for this work.
    if (request)
      return (
        <AgentActivityRow
          name={name(pubkey)}
          picture={avatarMedia(picture, session.media)}
          status={status}
          scope={scope}
          openLabel={`View ${name(pubkey)} activity`}
          onOpen={() => navigate(...request)}
        />
      );
    return (
      <AgentActivityRow
        name={name(pubkey)}
        picture={avatarMedia(picture, session.media)}
        status={status}
        scope={scope}
        openLabel={`Open ${conversationRoot ? "thread" : "conversation"} for ${name(pubkey)}`}
        onOpen={openActivity ? () => navigate(conversation) : undefined}
      />
    );
  };
  const workingText = activeAgents.length
    ? `${activeAgents.map(name).join(", ")}${activeAgents.length === 1 ? " is working" : " are working"}`
    : "";
  const typingText = humans.length
    ? `${humans
        .slice(0, 2)
        .map(({ pubkey }) => name(pubkey))
        .join(
          ", ",
        )}${humans.length > 2 ? ` and ${humans.length - 2} others` : ""}${humans.length === 1 ? " is typing" : " are typing"}`
    : "";
  const uncovered =
    firstAgent && presentedRequests.size
      ? localActivity(
          {
            local:
              activity?.local?.filter(
                (work) =>
                  (threadRootId || !inFlow || !work.thread) &&
                  !presentedRequests.has(`${work.agent}\n${work.messageId}`),
              ) ?? noRows,
          },
          channelId,
          threadRootId,
        ).get(firstAgent)
      : undefined;
  const uncoveredStep =
    uncovered &&
    (uncovered.state === "working" || uncovered.state === "waiting")
      ? localWorkLabel(uncovered)
      : undefined;
  const firstStep =
    uncoveredStep ?? (firstAgent ? details.get(firstAgent)?.label : undefined);
  const previewText =
    (firstAgent && replaced.has(firstAgent) && !uncoveredStep) ||
    firstStep === "Working" ||
    firstStep === "Received · waiting to start" ||
    firstStep === "Starting"
      ? undefined
      : firstStep;
  const visibleStep = activityStepLabel(previewText);
  const stopButton = (
    pubkey: string,
    control: WorkStop,
    root: string | undefined,
    inline = false,
  ) => {
    const stopping = pending.has(control.key);
    return (
      <Button
        size="sm"
        variant="plain"
        aria-label={`Stop ${name(pubkey)}${root && !threadRootId ? ` in ${scopeLabel(pubkey, root)}` : ""}`}
        loading={stopping}
        onClick={() => void stop(control, name(pubkey))}
      >
        <OctagonIcon className={styles.stopIcon} aria-hidden="true" />
        {stopping && !inline ? "Stopping…" : "Stop"}
      </Button>
    );
  };
  // One agent with one stoppable request needs no chooser: the bubble opens
  // its Activity and offers Stop itself, as message activity does.
  const singleRequests =
    agents.length === 1 && firstAgent
      ? controls
          .get(firstAgent)
          ?.filter(
            ({ work }) =>
              !work ||
              !activity ||
              ownsIndicator(activity, channelId, firstAgent, work.messageId),
          )
      : undefined;
  // Another request still needs the chooser, so the bubble never shows one
  // request while Stop ends another. Count threads too: a channel's Stop
  // controls reach its threads' work even where the bubble omits it.
  const otherWork =
    !!firstAgent &&
    workingIndicators(activity, firstAgent, channelId, threadRootId).filter(
      (ids) => !ids.some((id) => presentedRequests.has(`${firstAgent}\n${id}`)),
    ).length > 1;
  // The channel's own cue shows only top-level work; a Stop for a thread there
  // would end work the bubble does not show, so that keeps the chooser too.
  const shown = (request: NonNullable<typeof singleRequests>[number]) => {
    if (threadRootId || !inFlow) return true;
    if (!request.work) return !request.threadRootId;
    // As the cue decides: a reply thread is a thread, marked or not.
    return (
      !request.work.thread &&
      !threadRootsOf(rows).has(request.work.threadRootId)
    );
  };
  const only = singleRequests?.length === 1 ? singleRequests[0] : undefined;
  const single = only && !otherWork && shown(only) ? only : undefined;
  const singleOpen =
    firstAgent && single
      ? activityRequest(firstAgent, single.work, single.threadRootId)
      : undefined;
  const singleStopping = !!single && pending.has(single.control.key);
  const inline =
    firstAgent && single && singleOpen
      ? {
          key: single.work
            ? single.control.key
            : `${single.control.key}:${remoteOwnerTurn ?? ""}`,
          open: singleOpen,
          stopping: singleStopping,
          stop: stopButton(
            firstAgent,
            single.control,
            single.threadRootId,
            true,
          ),
        }
      : undefined;
  return (
    <>
      {/* Establish the live region before the first working/typing transition. */}
      {audience !== "agents" && (
        <span
          className="sr-only"
          role="status"
          aria-label="Conversation activity"
          data-agent-working-status=""
        >
          {[workingText, typingText].filter(Boolean).join(". ")}
        </span>
      )}
      {(agents.length > 0 || humans.length > 0) && (
        <div
          className={styles.typing}
          data-audience={audience}
          data-in-flow={inFlow || undefined}
          data-layout={threadRootId ? "thread" : "timeline"}
          data-conversation-activity=""
        >
          {firstAgent && (
            <AgentResponsePreview
              stackPrevious={liveAgentsStackWithPrevious(
                agents,
                previousAuthor,
              )}
              name={name(firstAgent)}
              pubkey={firstAgent}
              canOpenProfile={canOpenActivity}
              openProfile={
                openActivity &&
                ((target) =>
                  openActivity(
                    target,
                    threadRootId || view
                      ? {
                          ...(threadRootId && { rootId: threadRootId }),
                          ...(view && { view: { rootId: view.rootId } }),
                        }
                      : undefined,
                  ))
              }
              bylineHint={
                <>
                  <RemoteAgentHint
                    session={session}
                    viewer={session.viewer}
                    pubkey={firstAgent}
                  />
                  <AgentOwnerHint
                    session={session}
                    viewer={session.viewer}
                    pubkey={firstAgent}
                    resolveName={resolveName}
                  />
                </>
              }
              participants={agents.map((id) => ({
                id,
                name: name(id),
                picture: avatarMedia(profiles.get(id)?.picture, session.media),
              }))}
              picture={avatarMedia(
                profiles.get(firstAgent)?.picture,
                session.media,
              )}
              layout={threadRootId ? "thread" : "timeline"}
            >
              <AgentChooser
                key={`${channelId}:${threadRootId ?? ""}`}
                label={
                  inline?.stopping && firstAgent
                    ? `Activity: ${name(firstAgent)} stopping`
                    : visibleStep ||
                      (agents.length === 1 && firstAgent
                        ? `Activity: ${name(firstAgent)} working`
                        : `Activity: ${agents.length} agents working`)
                }
                inline={inline}
                content={
                  inline?.stopping ? (
                    <ActivityStepPreview state="working" text="Stopping…" />
                  ) : (
                    <ActivityStepPreview
                      icon={
                        visibleStep && (
                          <RemoteWorkIcon
                            session={session}
                            viewer={session.viewer}
                            pubkey={firstAgent}
                            active
                          />
                        )
                      }
                      state={
                        firstStep === "Received · waiting to start" ||
                        firstStep === "Starting"
                          ? "waiting"
                          : "working"
                      }
                      text={previewText}
                    />
                  )
                }
                openTarget={
                  openActivity &&
                  ((target, origin, invocation) => {
                    const agent = profileActivityViewKey(target);
                    const show = (next: string) => openActivity(next, origin);
                    return agent && (origin?.rootId || knownConversation(agent))
                      ? openProfileTranscript(
                          target,
                          show,
                          undefined,
                          invocation,
                        )
                      : show(target);
                  })
                }
                directTarget={
                  directTarget && canOpenActivity?.(directTarget)
                    ? directTarget
                    : undefined
                }
              >
                {(navigate) =>
                  agents.flatMap((pubkey) => {
                    const requests = controls.get(pubkey) ?? [];
                    if (!requests.length) {
                      const work = singleInvocation(pubkey);
                      return (
                        <div key={pubkey}>
                          {agentStatus(
                            pubkey,
                            navigate,
                            work,
                            work?.physicalThreadRootId,
                          )}
                        </div>
                      );
                    }
                    return requests.map(
                      ({ control, work, threadRootId: root }) => (
                        <NavigationCard key={control.key}>
                          {agentStatus(pubkey, navigate, work, root)}
                          <span className={styles.stopAction}>
                            {stopButton(pubkey, control, root)}
                          </span>
                        </NavigationCard>
                      ),
                    );
                  })
                }
              </AgentChooser>
            </AgentResponsePreview>
          )}
          {humans.length > 0 && (
            <span className={styles.humans} aria-hidden="true">
              <span className={styles.dots} aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className={styles.label}>{typingText}</span>
            </span>
          )}
        </div>
      )}
    </>
  );
});

type NavigateActivity = (
  target: string,
  origin?: MessageLinkOrigin,
  invocation?: TranscriptInvocation,
) => void;

function AgentChooser({
  label,
  content,
  openTarget,
  directTarget,
  inline,
  children,
}: {
  label: string;
  content: ReactNode;
  openTarget?: ((...args: Parameters<NavigateActivity>) => boolean) | undefined;
  directTarget?: string | undefined;
  /** One stoppable request: the bubble opens this Activity and shows Stop. */
  inline?:
    | {
        key: string;
        open: Parameters<NavigateActivity>;
        stop: ReactNode;
        stopping: boolean;
      }
    | undefined;
  children(navigate: NavigateActivity): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // The bubble's controls, including an inline Stop, hand focus on together.
  const controls = useRef<HTMLDivElement>(null);
  useActivityFocusHandoff(controls);
  const popup = useRef<HTMLDivElement>(null);
  const keyboardPreview = useRef(false);
  const actions =
    useRef<
      NonNullable<ComponentProps<typeof PopoverRoot>["actionsRef"]>["current"]
    >(null);
  const single = !!inline;
  // A chooser left open when the others finish must not reopen later.
  useLayoutEffect(() => {
    if (single) setOpen(false);
  }, [single]);
  // A removed inline Stop returns its focus to the bubble.
  const restoreFocusOnRemoval = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    return () => {
      if (node.contains(node.ownerDocument.activeElement))
        trigger.current?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!open) {
      keyboardPreview.current = false;
      return;
    }
    // Hover leaves focus in the composer. Consume Escape before its panel's
    // React handler; Base UI's document-bubble dismissal would arrive too late.
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229)
        return;
      event.preventDefault();
      event.stopPropagation();
      actions.current?.close();
    };
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [open]);
  const navigate: NavigateActivity = (target, origin, invocation) => {
    const previous = document.activeElement;
    // The popup action unmounts after navigation. Existing panel navigation
    // captures activeElement, so give it the retained avatar control instead.
    trigger.current?.focus({ preventScroll: true });
    // Close through Base UI so its hover/press state resets too. A retained
    // conversation keeps this control mounted after navigation.
    if (openTarget?.(target, origin, invocation)) {
      if (actions.current) actions.current.close();
      else setOpen(false);
    } else if (previous instanceof HTMLElement)
      previous.focus({ preventScroll: true });
  };
  const chooserShortcut = !!directTarget && !single;
  return (
    <PopoverRoot
      modal={false}
      open={open && !single}
      onOpenChange={(nextOpen, details) => {
        // Base UI tracks compositionstart/end; also honor the native key flags
        // when composition began before this hover popup mounted.
        if (
          details.reason === "escape-key" &&
          details.event instanceof KeyboardEvent &&
          (details.event.isComposing || details.event.keyCode === 229)
        ) {
          details.cancel();
          return;
        }
        setOpen(nextOpen && !single);
      }}
      actionsRef={actions}
    >
      <div
        ref={controls}
        className={`${messageStyles.activityBubbleControls} ${inline ? styles.inlineControls : ""}`}
        data-stopping={inline?.stopping || undefined}
      >
        <PopoverTrigger
          ref={trigger}
          openOnHover={!single && "preview"}
          {...(single
            ? {
                "aria-haspopup": undefined,
                "aria-expanded": undefined,
                "aria-controls": undefined,
              }
            : {})}
          onClick={(event) => {
            if (!inline) return;
            event.preventBaseUIHandler();
            navigate(...inline.open);
          }}
          render={
            <button
              type="button"
              data-buzz-ui=""
              className={messageStyles.activityBubbleTrigger}
              aria-label={label}
              data-agent-activity-trigger=""
              aria-keyshortcuts={chooserShortcut ? "ArrowDown" : undefined}
              aria-description={
                chooserShortcut
                  ? "Press Down Arrow for working agents and conversation actions."
                  : undefined
              }
              onKeyDown={(event) => {
                if (
                  !chooserShortcut ||
                  event.key !== "ArrowDown" ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229 ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                keyboardPreview.current = true;
                setOpen(true);
                popup.current?.focus();
              }}
            >
              {inline ? (
                <span className={styles.inlineContent}>{content}</span>
              ) : (
                content
              )}
            </button>
          }
        />
        {inline && (
          <span
            key={inline.key}
            ref={restoreFocusOnRemoval}
            className={styles.inlineStop}
            data-stopping={inline.stopping || undefined}
            data-focus-handoff-skip
          >
            {inline.stop}
          </span>
        )}
      </div>
      <PopoverPopup
        ref={popup}
        initialFocus={keyboardPreview.current ? popup : undefined}
        size="wide"
        padding="list"
        side="top"
        align="start"
        aria-label="Working now"
      >
        <section
          className={activityStyles.activityList}
          aria-label="Agents working now"
        >
          <ChooserItems items={() => children(navigate)} />
        </section>
      </PopoverPopup>
    </PopoverRoot>
  );
}
