import {
  useChannelActivitySnapshot,
  useChannelActivitySubscription,
} from "../../features/agents/use-channel-agent-activity";
import { activityTranscript } from "../../features/agents/activity-transcript";
import {
  useEndCueAgents,
  useMountedAnchors,
  useRecordedActivityAgents,
  useWorkAnchor,
  useWorkHandoff,
  useWorkPlace,
} from "../../features/conversation/typing-presentation";
import { useToastNotification } from "../../shared/design-system/ui/Toast";
import { useProfileGeneration } from "../../features/relay/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { AvatarStack } from "../../shared/design-system/ui/AvatarStack";
import type { ComposerAccessoryProps } from "../../features/conversation/contracts";
import { useChannelIdentityNames } from "../../features/identity-names/react";
import type { activityRecords } from "../../features/agents/activity-records";
import {
  openProfileTranscript,
  profileActivityViewTarget,
} from "../../features/profiles/target";
import { publicKeyLabels } from "../../shared/identity/public-key";
import { Button } from "../../shared/design-system/ui/Button";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import {
  OctagonIcon,
  WarningCircleIcon,
  XIcon,
} from "../../shared/design-system/icons";
import {
  NavigationCard,
  NavigationItem,
} from "../../shared/design-system/ui/NavigationItem";
import { ShimmerText } from "../../shared/design-system/ui/ShimmerText";
import { ActivityDisclosure } from "../../features/messages/ActivityDisclosure";
import {
  ActivityOutcome,
  activityOutcomeReason,
} from "../../features/messages/ActivityOutcome";
import { ActivityStepPreview } from "../../features/messages/ActivityStepPreview";
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPopup,
} from "../../shared/design-system/ui/Popover";
import { currentActivity } from "./current-activity";
import { messageWork } from "./message-activity";
import type { ActivityTurn } from "../../features/agents/activity";
import {
  requestStopRoot,
  workStop,
  type WorkStopAgents,
} from "../../features/agents/work-stop";
import { useWorkStops } from "../../features/agents/use-work-stops";
import {
  requestWork,
  type RequestWork,
} from "../../features/agents/request-work";
import {
  localWorkLabel,
  localWorkMatchesThread,
  type WorkStep,
} from "../../features/agents/local-activity";
import {
  useTypingReplacement,
  useActivityTypingReplacement,
} from "../../features/conversation/typing-presentation";
import styles from "./ActivityAccessory.module.css";
import messageStyles from "../../features/messages/Messages.module.css";
import { avatarMedia } from "../../shared/avatar-source";
import { AgentResponsePreview } from "../../features/messages/AgentResponsePreview";
import {
  AgentOwnerHint,
  RemoteAgentHint,
} from "../../features/messages/RemoteAgentHint";
import { remoteWorkDetail } from "../../features/agents/execution-location";

const noSubscribe = () => () => {};
export type ActivityAgents = WorkStopAgents;
type ActivityProps = ComposerAccessoryProps & { agents?: ActivityAgents };
const noWork: RequestWork[] = [];
/** A settled request that stays under its message: an error, a stop, or a
 * finished or superseded turn with a notice about how it ran. */
const settledOutcome = ({
  state,
  notice,
}: Pick<RequestWork, "state" | "notice">) =>
  state === "error" ||
  state === "stopped" ||
  ((state === "done" || state === "superseded") && !!notice);
/** Activity belongs to the exact triggering message, not the composer. Once an
 * agent has publicly replied, its outcome follows that reply instead, and its
 * work still running shows below its later messages: under one of them in a
 * host that places it there, in the conversation's own cue in a host that
 * shows it at the conversation's end. */
export function ActivityAccessory(props: ActivityProps) {
  if (
    props.message?.notice === "execution-failure" &&
    !props.message.edited &&
    !props.message.attachments.length
  )
    return null;
  const request = props.stoppedRequest;
  const author = props.message?.authorId;
  return (
    <>
      <MessageActivity {...props} />
      {request && author && (
        <MessageActivity
          {...props}
          message={request}
          threadRootId={request.threadRootId}
          representedAgents={undefined}
          repliedAgents={undefined}
          followingAgents={undefined}
          anchoredAgents={undefined}
          stoppedRequest={undefined}
          stoppedAgent={author}
          // Visibility follows the request's scope, not the reply row's layout.
          threadScoped={
            props.messageLayout === "thread" || !!props.message?.threadRootId
          }
        />
      )}
      {props.anchorsWork && author && (
        <AnchoredWork {...props} author={author} />
      )}
    </>
  );
}
/** Under an agent's message, that agent's running work on each earlier
 * request whose row has handed it here. Each stays that request's activity,
 * with its own Stop and transcript, and is drawn as the next row of the
 * message's group, as a second message from the agent would be. */
function AnchoredWork(props: ActivityProps & { author: string }) {
  const { author, ...row } = props;
  const handed = useWorkAnchor(
    row.session,
    row.channelId,
    shownInConversation(row),
    row.message?.id,
  );
  // A request stays after its row takes the work back, until what showed here
  // has left: work that ends here leaves as it does under a request.
  const [held, setHeld] = useState(handed);
  const requests = [
    ...handed,
    ...held.filter((old) => !handed.some((request) => request.id === old.id)),
  ];
  if (
    requests.length !== held.length ||
    requests.some((request, index) => request !== held[index])
  )
    setHeld(requests);
  const release = useCallback(
    (id: string) =>
      setHeld((current) => current.filter((request) => request.id !== id)),
    [],
  );
  return requests.map((request) => (
    <MessageActivity
      key={request.id}
      {...row}
      message={request}
      threadRootId={request.threadRootId}
      representedAgents={undefined}
      repliedAgents={undefined}
      followingAgents={undefined}
      anchoredAgents={undefined}
      stoppedRequest={undefined}
      workingAgent={author}
      continued={handed.includes(request) && request !== handed.at(-1)}
      released={!handed.includes(request)}
      onReleased={release}
      threadScoped={
        row.messageLayout === "thread" || !!row.message?.threadRootId
      }
    />
  ));
}
/** The thread whose conversation shows this row's bubble. A thread's root row
 * has no thread root of its own, but its bubble shows in that thread's
 * conversation, so it owns that thread's indicator. */
const shownInConversation = ({
  threadRootId,
  message,
  messageLayout,
}: {
  threadRootId?: string | undefined;
  message?: ActivityProps["message"] | undefined;
  messageLayout?: ActivityProps["messageLayout"];
}) => threadRootId ?? (messageLayout === "thread" ? message?.id : undefined);
type MessageActivityProps = ActivityProps & {
  stoppedAgent?: string;
  workingAgent?: string;
  /** More of `workingAgent`'s work shows below this, under the same message. */
  continued?: boolean;
  /** The request's row has taken `workingAgent`'s work back: it shows
   * nothing new here, and `onReleased` runs once nothing is left to leave. */
  released?: boolean;
  onReleased?: (requestId: string) => void;
  threadScoped?: boolean;
};
/** With `stoppedAgent`, only that agent's outcome for `message`; with
 * `workingAgent`, only that agent's running work for it. */
function MessageActivity(props: MessageActivityProps) {
  const { session, channelId, message, released, onReleased } = props;
  const messageId = message?.id;
  // Every row mounts this; only rows with work mount the part that holds the
  // activity snapshot and subscribes to each step, profile and choice change.
  const subscribe = useChannelActivitySubscription(
    session.agentActivity,
    channelId,
    "requests",
  );
  const hasWork = useSyncExternalStore(subscribe, () => {
    if (!messageId) return false;
    const work = messageWork(
      session.agentActivity.snapshot(channelId),
      channelId,
      messageId,
    );
    return work.live.length > 0 || work.stopped.length > 0;
  });
  const [mounted, setMounted] = useState(hasWork);
  if (hasWork && !mounted && !released) setMounted(true);
  const release = useCallback(() => setMounted(false), []);
  const gone = !!released && !mounted;
  useEffect(() => {
    if (gone && messageId) onReleased?.(messageId);
  }, [gone, messageId, onReleased]);
  return mounted ? (
    <MessageWork {...props} hasWork={hasWork} onIdle={release} />
  ) : null;
}
/** Unmounted once idle and its leave presentation ends, so no fiber of an
 * idle row keeps a superseded activity snapshot alive. */
function MessageWork(
  props: MessageActivityProps & {
    hasWork: boolean;
    onIdle: () => void;
  },
) {
  const { session, channelId, message, canOpen, stoppedAgent } = props;
  const { hasWork, onIdle, workingAgent } = props;
  const messageId = message?.id;
  const recorded = useRecordedActivityAgents(session, channelId, messageId);
  // An agent still working after a public message of its own shows below that
  // message. Where is the host's choice, and a host makes one of two.
  // With `anchoredAgents`, the work moves under the message the host places
  // it at while that message's row is mounted, and stays here otherwise.
  // With `followingAgents`, it moves to the cue at the end of the
  // conversation once that cue shows it, and stays here until then.
  const conversation = shownInConversation(props);
  const anchored = props.anchoredAgents;
  const places = useWorkPlace(
    session,
    channelId,
    conversation,
    messageId,
    hasWork && !!anchored?.length,
  );
  const anchors = useMountedAnchors(
    session,
    channelId,
    conversation,
    hasWork && !!places?.size,
  );
  const following = props.followingAgents;
  const snapshot = useChannelActivitySnapshot(
    hasWork ? session.agentActivity : undefined,
    channelId,
  );
  // In a flat conversation (DM or Solo), when another live request for the
  // same agent is queued or active alongside this row, let the end-of-chat cue
  // own the single live indicator once it shows the agent.
  const sharedFlat = useMemo(() => {
    if (conversation || !messageId || !snapshot) return undefined;
    const agents = new Set<string>();
    for (const row of snapshot.local ?? [])
      if (
        row.channelId === channelId &&
        row.sourceRootId === null &&
        row.messageId !== messageId &&
        (row.state === "working" || row.state === "waiting")
      )
        agents.add(row.agent);
    for (const turn of snapshot.turns)
      if (
        turn.state === "working" &&
        !turn.ambiguous &&
        turn.channelId === channelId &&
        turn.flat &&
        !turn.threadRootId &&
        (turn.requests?.some(
          (request) =>
            request.threadRootId === request.messageId &&
            request.messageId !== messageId,
        ) ||
          (!turn.requests?.length &&
            !!turn.pendingTrigger &&
            turn.pendingTrigger !== messageId))
      )
        agents.add(turn.agent);
    return agents.size ? agents : undefined;
  }, [conversation, messageId, snapshot, channelId]);
  const cued = useEndCueAgents(
    session,
    channelId,
    conversation,
    hasWork && (!!following?.length || !!sharedFlat?.size),
  );
  const work = useMemo(
    () =>
      messageId && snapshot
        ? messageWork(snapshot, channelId, messageId)
        : { live: noWork, stopped: noWork },
    [snapshot, channelId, messageId],
  );
  const entries = [...work.live, ...work.stopped].filter((entry) => {
    if (workingAgent)
      return entry.agent === workingAgent && entry.state === "working";
    const outcome = settledOutcome(entry);
    return stoppedAgent
      ? outcome && entry.agent === stoppedAgent
      : !outcome || !props.repliedAgents?.includes(entry.agent);
  });
  const profiles = useSyncExternalStore(
    hasWork ? session.profiles.subscribe : noSubscribe,
    session.profiles.snapshot,
  );
  const choices = useSyncExternalStore(
    hasWork ? session.agentChoices.subscribe : noSubscribe,
    session.agentChoices.snapshot,
  );
  const resolveName = useChannelIdentityNames(session, channelId);
  const keys = entries.map((entry) => entry.agent);
  const identityKeys = keys.join(":");
  const profileGeneration = useProfileGeneration(session.profiles);
  useEffect(() => {
    void profileGeneration;
    if (identityKeys)
      void session.profiles
        .ensure(identityKeys.split(":"), "background")
        .catch(() => {});
  }, [session.profiles, identityKeys, profileGeneration]);
  const suffixes = publicKeyLabels(keys);
  const names = keys.map((key) =>
    resolveName(
      key,
      profiles.get(key)?.name ??
        choices.identities.find((row) => row.pubkey === key)?.name ??
        suffixes.get(key) ??
        "Agent",
    ),
  );
  const named = (agent: string) => {
    const name = names[keys.indexOf(agent)] ?? "Agent";
    return names.filter((value) => value === name).length > 1
      ? `${name} · ${suffixes.get(agent)}`
      : name;
  };
  const visible = (entry: RequestWork) => {
    if (!canOpen(profileActivityViewTarget(entry.agent) ?? "")) return false;
    if (recorded.has(entry.agent)) return false;
    const threadScoped =
      props.threadScoped ??
      (props.messageLayout === "thread" || !!message?.threadRootId);
    const local = (snapshot?.local ?? []).filter(
      (work) =>
        work.agent === entry.agent &&
        work.channelId === channelId &&
        work.messageId === messageId,
    );
    // Live local work shows where its turn is; an outcome stays on its
    // request, in the channel too while the request has no thread to open.
    const outcome = settledOutcome(entry);
    if (threadScoped && local.length && !outcome)
      return local.some(
        (work) =>
          !work.thread ||
          localWorkMatchesThread(work, message?.threadRootId ?? messageId),
      );
    if (!threadScoped) {
      if (local.length)
        return local.some((work) =>
          work.thread
            ? outcome && message?.replyCount === 0
            : !(
                message &&
                message.replyCount > 0 &&
                work.threadRootId === message.id
              ),
        );
      const turns = activityTranscript(entry.selected.records, {
        agent: entry.agent,
        channelId,
      }).turns;
      if (
        entry.turns.length
          ? entry.turns.every(
              (turn) =>
                !!turn.threadRootId ||
                turns.some(
                  (raw) => raw.turnId === turn.turnId && !!raw.threadRootId,
                ),
            )
          : turns.length && turns.every((turn) => !!turn.threadRootId)
      )
        return false;
    }
    return true;
  };
  // Published replies do not end work. Only a mounted history owner can
  // replace this indicator (via recorded), including when Stop is unavailable.
  const present = entries.filter(visible);
  // Only running work moves. A queued request has not started, so no later
  // message answers it, and a failure stays on the request that failed.
  const handoffs = present.flatMap((entry) => {
    const anchorId =
      entry.state === "working" && anchored?.includes(entry.agent)
        ? places?.get(entry.agent)
        : undefined;
    return anchorId && anchors.has(anchorId) ? [{ entry, anchorId }] : [];
  });
  const handed = handoffs.map(({ entry }) => entry);
  useWorkHandoff(
    session,
    channelId,
    conversation,
    message,
    handoffs.map(({ entry, anchorId }) => ({ agent: entry.agent, anchorId })),
  );
  const shown: Entry[] = present
    .filter(
      (entry) =>
        !props.released &&
        !handed.includes(entry) &&
        !(
          cued.has(entry.agent) &&
          ((entry.state === "working" && following?.includes(entry.agent)) ||
            ((entry.state === "working" || entry.state === "waiting") &&
              sharedFlat?.has(entry.agent)))
        ),
    )
    .map((entry) => {
      const choice = choices.identities.find(
        (row) => row.pubkey === entry.agent,
      );
      return {
        agent: entry.agent,
        name: named(entry.agent),
        picture: profiles.get(entry.agent)?.picture,
        remoteStatus: session.viewer
          ? remoteWorkDetail(choice?.execution, choice?.runtime)
          : undefined,
        working: entry.working,
        state: entry.state,
        reason: entry.reason,
        ...(entry.detail ? { detail: entry.detail } : {}),
        ...(entry.step ? { step: entry.step } : {}),
        ...(entry.stoppable ? { stoppable: true } : {}),
        ...(entry.retryable ? { retryable: true } : {}),
        ...(entry.notice ? { notice: entry.notice } : {}),
        lifecycle: entry.lifecycle,
        invocationRootId: entry.invocationRootId,
        records: entry.selected.records,
        turns: entry.turns,
      };
    });
  // When work ends (not when access is revoked), keep the last bubble long
  // enough for the shared leave recipe, then remove it.
  const section = useRef<HTMLElement>(null);
  const focusAfterRetry = () =>
    section.current
      ?.querySelector<HTMLButtonElement>(
        'button[aria-label^="View agent activity:"]',
      )
      ?.focus();
  const retained = useRef<Entry[]>([]);
  const [leaving, setLeaving] = useState<Entry[] | null>(null);
  const ended = !entries.length;
  useLayoutEffect(() => {
    // Child closes its portal and restores focus before this subtree is inert.
    if (section.current) section.current.inert = !shown.length;
    if (shown.length) {
      retained.current = shown;
      if (leaving) setLeaving(null);
      return;
    }
    if (ended && retained.current.length) setLeaving(retained.current);
    retained.current = [];
  });
  useLayoutEffect(() => {
    if (!leaving) return;
    const animations = section.current?.getAnimations?.() ?? [];
    if (!animations.length) {
      setLeaving(null);
      return;
    }
    let live = true;
    const done = () => {
      if (live) setLeaving(null);
    };
    void Promise.all(animations.map((animation) => animation.finished)).then(
      done,
      done,
    );
    return () => {
      live = false;
    };
  }, [leaving]);
  // The render where work ends keeps the same element (from the last shown
  // entries) so the list never loses and regains its height mid-handoff.
  const bubble = (
    shown.length ? shown : (leaving ?? (ended ? retained.current : []))
  ).filter((entry) => !recorded.has(entry.agent));
  const idle = (!hasWork || !!props.released) && !bubble.length;
  useEffect(() => {
    if (idle) onIdle();
  }, [idle, onIdle]);
  // This message still presents the work it handed to an anchor row, which
  // shows the same request: the conversation's cue stays out throughout.
  const claim = (
    entry: Pick<Entry, "agent" | "lifecycle" | "turns">,
    shared: boolean,
  ) => (
    <TypingReplacement
      shared={shared}
      requestId={
        entry.lifecycle ||
        entry.turns.some((turn) =>
          turn.triggeringEventIds?.includes(messageId ?? ""),
        )
          ? messageId
          : undefined
      }
      key={entry.agent}
      {...props}
      agent={entry.agent}
    />
  );
  const handedClaims = handed.map((entry) => claim(entry, true));
  const primary = bubble[0];
  const compact = bubble.every(settledOutcome);
  const view = primary && (
    <section
      ref={section}
      // Work that moves under the agent's message was already showing: it
      // takes its new place without arriving again, and leaves as any other.
      className={`${styles.root} buzz-arrive ${workingAgent ? styles.joined : ""} ${workingAgent && shown.length ? styles.moved : ""}`}
      data-message-activity=""
      data-arrive="grow"
      data-leaving={shown.length ? undefined : ""}
      data-buzz-ui=""
      aria-label="Agent activity on this message"
      aria-hidden={shown.length ? undefined : true}
    >
      <AgentResponsePreview
        name={primary.name}
        pubkey={primary.agent}
        canOpenProfile={props.canOpen}
        openProfile={props.open}
        bylineHint={
          <>
            <RemoteAgentHint
              session={session}
              viewer={session.viewer}
              pubkey={primary.agent}
            />
            <AgentOwnerHint
              session={session}
              viewer={session.viewer}
              pubkey={primary.agent}
              resolveName={resolveName}
            />
          </>
        }
        participants={bubble.map((entry) => ({
          id: entry.agent,
          name: entry.name,
          picture: avatarMedia(entry.picture, session.media),
        }))}
        picture={avatarMedia(primary.picture, session.media)}
        layout={props.messageLayout}
        // Under its agent's own message, the work is the next row of that
        // message's group, and keeps that form while it leaves.
        continues={
          workingAgent ? (shown.length ? "live" : "leaving") : undefined
        }
        stackNext={props.continued}
      >
        {/* The request's own row claims the work an anchor row shows. */}
        {!workingAgent &&
          shown.map((entry) =>
            claim(
              entry,
              // A settled outcome is not working, so it leaves the cue alone,
              // as does running work the cue is to show below the agent's
              // later message. A queued request's acknowledgement stays its
              // own cue.
              entry.state === "waiting" ||
                (entry.working && !following?.includes(entry.agent)),
            ),
          )}
        <ActivityBubble
          key={`${channelId}:${message?.id ?? ""}`}
          {...props}
          entries={bubble}
          compact={compact}
          interactive={shown.length > 0}
          onRetried={focusAfterRetry}
          section={section}
        />
      </AgentResponsePreview>
    </section>
  );
  return (
    <>
      {handedClaims}
      {view}
    </>
  );
}

type Entry = {
  agent: string;
  name: string;
  picture: string | undefined;
  /** Active fallback for a known remote agent without current step details. */
  remoteStatus: string | undefined;
  working: boolean;
  state: RequestWork["state"];
  reason: string | undefined;
  detail?: string;
  step?: WorkStep;
  stoppable?: boolean;
  retryable?: boolean;
  notice?: string;
  lifecycle: boolean;
  invocationRootId: string | undefined;
  records: ReturnType<typeof activityRecords>;
  turns: readonly ActivityTurn[];
};

/** Keyboard focus that was inside a bubble removed while its work was still
 * showing. Work that moves, from under its request to under its agent's
 * message or from that message to the agent's next, mounts a bubble for the
 * same request before the task ends: that bubble takes the focus, on the same
 * control where it has one. */
let movedFocus:
  | {
      session: object;
      channelId: string;
      requestId: string;
      control: string | null;
    }
  | undefined;
function ActivityBubble({
  entries,
  interactive,
  compact = false,
  onRetried,
  agents,
  section,
  ...props
}: ActivityProps & {
  entries: Entry[];
  interactive: boolean;
  compact?: boolean;
  onRetried: () => void;
  /** The work's row, which goes inert with this bubble when work ends. */
  section: RefObject<HTMLElement | null>;
}) {
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (entries.length === 1 && !compact) setExpanded(false);
  }, [entries.length, compact]);
  const message = props.message;
  const openActivity = (entry: Entry) => {
    const target = profileActivityViewTarget(entry.agent);
    return (
      !!target &&
      props.canOpen(target) &&
      openProfileTranscript(
        target,
        props.open,
        undefined,
        entry.invocationRootId
          ? { channelId: props.channelId, rootId: entry.invocationRootId }
          : undefined,
      )
    );
  };
  const controls = new Map(
    entries.flatMap((entry) => {
      const control =
        message &&
        workStop(
          entry,
          {
            channelId: props.channelId,
            messageId: message.id,
            threadRootId: requestStopRoot(
              entry,
              entry.records,
              props.channelId,
              message.threadRootId ?? message.id,
            ),
          },
          props.session.agentActivity,
          agents,
        );
      return control ? [[entry.agent, control] as const] : [];
    }),
  );
  const { pending: stops, stop } = useWorkStops([...controls.values()]);
  const notify = useToastNotification();
  // A retried request begins again; its popup closes on the new row.
  const retry = (entry: Entry) => {
    if (!message) return;
    try {
      props.session.agentActivity.retry(
        entry.agent,
        props.channelId,
        message.id,
      );
      setExpanded(false);
      // Retry replaces the compact failure trigger with the active work row.
      queueMicrotask(onRetried);
    } catch (error) {
      notify(
        `Couldn’t retry ${entry.name}. ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
  };
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const controlsRoot = useRef<HTMLDivElement>(null);
  const restoreFocusOnRemoval = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    return () => {
      if (node.contains(node.ownerDocument.activeElement))
        trigger.current?.focus({ preventScroll: true });
    };
  }, []);
  const stoppedFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const source = stoppedFocus.current;
    if (!compact || !source) return;
    stoppedFocus.current = null;
    const active = source.ownerDocument.activeElement;
    // Stop replaces the live popup with an inline outcome. Restore focus only
    // when that action still owns it; an intervening user move wins.
    if (active === source || active === source.ownerDocument.body)
      trigger.current?.focus({ preventScroll: true });
  }, [compact]);
  const retirement = useRef({
    interactive,
    onFocusedRemoval: props.onFocusedRemoval,
    session: props.session,
    channelId: props.channelId,
    requestId: message?.id,
  });
  useLayoutEffect(() => {
    retirement.current = {
      interactive,
      onFocusedRemoval: props.onFocusedRemoval,
      session: props.session,
      channelId: props.channelId,
      requestId: message?.id,
    };
  });
  useLayoutEffect(() => {
    const moved = movedFocus;
    const own = retirement.current;
    if (
      moved &&
      moved.session === own.session &&
      moved.channelId === own.channelId &&
      moved.requestId === own.requestId
    ) {
      movedFocus = undefined;
      (
        [...(controlsRoot.current?.querySelectorAll("button") ?? [])].find(
          (button) => button.getAttribute("aria-label") === moved.control,
        ) ?? trigger.current
      )?.focus({ preventScroll: true });
    }
    return () => {
      // Published content and moved work remove this preview immediately,
      // without a leave phase. Ordinary completion uses the existing
      // interactive=false handoff below.
      const { interactive, session, channelId, requestId, onFocusedRemoval } =
        retirement.current;
      if (!interactive) return;
      const focused = trigger.current?.ownerDocument.activeElement;
      if (
        !focused ||
        !(
          controlsRoot.current?.contains(focused) ||
          trigger.current?.contains(focused) ||
          popup.current?.contains(focused)
        )
      )
        return;
      if (requestId) {
        const moved = {
          session,
          channelId,
          requestId,
          control: focused.getAttribute("aria-label"),
        };
        movedFocus = moved;
        // Past this task, a new bubble is new work, not this one moving.
        queueMicrotask(() => {
          if (movedFocus === moved) movedFocus = undefined;
        });
      }
      onFocusedRemoval?.();
    };
  }, []);
  useLayoutEffect(() => {
    if (interactive) return;
    const source = popup.current;
    const button = controlsRoot.current ?? trigger.current;
    // A row of its own also has its agent's portraits and name line, which
    // go inert with the bubble: work under a reply's branch summary never
    // rejoins that reply, so no group takes their focus.
    const row = section.current;
    const document = (source ?? button)?.ownerDocument;
    const active = document?.activeElement;
    const owns = (node: Node) =>
      !!(
        button?.contains(node) ||
        row?.contains(node) ||
        source?.contains(node)
      );
    setExpanded(false);
    if (active && owns(active)) {
      // Commit closure before handing off: its overlay currently hides the
      // host's target. DOM observers release that target at this checkpoint.
      // Keep the retired nodes so unmount does not erase focus ownership.
      queueMicrotask(() => {
        const current = document?.activeElement;
        if (current === document?.body || (current && owns(current)))
          props.onFocusedRemoval?.();
      });
    }
  }, [interactive, props.onFocusedRemoval, section]);
  const working = entries.some((entry) => entry.working);
  // Local work breathes until its first step ("Starting"), like the sidebar and thread.
  const starting = (entry: Entry) =>
    entry.lifecycle &&
    (entry.state === "waiting" || (entry.state === "working" && !entry.step));
  const waiting = entries.some(starting);
  const stepping = entries.some((entry) => entry.working && !starting(entry));

  const failedCount = entries.filter((entry) => entry.state === "error").length;
  const label = (entry: Entry) =>
    entry.lifecycle
      ? localWorkLabel({
          state:
            entry.state === "ended"
              ? "done"
              : entry.state === "unknown"
                ? "error"
                : entry.state,
          ...(entry.reason ? { error: entry.reason } : {}),
          ...(entry.step ? { step: entry.step } : {}),
          ...(entry.notice ? { notice: entry.notice } : {}),
        })
      : entry.state === "error"
        ? "failed"
        : entry.state === "stopped"
          ? "Stopped"
          : entry.working
            ? "working"
            : "status unknown";
  const failedEntries = entries.filter((entry) => entry.state === "error");
  const otherEntries = entries.filter(
    (entry) => !failedEntries.includes(entry),
  );
  const current =
    otherEntries.find((entry) => entry.working && entry.step) ??
    otherEntries.find((entry) => entry.working);
  const currentPreview =
    current && !current.lifecycle
      ? currentActivity(current.records, current.turns)
      : undefined;
  const stepText = current?.step
    ? label(current)
    : currentPreview
      ? [currentPreview.title, currentPreview.detail]
          .filter(Boolean)
          .join(" · ")
      : entries.length === 1
        ? current?.remoteStatus
        : undefined;
  const avatars = (group: Entry[]) => (
    <AvatarStack
      size="mini"
      items={group.map((entry) => ({
        id: entry.agent,
        name: entry.name,
        src: avatarMedia(entry.picture, props.session.media),
        shape: "squircle",
      }))}
    />
  );
  const content = (
    <span className={styles.summaryGroups}>
      {otherEntries.length > 0 && (
        <span className={styles.summaryActivity} data-thread-working="">
          {(working || waiting) && (
            <ActivityStepPreview
              text={stepText}
              state={stepping ? "working" : "waiting"}
            />
          )}
          {entries
            .filter((entry) => entry.state !== "error" && settledOutcome(entry))
            .map((entry) => (
              <ActivityOutcome
                key={entry.agent}
                state={entry.state}
                name={entries.length > 1 ? entry.name : undefined}
                notice={entry.notice}
              />
            ))}
        </span>
      )}
      {failedCount > 0 && (
        <span
          className={`${styles.summaryActivity} ${styles.failure}`}
          data-activity-failure=""
        >
          {avatars(
            failedEntries.filter((entry) => entry.agent !== entries[0]?.agent),
          )}
          <WarningCircleIcon size={12} aria-hidden="true" />
          <span>
            {failedCount === 1 ? "Couldn’t finish" : `${failedCount} failed`}
          </span>
        </span>
      )}
    </span>
  );
  if (!entries.length) return null;
  const stopAction = (entry: Entry) => {
    const control = controls.get(entry.agent);
    if (!control) return null;
    const stopping = stops.has(control.key);
    return (
      <Button
        size="sm"
        variant="plain"
        aria-label={`Stop ${entry.name}`}
        loading={stopping}
        tabIndex={interactive ? undefined : -1}
        onClick={(event) => {
          event.stopPropagation();
          if (!interactive) return;
          if (
            event.currentTarget ===
            event.currentTarget.ownerDocument.activeElement
          )
            stoppedFocus.current = event.currentTarget;
          stop(control, entry.name);
        }}
      >
        <OctagonIcon className={styles.stopIcon} aria-hidden="true" />
        <span>Stop</span>
      </Button>
    );
  };
  const activityLabel = `View agent activity: ${entries
    .map((entry) => {
      const control = controls.get(entry.agent);
      const status =
        control && stops.has(control.key) ? "Stopping…" : label(entry);
      return `${entry.name}, ${entry.remoteStatus ? "remote, " : ""}${status}`;
    })
    .join("; ")}`;
  const single = entries.length === 1 ? entries[0] : undefined;
  const singleControl = single && controls.get(single.agent);
  const singleStopping = !!singleControl && stops.has(singleControl.key);
  const details = (
    <div ref={restoreFocusOnRemoval} className={styles.previews}>
      {entries.map((entry) => {
        // Opens the agent's Activity on this message's transcript.
        const target = profileActivityViewTarget(entry.agent);
        const preview = entry.working
          ? currentActivity(entry.records, entry.turns)
          : undefined;
        const control = controls.get(entry.agent);
        const stopping = !!control && stops.has(control.key);
        return (
          <div key={entry.agent} className={styles.previews}>
            {compact && (
              <p className="text-body-sm">
                {/* A notice says how the turn ran, kept beside its outcome. */}
                {[
                  entry.state === "done" || entry.state === "superseded"
                    ? undefined
                    : activityOutcomeReason(entry.state, entry.reason),
                  entry.notice,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            <NavigationCard>
              <NavigationItem
                variant="option"
                aria-label={`View activity for ${entry.name}`}
                disabled={!target || !props.canOpen(target)}
                onClick={() => {
                  if (openActivity(entry)) setExpanded(false);
                }}
                icon={
                  <ActivityAvatar
                    session={props.session}
                    entry={entry}
                    size="small"
                  />
                }
                label={
                  <span
                    className={`text-body-sm ${styles.preview}`}
                    data-error={
                      !compact && entry.state === "error" ? "" : undefined
                    }
                  >
                    <ShimmerText
                      active={stopping || entry.working || starting(entry)}
                    >
                      {(stopping ? "Stopping…" : undefined) ??
                        (compact
                          ? "View activity"
                          : entry.lifecycle || entry.state === "error"
                            ? label(entry)
                            : !entry.working
                              ? "Activity interrupted or out of date"
                              : (preview?.title ??
                                entry.remoteStatus ??
                                "Waiting for activity details"))}
                    </ShimmerText>
                    {preview?.detail && (
                      <span className={styles.detail}>
                        <ShimmerText active={entry.working}>
                          {preview.detail}
                        </ShimmerText>
                      </span>
                    )}
                  </span>
                }
              />
              {entry.lifecycle && entry.state === "error" ? (
                <span className={styles.action}>
                  {entry.retryable && (
                    <Button
                      size="sm"
                      variant="subtle"
                      aria-label={`Retry ${entry.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        retry(entry);
                      }}
                    >
                      Retry
                    </Button>
                  )}
                  <IconButton
                    size="sm"
                    variant="ghost"
                    aria-label={`Dismiss error from ${entry.name}`}
                    icon={<XIcon />}
                    onClick={(event) => {
                      event.stopPropagation();
                      // Retirement owns the last popup's close and focus
                      // handoff; keep its focused contents until that effect.
                      if (props.message)
                        props.session.agentActivity.dismissError?.(
                          entry.agent,
                          props.channelId,
                          props.message.id,
                        );
                    }}
                  />
                </span>
              ) : control ? (
                <span className={styles.action}>{stopAction(entry)}</span>
              ) : undefined}
            </NavigationCard>
            {entry.lifecycle && entry.state === "error" && entry.detail && (
              // The whole error, local to this device: the row and the
              // channel show only a summary.
              <details className={styles.errorDetail}>
                <summary className="text-body-sm text-secondary">
                  Details
                </summary>
                <pre>{entry.detail}</pre>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
  if (compact)
    return (
      <ActivityDisclosure
        expanded={expanded}
        onToggle={() => setExpanded((open) => !open)}
        trigger={trigger}
        container={popup}
        interactive={interactive}
        label={`${expanded ? "Collapse" : "Show"} activity history: ${entries.map((entry) => `${entry.name}, ${label(entry)}`).join("; ")}`}
        summary={content}
        expandedSummary={content}
      >
        {details}
      </ActivityDisclosure>
    );
  return (
    <PopoverRoot
      open={!single && expanded}
      onOpenChange={(open) => setExpanded(!single && interactive && open)}
    >
      <div
        ref={controlsRoot}
        className={`${messageStyles.activityBubbleControls} ${singleControl ? styles.overlayControls : ""}`}
        data-activity-controls=""
      >
        <PopoverTrigger
          openOnHover={!single && interactive && "preview"}
          {...(!interactive || single
            ? {
                "aria-haspopup": undefined,
                "aria-expanded": undefined,
                "aria-controls": undefined,
              }
            : {})}
          onClick={(event) => {
            if (!interactive) {
              event.preventBaseUIHandler();
              return;
            }
            if (single) {
              event.preventBaseUIHandler();
              openActivity(single);
            }
          }}
          render={
            <button
              ref={trigger}
              tabIndex={interactive ? undefined : -1}
              type="button"
              className={messageStyles.activityBubbleTrigger}
              data-activity-summary=""
              aria-label={activityLabel}
            >
              {singleControl ? (
                <span className={styles.overlayContent}>
                  {singleStopping ? (
                    <ShimmerText active>Stopping…</ShimmerText>
                  ) : (
                    content
                  )}
                </span>
              ) : (
                content
              )}
            </button>
          }
        />
        {single && singleControl && (
          <span
            ref={restoreFocusOnRemoval}
            className={styles.inlineStop}
            data-stopping={singleStopping || undefined}
            data-focus-handoff-skip
          >
            {stopAction(single)}
          </span>
        )}
      </div>
      <PopoverPopup
        ref={popup}
        finalFocus={() =>
          retirement.current.interactive ? trigger.current : false
        }
        side="top"
        padding="list"
        aria-label="Agent activity"
      >
        {expanded && details}
      </PopoverPopup>
    </PopoverRoot>
  );
}

/** Message-linked work replaces the composer control; unassociated work keeps
 * main's existing presentation rather than disappearing without a bubble. */
export function ActivityTypingReplacement(props: ComposerAccessoryProps) {
  // Subscribe to which agents are replaced, not every observer frame.
  const subscribe = useChannelActivitySubscription(
    props.session.agentActivity,
    props.channelId,
    "requests",
  );
  const agents = useSyncExternalStore(subscribe, () => replacedAgents(props));
  return (
    <>
      {agents
        .split(",")
        .filter(Boolean)
        .map((agent) => (
          <TypingReplacement key={agent} {...props} agent={agent} />
        ))}
    </>
  );
}
function replacedAgents(props: ComposerAccessoryProps) {
  const activity = props.session.agentActivity.snapshot(props.channelId);
  const ids = [
    ...(props.threadRootId ? [props.threadRootId] : []),
    ...(activity.local ?? [])
      .filter(
        (request) =>
          request.channelId === props.channelId &&
          (!props.threadRootId ||
            (request.threadRootId ?? request.messageId) === props.threadRootId),
      )
      .map((request) => request.messageId),
    ...activity.turns.flatMap((turn) =>
      turn.channelId === props.channelId
        ? (turn.requests ?? [])
            .filter(
              (request) =>
                !props.threadRootId ||
                request.threadRootId === props.threadRootId,
            )
            .map((request) => request.messageId)
        : [],
    ),
  ];
  return requestWork(activity, props.channelId, ids)
    .map(({ agent }) => agent)
    .join(",");
}
function TypingReplacement({
  session,
  channelId,
  threadRootId,
  message,
  messageLayout,
  agent,
  requestId,
  shared = false,
}: ComposerAccessoryProps & {
  agent: string;
  requestId?: string | undefined;
  /** Only the live bubble shares its registration. It shows the agent working,
   * so the conversation shows no second cue (presence) while this message is
   * its latest. */
  shared?: boolean;
}) {
  const shownIn = shownInConversation({ threadRootId, message, messageLayout });
  useActivityTypingReplacement(
    {
      session,
      channelId,
      threadRootId: shownIn,
      pubkey: agent,
      presence: shared,
      requestId,
      liveBubble: true,
      messageId: message?.id,
    },
    shared,
  );
  useTypingReplacement(
    { session, channelId, threadRootId, pubkey: agent },
    true,
  );
  return null;
}

function ActivityAvatar({
  session,
  entry,
  size = "compact",
}: Pick<ComposerAccessoryProps, "session"> & {
  entry: Entry;
  size?: "compact" | "small";
}) {
  return (
    <Avatar
      src={avatarMedia(entry.picture, session.media)}
      alt={entry.name}
      fallback={entry.name}
      size={size}
      shape="squircle"
    />
  );
}
