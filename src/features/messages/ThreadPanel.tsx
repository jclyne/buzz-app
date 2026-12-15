// biome-ignore-all lint/a11y/noNoninteractiveTabindex: The thread region supports keyboard scrolling and Escape.
import { DialogBarMaterial } from "../../shared/design-system/ui/DialogBarMaterial";
import { hostComposerProvenance } from "./mention-draft";
import { useComposerScope } from "./composer-overlay";
import { useSheetReady, useSheetReveal } from "./sheet-reveal";
import { AgentConnectionSetup } from "../agents/AgentConnectionSetup";
import {
  OverflowBatchContext,
  flushOverflowChecks,
} from "../markdown/code-blocks";
import { TypingIndicator, useLiveConversationAgents } from "./TypingIndicator";
import { ActivityExpansion } from "./ActivityExpansion";
import { ActivityGroupPreview } from "./ActivityGroupPreview";
import {
  activityPresentation,
  workAnchors,
  useActivityHistorySnapshot,
  useStableRowActivity,
} from "./activity-presentation";
import {
  activityRuns,
  isGutterEligibleRelay,
  isVerifiedRelay,
  relayedRuns,
} from "./activity-groups";
import { useWorkPlaces } from "../conversation/typing-presentation";
import { RelayedRunPreview } from "./RelayedRunPreview";
import { GutterMarkRun } from "./GutterMarkRun";
import { useThreadTitlePresentation } from "./thread-title-preference";
import { DayDivider } from "./MessageTimestamp";
import { MessageLoading } from "./MessageLoading";
import { LoadingRegion } from "../../shared/design-system/ui/LoadingRegion";
import { workflowLabel } from "../relay/workflow-attribution";
import { usePanelTabHost } from "../panels/PanelWorkspace";
import { moveMessageSelection } from "./message-selection";
import { MessageSelection } from "./use-message-selection";
import { MessageEditScope } from "./MessageEditScope";
import { useMessageSelectionCopy } from "./selection-copy";
import { ReplySummary } from "./ReplySummary";
import { ReplyBranch } from "./ReplyBranch";
import { replyTree } from "./reply-tree";
import { useChannelIdentityNames } from "../identity-names/react";
import { formatPublicKey } from "../../shared/identity/public-key";
import { Button } from "../../shared/design-system/ui/Button";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { avatarMedia } from "../../shared/avatar-source";
import { PanelHeader } from "../../shared/design-system/ui/PanelHeader";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { LoadStatusIndicator } from "../../shared/LoadStatusIndicator";
import {
  type FocusEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { XIcon } from "../../shared/design-system/icons/index";
import {
  type ConversationExtensions,
  type ConversationKind,
  type ConversationWorkspaceProps,
  WORKSPACE_BODY_RECENT_ROWS,
} from "../conversation/contracts";
import type { ChannelMessage } from "../relay/contracts";
import { compareMessages } from "../relay/message-order";
import type { RelaySession } from "../relay/session";
import { ClaimMainDraft, MainComposer, useReplyHold } from "./reply-hold";
import {
  threadFailure,
  type ThreadRetarget,
  type ThreadSnapshot,
  type ThreadView,
} from "../relay/threads";
import { useProfileGeneration, useRowProfiles } from "../relay/react";
import { diffPreview, rowProfileIds } from "../relay/membership";
import { plainText } from "../markdown/plain-text";
import { createMediaSeek, type MediaSeek } from "./collapsed-media";
import type { DetailsState } from "./DetailsMessage";
import { MessageRow, type MessageLinkOrigin } from "./MessageRow";
import { findMessageRenderer } from "../conversation/MessageBody";
import { TargetOpenerProvider } from "../conversation/opener";
import { MessageContextMenus } from "./MessageActionBar";
import {
  continuesMessageGroup,
  gutterRuns,
  liveAgentsStackWithPrevious,
  publicMessageNeighbor,
  ownsSurface,
} from "./message-grouping";
import { MessageComposer, type MessageComposerProps } from "./MessageComposer";
import { ChannelJoinNotice } from "./ChannelJoinNotice";
import { useListedChannel } from "../relay/listed-channel";
import { useComposerWrites } from "./composer-writes";
import type { CSSProperties } from "react";
import styles from "./Messages.module.css";
import { Reading, readingPositioned } from "./use-reading";
import { useTrailingSheet } from "./use-trailing-sheet";
import { useMessageReveal } from "./use-message-reveal";
import { useArrivalAnnouncement } from "./ArrivalAnnouncement";
import { useMessageLinkOffer } from "./use-message-link-offer";
import { checkingThreadRoot, verifiedThreadRoot } from "./thread-link-offer";
import { glideTarget, useWheelSmoothing } from "./wheel-smoothing";
import { useOpeningFocus, usePendingRequest } from "./use-pending-request";
import {
  replyTarget,
  retireReplyTarget,
  setReplyTarget,
  threadDraftKey,
  useReplyTarget,
} from "./reply-target";
import type { PageNavigation } from "../navigation/service";
import { messageViewKey } from "./view-key";
import { useKnownAgentPubkeys } from "../agents/use-known";
import { JumpToLatestButton } from "./JumpToLatestButton";
import { correctScrollTop } from "./scroll-correction";
import { contentSelector } from "./useFloatingActionBar";
import { markThreadRoot } from "./missing-thread-roots";

export type ThreadPanelProps = {
  intro?: ReactNode;
  body?: ConversationWorkspaceProps["body"];
  /** A workspace's card over the end of the replies, as in a channel. */
  trailing?: ConversationWorkspaceProps["trailing"];
  extensions?: ConversationExtensions | undefined;
  session: RelaySession;
  scope: string;
  channelName: string;
  channelId: string;
  /** Solo agents answer at top level, so a Solo thread is read-only. */
  soloConversation?: boolean | undefined;
  /** For details policies; see MessageRow. */
  conversationKind?: ConversationKind | undefined;
  disabled?: boolean | undefined;
  messageId: string;
  /** Display and compose only within this invocation's branch. */
  subthreadId?: string | undefined;
  sourceThreadId?: string | undefined;
  /** The root the opening named for this thread, a hint only: see
   * createThreadView's `openedRoot`. A conversation navigation names its own. */
  threadRootId?: string | undefined;
  /** Channel workspaces retain the editor across same-thread link navigation. */
  retainThread?: boolean | undefined;
  /** The hosting tab strip owns the title, close and Escape. */
  tabbed?: boolean | undefined;
  /** Called with the reader's verified thread root once it is known. */
  onResolvedRoot?: ((rootId: string) => void) | undefined;
  /** Workspace identity is retained when a link's claimed root was wrong. */
  onDifferentThread?: ((requested: string, kept: string) => void) | undefined;
  /** Retry a failed routed opening with fresh navigation authority. */
  onRetryNavigation?: (() => void) | undefined;
  replyRequest?: number | undefined;
  /** Each new value focuses the reply box, keeping its target. */
  focusRequest?: number | undefined;
  /** A saved draft carries its cancellable target through a delayed root read. */
  autoFocus?: MessageComposerProps["autoFocus"];
  /** Inline Inbox visit retains and reveals its exact selected message. */
  revealSelected?: boolean | undefined;
  /** Reveal an inline target without taking focus from its host. */
  revealFocus?: boolean | undefined;
  /** With revealSelected: each new value reveals the selected message again. */
  revealRequest?: number | undefined;
  latestRequest?: AbortSignal | undefined;
  /** An opening that reads the thread as it opens it names the thread's read
   * time from before that read; each new request decides the divider again. */
  unreadRequest?: { readThrough: number } | undefined;
  headerActions?: ReactNode | undefined;
  /** Saved drafts may compose only against a verified matching root. */
  requireReadyRoot?: boolean | undefined;
  /** The composer cleaned up a sent draft; see MessageComposer's. */
  onDraftSaved?: ((sent: string | undefined) => void) | undefined;
  /** The hosting preview may track delivery of this exact outgoing message. */
  onSend?: ((id: string) => void) | undefined;
  active?: boolean | undefined;
  /** Whether a retained tab shows this thread, apart from `active`, its read
   * policy: a preview is shown without reading. Its composer follows this. */
  shown?: boolean | undefined;
  navigation?: PageNavigation | undefined;
  /** A projected inline visit shares proof without owning this reader's position. */
  linkNavigation?: PageNavigation | undefined;
  /** The composer-focused opening an inline thread presents, which it does
   * not route: its reply box takes focus in place of the revealed message. */
  composerOpening?: PageNavigation | undefined;
  /** Omit to embed the thread: no header or Escape dismissal; the owner supplies both. */
  close?: (() => void) | undefined;
  /** The conversation this thread lives in, named as Inbox rows name it, when
   * the host can show the thread there. */
  parent?: { label: string; open(): void } | undefined;
  onOpenLink(url: string, origin?: MessageLinkOrigin): boolean;
  onOpenMediaReview?(
    messageId: string,
    attachment: ChannelMessage["attachments"][number],
    seconds: number,
    hasComments?: boolean,
    attachments?: ChannelMessage["attachments"],
  ): void;
  canOpenLink?: ((target: string) => boolean) | undefined;
};

const THREAD_RECONNECTING =
  "Reconnecting. Thread refreshes when the connection is back.";

/** Whether replies new to this snapshot can be counted as live arrivals. A
 * window holds the newest replies from its first read, and still holds them
 * while an older page loads or has failed. A refresh may replace the rows,
 * and a view over its memory limit or missing its root has dropped them. */
function countsArrivals(snapshot: ThreadSnapshot) {
  if (!snapshot.direction) return snapshot.status === "ready";
  if (snapshot.resumed) return false;
  return (
    snapshot.status === "ready" ||
    (snapshot.readKind === "older" &&
      !snapshot.limited &&
      !!snapshot.root &&
      (snapshot.status === "loading" || snapshot.status === "error"))
  );
}

/** The ids of the folded group — gutter, activity or relayed — that holds a reply. */
function foldedGroupOf(
  tree: ReturnType<typeof replyTree>,
  id: string,
  topLevelGutter?: readonly { ids: string[]; gutter: ChannelMessage[] }[],
) {
  const gutter = topLevelGutter?.find((run) => run.ids.includes(id));
  if (gutter) return gutter.ids;
  return [...tree.children.values()]
    .flatMap((rows) => [
      ...activityRuns(rows),
      ...relayedRuns(rows).map((run) => run.relayed),
    ])
    .find((group) => group.some((row) => row.id === id))
    ?.map((row) => row.id);
}

/** Safe to retarget through ordinary props; callers do not own internal remount keys. */
export function ThreadPanel(props: ThreadPanelProps) {
  useMessageSelectionCopy();
  const host = !!usePanelTabHost();
  const tabbed = props.tabbed ?? host;
  const { close } = props;
  const viewKey = messageViewKey(
    props.session,
    props.scope,
    props.channelId,
    props.retainThread ? undefined : props.messageId,
  );
  return (
    <ClaimMainDraft>
      <aside
        className={
          close ? styles.thread : `${styles.thread} ${styles.embeddedThread}`
        }
        data-attachment-drop-zone=""
        data-reading-surface=""
        aria-label="Thread"
        onKeyDown={(event) => {
          // Portalled viewers bubble here through React but own their Escape.
          if (
            event.key === "Escape" &&
            !event.shiftKey &&
            !event.defaultPrevented &&
            !tabbed &&
            close &&
            event.currentTarget.contains(event.target as Node)
          ) {
            event.stopPropagation();
            close();
          }
        }}
      >
        {!tabbed && close && (
          <ThreadHeader
            key={`header:${viewKey}`}
            close={close}
            actions={props.headerActions}
          />
        )}
        {props.parent && (
          <p className={styles.threadParent}>
            In{" "}
            <Button variant="link" size="inline" onClick={props.parent.open}>
              {props.parent.label}
            </Button>
          </p>
        )}
        {props.retainThread && !props.subthreadId ? (
          <RetainedThreadPanel key={viewKey} {...props} />
        ) : (
          <OwnedThreadPanel key={viewKey} {...props} />
        )}
      </aside>
    </ClaimMainDraft>
  );
}
function ThreadHeader({
  close,
  actions,
}: {
  close(): void;
  actions?: ReactNode;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus();
  }, []);
  return (
    <PanelHeader
      title="Thread"
      actions={
        <>
          {actions}
          <IconButton
            ref={closeButton}
            size="toolbar"
            aria-label="Close thread"
            onClick={close}
            icon={<XIcon size={18} aria-hidden="true" />}
          />
        </>
      }
    />
  );
}
type SelectionFailure = {
  unavailable: boolean;
  pending: boolean;
  retry(): void;
};
/** Where the reader left a routed visit: a row's offset, or else the end. */
type ThreadPlace = {
  anchor?: { id: string; top: number; ancestors: readonly string[] };
};
const THREAD_PLACE = "thread";
/** Reader lifetime follows the open thread; navigation owns only a reveal request. */
/** The root an opening named: its navigation's, or else its host's. */
function openedRoot(
  navigation: PageNavigation | undefined,
  threadRootId: string | undefined,
) {
  return navigation?.target.kind === "conversation" &&
    navigation.target.threadRootId
    ? navigation.target.threadRootId
    : threadRootId;
}
function RetainedThreadPanel(props: ThreadPanelProps) {
  type Opening = {
    view: ThreadView;
    messageId: string;
    navigation: PageNavigation | undefined;
    revealSelected: boolean | undefined;
    revealRequest: number | undefined;
    // Settles with its selection, so a retarget's line is decided for it.
    unreadRequest: ThreadPanelProps["unreadRequest"];
    revision: number;
  };
  const current = useRef<Opening | undefined>(undefined);
  const [opening, setOpening] = useState<Opening>();
  const [error, setError] = useState<string>();
  // A failure with its retry is all a quick-opening sheet will show.
  useSheetReady(!!error && !opening);
  const [failure, setFailure] = useState<{
    unavailable: boolean;
    messageId: string;
    needsTarget?: boolean;
  }>();
  // Retry keeps its control mounted and focused until the new attempt settles.
  const [pending, setPending] = useState(false);
  const retrying = useRef(false);
  const [attempt, retry] = useState(0);
  // A route to the thread already shown waits while retarget confirms it.
  const [routing, setRouting] = useState<PageNavigation>();
  useEffect(
    () => () => {
      current.current?.view.dispose();
      current.current = undefined;
    },
    [],
  );
  const differentThread = useRef(props.onDifferentThread);
  differentThread.current = props.onDifferentThread;
  const {
    session,
    channelId,
    messageId,
    navigation,
    onRetryNavigation,
    revealSelected,
    revealRequest,
    unreadRequest,
    threadRootId,
  } = props;
  // Clear a same-message selection failure once the view itself recovers from a
  // failed/loading state with that message; never clear a cross-message failure
  // merely because the reply already sits in the loaded window.
  useEffect(() => {
    if (!failure || !opening || failure.messageId !== opening.messageId) return;
    const isReady = () => {
      const snap = opening.view.snapshot();
      return (
        snap.status === "ready" &&
        !snap.error &&
        !snap.recovering &&
        (failure.needsTarget
          ? snap.targetStatus === "ready" &&
            snap.target?.id === failure.messageId
          : snap.root?.id === failure.messageId ||
            snap.target?.id === failure.messageId)
      );
    };
    if (isReady()) return;
    return opening.view.subscribe(() => {
      if (isReady()) setFailure(undefined);
    });
  }, [failure, opening]);
  const retryNavigation = useCallback(() => {
    retrying.current = true;
    setPending(true);
    if (navigation && onRetryNavigation) onRetryNavigation();
    else retry((value) => value + 1);
  }, [navigation, onRetryNavigation]);
  // A new request never clears a previously opened editor while evidence loads.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries the selected request; outer identity owns session/channel lifetime.
  useEffect(() => {
    if (navigation?.signal.aborted) return;
    const request = new AbortController();
    const signal = navigation
      ? AbortSignal.any([request.signal, navigation.signal])
      : request.signal;
    if (!retrying.current) {
      setError(undefined);
      setFailure(undefined);
    }
    const settle = (
      next?: { unavailable: boolean; needsTarget?: boolean },
      message?: string,
    ) => {
      retrying.current = false;
      setPending(false);
      setFailure(next ? { ...next, messageId } : undefined);
      setError(message);
    };
    async function select() {
      const prior = current.current;
      if (
        prior &&
        // The same route re-renders here when its view resolves the root;
        // that is still the shown selection, not a new one to retarget.
        (!navigation || navigation === prior.navigation) &&
        prior.messageId === messageId &&
        prior.revealRequest === revealRequest &&
        !retrying.current
      ) {
        const next = { ...prior, navigation, revealSelected, unreadRequest };
        current.current = next;
        setOpening(next);
        return;
      }
      if (prior?.view.snapshot().root) {
        if (navigation) setRouting(navigation);
        let result: ThreadRetarget;
        try {
          result = await prior.view.retarget(messageId, signal);
        } finally {
          setRouting((routing) =>
            routing === navigation ? undefined : routing,
          );
        }
        if (signal.aborted || current.current !== prior) return;
        if (result === "selected") {
          const next = {
            ...prior,
            messageId,
            navigation,
            revealSelected,
            revealRequest,
            unreadRequest,
          };
          current.current = next;
          setOpening(next);
          settle();
          return;
        }
        if (result === "different" && differentThread.current) {
          settle();
          const kept = { ...prior, navigation: undefined };
          current.current = kept;
          setOpening(kept);
          differentThread.current(messageId, prior.messageId);
          return;
        }
        const needsTarget =
          !!revealSelected ||
          (!!navigation &&
            !(
              navigation.target.kind === "conversation" &&
              navigation.target.threadRootId === messageId
            ));
        if (result === "transient" && prior.messageId === messageId) {
          const snap = prior.view.snapshot();
          if (
            !needsTarget ||
            (snap.targetStatus === "ready" && snap.target?.id === messageId)
          ) {
            // Same-message route confirmation failed transiently and needs no
            // new exact lookup: let the open view recover quietly.
            const next = {
              ...prior,
              navigation,
              revealSelected,
              revealRequest,
              unreadRequest,
            };
            current.current = next;
            setOpening(next);
            settle();
            if (snap.status !== "loading" && !snap.recovering)
              void prior.view.refresh();
            return;
          }
        }
        if (result !== "different") {
          settle({ unavailable: result === "unavailable", needsTarget });
          navigation?.complete({
            status: "failed",
            reason: result === "unavailable" ? "not-found" : "unavailable",
            presented: true,
          });
          return;
        }
      }
      try {
        const exact =
          revealSelected ||
          (navigation?.target.kind === "conversation" &&
            navigation.target.threadRootId !== messageId);
        const view = session.thread(channelId, messageId, {
          exact,
          openedRoot: openedRoot(navigation, threadRootId),
          reading: true,
        });
        prior?.view.dispose();
        const next = {
          view,
          messageId,
          navigation,
          revealSelected,
          revealRequest,
          unreadRequest,
          revision: (prior?.revision ?? 0) + 1,
        };
        current.current = next;
        setOpening(next);
        settle();
        void view.refresh();
      } catch (error) {
        // An existing thread stays usable; its notice owns the retry.
        if (prior) settle({ unavailable: false });
        else
          settle(
            undefined,
            error instanceof Error ? error.message : String(error),
          );
        navigation?.complete({
          status: "failed",
          reason: "unavailable",
          presented: true,
        });
      }
    }
    void select();
    return () => request.abort();
  }, [
    session,
    channelId,
    messageId,
    navigation,
    revealSelected,
    revealRequest,
    unreadRequest,
    threadRootId,
    attempt,
  ]);
  return (
    <>
      {error && !opening && (
        <div className={styles.threadStatus}>
          <LoadStatusIndicator
            state="error"
            label="Retry thread"
            reason={error}
            pending={pending}
            onRetry={retryNavigation}
          />
        </div>
      )}
      {opening ? (
        <ThreadMessages
          {...props}
          key={opening.revision}
          view={opening.view}
          messageId={opening.messageId}
          navigation={opening.navigation}
          routePending={!!routing}
          revealSelected={opening.revealSelected}
          revealRequest={opening.revealRequest}
          unreadRequest={opening.unreadRequest}
          selectionFailure={
            failure && { ...failure, pending, retry: retryNavigation }
          }
        />
      ) : (
        !error && (
          <MessageLoading label="Loading thread…" placeholders={false} />
        )
      )}
    </>
  );
}
function OwnedThreadPanel({
  intro,
  body,
  trailing,
  session,
  extensions,
  scope,
  channelName,
  channelId,
  messageId,
  subthreadId,
  sourceThreadId,
  threadRootId,
  navigation,
  linkNavigation,
  composerOpening,
  onOpenLink,
  onOpenMediaReview,
  canOpenLink,
  soloConversation,
  conversationKind,
  disabled,
  replyRequest,
  focusRequest,
  autoFocus,
  active = true,
  shown,
  revealSelected,
  revealFocus,
  revealRequest,
  latestRequest,
  unreadRequest,
  requireReadyRoot,
  onDraftSaved,
  onSend,
  onResolvedRoot,
}: ThreadPanelProps) {
  const [view, setView] = useState<ThreadView>();
  const [error, setError] = useState<string>();
  useSheetReady(!!error);
  const [attempt, setAttempt] = useState(0);
  // Allocate in the effect, not render/useMemo: StrictMode must not leak owned views.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is explicit recovery after view allocation fails.
  useEffect(() => {
    try {
      if (navigation?.signal.aborted) return;
      const exact =
        !!subthreadId ||
        requireReadyRoot ||
        revealSelected ||
        (navigation?.target.kind === "conversation" &&
          navigation.target.threadRootId !== messageId);
      const owned = session.thread(channelId, subthreadId ?? messageId, {
        exact,
        openedRoot: openedRoot(navigation, threadRootId),
        reading: true,
        ...(subthreadId ? { subthread: true } : {}),
      });
      const cancel = () => {
        owned.dispose();
        setView(undefined);
      };
      setError(undefined);
      setView(owned);
      navigation?.signal.addEventListener("abort", cancel, { once: true });
      if (subthreadId) void owned.refresh({ messageId, sourceThreadId });
      else void owned.refresh();
      return () => {
        navigation?.signal.removeEventListener("abort", cancel);
        owned.dispose();
      };
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      navigation?.complete({
        status: "failed",
        reason: "unavailable",
        presented: true,
      });
    }
  }, [
    session,
    channelId,
    messageId,
    subthreadId,
    sourceThreadId,
    threadRootId,
    attempt,
    navigation,
    revealSelected,
    requireReadyRoot,
  ]);
  useLayoutEffect(() => {
    if (error) linkNavigation?.complete({ status: "opened" });
  }, [error, linkNavigation]);
  return error ? (
    <div className={styles.threadStatus}>
      <LoadStatusIndicator
        state="error"
        label="Retry thread"
        reason={error}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    </div>
  ) : view ? (
    <ThreadMessages
      intro={intro}
      body={body}
      trailing={trailing}
      soloConversation={soloConversation}
      conversationKind={conversationKind}
      disabled={disabled}
      extensions={extensions}
      session={session}
      scope={scope}
      channelId={channelId}
      channelName={channelName}
      view={view}
      navigation={navigation}
      linkNavigation={linkNavigation}
      composerOpening={composerOpening}
      messageId={messageId}
      replyRequest={replyRequest}
      focusRequest={focusRequest}
      autoFocus={autoFocus}
      active={active}
      shown={shown}
      revealSelected={revealSelected}
      revealFocus={revealFocus}
      revealRequest={subthreadId ? revealRequest : undefined}
      latestRequest={subthreadId ? latestRequest : undefined}
      unreadRequest={unreadRequest}
      requireReadyRoot={requireReadyRoot}
      subthreadId={subthreadId}
      sourceThreadId={sourceThreadId}
      threadRootId={threadRootId}
      onDraftSaved={onDraftSaved}
      onSend={onSend}
      onResolvedRoot={onResolvedRoot}
      onOpenLink={onOpenLink}
      onOpenMediaReview={onOpenMediaReview}
      canOpenLink={canOpenLink}
    />
  ) : (
    <MessageLoading label="Loading thread…" placeholders={false} />
  );
}
function ThreadMessages({
  intro,
  body,
  trailing,
  session,
  extensions,
  scope,
  channelId,
  channelName,
  messageId,
  view,
  navigation,
  linkNavigation,
  composerOpening,
  onOpenLink,
  onOpenMediaReview,
  canOpenLink,
  soloConversation,
  conversationKind,
  disabled,
  replyRequest,
  focusRequest,
  autoFocus,
  active,
  shown: composerShown,
  revealSelected,
  revealFocus,
  revealRequest,
  latestRequest,
  unreadRequest,
  requireReadyRoot,
  subthreadId,
  sourceThreadId,
  threadRootId,
  onDraftSaved,
  onSend,
  selectionFailure,
  onResolvedRoot,
  routePending,
}: {
  intro?: ReactNode;
  body?: ThreadPanelProps["body"];
  trailing?: ThreadPanelProps["trailing"];
  subthreadId?: string | undefined;
  sourceThreadId?: ThreadPanelProps["sourceThreadId"];
  threadRootId?: ThreadPanelProps["threadRootId"];
  onResolvedRoot?: ThreadPanelProps["onResolvedRoot"];
  /** A route to this reader is on its way: until it lands, a reader not yet
   * shown stays hidden and unread rather than showing a place the route
   * replaces. */
  routePending?: boolean | undefined;
  /** A same-thread link that couldn't open; the current thread stays usable. */
  selectionFailure?: SelectionFailure | undefined;
  /** Solo agents answer at top level, so a Solo thread is read-only. */
  soloConversation?: boolean | undefined;
  conversationKind?: ConversationKind | undefined;
  disabled?: boolean | undefined;
  extensions?: ConversationExtensions | undefined;
  session: RelaySession;
  scope: string;
  channelId: string;
  channelName: string;
  messageId: string;
  view: ThreadView;
  replyRequest?: number | undefined;
  focusRequest?: number | undefined;
  autoFocus?: ThreadPanelProps["autoFocus"];
  active?: boolean | undefined;
  shown?: ThreadPanelProps["shown"];
  revealSelected?: boolean | undefined;
  /** Reveal an inline target without taking focus from its host. */
  revealFocus?: boolean | undefined;
  revealRequest?: number | undefined;
  latestRequest?: AbortSignal | undefined;
  unreadRequest?: ThreadPanelProps["unreadRequest"];
  requireReadyRoot?: boolean | undefined;
  onDraftSaved?: ThreadPanelProps["onDraftSaved"];
  onSend?: ThreadPanelProps["onSend"];
  navigation?: PageNavigation | undefined;
  linkNavigation?: ThreadPanelProps["linkNavigation"];
  composerOpening?: ThreadPanelProps["composerOpening"];
  onOpenLink(url: string, origin?: MessageLinkOrigin): boolean;
  onOpenMediaReview?: ThreadPanelProps["onOpenMediaReview"];
  canOpenLink?: ((target: string) => boolean) | undefined;
}) {
  const channelAccess = useListedChannel(
    session.channels,
    channelId,
    (listed) => {
      const channel = listed ?? session.channels?.get?.(channelId);
      if (channel?.archived) return "archived";
      if (channel?.viewerRole === "guest") return "guest";
      if (channel?.readOnly && !channel.cached) {
        return channel.channelType === "stream" ||
          channel.channelType === "forum" ||
          (channel.channelType === "solo" && channel.joinRole === "guest")
          ? "joinable"
          : "preview";
      }
      return listed && !listed.readOnly ? "member" : "other";
    },
  );
  const preview =
    channelAccess === "joinable" ||
    channelAccess === "preview" ||
    channelAccess === "archived" ||
    channelAccess === "guest";
  const joinRole = useListedChannel(
    session.channels,
    channelId,
    (listed) => (listed ?? session.channels?.get?.(channelId))?.joinRole,
  );
  const canBroadcast = useListedChannel(
    session.channels,
    channelId,
    (channel) =>
      !channel?.huddle &&
      (channel?.channelType === "stream" || channel?.channelType === "forum"),
  );
  const [joinNoticeHeight, setJoinNoticeHeight] = useState(0);
  const [joining, setJoining] = useState(false);
  const snapshot = useSyncExternalStore(
    view.subscribe,
    view.snapshot,
    view.snapshot,
  );
  const messageRenderers = useSyncExternalStore(
    extensions?.messages?.subscribe ?? noSubscribe,
    extensions?.messages?.snapshot ?? noContributions,
    noContributions,
  );
  const activitySnapshot = useActivityHistorySnapshot(
    session.agentActivity,
    channelId,
  );
  const stableActivity = useStableRowActivity();
  const resolvedRoot = snapshot.root?.id;
  const reportRoot = useRef(onResolvedRoot);
  reportRoot.current = onResolvedRoot;
  // The relay answering without this thread's root confirms it missing, so a
  // channel copy of one of its replies offers its own thread instead.
  const rootMissing = !!snapshot.missing && !snapshot.root;
  useEffect(() => {
    if (rootMissing) markThreadRoot(session.scope, channelId, messageId, false);
    else if (resolvedRoot)
      markThreadRoot(session.scope, channelId, resolvedRoot, true);
  }, [rootMissing, resolvedRoot, session.scope, channelId, messageId]);
  // Read the current root only when sharing; paging must not invalidate every reply row.
  const getThreadRoot = useCallback(() => {
    const current = view.snapshot();
    return current.status === "ready" ? current.root : undefined;
  }, [view]);
  const tree = useMemo(
    () => replyTree(snapshot.replies, snapshot.root?.id),
    [snapshot.replies, snapshot.root?.id],
  );
  const titlePresentation = useThreadTitlePresentation(scope, channelId);
  const isThreadGutterRelay = useCallback(
    (row: ChannelMessage) =>
      isGutterEligibleRelay(
        row,
        !!findMessageRenderer(messageRenderers, row),
      ) &&
      row.replyCount === 0 &&
      !tree.children.get(row.id)?.length,
    [messageRenderers, tree],
  );
  const allTopLevelGutterRuns = useMemo(
    () =>
      titlePresentation === "gutter"
        ? gutterRuns(tree.children.get(undefined) ?? [], isThreadGutterRelay)
        : [],
    [titlePresentation, tree, isThreadGutterRelay],
  );
  const branchReplies = useMemo(() => {
    const branches = new Map<string, ChannelMessage[]>();
    for (const reply of snapshot.replies) {
      for (const ancestor of tree.ancestors(reply.id)) {
        const replies = branches.get(ancestor) ?? [];
        replies.push(reply);
        branches.set(ancestor, replies);
      }
    }
    return branches;
  }, [tree, snapshot.replies]);
  const subscribeUnread = useCallback(
    (listener: () => void) =>
      session.unread.subscribe(
        { kind: "thread", channelId, rootId: snapshot.root?.id ?? messageId },
        listener,
      ),
    [session.unread, channelId, snapshot.root?.id, messageId],
  );
  const unreadSnapshot = useCallback(
    () =>
      session.unread.snapshot({
        kind: "thread",
        channelId,
        rootId: snapshot.root?.id ?? messageId,
      }),
    [session.unread, channelId, snapshot.root?.id, messageId],
  );
  const threadUnread = useSyncExternalStore(
    subscribeUnread,
    unreadSnapshot,
    unreadSnapshot,
  );
  // Back/Forward to a visit with a recorded place returns there instead of
  // replaying its opening, unless that place can no longer be shown.
  const [lostPlace, setLostPlace] = useState<AbortSignal>();
  const returning =
    !!navigation?.traversal &&
    lostPlace !== navigation.signal &&
    navigation.position(THREAD_PLACE) !== undefined;
  const [expandedActivity, setExpandedActivity] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [relayOpen, setRelayOpen] = useState<
    { id: string; token: object } | undefined
  >(undefined);
  const [openRelays, setOpenRelays] = useState<ReadonlySet<string>>(new Set());
  const handleRelayOpenChange = useCallback((id: string, next: boolean) => {
    setOpenRelays((current) => {
      if (current.has(id) === next) return current;
      const copy = new Set(current);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  }, []);
  const openRelayRow = useCallback((id: string) => {
    setRelayOpen({ id, token: {} });
    setOpenRelays((current) =>
      current.has(id) ? current : new Set([...current, id]),
    );
  }, []);
  // Relays hidden inside an unexpanded gutter mark start closed when that mark
  // is plain-clicked open later, while open relays leaving an expanded tray
  // (e.g. when their first nested reply arrives) stay expanded inline.
  useLayoutEffect(() => {
    if (!openRelays.size) return;
    const hidden = new Set(
      allTopLevelGutterRuns.flatMap((run) =>
        run.ids.some((id) => expandedActivity.has(id)) ? [] : run.ids,
      ),
    );
    if (!hidden.size) return;
    setOpenRelays((current) => {
      let changed = false;
      for (const id of current) {
        if (hidden.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return current;
      const next = new Set(current);
      for (const id of hidden) next.delete(id);
      return next;
    });
  }, [openRelays, allTopLevelGutterRuns, expandedActivity]);
  const activityVisit = useRef<unknown[]>([]);
  const relayReveal = useRef<
    | {
        id: string;
        signal: AbortSignal | undefined;
        revealRequest: number | undefined;
        relayed: boolean;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    flushOverflowChecks();
  });
  useLayoutEffect(() => {
    if (returning) return;
    const targetRow = messageId
      ? snapshot.replies.find((row) => row.id === messageId)
      : undefined;
    if (!targetRow) return;
    const group = foldedGroupOf(tree, messageId, allTopLevelGutterRuns);
    // A target that joins a group later, as a relay does once its owner
    // verifies, opens that group. One that stays in a group stays as the
    // reader left it, even when paging or the unread line reshapes the group.
    const request = [messageId, navigation?.signal, revealRequest, !!group];
    if (
      !request.every((part, index) => part === activityVisit.current[index])
    ) {
      activityVisit.current = request;
      // Every id, so a group split at the unread line opens where the target is.
      const ids = group ?? [];
      if (ids.length)
        setExpandedActivity((current) => new Set([...current, ...ids]));
    }
    const relayedTarget = isVerifiedRelay(targetRow);
    const prior = relayReveal.current;
    const sameReveal =
      prior?.id === messageId &&
      prior.signal === navigation?.signal &&
      prior.revealRequest === revealRequest;
    if (!sameReveal || prior.relayed !== relayedTarget) {
      relayReveal.current = {
        id: messageId,
        signal: navigation?.signal,
        revealRequest,
        relayed: relayedTarget,
      };
      if (relayedTarget) {
        setRelayOpen({ id: messageId, token: {} });
        setOpenRelays((current) =>
          current.has(messageId) ? current : new Set([...current, messageId]),
        );
      }
    }
  }, [
    returning,
    messageId,
    navigation?.signal,
    revealRequest,
    snapshot.replies,
    tree,
    allTopLevelGutterRuns,
  ]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // The reply this thread's draft is aimed at is kept with that draft, under
  // the key the reply box saves it by, so it follows the thread from an
  // inline sheet to its tab and through a close and reopen.
  const targetKey = snapshot.root
    ? threadDraftKey(
        channelId,
        snapshot.root.id,
        subthreadId ? snapshot.root.threadRootId : undefined,
      )
    : undefined;
  const replyParent = useReplyTarget(session, scope, targetKey);
  const resolveName = useChannelIdentityNames(session, channelId);
  const senderName = (row: ChannelMessage) => {
    const id = row.workflowOwnerId ?? row.authorId;
    const name = resolveName(
      id,
      profiles.get(id)?.name ?? formatPublicKey(id) ?? "Unknown author",
    );
    return row.workflowOwnerId ? workflowLabel(name) : name;
  };
  // Never address the viewer: threads they started (every agent exchange) stay neutral.
  const replyPlaceholder = (root: ChannelMessage) =>
    (root.workflowOwnerId ?? root.authorId) === session.viewer
      ? "Reply in thread"
      : `Reply in thread to ${senderName(root)}`;
  const rows = useMemo(
    () =>
      snapshot.root ? [snapshot.root, ...snapshot.replies] : snapshot.replies,
    [snapshot.root, snapshot.replies],
  );
  const agentChoices = useSyncExternalStore(
    session.agentChoices.subscribe,
    session.agentChoices.snapshot,
    session.agentChoices.snapshot,
  );
  // Only this level seeds the reply box: the root and the replies directly
  // under it. A branch's nested replies are its own level, as on mobile, even
  // before their parent's page loads.
  const levelRows = useMemo(() => {
    const root = snapshot.root;
    const level = snapshot.replies.filter(
      (row) => !row.replyParentId || row.replyParentId === root?.id,
    );
    return root ? [root, ...level] : level;
  }, [snapshot.root, snapshot.replies]);
  // Remembered agents follow the viewer's latest message here, not the root.
  // Before the viewer writes, a level that only one of their own agents has
  // written in is addressed to that agent; any other author ends that. Rows
  // resumed from a closed view, or missing older pages, may not be the whole
  // thread, so they never seed it. Keyed by the root, so the agent's next
  // reply doesn't bring back a tag the viewer removed. Undefined until the
  // first page lands: the seeded root is not yet the thread.
  const threadSeed = useMemo(() => {
    if (snapshot.status !== "ready") return undefined;
    const own = levelRows
      .filter((row) => row.authorId === session.viewer)
      .at(-1);
    const root = snapshot.root;
    if (
      own ||
      !root ||
      snapshot.canLoadMore ||
      snapshot.limited ||
      snapshot.resumed
    )
      return own;
    return levelRows.every((row) => row.authorId === root.authorId) &&
      agentChoices.identities.some(
        (choice) => choice.pubkey === root.authorId && !choice.deleting,
      )
      ? { id: root.id, mentions: [root.authorId] }
      : undefined;
  }, [
    snapshot.status,
    snapshot.root,
    snapshot.canLoadMore,
    snapshot.limited,
    snapshot.resumed,
    levelRows,
    session.viewer,
    agentChoices,
  ]);
  const authors = [...new Set(rows.flatMap(rowProfileIds))].sort().join(":");
  const profileGeneration = useProfileGeneration(session.profiles);
  useEffect(() => {
    void profileGeneration;
    if (authors)
      void session.profiles
        .ensure(authors.split(":"), "background", { withStatuses: true })
        .catch(() => {});
  }, [session.profiles, authors, profileGeneration]);
  const profiles = useRowProfiles(session.profiles, rows);
  const agentPubkeys = useKnownAgentPubkeys(session, profiles);
  const scroller = useRef<HTMLElement>(null);
  // Raised by reader input and by every scroll this panel makes itself (a
  // reveal, a send, Jump to latest, a returning visit). A mouse-wheel glide
  // ends at any newer intent than its own notches.
  const intent = useRef(0);
  useWheelSmoothing(scroller, intent);
  // The trailing card scrolls in its own sheet over the replies' end; rows it
  // stops covering can be read.
  const {
    restSpace,
    sheet,
    rest: restSheet,
    revealFocus: revealSheetFocus,
    coveredFrom,
  } = useTrailingSheet(trailing, scroller, () =>
    readingPositioned(scroller.current),
  );
  const positioned = useRef(false);
  const positionedLatestRequest = useRef<AbortSignal | undefined>(undefined);
  const shown = useRef(active);
  const readingSettled = useRef(false);
  const [initialPositioned, setInitialPositioned] = useState(false);
  const follow = useRef(true);
  // Where a placed unread line, or an older page the reader asked for, and the
  // panel's own corrections since left the scroller; a scroll landing there is
  // not the reader's.
  const lineTop = useRef<number | undefined>(undefined);
  // Whether it was the line: only a reader still at a placed line holds it.
  const atLine = useRef(false);
  const rowsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const unreadLineRef = useRef<HTMLDivElement>(null);
  const firstVisibleRow = useCallback(
    (element: HTMLElement, top: number, listOnly = false) => {
      const list = listRef.current;
      if (list && list.getBoundingClientRect().height > 0) {
        if (!listOnly && rowsRef.current) {
          for (const child of rowsRef.current.children) {
            if (child === list) break;
            if (child instanceof HTMLElement) {
              if (child.dataset.messageId) {
                if (child.getBoundingClientRect().bottom > top) return child;
              } else {
                // A held root keeps its full height out of sight: no anchor.
                for (const row of child.querySelectorAll<HTMLElement>(
                  "[data-message-id]",
                )) {
                  if (
                    !row.closest("[data-held-root]") &&
                    row.getBoundingClientRect().bottom > top
                  )
                    return row;
                }
              }
            }
          }
        }
        const children = list.children;
        let lo = 0;
        let hi = children.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const item = children[mid];
          if (item && item.getBoundingClientRect().bottom > top) hi = mid;
          else lo = mid + 1;
        }
        for (let i = lo; i < children.length; i++) {
          const item = children[i];
          if (!item) continue;
          for (const row of item.querySelectorAll<HTMLElement>(
            "[data-message-id]",
          )) {
            if (row.getBoundingClientRect().bottom > top) return row;
          }
        }
        return undefined;
      }
      return [
        ...element.querySelectorAll<HTMLElement>(
          listOnly ? "ol [data-message-id]" : "[data-message-id]",
        ),
      ].find((row) => row.getBoundingClientRect().bottom > top);
    },
    [],
  );
  const resizePosition = useRef<
    | {
        width: number;
        height: number;
        contentHeight: number;
        scrollTop: number;
        anchor?: { element: HTMLElement; top: number };
        line?: number;
      }
    | undefined
  >(undefined);
  const captureResizePosition = useCallback(() => {
    const element = scroller.current;
    if (!element || !positioned.current || !element.clientHeight) return;
    const top = element.getBoundingClientRect().top;
    const row = firstVisibleRow(element, top);
    const line = unreadLineRef.current;
    resizePosition.current = {
      width: element.clientWidth,
      height: element.clientHeight,
      contentHeight: element.scrollHeight,
      scrollTop: element.scrollTop,
      ...(row
        ? {
            anchor: {
              element: row,
              top: row.getBoundingClientRect().top - top,
            },
          }
        : {}),
      ...(line ? { line: line.getBoundingClientRect().top - top } : {}),
    };
  }, [firstVisibleRow]);
  const jumpingToLatest = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const previousReplies = useRef({
    ids: new Set(snapshot.replies.map((reply) => reply.id)),
    latestCreatedAt: Math.max(
      0,
      ...snapshot.replies.map((reply) => reply.createdAt),
    ),
    complete: countsArrivals(snapshot),
  });
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [newMessageCount, setNewMessageCount] = useState(0);
  useEffect(
    () => () => {
      if (jumpTimer.current !== undefined) clearTimeout(jumpTimer.current);
    },
    [],
  );
  const restoredVisit = useRef<AbortSignal | undefined>(undefined);
  // The row Back/Forward restored. If it joins a folded group later, as a
  // relay does once its owner verifies, that group opens once to keep it shown;
  // the reader can close it again.
  const restoredRow = useRef<
    { signal: AbortSignal; id: string; grouped: boolean } | undefined
  >(undefined);
  useLayoutEffect(() => {
    const restored = restoredRow.current;
    if (!restored || restored.signal !== navigation?.signal) return;
    const group = foldedGroupOf(tree, restored.id, allTopLevelGutterRuns);
    if (!!group === restored.grouped) return;
    restored.grouped = !!group;
    if (group)
      setExpandedActivity((current) => new Set([...current, ...group]));
  }, [tree, navigation?.signal, allTopLevelGutterRuns]);
  // The row holding the reader's place through an older page, and whether the
  // page was read unasked, so that a reader at the latest reply follows still.
  const olderAnchor = useRef<
    | {
        id: string;
        top: number;
        ancestors: readonly string[];
        following: boolean;
        element?: HTMLElement | undefined;
      }
    | undefined
  >(undefined);
  const olderDemand = useRef(false);
  // The reading anchor's id while its row is detached, until it remounts.
  const remounted = useRef<{ id: string; top: number } | undefined>(undefined);
  const targetAnchor = useRef<number | undefined>(undefined);
  // Opening details in place is reading intent, as opening a reply branch is:
  // stop following the latest reply so the start of what opened stays in view.
  const expandDetails = useCallback(() => {
    follow.current = false;
    targetAnchor.current = undefined;
  }, []);
  // The latest message, when it is details that drew themselves expanded.
  const autoOpened = useRef<string | undefined>(undefined);
  const latestId = useRef<string | undefined>(undefined);
  // Only the latest message is placed: an older row that opens on its own,
  // such as one remounting during a scroll, must not take its place.
  const openedDetails = useCallback((id: string) => {
    if (id === latestId.current) autoOpened.current = id;
  }, []);
  const [detailsState] = useState(() => new Map<string, DetailsState>());
  /** Follows the end. Details that opened on their own taller than the view
   * show from their start instead, and the reader stops following there, as
   * if they had been expanded there. */
  const followEnd = useCallback((element: HTMLElement) => {
    const id = autoOpened.current;
    const row =
      id && id === latestId.current
        ? element.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(id)}"]`,
          )
        : undefined;
    if (!row) autoOpened.current = undefined;
    else if (row.getBoundingClientRect().height > element.clientHeight) {
      autoOpened.current = undefined;
      follow.current = false;
      targetAnchor.current = undefined;
      element.scrollTop +=
        row.getBoundingClientRect().top - element.getBoundingClientRect().top;
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new target request retires the previous reveal anchor, not the reader's state.
  useLayoutEffect(() => {
    intent.current++;
    targetAnchor.current = undefined;
  }, [messageId, navigation?.signal, revealRequest]);
  const selectedRow = useCallback(
    () =>
      [
        ...(scroller.current?.querySelectorAll<HTMLElement>(
          "[data-message-id]",
        ) ?? []),
      ].find((row) => row.dataset.messageId === messageId),
    [messageId],
  );
  // A late ancestor reparents the exact row. Transfer only focus owned at detach,
  // within this commit/layout expansion; a later user expansion must not restore it.
  const selectedBranchRef = useMemo(() => {
    let restore = false;
    return (branch: HTMLElement | null) => {
      if (!branch) return;
      const row = branch.querySelector<HTMLElement>("[data-message-id]");
      if (
        restore &&
        row &&
        !navigation?.signal.aborted &&
        !branch.closest("[inert]") &&
        document.activeElement === document.body
      ) {
        row.tabIndex = -1;
        row.focus({ preventScroll: true });
      }
      restore = false;
      return () => {
        restore =
          row?.dataset.messageId === messageId &&
          document.activeElement === row;
        // Ancestor expansion happens synchronously in a layout effect. Do not
        // retain focus intent after this update (deletion or unmount).
        queueMicrotask(() => {
          restore = false;
        });
      };
    };
  }, [messageId, navigation?.signal]);
  const selectedOffset = useCallback(() => {
    const row = selectedRow();
    const container = scroller.current;
    return row && container
      ? row.getBoundingClientRect().top -
          container.getBoundingClientRect().top +
          container.scrollTop
      : undefined;
  }, [selectedRow]);
  const completeTarget = useCallback(() => {
    // Exact lookup can finish before context. Preserve this row's reading
    // position through prepended history without refocusing it after opening.
    targetAnchor.current = selectedOffset();
    setInitialPositioned(true);
    captureResizePosition();
    readingSettled.current = true;
    readingPositioned(scroller.current);
    navigation?.complete({ status: "opened" });
  }, [captureResizePosition, navigation, selectedOffset]);
  const bumpIntent = useCallback(() => {
    intent.current++;
  }, []);
  const prepareTarget = useCallback(() => {
    intent.current++;
    follow.current = false;
  }, []);
  // Each request reveals its ancestors once; a branch the reader then
  // collapses stays closed until the next request.
  const revealedAncestors = useRef({
    request: [] as unknown[],
    ids: new Set<string>(),
  });
  // A page may supply the parent of a reply shown without it. The reply stays
  // shown, in its parent's branch: commit that before restoring geometry.
  const shownTree = useRef(tree);
  useLayoutEffect(() => {
    const added = (shownTree.current.children.get(undefined) ?? []).flatMap(
      (row) => tree.parents.get(row.id) ?? [],
    );
    shownTree.current = tree;
    if (added.length)
      setExpanded((current) => {
        if (added.every((id) => current.has(id))) return current;
        return new Set([...current, ...added]);
      });
  }, [tree]);
  // Exact targets may precede their ancestors in bounded history. Reveal every
  // available ancestor as it arrives; missing parents remain visible at the top.
  useLayoutEffect(() => {
    if (navigation?.signal.aborted) return;
    const request = [messageId, navigation?.signal, revealRequest];
    if (
      request.some(
        (part, index) => part !== revealedAncestors.current.request[index],
      )
    )
      revealedAncestors.current = { request, ids: new Set() };
    const ancestors = tree
      .ancestors(messageId)
      .filter((id) => !revealedAncestors.current.ids.has(id));
    for (const id of ancestors) revealedAncestors.current.ids.add(id);
    if (ancestors.length)
      setExpanded((current) => {
        if (ancestors.every((id) => current.has(id))) return current;
        return new Set([...current, ...ancestors]);
      });
  }, [tree, messageId, navigation, revealRequest]);
  const rootTarget =
    navigation?.target.kind === "conversation" &&
    navigation.target.threadRootId === messageId;
  const verifiedRoot = useCallback(
    () => verifiedThreadRoot(view.snapshot(), messageId),
    [view, messageId],
  );
  const offeringLink = useMessageLinkOffer(
    active ? (linkNavigation ?? navigation) : undefined,
    verifiedRoot,
    checkingThreadRoot(snapshot, messageId),
  );
  useLayoutEffect(() => {
    if (
      linkNavigation &&
      !offeringLink &&
      (snapshot.targetStatus === "ready" ||
        snapshot.status === "ready" ||
        snapshot.status === "error")
    )
      linkNavigation.complete({ status: "opened" });
  }, [linkNavigation, offeringLink, snapshot.status, snapshot.targetStatus]);
  useEffect(() => {
    if (resolvedRoot && !linkNavigation) reportRoot.current?.(resolvedRoot);
  }, [resolvedRoot, linkNavigation]);
  // Ordinary opens are positioned, not revealed; so is a return to a saved place.
  const positionedVisit = rootTarget || returning;
  // Reopening an already-shown thread selects nothing new, so its reader needs
  // a focus handoff to start reading. First positioning leaves the opening's
  // tab/composer focus handoff alone.
  // The signal identifies one request; the navigation object is re-bound per
  // relay snapshot, so a re-render of the same request must not refocus.
  const handledRequest = useRef(navigation?.signal);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new request moves focus; the others merely qualify it.
  useLayoutEffect(() => {
    if (handledRequest.current === navigation?.signal) return;
    handledRequest.current = navigation?.signal;
    const element = scroller.current;
    if (
      !navigation ||
      navigation.signal.aborted ||
      navigation.focus === "preserve" ||
      !positionedVisit ||
      !active ||
      !positioned.current ||
      !element
    )
      return;
    // Only focus the opener left behind (its control unmounted) moves in.
    // Focus the person has since placed anywhere, even a moment after a first
    // opening whose request arrived late, is not stolen.
    const focused = document.activeElement;
    if (!focused || focused === document.body)
      element.focus({ preventScroll: true });
  }, [navigation?.signal]);
  // Ordinary opens follow the latest reply after bounded history finishes.
  // Keep that first positioning invisible; exact-message navigation reveals itself.
  const positioning =
    !revealSelected &&
    !initialPositioned &&
    (!navigation || positionedVisit) &&
    snapshot.status !== "error" &&
    !snapshot.recovering;
  // Each ordinary opening starts at the first top-level reply with unread in
  // its branch, decided once before positioning so reading it does not move
  // the line. Undefined while deciding.
  const opening =
    (rootTarget && !returning ? navigation?.signal : undefined) ??
    unreadRequest;
  const [boundary, setBoundary] = useState<{
    opening?: object | undefined;
    id?: string | null;
    failed?: true;
    shown?: string | null | undefined;
  }>(() => ({ opening }));
  // A route can arrive after its opening already showed a line; keep that line
  // on screen until the new decision replaces it, rather than blinking it out.
  if (opening && opening !== boundary.opening)
    setBoundary({
      opening,
      shown: boundary.id === undefined ? boundary.shown : boundary.id,
    });
  const unreadBoundary = boundary.id;
  const shownBoundary =
    unreadBoundary === undefined ? boundary.shown : unreadBoundary;
  // The line stays with a reply that moved under its late parent.
  const lineRow = tree.parents.get(shownBoundary ?? "") ?? shownBoundary;
  const topLevelGutterRuns = useMemo(
    () =>
      titlePresentation === "gutter"
        ? gutterRuns(
            tree.children.get(undefined) ?? [],
            isThreadGutterRelay,
            lineRow ?? undefined,
          )
        : [],
    [titlePresentation, tree, isThreadGutterRelay, lineRow],
  );
  const topLevelGutterIds = useMemo(
    () => new Set(topLevelGutterRuns.flatMap((run) => run.ids)),
    [topLevelGutterRuns],
  );
  const foldedGutterIds = useMemo(
    () =>
      new Set(
        topLevelGutterRuns
          .filter((run) => !run.ids.some((id) => expandedActivity.has(id)))
          .flatMap((run) => run.ids),
      ),
    [topLevelGutterRuns, expandedActivity],
  );
  const placed = useRef<typeof boundary>(undefined);
  // Focus as this panel opened, and whether pointer or keyboard input has
  // come since: either way the person owns focus now.
  const opened = useRef<{ focused: Element | null; interacted?: true }>({
    focused: null,
  });
  useLayoutEffect(() => {
    opened.current = { focused: document.activeElement };
    const interact = () => {
      opened.current.interacted = true;
    };
    document.addEventListener("pointerdown", interact, true);
    document.addEventListener("keydown", interact, true);
    return () => {
      document.removeEventListener("pointerdown", interact, true);
      document.removeEventListener("keydown", interact, true);
    };
  }, []);
  useEffect(() => {
    // Attention and read marks change without a new thread snapshot.
    void threadUnread;
    if (boundary.id !== undefined) {
      // A failed read decided nothing: decide again once it recovers, unless
      // the reader has left the latest reply since.
      if (
        boundary.failed &&
        snapshot.status === "ready" &&
        !snapshot.recovering
      )
        setBoundary(
          follow.current
            ? { opening: boundary.opening }
            : { opening: boundary.opening, id: null },
        );
      return;
    }
    if (
      revealSelected ||
      returning ||
      (latestRequest && positionedLatestRequest.current === latestRequest) ||
      (navigation && !rootTarget) ||
      (snapshot.status === "ready" && snapshot.root?.id !== messageId)
    ) {
      setBoundary({ ...boundary, id: null });
      return;
    }
    // A read waiting on recovery may wait long: show what is loaded.
    if (snapshot.status === "error" || snapshot.recovering) {
      setBoundary({ ...boundary, id: null, failed: true });
      return;
    }
    // Decide once positioning could proceed, but not while an older page this
    // decision asked for is in flight.
    if (
      snapshot.readKind === "older" ||
      (!(snapshot.root && snapshot.direction) && snapshot.status !== "ready")
    )
      return;
    // An inactive reader reads nothing. Shown, it is a preview and gets no
    // line; in a covered tab, it decides once shown, so the line is measured.
    if (!active) {
      const shown =
        scroller.current &&
        (scroller.current.checkVisibility?.({ visibilityProperty: true }) ??
          true) &&
        !scroller.current.closest("[inert]");
      if (shown) setBoundary({ ...boundary, id: null });
      return;
    }
    // A requested read time outlasts the read that opened the thread: unread
    // is judged as of that time.
    const since = unreadRequest?.readThrough;
    const unread = (row: ChannelMessage): boolean => {
      const attention = session.unread.attention(channelId, row.id, since);
      return attention.unread || (tree.children.get(row.id) ?? []).some(unread);
    };
    const first = (tree.children.get(undefined) ?? []).find(unread);
    // A requested read time follows a read of the whole thread, so a nested
    // unread reply shows no new count: reveal it, as a reply target is.
    const nested = (row: ChannelMessage): ChannelMessage | undefined => {
      for (const child of tree.children.get(row.id) ?? []) {
        const attention = session.unread.attention(channelId, child.id, since);
        if (attention.unread) return child;
        const found = nested(child);
        if (found) return found;
      }
    };
    const revealed = since !== undefined && first && nested(first);
    const known =
      since !== undefined || !!first || (threadUnread?.observedCount ?? 0) > 0;
    // Resumed rows show at once; with unread known, the line waits for this
    // view's own rows.
    if (known && snapshot.resumed) return;
    // With unread known in the thread, only a thread-wide read reaching the
    // oldest loaded reply shows that older replies are read: one read alone,
    // or the viewer's own, does not.
    const oldest = snapshot.replies[0];
    // A reply marked unread is unread whatever the frontier says; one the
    // store knows of outside the loaded rows is older than them.
    const loadedUnread = [snapshot.root, ...snapshot.replies].filter(
      (row) => row && session.unread.attention(channelId, row.id).unread,
    ).length;
    const unreadOlder = (threadUnread?.observedCount ?? 0) > loadedUnread;
    const readThrough =
      since ?? session.unread.threadReadThrough(channelId, messageId);
    if (
      known &&
      (snapshot.canLoadMore || snapshot.limited) &&
      oldest &&
      (unreadOlder || oldest.createdAt > readThrough)
    ) {
      // Page to the frontier in one read, not one page per decision. Read
      // per page: a read synced mid-load can move it.
      if (snapshot.canLoadMore)
        void view.loadMore(
          () => since ?? session.unread.threadReadThrough(channelId, messageId),
        );
      // Past the page limit the first unread reply stays unknown.
      else setBoundary({ ...boundary, id: null });
      return;
    }
    if (revealed) {
      const ancestors = tree.ancestors(revealed.id);
      setExpanded((current) =>
        ancestors.every((id) => current.has(id))
          ? current
          : new Set([...current, ...ancestors]),
      );
    }
    setBoundary({ ...boundary, id: first?.id ?? null });
  }, [
    boundary,
    active,
    unreadRequest,
    revealSelected,
    latestRequest,
    returning,
    navigation,
    rootTarget,
    snapshot,
    messageId,
    tree,
    session.unread,
    channelId,
    view,
    threadUnread,
  ]);
  const [inlineReveal, setInlineReveal] = useState<AbortSignal>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: each reveal request needs its own signal.
  useEffect(() => {
    if (!revealSelected) return;
    const request = new AbortController();
    setInlineReveal(request.signal);
    return () => request.abort();
  }, [revealSelected, revealRequest]);
  const revealSignal =
    inlineReveal ?? (positionedVisit ? undefined : navigation?.signal);
  // The reply composer, and the activity lane its TypingIndicator needs.
  const composerRoot =
    !preview &&
    !soloConversation &&
    (!requireReadyRoot ||
      (snapshot.root?.id === messageId && snapshot.targetStatus === "ready"))
      ? snapshot.root
      : undefined;
  // A connection that can only read has a footer for a composer, no box.
  const { readingOnly } = useComposerWrites(
    session,
    channelId,
    soloConversation,
  );
  // A composer-focused opening focuses the reply box; a thread without one
  // (preview access, Solo, an unavailable root, reading only) keeps the
  // reveal's focus. When the reply box takes focus, the message is read out
  // instead, unless the person already moved focus. An inline thread presents
  // the opening without routing it, so its own reveal is the opening's.
  const focusOpening = navigation ?? composerOpening;
  const replyFocused =
    focusOpening?.focus === "composer" && !!composerRoot && !readingOnly;
  const replyTakesFocus =
    replyFocused &&
    (navigation
      ? revealSignal === navigation.signal
      : !!inlineReveal && revealSignal === inlineReveal);
  const [announce, arrivalAnnouncement] = useArrivalAnnouncement(
    useCallback(
      (id: string) =>
        (snapshot.root?.id === id
          ? snapshot.root
          : snapshot.replies.find((reply) => reply.id === id)
        )?.content,
      [snapshot.root, snapshot.replies],
    ),
  );
  const announceArrival = useCallback(
    (row: HTMLElement) => {
      if (!focusOpening?.interrupted) announce(row);
    },
    [focusOpening, announce],
  );
  const revealed = useMessageReveal({
    scroller,
    arrived: replyTakesFocus ? announceArrival : undefined,
    focus:
      revealFocus !== false &&
      !replyTakesFocus &&
      // A visit that leaves focus with its opener still reveals and marks.
      !(
        navigation?.focus === "preserve" && revealSignal === navigation.signal
      ) &&
      !(
        navigation?.target.kind === "conversation" &&
        navigation.target.panel === "members"
      ),
    mark: !(
      navigation?.target.kind === "conversation" &&
      navigation.target.panel === "members"
    ),
    settled: positioned,
    messageId,
    signal: active ? revealSignal : undefined,
    ready:
      !offeringLink &&
      snapshot.targetStatus === "ready" &&
      snapshot.target?.id === messageId,
    complete: completeTarget,
    prepare: prepareTarget,
    // A notch between preparing and placing must not glide off the target.
    placed: bumpIntent,
  });
  // Leaving a visit once it was presented, by navigating on, hiding or
  // unmounting, records where the reader was. A return counts only once
  // restored, so an unrestored return keeps the place it came back for. New
  // replies don't record one; a relay rebind does, mid-visit, but restoring
  // that place leaves the reader where they already are. A reader whose route
  // is withdrawn records again when it leaves, is hidden, is shown again or
  // the next route arrives, before that route can restore the place. No
  // reading is captured while it is hidden, and showing it again restores the
  // reading first, so an offset the browser dropped meanwhile is never saved.
  const leftTree = useRef(tree);
  leftTree.current = tree;
  const withdrawn = useRef<() => void>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hiding or showing the reader again records its place too.
  useLayoutEffect(() => {
    if (!navigation) return withdrawn.current;
    withdrawn.current = undefined;
    return () => {
      const presented = returning
        ? restoredVisit.current === navigation.signal
        : (rootTarget && positioned.current) ||
          revealed.current === navigation.signal;
      if (!presented) return;
      const record = () => {
        const reading = resizePosition.current;
        if (!reading) return;
        const id = reading.anchor?.element.dataset.messageId;
        navigation.savePosition(
          THREAD_PLACE,
          follow.current || !reading.anchor || !id
            ? {}
            : {
                anchor: {
                  id,
                  top: reading.anchor.top,
                  ancestors: leftTree.current.ancestors(id),
                },
              },
        );
      };
      record();
      withdrawn.current = record;
    };
  }, [navigation, active, returning, rootTarget, revealed]);
  const failure = threadFailure(snapshot, rootTarget);
  useEffect(() => {
    if (!navigation || navigation.signal.aborted || !failure) return;
    // Each failure is shown in the thread, next to its own Try again.
    navigation.complete({ status: "failed", reason: failure, presented: true });
  }, [navigation, failure]);
  const [sent, setSent] = useState<string>();
  const [replyFocus, setReplyFocus] = useState(0);
  useEffect(() => {
    if (!joining || (channelAccess !== "member" && channelAccess !== "guest"))
      return;
    setJoining(false);
    if (active) {
      if (channelAccess === "guest")
        scroller.current?.focus({ preventScroll: true });
      else setReplyFocus((value) => value + 1);
    }
  }, [joining, channelAccess, active]);
  const focusReply = useCallback(() => {
    if (targetKey) setReplyTarget(session, scope, targetKey, undefined);
    setReplyFocus((value) => value + 1);
  }, [session, scope, targetKey]);
  const targetReply = useCallback(
    (id: string) => {
      if (targetKey)
        setReplyTarget(
          session,
          scope,
          targetKey,
          replyTarget(session, scope, targetKey) === id ? undefined : id,
        );
      setReplyFocus((value) => value + 1);
    },
    [session, scope, targetKey],
  );
  useEffect(() => {
    if (replyRequest) setReplyFocus((value) => value + 1);
  }, [replyRequest]);
  // A reply request answers the thread itself, so it drops a target kept
  // from before: once per request, when the root has named where it is kept.
  const untargeted = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!replyRequest || !targetKey || untargeted.current === replyRequest)
      return;
    untargeted.current = replyRequest;
    setReplyTarget(session, scope, targetKey, undefined);
  }, [replyRequest, session, scope, targetKey]);
  // Assigned once the reply box's prospects are known, below.
  const replyBoxComing = useRef(false);
  useEffect(() => {
    if (!focusRequest) return;
    if (replyBoxComing.current) {
      setReplyFocus((value) => value + 1);
      return;
    }
    // A thread with no reply box (a preview, an archived or read-only
    // channel, a Solo thread) gives the request to its history, as joining
    // as a guest does, unless focus is already in it.
    const history = scroller.current;
    if (
      history?.isConnected &&
      !history.closest("[inert]") &&
      !history.contains(document.activeElement)
    )
      history.focus({ preventScroll: true });
  }, [focusRequest]);
  useOpeningFocus(focusOpening, replyFocused && !!active, () =>
    setReplyFocus((value) => value + 1),
  );
  const pendingReplyFocus = usePendingRequest(replyFocus);
  const [mediaSeek, setMediaSeek] = useState<MediaSeek>();
  useLayoutEffect(() => mediaSeek?.observeHides(), [mediaSeek]);
  const rootId = snapshot.root?.id;
  const rootPresentation = useMemo(
    () =>
      activityPresentation(
        snapshot.root?.audience === "agents"
          ? [snapshot.root, ...snapshot.replies]
          : snapshot.replies,
        activitySnapshot,
        agentPubkeys,
        rootId,
      ),
    [snapshot.root, snapshot.replies, activitySnapshot, agentPubkeys, rootId],
  );
  const rootActivity = rootId ? rootPresentation.byRow.get(rootId) : undefined;
  // A stopped note may follow only a reply that is always shown: collapsed
  // branches do not mount their rows.
  // Each displayed level is projected alone, but a signed claim may name a
  // request loaded at another level.
  const loadedRows = useMemo(
    () =>
      snapshot.root ? [snapshot.root, ...snapshot.replies] : snapshot.replies,
    [snapshot.root, snapshot.replies],
  );
  const rootReplies = useMemo(
    () =>
      activityPresentation(
        tree.children.get(undefined) ?? [],
        activitySnapshot,
        agentPubkeys,
        rootId,
        undefined,
        loadedRows,
      ),
    [tree, activitySnapshot, agentPubkeys, rootId, loadedRows],
  );
  // The rows this thread mounts, from top to bottom, as `renderReplies` draws
  // them: a branch under its parent while it is open, and none of a folded
  // run of relayed or gutter messages.
  const displayedRows = useMemo(() => {
    const ids = snapshot.root ? [snapshot.root.id] : [];
    const level = (parent: string | undefined) => {
      const siblings = tree.children.get(parent) ?? [];
      const exclude = parent === undefined ? topLevelGutterIds : undefined;
      const gutterFolded = parent === undefined ? [...foldedGutterIds] : [];
      const folded = new Set([
        ...gutterFolded,
        ...relayedRuns(siblings, lineRow ?? undefined, exclude)
          .map((run) => run.ids)
          .filter(
            (run) =>
              run.every((id) => !tree.children.get(id)?.length) &&
              !run.some((id) => expandedActivity.has(id)),
          )
          .flat(),
      ]);
      for (const row of siblings) {
        if (folded.has(row.id)) continue;
        ids.push(row.id);
        if (expanded.has(row.id)) level(row.id);
      }
    };
    level(undefined);
    return ids;
  }, [
    snapshot.root,
    tree,
    lineRow,
    expanded,
    expandedActivity,
    topLevelGutterIds,
    foldedGutterIds,
  ]);
  // One answer for the whole thread, as an agent's running work shows under
  // its latest message displayed below the request, at whichever level: a
  // request in a branch is followed by a reply at the top level, and a
  // request there by a reply in its branch.
  const workPlaces = useMemo(
    () => workAnchors(loadedRows, agentPubkeys, displayedRows),
    [loadedRows, agentPubkeys, displayedRows],
  );
  useWorkPlaces(session, channelId, rootId, workPlaces.places);
  // Work moves only to a place named above, and only an agent posting after
  // its request has one, so every row can share one list of the agents that
  // may move: an agent's new reply then leaves each earlier row alone.
  const anchoredAgents = useMemo(
    () => [...new Set([...workPlaces.after.values()].flat())].sort(),
    [workPlaces.after],
  );
  const liveAgents = useLiveConversationAgents(session, channelId, rootId);
  const lastMessage = publicMessageNeighbor(rows, rows.length, -1);
  // With no reply yet, the root is the thread's latest message.
  const rootLatest =
    !!snapshot.root && (!lastMessage || lastMessage.id === snapshot.root.id);
  latestId.current = rootLatest ? snapshot.root?.id : lastMessage?.id;
  const joinsLive =
    !!lastMessage &&
    !lastMessage.membership &&
    lastMessage.audience !== "agents" &&
    liveAgentsStackWithPrevious(liveAgents, lastMessage.authorId);
  const hasMediaComments =
    (snapshot.root?.replyCount ?? 0) > 0 ||
    snapshot.replies.length > 0 ||
    (!!snapshot.target && snapshot.target.id !== rootId);
  const composerView = useComposerScope();
  // Links outside a message row, such as profiles in an activity preview,
  // open over this thread's view, as a row's do.
  const viewRoot = composerView?.rootId;
  const inView = !!composerView;
  const knownRoot =
    snapshot.root?.threadRootId ??
    snapshot.root?.id ??
    openedRoot(navigation, threadRootId ?? sourceThreadId);
  const threadRoot = knownRoot ?? messageId;
  const openViewLink = useCallback(
    (url: string) =>
      onOpenLink(url, {
        rootId: threadRoot,
        ...(inView && { view: { rootId: viewRoot } }),
      }),
    [onOpenLink, threadRoot, inView, viewRoot],
  );
  // A trailing card can be clicked while a reply-targeted thread is still
  // loading or after its lookup fails: bind panels to the known thread root,
  // never to an unresolved reply ID.
  const openTrailingLink = useCallback(
    (url: string) =>
      knownRoot
        ? onOpenLink(url, {
            rootId: knownRoot,
            ...(inView && { view: { rootId: viewRoot } }),
          })
        : false,
    [onOpenLink, knownRoot, inView, viewRoot],
  );
  const canOpenTrailingLink = useCallback(
    (target: string) => !!knownRoot && (canOpenLink?.(target) ?? false),
    [knownRoot, canOpenLink],
  );
  const openRootMedia = useCallback(
    (
      _rowId: string,
      attachment: ChannelMessage["attachments"][number],
      seconds: number,
      _hasComments?: boolean,
      attachments?: ChannelMessage["attachments"],
    ) => {
      if (!rootId) return;
      onOpenMediaReview?.(
        _rowId,
        attachment,
        seconds,
        hasMediaComments,
        attachments,
      );
    },
    [rootId, onOpenMediaReview, hasMediaComments],
  );
  // Without a selected viewer, bare timecodes need one unambiguous video.
  const videoUrls = new Set(
    [snapshot.root, snapshot.target, ...snapshot.replies].flatMap(
      (row) =>
        row?.attachments
          .filter((item) => item.kind === "video")
          .map((item) => item.url) ?? [],
    ),
  );
  const videoOwner =
    videoUrls.size === 1
      ? [snapshot.root, snapshot.target, ...snapshot.replies].find((row) =>
          row?.attachments.some((item) => item.kind === "video"),
        )
      : undefined;
  const videoAttachment = videoOwner?.attachments.find(
    (item) => item.kind === "video",
  );
  const canSeekVideo =
    !!videoAttachment && (videoOwner?.id === rootId || !!onOpenMediaReview);
  const handleMediaTime = useCallback(
    (seconds: number) => {
      if (!videoOwner || !videoAttachment) return;
      if (onOpenMediaReview) {
        // Open the connected video at the comment, including root attachments.
        openRootMedia(videoOwner.id, videoAttachment, Math.max(0, seconds - 3));
        return;
      }
      setMediaSeek((current) =>
        createMediaSeek(
          scope,
          videoOwner,
          seconds,
          (current?.request ?? 0) + 1,
        ),
      );
    },
    [scope, videoOwner, videoAttachment, onOpenMediaReview, openRootMedia],
  );
  useLayoutEffect(() => {
    const previous = previousReplies.current;
    const complete = countsArrivals(snapshot);
    // Initial traversal has no baseline. Once complete, retain the last
    // observed replies through reconnect loading so recovery can reconcile them.
    if (!complete && !previous.complete) return;
    const arrivals =
      complete && previous.complete
        ? snapshot.replies.filter(
            (reply) =>
              !previous.ids.has(reply.id) &&
              reply.createdAt >= previous.latestCreatedAt,
          ).length
        : 0;
    if (complete)
      previousReplies.current = {
        ids: new Set(snapshot.replies.map((reply) => reply.id)),
        latestCreatedAt: Math.max(
          previous.latestCreatedAt,
          ...snapshot.replies.map((reply) => reply.createdAt),
        ),
        complete: true,
      };
    if (arrivals > 0 && !follow.current)
      setNewMessageCount((count) => count + arrivals);
  }, [snapshot]);
  // Live replies can commit several times in one frame, each from its own
  // task, and every positioning reads geometry, which lays out the whole
  // thread. A settled reader's commits wait for the frame instead: it positions
  // them together before paint, where the browser lays out anyway. Commits in
  // the task of a positioning, as its own updates are, still position at once,
  // and reader input positions what waits before it moves the reader.
  const framedRead = useRef<{
    frame?: number | undefined;
    task?: boolean;
    pending?: (() => void) | undefined;
  }>({});
  const positionPending = useCallback(() => {
    const read = framedRead.current;
    const pending = read.pending;
    read.pending = undefined;
    if (pending) flushSync(pending);
  }, []);
  useLayoutEffect(
    () => () => {
      const read = framedRead.current;
      if (read.frame !== undefined) cancelAnimationFrame(read.frame);
      read.frame = undefined;
      read.pending = undefined;
    },
    [],
  );
  const positionReading = (framed = false) => {
    const element = scroller.current;
    if (!element || navigation?.signal.aborted || offeringLink) return;
    // Restored background tabs and returning visits verify their target without
    // revealing it.
    if (
      navigation &&
      (!active || returning) &&
      snapshot.targetStatus === "ready" &&
      snapshot.target?.id === messageId &&
      revealed.current !== navigation.signal
    ) {
      revealed.current = navigation.signal;
      navigation.complete({ status: "opened" });
    }
    // A mounted ordinary thread acknowledges the visit before slow history can
    // exhaust navigation's deadline. Positioning still waits for bounded loading.
    if (
      rootTarget &&
      snapshot.status !== "error" &&
      snapshot.root?.id === messageId &&
      revealed.current !== navigation.signal
    ) {
      revealed.current = navigation.signal;
      navigation.complete({ status: "opened" });
    }
    // The height is read last: it lays out the commit, which only an
    // unhandled request to open at the latest reply needs.
    const openLatest =
      active &&
      latestRequest &&
      !latestRequest.aborted &&
      positionedLatestRequest.current !== latestRequest &&
      element.clientHeight > 0;
    if (
      (revealSelected && !inlineReveal) ||
      (revealSignal && revealed.current !== revealSignal) ||
      // Seeded rows are not yet the thread: hold the loader until this view's
      // first page lands. Later pages and repairs keep presented rows showing.
      (!positioned.current &&
        !(snapshot.root && snapshot.direction) &&
        snapshot.status !== "ready") ||
      (!positioned.current && unreadBoundary === undefined && !openLatest)
    )
      return;
    // A covered tab is skipped by layout (content-visibility), and any
    // geometry read here lays out its whole thread again on every live reply.
    // Its reading is saved from when it was last shown, and showing it again
    // restores that reading first, so a settled covered reader waits.
    if (
      !active &&
      positioned.current &&
      initialPositioned &&
      element.closest("[data-covered]:not([data-leaving])") &&
      !(
        navigation &&
        returning &&
        restoredVisit.current !== navigation.signal
      ) &&
      !olderAnchor.current &&
      targetAnchor.current === undefined &&
      !(unreadBoundary !== undefined && placed.current !== boundary)
    ) {
      shown.current = false;
      return;
    }
    // Native scroll anchoring is off here, so this panel owns ordinary reading
    // too. With no explicit anchor, keep the saved first visible row in place
    // through this commit's layout shift. A scroll since that save is newer
    // reader intent and wins. A drop in scrollTop while the scroll range shrank
    // is the browser clamping it during this commit's layout, not the reader;
    // nor is any change while the reader was hidden, where WebKit drops the
    // offset under display: none and would show the reader at its top.
    // A settled reader's commit waits for the frame; an own send positions
    // before its row is scrolled into view, as before.
    const read = framedRead.current;
    if (
      !framed &&
      !read.task &&
      !sent &&
      positioned.current &&
      initialPositioned &&
      !openLatest &&
      !(
        navigation &&
        returning &&
        restoredVisit.current !== navigation.signal
      ) &&
      !olderAnchor.current &&
      targetAnchor.current === undefined &&
      !(unreadBoundary !== undefined && placed.current !== boundary) &&
      !(active && !shown.current)
    ) {
      read.pending = () => latestPositioning.current(true);
      read.frame ??= requestAnimationFrame(() => {
        read.frame = undefined;
        positionPending();
      });
      return;
    }
    read.pending = undefined;
    read.task = true;
    queueMicrotask(() => {
      read.task = false;
    });
    const reading = resizePosition.current;
    const clamped =
      reading !== undefined &&
      element.scrollTop < reading.scrollTop &&
      element.scrollHeight - element.clientHeight <
        reading.contentHeight - reading.height;
    const reshown = active && !shown.current;
    shown.current = active;
    // Back/Forward returns once to where this visit was left: its row, with
    // the branch holding it reopened, or else its nearest ancestor shown.
    // When neither is loaded the visit opens again as it first did.
    if (openLatest) {
      positionedLatestRequest.current = latestRequest;
      restSheet();
      targetAnchor.current = undefined;
      olderAnchor.current = undefined;
      remounted.current = undefined;
      lineTop.current = undefined;
      jumpingToLatest.current = false;
      follow.current = true;
    } else if (
      navigation &&
      returning &&
      restoredVisit.current !== navigation.signal
    ) {
      const { anchor } = navigation.position(THREAD_PLACE) as ThreadPlace;
      const closed = anchor
        ? tree.ancestors(anchor.id).filter((id) => !expanded.has(id))
        : [];
      if (closed.length) {
        setExpanded((current) => new Set([...current, ...closed]));
        return;
      }
      // A place inside a folded group reopens that group before it is
      // measured: every member, so either side of the unread line opens.
      const folded =
        anchor && !element.querySelector(`[data-message-id="${anchor.id}"]`)
          ? foldedGroupOf(tree, anchor.id, allTopLevelGutterRuns)
          : undefined;
      if (folded?.some((id) => !expandedActivity.has(id))) {
        setExpandedActivity((current) => new Set([...current, ...folded]));
        return;
      }
      const row =
        anchor &&
        [anchor.id, ...anchor.ancestors]
          .map((id) =>
            element.querySelector<HTMLElement>(`[data-message-id="${id}"]`),
          )
          // A held root is out of sight: its place is lost, not restored.
          .find((row) => row && !row.closest("[data-held-root]"));
      if (anchor && !row) {
        revealed.current = undefined;
        setLostPlace(navigation.signal);
        return;
      }
      restoredVisit.current = navigation.signal;
      intent.current++;
      lineTop.current = undefined;
      const restoredId = row?.dataset.messageId;
      restoredRow.current = restoredId
        ? {
            signal: navigation.signal,
            id: restoredId,
            grouped: !!foldedGroupOf(tree, restoredId, allTopLevelGutterRuns),
          }
        : undefined;
      targetAnchor.current = undefined;
      follow.current = !row;
      if (row && anchor)
        element.scrollTop += readingDrift(
          element,
          shownAnchor({ element: row, top: anchor.top }),
        );
    } else if (
      !olderAnchor.current &&
      targetAnchor.current === undefined &&
      !follow.current &&
      !jumpingToLatest.current &&
      reading &&
      (reading.scrollTop === element.scrollTop || clamped || reshown)
    ) {
      // While the reader still starts at a placed line, the line holds its
      // offset: replies around it can fold away, the first unread one too.
      const line =
        atLine.current &&
        lineTop.current !== undefined &&
        reading.line !== undefined
          ? element.querySelector<HTMLElement>("[data-new-messages-boundary]")
          : null;
      // A row remounted in place, as when a group folds and then opens around
      // it, keeps the saved offset on its replacement. The commit between may
      // anchor on another row; the remounted one still wins when it returns.
      const saved = reading.anchor;
      const id = saved?.element.dataset.messageId;
      if (saved && id && !element.contains(saved.element))
        remounted.current = { id, top: saved.top };
      const pending = remounted.current;
      const row =
        pending &&
        element.querySelector<HTMLElement>(`[data-message-id="${pending.id}"]`);
      if (row) remounted.current = undefined;
      const anchor =
        pending && row
          ? { element: row, top: pending.top }
          : saved && element.contains(saved.element)
            ? saved
            : undefined;
      if (line && reading.line !== undefined) {
        correctScrollTop(
          element,
          Math.round(
            line.getBoundingClientRect().top -
              element.getBoundingClientRect().top -
              reading.line,
          ),
        );
        lineTop.current = element.scrollTop;
      } else if (anchor) {
        correctScrollTop(element, readingDrift(element, shownAnchor(anchor)));
        if (lineTop.current !== undefined) lineTop.current = element.scrollTop;
      }
    }
    // An exact target holds its own place through a page: a second anchor
    // would correct for the same page again.
    if (targetAnchor.current !== undefined) olderAnchor.current = undefined;
    if (olderAnchor.current) {
      const anchor = olderAnchor.current;
      const added = tree
        .ancestors(anchor.id)
        .filter((id) => !anchor.ancestors.includes(id));
      if (added.every((id) => expanded.has(id))) {
        const row = [
          ...element.querySelectorAll<HTMLElement>("[data-message-id]"),
        ].find((row) => row.dataset.messageId === anchor.id);
        if (row) {
          correctScrollTop(element, contentTop(row) - anchor.top);
          // The scroll this correction reports is not the reader's either. A
          // reader who asked for the page had left any placed line.
          if (!anchor.following && lineTop.current === undefined)
            atLine.current = false;
          if (!anchor.following || lineTop.current !== undefined)
            lineTop.current = element.scrollTop;
        }
        if (snapshot.status !== "loading") {
          // Only a page that leaves its reader at the latest reply has them
          // follow it again.
          if (!anchor.following)
            follow.current =
              element.scrollHeight - element.clientHeight - element.scrollTop <
              1;
          olderAnchor.current = undefined;
        }
      }
    }
    if (targetAnchor.current !== undefined) {
      const offset = selectedOffset();
      if (offset !== undefined) {
        correctScrollTop(element, offset - targetAnchor.current);
        targetAnchor.current = offset;
        follow.current = false;
      }
      if (snapshot.status !== "loading" && !snapshot.canLoadMore)
        targetAnchor.current = undefined;
    }
    // Initial positioning waits for the first page; subsequent live changes
    // follow only while the reader is at the bottom.
    // Each opening's line is placed once, when decided.
    const placing = unreadBoundary !== undefined && placed.current !== boundary;
    if (placing) placed.current = boundary;
    const line =
      !openLatest && placing && unreadBoundary
        ? element.querySelector<HTMLElement>("[data-new-messages-boundary]")
        : null;
    if (line) {
      // Below any header the reader scrolls under, as a thread sheet's, by
      // the line's own scroll margin.
      const cover =
        (Number.parseFloat(getComputedStyle(element).scrollPaddingTop) || 0) +
        (Number.parseFloat(getComputedStyle(line).scrollMarginTop) || 0);
      correctScrollTop(
        element,
        line.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          cover,
      );
      // Only a line that leaves the reader at the latest reply follows it.
      follow.current =
        element.scrollHeight - element.clientHeight - element.scrollTop < 1;
      lineTop.current = element.scrollTop;
      atLine.current = true;
      // Like a revealed message, the line is where a first opening's reading
      // starts, so content-focused navigation moves focus in: from where the
      // opening or navigation left it, not from where the person has since
      // moved it. A reopening keeps its own focus handoff.
      const focused = document.activeElement;
      if (
        active &&
        navigation &&
        navigation.focus !== "preserve" &&
        !positioned.current &&
        !opened.current.interacted &&
        (!focused ||
          focused === document.body ||
          focused === opened.current.focused ||
          focused === document.getElementById("main-content"))
      )
        element.focus({ preventScroll: true });
    }
    if (follow.current) followEnd(element);
    positioned.current = true;
    if (!routePending) {
      setInitialPositioned(true);
      readingPositioned(element);
    }
    if (jumpingToLatest.current) {
      setShowJumpToLatest(false);
    } else {
      const bottom = nearBottom(element);
      setShowJumpToLatest(!bottom);
      if (bottom) setNewMessageCount(0);
    }
    captureResizePosition();
  };
  // The frame positions with the latest commit's state: a tab covered after
  // a live reply waited must not run that reply's render, which still has it
  // shown.
  const latestPositioning = useRef(positionReading);
  useLayoutEffect(() => {
    latestPositioning.current = positionReading;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: Rendered rows/profiles change scroll height; sending is explicit navigation intent.
  useLayoutEffect(
    () => positionReading(),
    [
      captureResizePosition,
      active,
      latestRequest,
      revealSelected,
      inlineReveal,
      revealSignal,
      snapshot.status,
      snapshot.targetStatus,
      snapshot.target,
      snapshot.canLoadMore,
      snapshot.direction,
      snapshot.root,
      messageId,
      rows,
      profiles,
      sent,
      navigation,
      routePending,
      rootTarget,
      offeringLink,
      returning,
      revealed,
      selectedOffset,
      tree,
      allTopLevelGutterRuns,
      expanded,
      expandedActivity,
      boundary,
      restSheet,
    ],
  );
  // The rows last measured for a first older window that may not fill the
  // screen. Reading the scroll height lays out every row, so a commit measures
  // only new rows; a geometry change measures from the resize observer below,
  // which runs after layout, so its read lays nothing out again.
  const measuredFill = useRef<
    readonly [ChannelMessage | undefined, readonly ChannelMessage[]] | undefined
  >(undefined);
  const fillAfterResize = useRef<(() => void) | undefined>(undefined);
  // The effect above re-pins only when thread data changes. A growing composer
  // shrinks this viewport, late media grows rows and a join error grows the end
  // spacer's preview lane; keep a bottom reader there.
  useLayoutEffect(() => {
    const element = scroller.current;
    const content = element?.querySelector("[data-thread-rows]");
    const end = element?.querySelector("[data-thread-end]");
    if (!element || !content || !end || typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(() => {
      if (positioned.current && follow.current && !jumpingToLatest.current)
        followEnd(element);
      fillAfterResize.current?.();
    });
    observer.observe(element);
    observer.observe(content);
    observer.observe(end);
    return () => observer.disconnect();
  }, [followEnd]);
  // A reply-hold release remounts the composer below the history, and the
  // browser can clamp a history at its end while it lays out the new one, with
  // no size change for the observer above to see. The scroll that clamp reports
  // reads as the reader leaving the end, so a reader who followed it and has
  // not since scrolled, pressed or typed is put back there.
  const replyHeld = useReplyHold().held;
  const wasHeld = useRef(replyHeld);
  useLayoutEffect(() => {
    const released = wasHeld.current && !replyHeld;
    wasHeld.current = replyHeld;
    const element = scroller.current;
    if (!released || !element || !positioned.current || !follow.current) return;
    const since = intent.current;
    // Latest details that no longer fit show from their start and stop
    // following there; a later pass must not take that back.
    let left = false;
    const restore = () => {
      if (left || intent.current !== since || jumpingToLatest.current) return;
      follow.current = true;
      followEnd(element);
      left = !follow.current;
    };
    // The composer remounts in the commit after this one, before paint; the
    // next frame catches a remount that lands later.
    queueMicrotask(restore);
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [replyHeld, followEnd]);
  // Main's retained presentation can be usable before the initial history walk
  // finishes. That is not yet automatic reading intent. Exact revealed targets
  // remain individually readable; later background refreshes keep earned readiness.
  // biome-ignore lint/correctness/useExhaustiveDependencies: active can complete an exact background visit, and a decided unread line can position one, in the preceding layout effect without changing the snapshot.
  useLayoutEffect(() => {
    if (
      !positioned.current ||
      readingSettled.current ||
      routePending ||
      (navigation && !rootTarget && revealed.current !== navigation.signal)
    )
      return;
    if (snapshot.status === "ready") {
      readingSettled.current = true;
      readingPositioned(scroller.current);
    }
  }, [
    active,
    navigation,
    routePending,
    rootTarget,
    revealed,
    snapshot,
    unreadBoundary,
  ]);
  // An own send can land in the middle of a branch, not at the list bottom.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry DOM lookup after history or branch visibility changes.
  useLayoutEffect(() => {
    if (!sent) return;
    const row = [
      ...(scroller.current?.querySelectorAll<HTMLElement>(
        "[data-message-id]",
      ) ?? []),
    ].find((element) => element.dataset.messageId === sent);
    if (row) {
      row.scrollIntoView({ block: "nearest" });
      captureResizePosition();
      setSent(undefined);
    }
  }, [sent, snapshot.replies, expanded, captureResizePosition]);
  // Parent commits already position history, exact targets and own sends. Save
  // their result; only child-only reflow and viewport resizing need correction.
  useLayoutEffect(() => {
    const element = scroller.current;
    const content = element?.querySelector("[data-thread-rows]");
    const end = element?.querySelector("[data-thread-end]");
    if (!active || !initialPositioned || !element || !content || !end) return;
    const observer = new ResizeObserver(() => {
      const previous = resizePosition.current;
      if (!previous || !element.clientHeight || jumpingToLatest.current) return;
      if (
        previous.width === element.clientWidth &&
        previous.height === element.clientHeight &&
        previous.contentHeight === element.scrollHeight
      )
        return;
      if (follow.current) {
        followEnd(element);
      } else if (previous.anchor && element.contains(previous.anchor.element)) {
        correctScrollTop(
          element,
          readingDrift(element, shownAnchor(previous.anchor)),
        );
        if (lineTop.current !== undefined) lineTop.current = element.scrollTop;
      }
      // Exact-history restoration must start from this corrected geometry,
      // rather than applying the same child-only height delta a second time.
      if (targetAnchor.current !== undefined)
        targetAnchor.current = selectedOffset();
      if (olderAnchor.current) {
        const row = element.querySelector<HTMLElement>(
          `[data-message-id="${olderAnchor.current.id}"]`,
        );
        if (row) olderAnchor.current.top = contentTop(row);
      }
      captureResizePosition();
    });
    observer.observe(element);
    observer.observe(content);
    observer.observe(end);
    return () => observer.disconnect();
  }, [
    active,
    initialPositioned,
    captureResizePosition,
    selectedOffset,
    followEnd,
  ]);
  const jumpToLatest = () => {
    const element = scroller.current;
    if (!element) return;
    intent.current++;
    targetAnchor.current = undefined;
    positioned.current = true;
    follow.current = true;
    jumpingToLatest.current = true;
    element.focus({ preventScroll: true });
    setShowJumpToLatest(false);
    setNewMessageCount(0);
    restSheet();
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    if (jumpTimer.current !== undefined) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      jumpTimer.current = undefined;
      const current = scroller.current;
      if (!current || !jumpingToLatest.current) return;
      current.scrollTop = current.scrollHeight;
      jumpingToLatest.current = false;
      captureResizePosition();
    }, 1000);
  };
  const keepReadingPosition = () => {
    // Input is handled before its scroll applies: position the commits that
    // wait for the frame first, so the reader moves from the place they see.
    positionPending();
    intent.current++;
    jumpingToLatest.current = false;
    remounted.current = undefined;
    if (jumpTimer.current !== undefined) {
      clearTimeout(jumpTimer.current);
      jumpTimer.current = undefined;
    }
    olderDemand.current = true;
    targetAnchor.current = undefined;
    setInitialPositioned(true);
    // A new reader gesture supersedes any queued resize restoration.
    captureResizePosition();
    if (positioned.current) return;
    positioned.current = true;
    follow.current = false;
  };
  let previousReply: ChannelMessage | undefined = snapshot.root;
  let previousParent: string | undefined;
  let previousDay = snapshot.root
    ? new Date(snapshot.root.createdAt * 1000).toDateString()
    : undefined;
  function renderReplies(parent: string | undefined, depth = 0): ReactNode {
    const chronologicalSiblings = tree.children.get(parent) ?? [];
    // Outcome captions stay within one displayed level, so a collapsed branch
    // cannot hide the reply that owns a request's outcome.
    const requestRows = new Map(
      chronologicalSiblings.map((row) => [row.id, row]),
    );
    if (parent === undefined && snapshot.root)
      requestRows.set(snapshot.root.id, snapshot.root);
    const presentation = activityPresentation(
      chronologicalSiblings,
      activitySnapshot,
      agentPubkeys,
      parent ?? rootId,
      // A failure with replies needs its own visible branch controls.
      (failure) => !tree.children.get(failure.id)?.length,
      loadedRows,
    );
    const levelGutterRuns = parent === undefined ? topLevelGutterRuns : [];
    const levelGutterIds =
      parent === undefined ? topLevelGutterIds : emptyGutterIds;
    const groups = [
      ...levelGutterRuns,
      ...presentation.groups,
      ...relayedRuns(
        chronologicalSiblings,
        lineRow ?? undefined,
        levelGutterIds,
      ),
    ].filter((group) =>
      group.ids.every((id) => !tree.children.get(id)?.length),
    );
    const siblings = chronologicalSiblings;
    const groupsByFirst = new Map(groups.map((group) => [group.ids[0], group]));
    const groupedIds = new Set(groups.flatMap((group) => group.ids));
    // A group stays open while any of its rows was opened, so one that gains
    // an earlier row from paging keeps the reader's choice.
    const open = (ids: readonly string[]) =>
      ids.some((id) => expandedActivity.has(id));
    const hidden = new Set(
      groups.flatMap((group) => (open(group.ids) ? [] : group.ids)),
    );
    return siblings.map((row, index) => {
      const group = groupsByFirst.get(row.id);
      if (hidden.has(row.id) && !group) return null;
      const nextRow =
        row.audience === "agents"
          ? siblings[index + 1]
          : publicMessageNeighbor(siblings, index, 1, levelGutterIds);
      const children = tree.children.get(row.id);
      const previousSibling =
        row.audience === "agents"
          ? previousReply
          : publicMessageNeighbor(siblings, index, -1, levelGutterIds);
      const previousRow = previousSibling;
      const continuation =
        !!previousReply &&
        previousReply !== snapshot.root &&
        previousParent === parent &&
        continuesMessageGroup(previousRow, row);
      // Only the directly rendered row above: an activity group drawn in
      // between keeps its own gap.
      const previousOwnsSurface =
        continuation &&
        !!previousRow &&
        previousRow === previousReply &&
        ownsSurface(
          previousRow,
          findMessageRenderer(messageRenderers, previousRow),
        );
      // Day dividers mark only the top level. A branch's replies can be later
      // than the next top-level reply, so dividers inside one would read out of
      // order; the top level compares with its own previous row.
      const currentDay = new Date(row.createdAt * 1000).toDateString();
      const day = depth === 0 && previousDay !== currentDay;
      if (depth === 0) previousDay = currentDay;
      previousReply =
        children?.length && !expanded.has(row.id) ? undefined : row;
      previousParent = parent;
      const descendants = branchReplies.get(row.id) ?? [];
      const unreadCount = descendants.filter(
        (reply) =>
          session.unread.attention(
            channelId,
            reply.id,
            unreadRequest?.readThrough,
          ).unread,
      ).length;
      const unreadLabel = unreadCount
        ? `${unreadCount} new in available replies`
        : undefined;
      const renderMessage = (
        row: ChannelMessage,
        inside = false,
        branchSummary?: ReactNode,
      ) => {
        const recordedActivity = presentation.byRow.get(row.id);
        const requestId = presentation.replyRequests.get(row.id);
        return (
          <MessageRow
            branchSummary={branchSummary}
            representedAgents={stableActivity.agents(
              row.id,
              presentation.representedAgents.get(row.id),
            )}
            repliedAgents={stableActivity.agents(
              `replied:${row.id}`,
              presentation.repliedAgents.get(row.id),
            )}
            anchoredAgents={stableActivity.agents("anchored", anchoredAgents)}
            anchorsWork={workPlaces.rows.has(row.id)}
            stoppedRequest={requestId ? requestRows.get(requestId) : undefined}
            recordedActivity={stableActivity.activity(
              row.id,
              recordedActivity,
              groupedIds.has(row.id) ? "history" : recordedActivity?.container,
            )}
            viewer={session.viewer}
            extensions={extensions}
            session={session}
            scope={scope}
            onReply={
              snapshot.root && !soloConversation ? targetReply : undefined
            }
            row={row}
            getThreadRoot={getThreadRoot}
            stackPrevious={inside || continuation}
            previousOwnsSurface={!inside && previousOwnsSurface}
            stackNext={
              inside ||
              presentation.bubbleAnchors.has(row.id) ||
              (joinsLive && row.id === lastMessage?.id) ||
              (!!nextRow &&
                continuesMessageGroup(row, nextRow) &&
                !children?.length)
            }
            profile={profiles.get(row.authorId)}
            participantProfiles={profiles}
            agentPubkeys={agentPubkeys}
            media={session.media}
            onOpenLink={onOpenLink}
            canOpenLink={canOpenLink}
            openRequest={relayOpen?.id === row.id ? relayOpen.token : undefined}
            relayOpen={openRelays.has(row.id)}
            onRelayOpenChange={handleRelayOpenChange}
            day={!inside && day}
            layout={continuation ? "continuation" : "thread"}
            compactAvatar={depth > 0}
            retry={session.messages.retry}
            onExpandDetails={expandDetails}
            onAutoOpenDetails={openedDetails}
            detailsState={detailsState}
            latest={!inside && row.id === lastMessage?.id}
            conversationKind={conversationKind}
            {...(canSeekVideo ? { onMediaTime: handleMediaTime } : {})}
            {...(onOpenMediaReview && rootId
              ? { onOpenMediaReview: openRootMedia }
              : {})}
          />
        );
      };
      const renderHistory = (entry: ChannelMessage) => (
        <div ref={entry.id === messageId ? selectedBranchRef : undefined}>
          {renderMessage(entry, true)}
        </div>
      );
      const toggleGroup = () => {
        follow.current = false;
        targetAnchor.current = undefined;
        const ids = group?.ids ?? [row.id];
        const opened = ids.some((id) => expandedActivity.has(id));
        if (opened) {
          if (relayOpen && ids.includes(relayOpen.id)) setRelayOpen(undefined);
          setOpenRelays((current) => {
            if (!ids.some((id) => current.has(id))) return current;
            const copy = new Set(current);
            for (const id of ids) copy.delete(id);
            return copy;
          });
        }
        setExpandedActivity((current) => {
          const next = new Set(current);
          for (const id of ids) {
            if (opened) next.delete(id);
            else next.add(id);
          }
          return next;
        });
      };
      const rowActivity = presentation.byRow.get(row.id);
      const effectiveContainer = groupedIds.has(row.id)
        ? "history"
        : rowActivity?.container;
      const isExecutionFailure =
        row.notice === "execution-failure" &&
        !row.edited &&
        !row.attachments.length;
      // Stacked continuations share the previous reply's avatar so nested
      // branch hooks and spines skip them while non-bubble rows keep theirs.
      const replyContinuation =
        !group &&
        (isExecutionFailure
          ? effectiveContainer === "history" &&
            !rowActivity?.showAuthor &&
            continuation
          : row.relayedFrom?.verified
            ? false
            : row.audience === "agents"
              ? effectiveContainer === "bubble"
              : continuation);
      // A line that can fold into a group has no work under it, and its
      // expansion clips what it holds, a focus ring at its edge included. Its
      // branch's summary follows the expansion.
      const folds = row.audience === "agents" || !!row.relayedFrom?.verified;
      // Any other row places the summary, above the work it started. A row
      // with replies is always shown here: `groups` holds no row that has
      // replies, so such a row is neither hidden nor grouped. Grouping one
      // would hide it: a row that places its summary would take the summary
      // with it, and a line that folds would leave its summary on screen under
      // no message.
      const message = (summary: ReactNode) => (
        <>
          <ActivityExpansion
            open={!hidden.has(row.id) && !groupedIds.has(row.id)}
            enabled={folds}
          >
            {renderMessage(row, false, folds ? undefined : summary)}
          </ActivityExpansion>
          {folds && summary}
        </>
      );
      return (
        <li
          key={row.id}
          ref={
            row.id === messageId && !groupedIds.has(row.id)
              ? selectedBranchRef
              : undefined
          }
          className={styles.replyItem}
          data-layout={continuation ? "continuation" : "thread"}
          data-reply-continuation={replyContinuation || undefined}
        >
          {!parent && row.id === lineRow && (
            <div
              ref={unreadLineRef}
              className={styles.newMessages}
              data-new-messages-boundary
            >
              <hr className="sr-only select-none" aria-label="New messages" />
              <span className="select-none" aria-hidden="true">
                New messages
              </span>
            </div>
          )}
          {/* Not while the root, or history that may hold the parent, loads. */}
          {!parent &&
            rootId &&
            !snapshot.seeking &&
            row.replyParentId &&
            row.replyParentId !== rootId &&
            !requestRows.has(row.replyParentId) && (
              <p className={styles.threadNote}>
                Earlier reply unavailable in loaded history.
              </p>
            )}

          {group && (
            <div data-activity-group-id={group.ids[0]}>
              {/* A relayed or gutter run lists its lines without their own dividers. */}
              {day &&
                ("gutter" in group ||
                  "relayed" in group ||
                  hidden.has(row.id)) && (
                  <DayDivider createdAt={row.createdAt} />
                )}
              {"gutter" in group ? (
                <GutterMarkRun
                  rows={group.gutter}
                  gutterMarks={extensions?.gutterMarks}
                  session={session}
                  profiles={profiles}
                  agentPubkeys={agentPubkeys}
                  viewer={session.viewer}
                  expanded={open(group.ids)}
                  onToggle={toggleGroup}
                  onReveal={(target) => {
                    const element = scroller.current;
                    if (!element) return true;
                    const viewport = element.getBoundingClientRect();
                    const bounds = target.getBoundingClientRect();
                    if (
                      bounds.top < viewport.top ||
                      bounds.bottom > viewport.bottom
                    ) {
                      target.scrollIntoView({
                        block: "nearest",
                        behavior: "instant",
                      });
                      readingPositioned(element);
                    }
                    return true;
                  }}
                  renderHistory={(entry) => renderHistory(entry)}
                  onOpenRelay={openRelayRow}
                  previousId={previousSibling?.id ?? snapshot.root?.id}
                  nextId={nextRow?.id}
                  layout="thread"
                />
              ) : "relayed" in group ? (
                <RelayedRunPreview
                  session={session}
                  run={group}
                  renderHistory={renderHistory}
                  profiles={profiles}
                  agentPubkeys={agentPubkeys}
                  media={session.media}
                  expanded={open(group.ids)}
                  onToggle={toggleGroup}
                  extensions={extensions}
                  scope={scope}
                  onOpenLink={openViewLink}
                  layout="thread"
                />
              ) : (
                <ActivityGroupPreview
                  session={session}
                  group={group}
                  openActivity={openViewLink}
                  canOpenActivity={canOpenLink}
                  renderHistory={renderHistory}
                  profiles={profiles}
                  media={session.media}
                  layout="thread"
                  expanded={open(group.ids)}
                  onToggle={toggleGroup}
                />
              )}
            </div>
          )}
          <ReplyBranch
            message={message}
            hasReplies={!!children?.length}
            layout={continuation ? "continuation" : "thread"}
            label={`View ${descendants.length} ${descendants.length === 1 ? "reply" : "replies"}${unreadLabel ? `. ${unreadLabel}` : ""}`}
            summary={
              <ReplySummary
                count={descendants.length}
                participants={[
                  ...new Set(
                    descendants.map((reply) => reply.authorId).reverse(),
                  ),
                ]}
                profiles={profiles}
                agentPubkeys={agentPubkeys}
                resolveName={resolveName}
                media={session.media}
                unreadLabel={unreadLabel}
                unreadCount={unreadCount}
              />
            }
            depth={depth}
            open={expanded.has(row.id)}
            onExpand={() => {
              follow.current = false;
              targetAnchor.current = undefined;
              setExpanded((current) => new Set([...current, row.id]));
            }}
            collapseLabel={`Collapse ${descendants.length} ${descendants.length === 1 ? "reply" : "replies"}`}
            onCollapse={() => {
              follow.current = false;
              targetAnchor.current = undefined;
              setExpanded(
                (current) =>
                  new Set([...current].filter((id) => id !== row.id)),
              );
            }}
          >
            {expanded.has(row.id) && (
              <ol className={styles.threadList}>
                {renderReplies(row.id, depth + 1)}
              </ol>
            )}
          </ReplyBranch>
        </li>
      );
    });
  }
  const selectedParent = snapshot.replies.find((row) => row.id === replyParent);
  // A target kept from an earlier reader is judged once this one has read the
  // thread. Until then the reply box waits: it neither says the target is
  // gone nor sends to it.
  const targetMissing =
    !!replyParent &&
    !selectedParent &&
    (snapshot.status === "ready" || snapshot.status === "error") &&
    !snapshot.resumed;
  // The banner's one line about its target. `plainText` flattens CommonMark,
  // replaces control characters and cuts the result at 200 characters; GFM
  // that the row renders (strikethrough, tables, task-list boxes) still
  // reaches the banner as source. A diff's content is a raw patch, never
  // Markdown, so it gets the sidebar's summary instead. `diffPreview` prints
  // the diff's file and description tags as sent: no length bound and no
  // control-character cleanup.
  const selectedParentText = useMemo(
    () =>
      selectedParent?.diff
        ? diffPreview(selectedParent.diff)
        : plainText(selectedParent?.content ?? ""),
    [selectedParent?.diff, selectedParent?.content],
  );
  const captureOlderAnchor = (element: HTMLElement, following = false) => {
    follow.current &&= following;
    const row = firstVisibleRow(
      element,
      element.getBoundingClientRect().top,
      true,
    );
    olderAnchor.current = row?.dataset.messageId
      ? {
          id: row.dataset.messageId,
          top: contentTop(row),
          ancestors: tree.ancestors(row.dataset.messageId),
          following,
          element: row,
        }
      : undefined;
  };
  // A page read for a missing parent lands with no gesture: hold the reader's
  // place through it as through a page scrolled for, still following. Every
  // commit may have used the anchor or moved its row. An exact reveal still
  // underway holds its own target, and positioning waits for it to finish.
  useLayoutEffect(() => {
    if (
      snapshot.seeking &&
      !olderAnchor.current &&
      positioned.current &&
      !(revealSignal && revealed.current !== revealSignal) &&
      scroller.current
    )
      captureOlderAnchor(scroller.current, true);
  });
  const loadOlder = () => {
    const element = scroller.current;
    if (
      !element ||
      !olderDemand.current ||
      snapshot.status !== "ready" ||
      !snapshot.canLoadMore ||
      element.scrollTop >
        Math.max(
          80,
          Math.min((element.scrollHeight - element.clientHeight) * 0.2, 2400),
        )
    )
      return;
    olderDemand.current = false;
    captureOlderAnchor(element);
    void view.loadMore();
  };
  const selectionNotice =
    selectionFailure &&
    !snapshot.error &&
    !snapshot.recovering &&
    !(snapshot.status === "loading" && snapshot.readKind !== "older")
      ? selectionFailure
      : undefined;
  const showOlderPageStatus =
    snapshot.direction === "older" &&
    snapshot.readKind === "older" &&
    !!snapshot.root;
  const targetUnavailable =
    snapshot.targetStatus === "unavailable" && !selectionNotice;
  const historyError = !!snapshot.error && !showOlderPageStatus;
  // The root waits for the oldest reply, so a reader scrolling up never lands
  // on it above replies still missing. A link to a reply holds it through the
  // first read too, so it never shows and then hides. A link or reveal of the
  // root shows it; a reopen that only focuses the tab does not. A shown root
  // stays shown when only its route is withdrawn, until a new opening.
  const rootLinked =
    (!!revealSelected ||
      (navigation?.target.kind === "conversation" &&
        navigation.target.threadRootId !== messageId)) &&
    snapshot.targetStatus !== undefined &&
    snapshot.root?.id === messageId;
  const linkedOpening = useRef<
    { messageId: string; revealRequest: number | undefined } | undefined
  >(undefined);
  if (rootLinked) linkedOpening.current = { messageId, revealRequest };
  else if (
    navigation ||
    linkedOpening.current?.messageId !== messageId ||
    linkedOpening.current.revealRequest !== revealRequest
  )
    linkedOpening.current = undefined;
  const linkedRoot =
    rootLinked || (!!linkedOpening.current && snapshot.root?.id === messageId);
  const firstRead =
    snapshot.status === "idle" ||
    (snapshot.status === "loading" && snapshot.readKind === "refresh");
  const rootHeld =
    !!snapshot.root &&
    !linkedRoot &&
    (snapshot.canLoadMore ||
      snapshot.limited ||
      (snapshot.targetStatus !== undefined && firstRead));
  const focusArchivedHistory = useCallback(() => {
    const history = scroller.current;
    if (
      session.channels?.get?.(channelId)?.archived &&
      history?.isConnected &&
      !history.closest("[inert]")
    )
      history.focus({ preventScroll: true });
  }, [session.channels, channelId]);
  // Layers over this thread wait for its reply box only while one is coming:
  // it shows, or may once the thread's read settles. A preview, a Solo
  // thread, a settled read without a root, or a connection that can only
  // read (whose composer is a footer without a box) has none.
  const composerExpected =
    !readingOnly &&
    (!!composerRoot ||
      (!preview &&
        !soloConversation &&
        !snapshot.recovering &&
        (snapshot.status === "idle" ||
          snapshot.status === "loading" ||
          snapshot.targetStatus === "loading")));
  replyBoxComing.current = composerExpected;
  const composerHandle = composerView?.handle;
  useLayoutEffect(() => {
    composerHandle?.expect(composerExpected);
  }, [composerHandle, composerExpected]);
  // A first window that leaves less than a screen above the reader is demand
  // for the next page by itself: its root would otherwise sit right above the
  // newest replies, with the earlier ones missing between them until a
  // scroll. A held root counts at its full height, so opening reads as much
  // as it would with the root shown, unless what shows cannot scroll at all.
  // It reads once per thread, still following the latest reply.
  // Only then can a quick-opening sheet draw the thread: read, positioned,
  // and with its reply box mounted if one is coming.
  const filled = useRef<string | undefined>(undefined);
  const reveal = useSheetReveal();
  const placeholder = composerRoot ? replyPlaceholder(composerRoot) : undefined;
  useLayoutEffect(() => {
    if (placeholder) reveal?.placeholder(placeholder);
  }, [reveal, placeholder]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const fill = () => {
      if (
        filled.current === messageId ||
        olderAnchor.current ||
        !element.clientHeight
      )
        return false;
      measuredFill.current = [snapshot.root, snapshot.replies];
      const held = element.querySelector<HTMLElement>("[data-held-root]");
      const hidden = held ? held.scrollHeight - held.clientHeight : 0;
      const above = element.scrollHeight - element.clientHeight;
      if (above >= 1 && above + hidden >= element.clientHeight) return false;
      filled.current = messageId;
      captureOlderAnchor(element, true);
      void view.loadMore();
      return true;
    };
    const eligible =
      !revealSelected &&
      !snapshot.seeking &&
      snapshot.status === "ready" &&
      snapshot.canLoadMore;
    fillAfterResize.current = eligible ? fill : undefined;
    if (
      eligible &&
      (!measuredFill.current ||
        measuredFill.current[0] !== snapshot.root ||
        measuredFill.current[1] !== snapshot.replies) &&
      fill()
    )
      return;
    if (
      reveal &&
      (snapshot.status === "ready" ||
        snapshot.status === "error" ||
        snapshot.recovering) &&
      !positioning &&
      !olderAnchor.current &&
      (!composerExpected || composerRoot)
    )
      reveal.ready();
  });
  const sourceRootId = subthreadId ? composerRoot?.threadRootId : undefined;
  const retryButton = useRef<HTMLButtonElement>(null);
  const retryFocused = useRef(false);
  const statusSlot = historyError
    ? "error"
    : snapshot.recovering && !showOlderPageStatus
      ? "reconnecting"
      : showOlderPageStatus && snapshot.error
        ? "older-error"
        : showOlderPageStatus && snapshot.recovering
          ? "older-reconnecting"
          : selectionNotice && !selectionNotice.unavailable
            ? "selection"
            : "none";
  useLayoutEffect(() => {
    if (!retryFocused.current || document.activeElement !== document.body)
      return;
    if (statusSlot !== "none" && retryButton.current?.isConnected) {
      retryButton.current.focus({ preventScroll: true });
      return;
    }
    retryFocused.current = false;
    const history = scroller.current;
    if (history?.isConnected && !history.closest("[inert]"))
      history.focus({ preventScroll: true });
  }, [statusSlot]);
  const statusFocusHandlers = {
    onFocus: () => {
      retryFocused.current = true;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (
        event.relatedTarget &&
        !event.currentTarget.contains(event.relatedTarget as Node)
      )
        retryFocused.current = false;
    },
  };
  const retryThread = () => {
    if (document.activeElement === retryButton.current)
      retryFocused.current = true;
    if (showOlderPageStatus) {
      if (scroller.current) captureOlderAnchor(scroller.current);
      void view.loadMore();
    } else void view.refresh();
  };
  const unavailableNotice = targetUnavailable &&
    !snapshot.root &&
    snapshot.status !== "loading" &&
    !snapshot.recovering && (
      <div className={styles.threadNotice}>
        <p role="status">This message isn’t available.</p>
        {!historyError && (
          <Button type="button" onClick={() => void view.refresh()}>
            Try again
          </Button>
        )}
      </div>
    );
  const readStatus = (historyError ||
    (snapshot.recovering && !showOlderPageStatus)) && (
    <div className={styles.threadStatus} {...statusFocusHandlers}>
      <LoadStatusIndicator
        key={historyError ? "error" : "reconnecting"}
        buttonRef={retryButton}
        state={historyError ? "error" : "reconnecting"}
        label={historyError ? "Retry thread" : "Refresh thread"}
        reason={historyError ? (snapshot.error as string) : THREAD_RECONNECTING}
        onRetry={retryThread}
      />
    </div>
  );
  return (
    <MessageEditScope>
      {!body && (
        <Reading
          session={session}
          channelId={channelId}
          scroller={scroller}
          settled={readingSettled}
          // Rows under the trailing card aren't shown.
          trailing={coveredFrom}
          // The thread opened bounds DM reads even before its root resolves. An
          // exact reply under an unavailable original shows alone, so it, not
          // its signed root, is the thread: its hidden siblings stay unread.
          rootId={snapshot.root?.id ?? messageId}
          // Projected branches and replies with unavailable roots only mark visible rows.
          // For a full thread, use display order to break same-second ties.
          latestMessageId={
            snapshot.root && !subthreadId
              ? snapshot.replies.reduce<ChannelMessage | undefined>(
                  (latest, row) =>
                    !latest || compareMessages(row, latest) > 0 ? row : latest,
                  undefined,
                )?.id
              : undefined
          }
        />
      )}
      {body?.(snapshot.replies.slice(-WORKSPACE_BODY_RECENT_ROWS))}
      {body && unavailableNotice}
      {body && readStatus}

      {/* Keep the scrollport and resize targets attached across body switches,
          but only mount the messages and keyboard selection in chat. */}
      <div
        className={styles.threadHistoryFrame}
        style={body ? { display: "none" } : undefined}
        data-thread-history-frame=""
        data-jump-visible={showJumpToLatest || undefined}
      >
        <section
          ref={scroller}
          data-message-scroller
          className={styles.threadHistory}
          style={
            {
              "--channel-preview-inset": preview
                ? `calc(${joinNoticeHeight}px + var(--space-3))`
                : "0px",
            } as CSSProperties
          }
          aria-label="Thread messages"
          aria-busy={positioning}
          data-positioning={positioning || undefined}
          data-jump-visible={showJumpToLatest || undefined}
          data-trailing={trailing ? "" : undefined}
          onFocus={(event) => revealSheetFocus(event.target)}
          onScroll={(event) => {
            if (!positioned.current) return;
            const element = event.currentTarget;
            if (olderAnchor.current) {
              const anchor = olderAnchor.current;
              const row =
                anchor.element && element.contains(anchor.element)
                  ? anchor.element
                  : element.querySelector<HTMLElement>(
                      `[data-message-id="${anchor.id}"]`,
                    );
              if (row) {
                anchor.element = row;
                anchor.top = contentTop(row);
              }
            }
            // A browser-generated scroll during reflow must not replace the
            // reading intent before ResizeObserver has corrected the new geometry.
            const previous = resizePosition.current;
            if (
              previous &&
              (previous.width !== element.clientWidth ||
                previous.height !== element.clientHeight ||
                previous.contentHeight !== element.scrollHeight)
            )
              return;
            const bottom = nearBottom(element);
            if (jumpingToLatest.current) return;
            captureResizePosition();
            if (element.scrollTop !== lineTop.current) {
              // A reader waiting on older replies they asked for is not at
              // the latest one, however short the loaded history leaves them
              // of it, until they scroll all the way back to it.
              if (
                olderAnchor.current &&
                element.scrollHeight -
                  element.clientHeight -
                  element.scrollTop <
                  1
              )
                olderAnchor.current.following = true;
              follow.current =
                bottom &&
                (!olderAnchor.current || olderAnchor.current.following);
              lineTop.current = undefined;
            }
            setShowJumpToLatest(!bottom);
            if (bottom) setNewMessageCount(0);
            loadOlder();
          }}
          onWheel={(event) => {
            keepReadingPosition();
            if (event.deltaY < 0) loadOlder();
          }}
          onTouchMove={() => {
            keepReadingPosition();
            loadOlder();
          }}
          onPointerDown={keepReadingPosition}
          onKeyDown={(event) => {
            // Every key is reader intent, including one message selection takes.
            // Selection scrolls the scroller itself, so it moves from the
            // place the reader sees only after the waiting commits position.
            positionPending();
            intent.current++;
            moveMessageSelection(event);
            if (event.defaultPrevented) return;
            if (
              [
                "ArrowUp",
                "ArrowDown",
                "PageUp",
                "PageDown",
                "Home",
                "End",
                " ",
              ].includes(event.key)
            ) {
              keepReadingPosition();
              if (
                ["ArrowUp", "PageUp", "Home"].includes(event.key) ||
                (event.key === " " && event.shiftKey)
              )
                loadOlder();
            }
          }}
          tabIndex={0}
        >
          <JumpToLatestButton
            visible={showJumpToLatest}
            newMessageCount={newMessageCount}
            onClick={jumpToLatest}
          />
          <OverflowBatchContext value={true}>
            <MessageContextMenus>
              <div
                ref={rowsRef}
                data-thread-rows=""
                data-activity-history-scope=""
                inert={positioning}
              >
                {!body && (
                  <>
                    {snapshot.root && intro}
                    {snapshot.root ? (
                      <HeldRoot
                        held={rootHeld}
                        limited={snapshot.limited}
                        loading={
                          snapshot.status === "loading" &&
                          snapshot.readKind === "older" &&
                          !snapshot.recovering
                        }
                      >
                        <MessageRow
                          viewer={session.viewer}
                          extensions={extensions}
                          session={session}
                          scope={scope}
                          onReply={soloConversation ? undefined : focusReply}
                          stackNext={
                            joinsLive && snapshot.root.id === lastMessage?.id
                          }
                          row={snapshot.root}
                          latest={rootLatest}
                          conversationKind={conversationKind}
                          onExpandDetails={expandDetails}
                          onAutoOpenDetails={openedDetails}
                          detailsState={detailsState}
                          representedAgents={stableActivity.agents(
                            snapshot.root.id,
                            rootPresentation.representedAgents.get(
                              snapshot.root.id,
                            ),
                          )}
                          repliedAgents={stableActivity.agents(
                            `replied:${snapshot.root.id}`,
                            rootReplies.repliedAgents.get(snapshot.root.id),
                          )}
                          anchoredAgents={stableActivity.agents(
                            "anchored",
                            anchoredAgents,
                          )}
                          recordedActivity={stableActivity.activity(
                            snapshot.root.id,
                            rootActivity,
                            "history",
                          )}
                          profile={profiles.get(snapshot.root.authorId)}
                          participantProfiles={profiles}
                          agentPubkeys={agentPubkeys}
                          media={session.media}
                          onOpenLink={onOpenLink}
                          canOpenLink={canOpenLink}
                          day={false}
                          layout="thread"
                          retry={session.messages.retry}
                          mediaMode="thread"
                          mediaSeek={mediaSeek}
                          {...(onOpenMediaReview
                            ? { onOpenMediaReview: openRootMedia }
                            : {})}
                        />
                      </HeldRoot>
                    ) : snapshot.status !== "loading" &&
                      !snapshot.recovering ? (
                      targetUnavailable ? (
                        unavailableNotice
                      ) : snapshot.missing ||
                        snapshot.replies.length > 0 ||
                        !historyError ? (
                        <p className={styles.empty}>
                          Original message unavailable.
                        </p>
                      ) : null
                    ) : null}
                    {snapshot.limited && !snapshot.error && (
                      <p
                        className={`${styles.threadNote} ${styles.threadHistoryLimit}`}
                      >
                        Thread history limit reached.
                      </p>
                    )}
                    <ol ref={listRef} className={styles.threadList}>
                      {showOlderPageStatus &&
                        (snapshot.error || snapshot.recovering) && (
                          <li
                            className={styles.threadHistoryPageStatus}
                            {...statusFocusHandlers}
                          >
                            <LoadStatusIndicator
                              key={snapshot.error ? "error" : "reconnecting"}
                              buttonRef={retryButton}
                              state={snapshot.error ? "error" : "reconnecting"}
                              label={
                                snapshot.error
                                  ? "Retry older replies"
                                  : "Refresh older replies"
                              }
                              reason={snapshot.error ?? THREAD_RECONNECTING}
                              onRetry={retryThread}
                            />
                          </li>
                        )}
                      {renderReplies(undefined)}
                    </ol>
                    {!preview && !positioning && composerRoot && (
                      <AgentConnectionSetup
                        key={`${channelId}:${rootId}`}
                        session={session}
                        channel={session.channels?.get?.(channelId)}
                        rows={rows}
                      />
                    )}
                    {!positioning && rootId && (
                      <TypingIndicator
                        audience="agents"
                        inFlow
                        session={session}
                        channelId={channelId}
                        threadRootId={rootId}
                        previousAuthor={
                          joinsLive ? lastMessage?.authorId : undefined
                        }
                        openActivity={onOpenLink}
                        canOpenActivity={canOpenLink}
                      />
                    )}
                  </>
                )}
              </div>
            </MessageContextMenus>
          </OverflowBatchContext>
          {requireReadyRoot &&
            snapshot.root &&
            snapshot.root.id !== messageId && (
              <p role="status">
                This saved draft does not identify a thread root. Open its
                origin to check the destination.
              </p>
            )}
          {positioning ||
          (snapshot.status === "loading" &&
            !rows.length &&
            !snapshot.recovering) ? (
            <MessageLoading label="Loading thread…" placeholders={false} />
          ) : null}
          {selectionNotice && (
            <div className={styles.threadStatus} {...statusFocusHandlers}>
              <LoadStatusIndicator
                buttonRef={retryButton}
                state="error"
                label="Retry message"
                reason={
                  selectionNotice.unavailable
                    ? "That message is no longer available."
                    : "Couldn’t open that message."
                }
                pending={selectionNotice.pending}
                onRetry={
                  selectionNotice.unavailable
                    ? undefined
                    : selectionNotice.retry
                }
              />
            </div>
          )}
          {targetUnavailable && snapshot.root && (
            <div className={styles.threadNotice}>
              <p role="status">Selected message unavailable.</p>
              {!historyError && (
                <Button type="button" onClick={() => void view.refresh()}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {!body && readStatus}
          {/* Its resize keeps a reader at the latest reply there, as the
              card's rest space changes too. */}
          <div data-thread-end="">
            <div className={styles.timelineEnd} aria-hidden="true" />
            {restSpace}
          </div>
        </section>
        {/* After the history, so keyboard order follows the card's place
            between the history and the composer. */}
        {sheet && (
          <TargetOpenerProvider
            canOpen={canOpenTrailingLink}
            open={openTrailingLink}
          >
            {sheet}
          </TargetOpenerProvider>
        )}
        <DialogBarMaterial className={styles.threadEdgeBottom} />
      </div>
      {/* After the scroller, so its ref is attached when this registers. */}
      {!body && (
        <MessageSelection
          list={scroller}
          rows={
            foldedGutterIds.size
              ? rows.filter((row) => !foldedGutterIds.has(row.id))
              : rows
          }
          session={session}
          conversationId={rootId}
        />
      )}
      {preview && (
        <ChannelJoinNotice
          ready={
            !positioning &&
            (snapshot.status === "ready" ||
              snapshot.status === "error" ||
              !!rows.length)
          }
          channelId={channelId}
          archived={channelAccess === "archived"}
          place={soloConversation ? "chat" : "channel"}
          guest={channelAccess === "guest"}
          joinRole={joinRole}
          lifecycle={session.channelLifecycle}
          joinable={channelAccess === "joinable"}
          onJoin={() => setJoining(true)}
          onHeightChange={setJoinNoticeHeight}
        />
      )}
      {composerRoot && (
        <MainComposer>
          <MessageComposer
            evidenceOwner={hostComposerProvenance}
            onFocusedRemoval={focusArchivedHistory}
            key={`${scope}:${channelId}:${composerRoot.id}`}
            extensions={extensions}
            session={session}
            scope={scope}
            channelId={channelId}
            channelName={channelName}
            placeholder={replyPlaceholder(composerRoot)}
            threadRootId={composerRoot.id}
            allowChannelBroadcast={
              canBroadcast &&
              !subthreadId &&
              !composerRoot.threadRootId &&
              !composerRoot.audience
            }
            sourceRootId={sourceRootId}
            shown={composerShown}
            threadSeed={threadSeed}
            replyParentId={
              replyParent ?? (sourceRootId ? composerRoot.id : undefined)
            }
            disabled={
              disabled ||
              (requireReadyRoot &&
                (snapshot.status !== "ready" || !!snapshot.error)) ||
              (!!replyParent && !selectedParent)
            }
            replyContext={
              targetMissing ? (
                <div className={styles.replyContext}>
                  <span>Reply target is no longer available.</span>
                  <Button size="sm" onClick={focusReply}>
                    Cancel reply target
                  </Button>
                </div>
              ) : (
                selectedParent && (
                  <div className={styles.replyContext}>
                    <Avatar
                      src={avatarMedia(
                        profiles.get(selectedParent.authorId)?.picture,
                        session.media,
                      )}
                      alt=""
                      fallback={senderName(selectedParent)}
                      size="default"
                    />
                    <div>
                      <span>Replying to {senderName(selectedParent)}</span>
                      {selectedParentText && <p>{selectedParentText}</p>}
                    </div>
                    <IconButton
                      size="sm"
                      aria-label="Cancel reply target"
                      onClick={focusReply}
                      icon={<XIcon size={16} aria-hidden="true" />}
                    />
                  </div>
                )
              )
            }
            editMessages={rows}
            focusRequest={pendingReplyFocus ?? 0}
            autoFocus={autoFocus ?? false}
            onOpenLink={onOpenLink}
            canOpenLink={canOpenLink}
            onDraftSaved={onDraftSaved}
            onSend={(id) => {
              onSend?.(id);
              intent.current++;
              restSheet();
              targetAnchor.current = undefined;
              positioned.current = true;
              follow.current = !selectedParent;
              // Never count this composer's own send as a new arrival.
              previousReplies.current.ids.add(id);
              if (selectedParent)
                setExpanded(
                  (current) =>
                    new Set([
                      ...current,
                      selectedParent.id,
                      ...tree.ancestors(selectedParent.id),
                    ]),
                );
              // A background send may publish after the user picked a new target.
              if (targetKey)
                retireReplyTarget(session, scope, targetKey, replyParent);
              setSent(id);
            }}
          />
        </MainComposer>
      )}
      {arrivalAnnouncement}
    </MessageEditScope>
  );
}
/** Keeps a held root's place, hidden, so the replies below it sit where they
 * will once it shows. A limited thread loads nothing more, so its held root
 * reserves no loading row. */
function HeldRoot({
  held,
  limited,
  loading,
  children,
}: {
  held: boolean;
  limited: boolean;
  loading: boolean;
  children: ReactNode;
}) {
  // One tree either way, so revealing the root keeps its row and media.
  return (
    <div className={held ? styles.threadRootHeld : styles.threadRoot}>
      <div
        className={held ? styles.threadRootPlaceholder : styles.threadRoot}
        data-thread-root=""
        data-held-root={held ? "" : undefined}
        inert={held}
        aria-hidden={held || undefined}
      >
        {children}
      </div>
      {held && !limited && (
        <LoadingRegion pending={loading} label="Loading earlier replies…">
          {null}
        </LoadingRegion>
      )}
    </div>
  );
}
/** Within the reach of bottom follow. A mouse-wheel glide is judged where it
 * will come to rest, as its native notch would have landed in one frame. */
function nearBottom(element: HTMLElement) {
  const top = glideTarget(element) ?? element.scrollTop;
  return element.scrollHeight - element.clientHeight - top < 80;
}
/** Holds the thread's area with the Buzz mark until its first page can show. */
// How far a saved reading row has moved from its saved viewport offset. WebKit
// quantizes scrollTop: round instead of letting tiny negative fractions lose a
// whole pixel on every animation frame.
function readingDrift(
  element: HTMLElement,
  anchor: { element: HTMLElement; top: number },
) {
  return Math.round(
    anchor.element.getBoundingClientRect().top -
      element.getBoundingClientRect().top -
      anchor.top,
  );
}

// A saved row that has since shrunk, as a reply does when it becomes a group's
// line, keeps its offset only while part of it stays shown. Otherwise its top
// meets the viewport's. A row without a laid-out box keeps its offset.
function shownAnchor(anchor: { element: HTMLElement; top: number }) {
  const { height } = anchor.element.getBoundingClientRect();
  return !height || anchor.top + height > 0
    ? anchor
    : { element: anchor.element, top: 0 };
}

// Where a row's content starts. An older page can take the day divider and
// byline above it, or move the row into a branch: the content holds the
// reader's place, not the row's edges.
function contentTop(row: HTMLElement) {
  return (row.querySelector(contentSelector) ?? row).getBoundingClientRect()
    .top;
}

const noSubscribe = () => () => {};
const emptyContributions: readonly never[] = [];
const noContributions = () => emptyContributions;
const emptyGutterIds: ReadonlySet<string> = new Set();
