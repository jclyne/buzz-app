import {
  isAttachmentFilenameTitle,
  isThreadTitleLine,
  threadTitleText,
} from "./thread-title-line";
import { ForwardedMessage } from "./ForwardedMessage";
import { DownloadImagesMenuItem } from "./MediaDownloadAction";
import { requestWork, isSettledWork } from "../agents/request-work";
import {
  ActivityDisclosure,
  ExpandedActivityGroupContext,
} from "./ActivityDisclosure";
import { ActivityOutcome } from "./ActivityOutcome";
import {
  AgentResponsePreview,
  MessageGroupContext,
} from "./AgentResponsePreview";
import { useChannelActivitySubscription } from "../agents/use-channel-agent-activity";
import { useSpringLoaded } from "./spring-loaded-drag";
import { registerRowThread } from "./message-selection";
import { useActivityIndicator } from "./use-activity-indicator";
import type { ActivityRowPresentation } from "./activity-presentation";
import { ShimmerText } from "../../shared/design-system/ui/ShimmerText";
import { Collapsible } from "@base-ui/react/collapsible";
import {
  formatFullTimestamp,
  formatItemTimestamp,
} from "../../shared/datetime";
import { ProfilePeek } from "../profiles/ProfilePeek";
import { AgentAvatar } from "../agents/AgentAvatar";
import {
  TypingPresentation,
  useActivityTypingReplacement,
  useReplacedTypers,
} from "../conversation/typing-presentation";
import { breathing, localActivity } from "../agents/local-activity";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import {
  CaretRightIcon,
  DotsThreeIcon,
  LightningIcon,
  PaperclipIcon,
  RobotIcon,
  InfoIcon,
} from "../../shared/design-system/icons";
import { useProfileOwner } from "../profiles/useProfileOwner";
import {
  AgentOwnerHint,
  RemoteAgentHint,
  RemoteWorkIcon,
} from "./RemoteAgentHint";
import { messagePreviewText } from "../conversation/message-preview-text";
import { profileMentionParts } from "./profile-mentions";
import { addressedMessage } from "./audience-address";
import { WorkflowByline } from "./WorkflowByline";
import { threadWorkingAgents } from "../agents/thread-working";
import { TypingDots } from "../../shared/design-system/ui/TypingDots";
import { ComposerAccessories } from "../conversation/ComposerAccessories";
import { useConversationPresentation } from "../conversation/ConversationPresentation";
import { MessageLink } from "../conversation/MessageLink";
import {
  DayDivider,
  MessageTimestamp,
  useMessageTimeVisible,
  MessageTimestampHint,
} from "./MessageTimestamp";
import { useChannelIdentityNames } from "../identity-names/react";
import { Button } from "../../shared/design-system/ui/Button";
import { ReplySummary } from "./ReplySummary";
import type { Presence } from "../presence/presence";
import { usePresenceStatus } from "../presence/react";
import { UserStatusDisplay } from "../user-status/StatusDisplay";
import {
  MESSAGE_AVATAR,
  useMessageAvatarSize,
  useMessageDensity,
} from "../../shared/theme/message-density";
import { useLocalDay } from "../../shared/use-local-day";
import {
  IconButton,
  type IconButtonProps,
} from "../../shared/design-system/ui/IconButton";
import {
  memo,
  useMemo,
  useId,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useSyncExternalStore,
  useContext,
  type ComponentProps,
  type ReactNode,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { useListedChannel } from "../relay/listed-channel";
import type { RelaySession } from "../relay/session";
import type { UnreadCapability } from "../relay/unread";
import type { MediaPlayback } from "./MediaAttachment";
import { parseMediaTimeReply } from "./media-timecode";
import {
  profileKey,
  profileTarget,
  profileActivityViewTarget,
  openProfileTranscript,
} from "../profiles/target";
import referenceStyles from "../../shared/InlineReference.module.css";
import { MessageCard, useMessageRenderer } from "../conversation/MessageBody";
import { TargetOpenerProvider, WithTargetOpener } from "../conversation/opener";
import { InlineText } from "../conversation/InlineText";
import {
  GutterMarkBadge,
  matchingGutterMark,
  useGutterMarks,
} from "../conversation/GutterMark";
import type {
  ConversationExtensions,
  ConversationKind,
  MessageAction,
  MessageActionGroup,
  MessageRenderer,
  MessageSummaryActivity,
} from "../conversation/contracts";
import {
  ContributionBoundary,
  contributionKey,
} from "../conversation/ContributionBoundary";
import type { ChannelMessage, Profile } from "../relay/contracts";
import { AgentDeclineNotes } from "./AgentDeclineNotes";
import { DeliveryNotice } from "./DeliveryNotice";
import { useReferenceDirectory } from "./ReferenceText";
import { withoutRelayNotice } from "../relay/relayed-from";
import { EditedMarker, MessageMarkdown } from "./MessageMarkdown";
import { type DetailsState, DetailsMessage } from "./DetailsMessage";
import {
  attachmentCards,
  inRail,
  MessageAttachments,
  useAttachmentGroups,
} from "./MessageAttachments";
import { createMediaSeek, type MediaSeek } from "./collapsed-media";
import { useComposerScope } from "./composer-overlay";
import { projectForward } from "../relay/fold";
import styles from "./Messages.module.css";
import { isAttachmentOnly, ownsSurface } from "./message-grouping";
import { effectiveMessageAuthor, isVerifiedRelay } from "./activity-groups";
import { LinkPreviews } from "./LinkPreviews";
import { useAttachmentRenderers } from "../conversation/AttachmentView";
import { LinkDismissalScope } from "./LinkDismissalScope";
import { previewCards } from "./preview-links";
import { splitPartition } from "../relay/partition";
import { usesLargeEmojiPresentation } from "./emoji-size";
import { MessageReactionControls, MessageReactions } from "./MessageReactions";

import {
  MessageManagementItems,
  MessageReadStateItem,
} from "./MessageManagement";
import { MessageActionBar } from "./MessageActionBar";
import { useForwardMessage } from "./ForwardMessage";
import { useReplyHold } from "./reply-hold";
import {
  FlagIcon,
  ListBulletsIcon,
  PinIcon,
} from "../../shared/design-system/icons";
import { OpenPinnedMessagesContext, usePinnedMessages } from "./use-pins";
import {
  MenuCheckboxItem,
  MenuIcon,
  MenuItem,
  MenuSubmenu,
  MenuSubmenuPopup,
  MenuSubmenuTrigger,
} from "../../shared/design-system/ui/Menu";
import { useReportMessage } from "./ReportMessageDialog";
import { messageCopyLink, messageCopyText } from "./message-copy";
import { avatarMedia, identityPicture } from "../../shared/avatar-source";
import { useSavedThreadDraft, useThreadDraft } from "./draft-places";
import { useMissingThreadRoot } from "./missing-thread-roots";
import type { MediaSize } from "../relay/transport";
import { rowProfileIds } from "../relay/membership";
import { holdersOf } from "./ReferenceText";
import { checkedHandle } from "./profile-mentions";
import {
  channelTyping,
  useChannelTypingSubscription,
} from "../relay/use-channel-typing";

export type MessageLinkOrigin = Readonly<{
  rootId?: string;
  /** The view the row reads in, when it reads in one: the conversation, or
   * the thread with this root. An opening can become a dialog on it. */
  view?: Readonly<{ rootId?: string | undefined }> | undefined;
}>;
export type MessageRowProps = {
  row: ChannelMessage;
  /** The signed thread root for a broadcast shown in the channel timeline. */
  broadcastRoot?: string | undefined;
  broadcastExcerpt?: string | undefined;
  /** Floating actions stay below this header while it is mounted. The caller
   * owns the ref and sticky layout; omitted or detached refs use normal bounds. */
  actionHeaderRef?: RefObject<HTMLElement | null> | undefined;
  /** Read-only presentations can retain their own prose highlighting. */
  bodyContent?: ReactNode;
  /** Narrow previews use the available width without opposite-avatar clearance. */
  fullWidth?: boolean;
  recordedActivity?: ActivityRowPresentation | undefined;
  representedAgents?: readonly string[] | undefined;
  repliedAgents?: readonly string[] | undefined;
  followingAgents?: readonly string[] | undefined;
  anchoredAgents?: readonly string[] | undefined;
  anchorsWork?: boolean | undefined;
  stoppedRequest?: ChannelMessage | undefined;
  staticMentions?: boolean | undefined;
  getThreadRoot?: (() => ChannelMessage | undefined) | undefined;
  session?: RelaySession | undefined;
  /** Resolves names, channels and mentions where the row is shown without
   * `session`, which would also offer its controls. */
  references?: RelaySession | undefined;
  scope?: string | undefined;
  /** Community HTTPS origin when rendered without a session or partition scope
   * (e.g. the Huddle companion window). */
  communityOrigin?: string | undefined;
  unread?: UnreadCapability | undefined;
  extensions?: ConversationExtensions | undefined;
  profile: Profile | undefined;
  participantProfiles?: ReadonlyMap<string, Profile> | undefined;
  agentPubkeys?: ReadonlySet<string> | undefined;
  canOpenLink?: ((target: string) => boolean) | undefined;
  media(url: string, size?: MediaSize, channel?: string): string | undefined;
  /** Receives the thread the link was opened from: the row’s root, or the row. */
  onOpenLink(url: string, origin?: MessageLinkOrigin): boolean;
  day: boolean;
  retry: ((id: string) => void) | undefined;
  /** Pins this row in a virtualized list; returns the release. */
  keepMounted?: ((messageId: string) => () => void) | undefined;
  /** A details message in this row expanded or folded in place. */
  onExpandDetails?: (() => void) | undefined;
  /** A details message in this row drew itself expanded as the latest. */
  onAutoOpenDetails?: ((messageId: string) => void) | undefined;
  /** Where a list that unmounts rows keeps whether each details message is
   * expanded. */
  detailsState?: Map<string, DetailsState> | undefined;
  /** The conversation's latest public message, which opens whole when it is a
   * details message from one of the viewer's agents. Details policies get it
   * as `isLatest`. */
  latest?: boolean | undefined;
  /** Unset outside a conversation, where no details policy is asked. */
  conversationKind?: ConversationKind | undefined;
  onOpenThread?:
    | ((messageId: string, threadRootId: string, intent?: "reply") => void)
    | undefined;
  /** A one-line thread title's own tap, in place of opening its thread.
   * Reply, the reply count and accessories still use `onOpenThread`. */
  onOpenTitle?: (() => void) | undefined;
  /** A new object token expands a collapsed relayed message inline; its
   * identity tracks manual dismissal across remounts. */
  openRequest?: object | undefined;
  /** Controlled expanded state for a verified relayed row so host transitions
   * preserve manual open state across remounts. */
  relayOpen?: boolean | undefined;
  /** Notifies the host when a verified relayed row toggles open or closed. */
  onRelayOpenChange?: ((messageId: string, open: boolean) => void) | undefined;
  onReply?: ((messageId: string) => void) | undefined;
  /** False: existing threads open, but the row offers none to start or reply in. */
  startsThreads?: boolean;
  threadOpen?: boolean | undefined;
  quickControls?: ReactNode;
  /** Replaces the message management items: pin, edit, delete and follow. */
  overflowItems?: ReactNode;
  layout?: "timeline" | "thread" | "continuation";
  /** A nested reply: the small avatar in bubbles, the chosen size in a flat list. */
  compactAvatar?: boolean;
  /** The small avatar in every density, for rows beside other content such
   * as media comments. */
  smallAvatar?: boolean;
  viewer?: string | undefined;
  stackPrevious?: boolean;
  stackNext?: boolean;
  /** The row it stacks under also owns its surface (see `ownsSurface`), so
   * the two share one ungrouped gap instead of each adding its own. */
  previousOwnsSurface?: boolean;
  alignViewer?: boolean;

  mediaMode?: "inline" | "thread";
  mediaSeekTo?: number;
  mediaSeekRequest?: number;
  onMediaPlayback?: (playback: MediaPlayback) => void;
  onMediaTime?: (seconds: number) => void;
  onOpenMediaReview?: (
    messageId: string,
    attachment: ChannelMessage["attachments"][number],
    seconds: number,
    hasComments?: boolean,
    attachments?: ChannelMessage["attachments"],
  ) => void;
};

// A thread keeps its request across row remounts. Plugins pass numbers.
type InternalMessageRowProps = MessageRowProps & {
  mediaSeek?: MediaSeek | undefined;
  /** The summary of the row's reply branch, from the host that draws the
   * branch, only while the branch shows one. It follows the message, above
   * the work the message started, which then does not join the row's group. */
  branchSummary?: ReactNode;
};

type MessageContentProps = InternalMessageRowProps & {
  shownRow?: ChannelMessage;
  /** Leave out the reactions row and its controls. */
  withoutReactions?: boolean;
  /** The thread summary's avatars leave out the message's author. */
  summaryWithoutAuthor?: boolean;
  renderMessage?: (
    message: ReactNode,
    trigger: RefObject<HTMLButtonElement | null>,
    parts: Readonly<{
      /** The row's thread summary control, as accessories decorate it, or
       * null when it has none. */
      summary: ReactNode;
      /** Accessories for the work the message started, or null. */
      response: ReactNode;
      /** The reactions row, or null when `withoutReactions`. */
      reactions: ReactNode;
      /** Reply, reaction and action controls, or null without `withToolbar`.
       * Mount them inside the element given `rowRef`, which owns hover. */
      toolbar: ReactNode;
      rowRef: RefObject<HTMLDivElement | null>;
      /** The plugin action that claims this row's open tap, with `opensRow`.
       * Activate it instead of opening the thread; false when it no longer
       * can, so the row opens the thread after all. */
      open: Readonly<{ title: string; activate(): boolean }> | undefined;
    }>,
  ) => ReactElement;
  /** A rendered message gets the row's toolbar in its parts: Reply,
   * reactions and actions, as a full message has them. */
  withToolbar?: boolean;
  /** The row's tap opens its thread, so a plugin action placed `open` may
   * claim it. */
  opensRow?: boolean;
};

/** A reply is not completion evidence. Read the exact request's lifecycle. */
function useCompletedMessageWork(
  activity: RelaySession["agentActivity"] | undefined,
  row: ChannelMessage,
) {
  const subscribe = useChannelActivitySubscription(
    activity,
    row.channelId,
    "requests",
  );
  const read = () => {
    const snapshot = activity?.snapshot(row.channelId);
    if (!snapshot) return false;
    const published = (snapshot.local ?? []).filter(
      (work) =>
        work.agent === row.authorId &&
        work.channelId === row.channelId &&
        work.publishedMessageIds?.includes(row.id),
    );
    const ids = published.map((work) => work.messageId);
    if (!ids.length) return false;
    const work = requestWork(snapshot, row.channelId, ids);
    return (
      work.some((entry) => entry.agent === row.authorId) &&
      work.every((entry) => isSettledWork(entry) || entry.state === "error") &&
      !(snapshot.local ?? []).some(
        (entry) =>
          entry.channelId === row.channelId &&
          ids.includes(entry.messageId) &&
          !!entry.publishing,
      )
    );
  };
  return useSyncExternalStore(subscribe, read, read);
}

const FullMessageRow = memo(function MessageRow(props: MessageContentProps) {
  return props.session && props.scope && props.extensions?.accessories ? (
    <TypingPresentation
      active
      key={`${props.scope}:${props.row.channelId}:${props.row.id}`}
    >
      <MessageRowContent {...props} />
    </TypingPresentation>
  ) : (
    <MessageRowContent {...props} />
  );
});
type AvatarLook = {
  picture: string | undefined;
  name: string;
  shape: "circle" | "squircle";
};

/** Owns the presence subscription, so a status change re-renders the avatar
 * rather than the whole row. */
function PresenceAvatar({
  presence,
  pubkey,
  picture,
  name,
  size,
  shape,
}: AvatarLook & {
  presence: Presence | undefined;
  pubkey: string;
  size: NonNullable<ComponentProps<typeof Avatar>["size"]>;
}) {
  const status = usePresenceStatus(presence, pubkey);
  return (
    <Avatar
      src={picture}
      alt={
        status === "unknown"
          ? ""
          : shape === "squircle"
            ? "Agent"
            : `${name} avatar`
      }
      fallback={name}
      size={size}
      shape={shape}
      statusBadge={status === "unknown" ? undefined : status}
    />
  );
}

/** The profile avatar button, subscribed to presence like {@link PresenceAvatar}. */
function PresenceAvatarButton({
  presence,
  pubkey,
  picture,
  name,
  avatarSize,
  avatarShape,
  ...button
}: Omit<IconButtonProps, "icon" | "emoji" | "aria-describedby"> & {
  presence: Presence | undefined;
  pubkey: string;
  picture: string | undefined;
  name: string;
  avatarSize: NonNullable<ComponentProps<typeof Avatar>["size"]>;
  avatarShape: AvatarLook["shape"];
}) {
  const status = usePresenceStatus(presence, pubkey);
  const presenceId = useId();
  return (
    <IconButton
      {...button}
      aria-describedby={status !== "unknown" ? presenceId : undefined}
      icon={
        <>
          <Avatar
            src={picture}
            alt=""
            fallback={name}
            size={avatarSize}
            shape={avatarShape}
            statusBadge={status === "unknown" ? undefined : status}
          />
          {status !== "unknown" && (
            <span className="sr-only select-none" id={presenceId}>
              Presence: {status}
            </span>
          )}
        </>
      }
    />
  );
}

function MessageRowContent({
  row,
  broadcastRoot,
  broadcastExcerpt,
  actionHeaderRef,
  bodyContent,
  fullWidth = false,
  shownRow,
  withoutReactions = false,
  summaryWithoutAuthor = false,
  withToolbar = false,
  opensRow = false,
  renderMessage,
  getThreadRoot,
  session,
  references = session,
  scope,
  communityOrigin: explicitCommunityOrigin,
  unread,
  extensions,
  profile,
  media,
  onOpenLink,
  canOpenLink,
  day,
  retry,
  keepMounted,
  onExpandDetails,
  onAutoOpenDetails,
  detailsState,
  latest = false,
  conversationKind,
  onOpenThread,
  onReply,
  startsThreads = true,
  threadOpen,
  quickControls,
  overflowItems,
  participantProfiles,
  layout = "timeline",
  compactAvatar = false,
  smallAvatar = false,
  viewer = session?.viewer,
  stackPrevious = layout === "continuation",
  stackNext: stacksNext = false,
  previousOwnsSurface = false,
  representedAgents,
  repliedAgents,
  followingAgents,
  anchoredAgents,
  anchorsWork,
  stoppedRequest,
  branchSummary,
  alignViewer = true,

  mediaMode = "inline",
  mediaSeek,
  onMediaPlayback,
  onMediaTime,
  onOpenMediaReview,
  agentPubkeys,
}: MessageContentProps) {
  const [avatarFocused, setAvatarFocused] = useState(false);
  const sentFromThread = broadcastRoot
    ? { rootId: broadcastRoot, excerpt: broadcastExcerpt }
    : row.sentFromThread;
  // Work its author still runs, drawn under this row, is the next row of this
  // row's group for as long as it shows, as a second message would be.
  const [continued, setContinued] = useState(0);
  const stackNext = stacksNext || continued > 0;
  const ownAvatar = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  // The control last focused in this row's own avatar or in its profile
  // preview. The preview is drawn outside the avatar, but is inside it in
  // React's tree, so its focus events arrive at the avatar.
  const ownAvatarFocus = useRef<EventTarget | null>(null);
  // A window in the background reports no focus or blur, so a focus that moved
  // on while it was there released nothing. Back in front, the avatar keeps
  // its place only while the focus is still on it or in its preview.
  useEffect(() => {
    if (!avatarFocused) return;
    const recheck = () => {
      const active = document.activeElement;
      if (
        !ownAvatar.current?.contains(active) &&
        active !== ownAvatarFocus.current
      )
        setAvatarFocused(false);
    };
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [avatarFocused]);
  // Work that was a row of its own, under this row's branch summary, joins
  // with the focus that was on its own portrait or name. Both go as it joins,
  // and the group's avatar, this row's own, names it from then on, so the
  // focus moves there.
  const [namedFocus, setNamedFocus] = useState<Element>();
  const joinGroup = useCallback((named?: Element) => {
    setContinued((count) => count + 1);
    if (named) setNamedFocus(named);
    return () => setContinued((count) => count - 1);
  }, []);
  useLayoutEffect(() => {
    if (!namedFocus) return;
    setNamedFocus(undefined);
    // An intervening move of the focus wins.
    const active = document.activeElement;
    if (active && active !== document.body && active !== namedFocus) return;
    const own = ownAvatar.current?.querySelector("button");
    // A row that continues its sender's previous one draws no avatar. The
    // focus goes to the row's menu, as it does from the other controls the
    // row loses.
    (own ?? menuTrigger.current)?.focus({ preventScroll: true });
    // A window in the background reports no focus, so the hold does not
    // wait for the event.
    if (own && document.activeElement === own) {
      ownAvatarFocus.current = own;
      setAvatarFocused(true);
    }
  }, [namedFocus]);
  // A summary ends the row: work under it is a row of its own, as it is
  // under a request, and the message keeps its avatar.
  const messageGroup = useMemo(
    () => (anchorsWork && !branchSummary ? { join: joinGroup } : undefined),
    [anchorsWork, branchSummary, joinGroup],
  );
  // Compact is a flat list: everyone's rows start at the left, with no own surface.
  const flat = useMessageDensity() === "compact";
  const pictureSize = useMessageAvatarSize();
  const resolveName = useChannelIdentityNames(references, row.channelId);
  const directory = useReferenceDirectory(references, participantProfiles);
  const attachmentRenderers = useAttachmentRenderers(extensions?.attachments);
  const reactions = row.reactions;
  const interactiveReactionContext =
    session && scope && extensions ? { session, scope, extensions } : undefined;
  const fallbackReactions = interactiveReactionContext
    ? undefined
    : reactions.flatMap((reaction) => {
        const count = new Set(reaction.events.map((event) => event.authorId))
          .size;
        return count > 0 ? [{ reaction, count }] : [];
      });
  const threadUnread = useThreadUnread(
    row.replyCount > 0 && onOpenThread ? unread : undefined,
    row.channelId,
    row.threadRootId ?? row.id,
  );
  // A Send to channel copy starts no thread of its own: until someone replies
  // to it, it opens the thread it was sent from, as a broadcast reply does.
  // A copy keeps its own thread while it holds a draft saved there, or once
  // a read confirmed the original's root missing.
  const copyOf =
    !row.threadRootId && row.replyCount === 0
      ? row.sentFromThread?.rootId
      : undefined;
  const ownDraft = useSavedThreadDraft(
    copyOf && onOpenThread ? session : undefined,
    row.channelId,
    row.id,
  );
  const sourceMissing = useMissingThreadRoot(
    session?.scope,
    row.channelId,
    copyOf,
  );
  const sentFromRootId = ownDraft || sourceMissing ? undefined : copyOf;
  const threadRootId = row.threadRootId ?? sentFromRootId;
  const openThreadRootId = threadRootId ?? row.id;
  const openThreadMessageId = sentFromRootId ?? row.id;
  const { agents: threadAgents, waiting: threadWaiting } = useThreadAgents(
    onOpenThread && (row.replyCount > 0 || (startsThreads && !threadRootId))
      ? session
      : undefined,
    row.channelId,
    row.threadRootId ?? row.id,
    row.id,
    row.threadRootId,
  );
  const rootId = row.threadRootId ?? row.id;
  const threadDraft = useThreadDraft(
    onOpenThread && (row.replyCount > 0 || (startsThreads && !threadRootId))
      ? session
      : undefined,
    row.channelId,
    rootId,
  );
  const composerView = useComposerScope();
  const inView = !!composerView;
  const viewRoot = composerView?.rootId;
  const openLink = useCallback(
    (url: string) =>
      onOpenLink(url, {
        rootId,
        ...(inView && { view: { rootId: viewRoot } }),
      }),
    [onOpenLink, rootId, inView, viewRoot],
  );
  const springLoadedThread = useSpringLoaded(
    () => onOpenThread?.(openThreadMessageId, openThreadRootId),
    threadOpen,
  );
  const channels = session?.channels;
  const listed = useListedChannel(
    channels,
    row.channelId,
    (channel) => !!channel,
  );
  const cached = useListedChannel(
    channels,
    row.channelId,
    (channel) => !!channel?.cached,
  );
  const archived = useListedChannel(
    channels,
    row.channelId,
    (channel) => !!channel?.archived,
  );
  const readOnly = useListedChannel(
    channels,
    row.channelId,
    (channel) => !!channel?.readOnly,
  );
  const dmMembers = useListedChannel(
    references?.channels,
    row.channelId,
    (channel) => (channel?.channelType === "dm" && channel.members) || none,
  );
  const showTime = useMessageTimeVisible(references?.channels, row.channelId);
  const unreadLabel =
    threadUnread?.manual === "local-only"
      ? "Thread marked unread on this device only"
      : threadUnread?.manual === "remote"
        ? "Thread marked unread"
        : (threadUnread?.observedCount ?? 0) > 0
          ? `Observed unread replies${threadUnread?.freshness === "stale" ? "; may be out of date" : ""}. Not an exact total.`
          : undefined;
  const workingLabel = threadAgents.length
    ? `${threadAgents
        .map(({ pubkey, name }) => resolveName(pubkey, name))
        .join(", ")} ${threadWaiting ? "waiting" : "working"}`
    : undefined;
  const firstThreadAgent = threadAgents[0];
  const threadWorkingLabel =
    threadAgents.length === 1 && firstThreadAgent
      ? `${resolveName(firstThreadAgent.pubkey, firstThreadAgent.name)} is ${threadWaiting ? "waiting" : "working"}`
      : `${threadAgents.length} agents are ${threadWaiting ? "waiting" : "working"}`;
  const name = resolveName(
    row.authorId,
    profile?.name ?? row.authorId.slice(0, 10),
  );
  const workflowOwnerName = row.workflowOwnerId
    ? resolveName(
        row.workflowOwnerId,
        directory.profiles.get(row.workflowOwnerId)?.name ??
          `${row.workflowOwnerId.slice(0, 10)}…`,
      )
    : undefined;
  const picture = avatarMedia(profile?.picture, media);
  const target = profileTarget(row.authorId, {
    agent: !!(row.agentEnvelope || agentPubkeys?.has(row.authorId)),
  });
  const clickable = target && canOpenLink?.(target);
  const activityView = profileActivityViewTarget(row.authorId);
  const canViewActivity =
    !!(
      row.agentEnvelope ||
      agentPubkeys?.has(row.authorId) ||
      profile?.isAgent
    ) &&
    activityView &&
    canOpenLink?.(activityView);
  const transcriptView = profileActivityViewTarget(row.authorId);
  const canViewTranscript =
    canViewActivity &&
    transcriptView &&
    row.audience !== "agents" &&
    !row.membership &&
    !row.huddle &&
    canOpenLink?.(transcriptView);
  const taskCompleted = useCompletedMessageWork(
    canViewTranscript ? session?.agentActivity : undefined,
    row,
  );
  // An agent's message opens at the turn that posted it; the viewer's own
  // message, at the turns it began for each agent it names, or for the other
  // member of a one-to-one DM, which wakes without a mention.
  const own = !canViewActivity && !!viewer && row.authorId === viewer;
  const activityAgents = canViewActivity
    ? [row.authorId]
    : own && row.audience !== "agents"
      ? [
          ...new Set([
            ...row.mentions,
            ...(dmMembers.length === 2
              ? dmMembers.filter((pubkey) => pubkey !== viewer)
              : []),
          ]),
        ].filter(
          (pubkey) =>
            agentPubkeys?.has(pubkey) ||
            !!directory.profiles.get(pubkey)?.isAgent ||
            directory.agents.some((item) => item.pubkey === pubkey),
        )
      : [];
  const activityFocus = [row.id, ...(row.request ? [row.request] : [])];
  const openActivity = (view: string) =>
    canOpenLink?.(view) && openProfileTranscript(view, openLink, activityFocus);
  const activityViews = activityAgents.flatMap((pubkey) => {
    const view = profileActivityViewTarget(pubkey);
    return view && canOpenLink?.(view) ? [{ pubkey, view }] : [];
  });
  // On the viewer's own message, say whose activity: the agent's name as the
  // rest of the app shows it, or "Agent" when it has none.
  const agentName = (pubkey: string) => {
    const profile = directory.profiles.get(pubkey);
    return resolveName(
      pubkey,
      directory.agents.find((item) => item.pubkey === pubkey)?.name.trim() ||
        (profile?.nameIsFallback ? "" : profile?.name.trim()) ||
        "Agent",
    );
  };
  const activityIcon = (
    <MenuIcon>
      <ListBulletsIcon />
    </MenuIcon>
  );
  const [onlyActivity] = activityViews;
  const activityItem =
    activityViews.length > 1 ? (
      // Several agents share one item, so the menu keeps its length.
      <MenuSubmenu>
        <MenuSubmenuTrigger>
          {activityIcon}
          View activity
        </MenuSubmenuTrigger>
        <MenuSubmenuPopup>
          {activityViews.map(({ pubkey, view }) => (
            <MenuItem key={pubkey} onClick={() => openActivity(view)}>
              {agentName(pubkey)}
            </MenuItem>
          ))}
        </MenuSubmenuPopup>
      </MenuSubmenu>
    ) : (
      onlyActivity && (
        <MenuItem onClick={() => openActivity(onlyActivity.view)}>
          {activityIcon}
          {own
            ? `View ${agentName(onlyActivity.pubkey)}’s activity`
            : "View activity"}
        </MenuItem>
      )
    );
  const avatarShape =
    row.agentEnvelope || agentPubkeys?.has(row.authorId) || profile?.isAgent
      ? "squircle"
      : "circle";
  const agentAuthor = !row.workflowOwnerId && avatarShape === "squircle";
  const presenceSource = agentAuthor ? session?.presence : undefined;
  const latestDetails = latest && row.audience === "details";
  const owner = useProfileOwner(
    session,
    // The latest details message asks even when stacked: the viewer's own
    // agent's opens whole.
    agentAuthor && (!stackPrevious || latestDetails) ? row.authorId : undefined,
  );
  // The viewer's own agents do not need an owner attribution.
  const ownerLabel =
    owner &&
    !stackPrevious &&
    owner.id !== viewer &&
    owner.profile &&
    !owner.profile.nameIsFallback
      ? `${resolveName(owner.id, owner.profile.name)}’s agent`
      : undefined;
  const shown = shownRow ?? row;
  const timeReply =
    shown.diff || bodyContent != null
      ? undefined
      : parseMediaTimeReply(row.forward?.note ?? shown.content);
  const displayRow =
    timeReply && !row.forward
      ? { ...shown, content: timeReply.content }
      : shown;
  const attachmentOnly = isAttachmentOnly(row);
  // Own-message surface colours apply to a bubble, never to a shown thread root.
  const ownBubble =
    !flat &&
    !shownRow &&
    !row.workflowOwnerId &&
    !!viewer &&
    row.authorId === viewer;
  // The viewer's own message sits at the end edge, with everything under it.
  const viewerAligned =
    !flat && alignViewer && !row.workflowOwnerId && row.authorId === viewer;
  const emojiOnly = usesLargeEmojiPresentation(displayRow.content, row.emoji);
  const canReact = !!(
    extensions &&
    session &&
    scope &&
    session.outbox?.supports(7) &&
    session.outbox.supports(5) &&
    (!session.channels.get || listed) &&
    !archived &&
    !readOnly
  );
  const rowRef = useRef<HTMLDivElement>(null);
  const reply =
    (onReply ? () => onReply(row.id) : undefined) ??
    (onOpenThread && startsThreads
      ? () => onOpenThread(openThreadRootId, openThreadRootId, "reply")
      : undefined);
  const replyDisabled =
    !!(row.delivery && !["accepted", "seen"].includes(row.delivery)) ||
    archived ||
    (!!session?.channels.get && (!listed || readOnly));
  // The thread command opens replies as the summary does, else starts or
  // answers the thread as Reply does, without waiting for the action bar.
  const openRowThread =
    row.replyCount > 0 && onOpenThread
      ? () => onOpenThread(openThreadMessageId, openThreadRootId)
      : replyDisabled
        ? undefined
        : reply;
  const latestThread = useRef(openRowThread);
  latestThread.current = openRowThread;
  // No deps: re-registers whenever the rendered row element may change.
  useLayoutEffect(() => {
    const target = rowRef.current;
    if (!target) return;
    return registerRowThread(target, { open: () => latestThread.current });
  });
  // The summary leaves when its thread's last work ends with no reply; a
  // focused one, or a focused accessory on its line, hands focus to the row's
  // menu, as its activity bubble did.
  const handBackSummaryFocus = useCallback((node: HTMLElement) => {
    const document = node.ownerDocument;
    if (!node.contains(document.activeElement)) return;
    queueMicrotask(() => {
      if (!document.activeElement || document.activeElement === document.body)
        menuTrigger.current?.focus({ preventScroll: true });
    });
  }, []);
  const summaryLineRef = useCallback(
    (node: HTMLDivElement | null) =>
      node ? () => handBackSummaryFocus(node) : undefined,
    [handBackSummaryFocus],
  );
  const active = useConversationPresentation();
  const forward = useForwardMessage();
  const replyHeld = useReplyHold().held;
  const openReport = useReportMessage();
  // The instance, not its key: a reinstalled plugin must not reopen a dialog.
  const [openAction, setOpenAction] = useState<{
    action: RowAction;
    session: RelaySession;
    messageId: string;
  }>();
  const openedAction = openAction?.action;
  const [stillOpen] = useRowActions(
    openedAction && extensions?.actions,
    row,
    session,
    (action) => action === openedAction,
  );
  const opened =
    openAction &&
    openAction.session === session &&
    openAction.messageId === row.id &&
    stillOpen === openAction.action
      ? openAction.action
      : undefined;
  useEffect(() => {
    if (openAction && !opened) setOpenAction(undefined);
  }, [openAction, opened]);
  const [rowOpener] = useRowActions(
    opensRow && active ? extensions?.actions : undefined,
    row,
    session,
    (action) => action.placement === "open",
  );
  // Media events from attachment players, plugin ones included, reach the
  // attachment list through React, but only players inside its DOM count: a
  // plugin player portalled elsewhere never pins the row. load() and src swaps
  // pause with only an emptied event.
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const attachmentLists = useRef(new Set<HTMLDivElement>());
  const trackMedia = (_event: SyntheticEvent<HTMLDivElement>) =>
    setMediaPlaying([...attachmentLists.current].some(playingIn));
  // React drops the pause a player fires once removed. While one plays,
  // recheck when the list's tree changes: a player edited out, claimed by a
  // message renderer or swapped by its plugin's boundary. Whatever unmounts
  // the list itself (a claim of its last group, an agents row folding) clears
  // the flag. A stable ref, so re-renders never detach it.
  const observeAttachments = useCallback((list: HTMLDivElement) => {
    attachmentLists.current.add(list);
    const observer = new MutationObserver(() =>
      setMediaPlaying([...attachmentLists.current].some(playingIn)),
    );
    observer.observe(list, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      attachmentLists.current.delete(list);
      setMediaPlaying([...attachmentLists.current].some(playingIn));
    };
  }, []);
  // A reader that borrowed this row's player gives it back here when it
  // closes. Meanwhile the player plays in the reader, outside the row's DOM.
  const [lent, setLent] = useState(0);
  const trackLent = useCallback((held: boolean) => {
    setLent((count) => count + (held ? 1 : -1));
    // Given back, the player is in the row's DOM again; reading it now leaves
    // no moment unpinned between the two.
    setMediaPlaying([...attachmentLists.current].some(playingIn));
  }, []);
  const keepAlive = !!opened || mediaPlaying || lent > 0;
  // An action's dialog, playing media and the playback a reader will hand
  // back live in this row; eviction loses them.
  useEffect(() => {
    const release = keepAlive ? keepMounted?.(row.id) : undefined;
    // Dialog focus restoration runs in a microtask after unmount; releasing a
    // task later lets restored focus keep the row mounted instead.
    return release && (() => void setTimeout(release));
  }, [keepAlive, keepMounted, row.id]);
  const keepRowMounted = useMemo(
    () => keepMounted && (() => keepMounted(row.id)),
    [keepMounted, row.id],
  );
  // Reporting yourself is not a real action, so a message the viewer signed
  // has no Report. Relay-signed output attributed to the viewer keeps it: the
  // fold makes the owner of a workflow message its authorId and leaves the
  // relay's key in signerId. Messages from the viewer's agents keep it too;
  // whether they should is a separate product decision.
  const report =
    (row.signerId ?? row.authorId) !== viewer &&
    !row.membership &&
    !row.huddle &&
    (!row.delivery || ["accepted", "seen"].includes(row.delivery))
      ? session?.messages.report
      : undefined;
  const reportItem = openReport && report && (
    <MenuItem
      onClick={() =>
        openReport({
          report: (type, note) => report(row.id, type, note),
          finalFocus: menuTrigger,
        })
      }
    >
      <MenuIcon>
        <FlagIcon />
      </MenuIcon>
      Report
    </MenuItem>
  );
  /** False when the action is gone or no longer matches this row. */
  const activateAction = (action: RowAction) => {
    if (
      !session ||
      !active ||
      !extensions?.actions?.snapshot().includes(action)
    )
      return false;
    try {
      if (!action.matches(row, session)) return false;
    } catch {
      return false; // A failed matcher makes this action unavailable.
    }
    setOpenAction({ action, session, messageId: row.id });
    return true;
  };
  // Each part that shows actions reads them itself, so a plugin that
  // re-registers an action renders only the parts that show it.
  const actionItems = (group: MessageActionGroup, contextMenu: boolean) => (
    <RowActions
      registry={extensions?.actions}
      row={row}
      session={session}
      select={(action) => {
        const placement = shownPlacement(action, rowOpener);
        return (
          actionGroup(action) === group &&
          placement !== null &&
          (placement !== "toolbar" || contextMenu)
        );
      }}
      render={(action) =>
        shownPlacement(action, rowOpener) === "menu" &&
        session &&
        extensions?.actions ? (
          <ContributionBoundary key={contributionKey(action)} fallback={null}>
            {/* A list's shared menu renders this outside the row's provider. */}
            <TargetOpenerProvider canOpen={canOpenLink} open={openLink}>
              <WithTargetOpener
                component={action.component}
                props={{
                  message: row,
                  session,
                  close: () => setOpenAction(undefined),
                }}
                registry={extensions.actions}
                entry={action}
              />
            </TargetOpenerProvider>
          </ContributionBoundary>
        ) : action.pressed ? (
          <ToggleMenuItem
            key={action.key}
            action={action}
            row={row}
            session={session}
            activate={activateAction}
          />
        ) : (
          <MenuItem key={action.key} onClick={() => activateAction(action)}>
            {action.icon && (
              <MenuIcon>
                <ContributionBoundary
                  key={contributionKey(action)}
                  fallback={null}
                >
                  <action.icon />
                </ContributionBoundary>
              </MenuIcon>
            )}
            {action.title}
          </MenuItem>
        )
      }
    />
  );
  // A message renderer may draw some attachments itself. Its claims count only
  // while its card is mounted, and they return to the host list while its
  // fallback shows. A remounted card starts healthy and claims again.
  const bodyShown = !attachmentOnly;
  const messageRenderer = useMessageRenderer(extensions?.messages, row);
  const [failedRenderer, setFailedRenderer] = useState<MessageRenderer>();
  const claims =
    bodyShown && messageRenderer !== failedRenderer
      ? messageRenderer?.ownsAttachment
      : undefined;
  // The host's Markdown marks an edit after the caption's last line. Plugin
  // cards are marked inside their bubble; diffs and captionless rows after the
  // payload.
  const markdownBody =
    bodyShown &&
    !row.diff &&
    !!displayRow.content.trim() &&
    (!messageRenderer || messageRenderer === failedRenderer);
  const editedInBody = markdownBody && !row.forward;
  // A renderer that draws the whole message owns its surface, like a diff;
  // its fallback text goes back in the bubble.
  const unboxed = ownsSurface(
    row,
    messageRenderer !== failedRenderer ? messageRenderer : undefined,
  );
  const linkPreviewRegistry = extensions?.linkPreviews;
  const communityOrigin =
    explicitCommunityOrigin ??
    splitPartition(scope ?? session?.scope ?? "")?.communityOrigin;
  const timedNote = timeReply?.content;
  const forwardProjection = useMemo(
    () =>
      row.forward &&
      projectForward(
        timedNote === undefined
          ? row.forward
          : { ...row.forward, note: timedNote },
        new Set(row.attachments.map(({ url }) => url)),
      ),
    [row.forward, row.attachments, timedNote],
  );
  const previewed = useMemo(() => {
    if (!linkPreviewRegistry || !markdownBody || row.agentEnvelope) return [];
    const attachmentUrls = row.attachments.map(({ url }) => url);
    if (!forwardProjection)
      return previewCards(displayRow.content, attachmentUrls, communityOrigin);
    const { note, snapshot, snapshotUrls } = forwardProjection;
    // Like any message, a note previews no link to one of the row's attachments.
    const links = previewCards(note.content, attachmentUrls, communityOrigin);
    // Copied links have no editable offset in the note.
    const copied = previewCards(
      snapshot.content,
      [...snapshotUrls, ...links.map((link) => link.url)],
      communityOrigin,
    );
    return [...links, ...copied.map(({ url }) => ({ url }))];
  }, [
    linkPreviewRegistry,
    markdownBody,
    row.agentEnvelope,
    displayRow.content,
    row.attachments,
    communityOrigin,
    forwardProjection,
  ]);
  const claimed = (attachment: ChannelMessage["attachments"][number]) => {
    try {
      return !!claims?.call(messageRenderer, row, attachment);
    } catch {
      return false;
    }
  };
  const {
    groups: attachmentGroups,
    copiedUrls,
    drawn,
  } = useAttachmentGroups(row, extensions, {
    claimed,
    gallery: !!onOpenMediaReview,
  });
  const seekGroup = mediaSeek
    ? attachmentGroups.find((group) =>
        group.some((item) => item.kind === "video"),
      )
    : undefined;
  const attachmentList = {
    row,
    drawn,
    session,
    extensions,
    // A message's images are saved with its channel, so losing the channel
    // forgets them.
    media: (url: string, size?: MediaSize) => media(url, size, row.channelId),
    onOpenLink: openLink,
    canOpenLink,
    cached,
    keepMounted: keepRowMounted,
    onOpenMediaReview,
  };
  const copiedGroups = (copied: boolean) =>
    attachmentGroups.filter(
      (group) => copiedUrls.has(group[0]?.url ?? "") === copied,
    );
  const railCards = (copied = false) =>
    attachmentCards({
      ...attachmentList,
      renderers: attachmentRenderers,
      attachments: copiedGroups(copied).filter(inRail).flat(),
      onLent: trackLent,
    });
  const railProps = {
    messageId: row.id,
    onOpenLink: openLink,
    list: observeAttachments,
    onMedia: trackMedia,
    brief: row.audience === "details" ? row.id : undefined,
  };
  const copiedCards = railCards(true);
  const cards = railCards();
  const attachmentContent = (copied = false) =>
    copiedGroups(copied).some((group) => !inRail(group)) && (
      <MessageAttachments
        {...attachmentList}
        groups={copiedGroups(copied).filter((group) => !inRail(group))}
        forwarded={copied}
        // A forward keeps its list.
        masonry={!copied}
        mode={mediaMode}
        scope={scope}
        mediaSeek={mediaSeek}
        seekGroup={seekGroup}
        onPlayback={onMediaPlayback}
        onLent={trackLent}
        list={observeAttachments}
        onMedia={trackMedia}
      />
    );
  const { edited: _forwardEdited, ...forwardDisplayRow } = displayRow;
  const body =
    bodyContent ??
    (row.forward ? (
      <>
        {forwardProjection?.note.content && (
          <MessageMarkdown
            directory={directory}
            session={references}
            scope={scope}
            communityOrigin={communityOrigin}
            row={{
              ...displayRow,
              content: forwardProjection.note.content,
              attachmentSeams: forwardProjection.note.seams,
            }}
            media={media}
            onOpenLink={openLink}
          />
        )}
        <ForwardedMessage
          snapshot={row.forward.snapshot}
          session={session}
          onOpenLink={openLink}
          attachments={
            <>
              {attachmentContent(true)}
              {copiedCards.length > 0 && (
                <LinkPreviews
                  {...railProps}
                  links={[]}
                  registry={undefined}
                  attachments={copiedCards}
                />
              )}
            </>
          }
        >
          <MessageMarkdown
            directory={directory}
            session={references}
            scope={scope}
            communityOrigin={communityOrigin}
            row={{
              ...forwardDisplayRow,
              content:
                forwardProjection?.snapshot.content ??
                row.forward.snapshot.content,
              mentions: [],
              mentionReferences:
                row.forward.snapshot.mentionLabels?.map(({ id }) => id) ?? [],
              mentionLabels: row.forward.snapshot.mentionLabels ?? [],
              emoji: row.forward.snapshot.emoji ?? [],
              attachmentSeams: forwardProjection?.snapshot.seams ?? [],
            }}
            media={media}
            onOpenLink={openLink}
            canOpenLink={canOpenLink}
          />
        </ForwardedMessage>
      </>
    ) : row.diff ? (
      <div>
        <p className="text-label-sm">{row.diff.filePath || "Diff"}</p>
        {row.diff.description && (
          <p className="text-body-sm">{row.diff.description}</p>
        )}
        {/* biome-ignore lint/a11y/useSemanticElements: The raw scroll region preserves preformatted text and needs keyboard access. */}
        <pre
          className={styles.rawDiff}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: The raw scroll owner must support keyboard scrolling.
          tabIndex={0}
          role="region"
          aria-label="Raw diff"
        >
          {row.content || "No diff content"}
        </pre>
        {row.diff.truncated && (
          <p className="text-body-sm">
            Diff truncated. View the full diff at the source repository.
          </p>
        )}
      </div>
    ) : row.audience === "details" ? (
      // Details read as their brief, and expand in place.
      <DetailsMessage
        messageId={row.id}
        onExpand={onExpandDetails}
        onAutoOpen={onAutoOpenDetails}
        kept={detailsState}
        latestOwn={latestDetails && !!viewer && owner?.id === viewer}
        message={row}
        policies={extensions?.detailsPolicies}
        conversationKind={conversationKind}
        latest={latest}
        preview={
          <MessageMarkdown
            directory={directory}
            session={references}
            scope={scope}
            communityOrigin={communityOrigin}
            row={displayRow}
            extensions={extensions}
            media={media}
            onOpenLink={openLink}
            canOpenLink={canOpenLink}
            participantProfiles={participantProfiles}
            edited={editedInBody && displayRow.edited}
          />
        }
      />
    ) : (
      <LinkDismissalScope row={shown} session={session}>
        <MessageMarkdown
          directory={directory}
          session={references}
          scope={scope}
          communityOrigin={communityOrigin}
          row={displayRow}
          extensions={extensions}
          media={media}
          onOpenLink={openLink}
          canOpenLink={canOpenLink}
          participantProfiles={participantProfiles}
          largeEmoji={emojiOnly}
          edited={editedInBody && displayRow.edited}
        />
      </LinkDismissalScope>
    ));
  // Nested thread replies keep a smaller avatar; every other row follows the
  // profile picture size from Appearance.
  const nestedAvatar = smallAvatar || (compactAvatar && !flat);
  const avatarSize = nestedAvatar ? "small" : MESSAGE_AVATAR[pictureSize];
  const authorName = (
    <>
      {/* Inside the name, so the byline keeps the text baseline. */}
      {agentAuthor && !stackPrevious && (
        <RobotIcon aria-hidden="true" className={styles.authorAgentIcon} />
      )}
      {name}
    </>
  );
  const avatar = row.workflowOwnerId ? (
    <span className={styles.nestedAvatar}>
      <Avatar
        alt="Workflow"
        fallback="Workflow"
        fallbackContent={<LightningIcon size={16} />}
        shape="squircle"
        size={avatarSize}
      />
    </span>
  ) : clickable ? (
    <ProfilePeek
      key={`${scope}:${viewer}:${row.authorId}`}
      viewer={viewer}
      name={name}
      picture={picture}
      pubkey={row.authorId}
      agent={avatarShape === "squircle"}
      session={session}
      channelId={row.channelId}
      target={target}
      onOpen={openLink}
      // Retain a focused avatar until focus leaves, even if regrouping flips
      // stackPrevious on this row while the reader is interacting with it.
      onFocusChange={(focused) => {
        if (!focused) setAvatarFocused(false);
      }}
      trigger={
        <PresenceAvatarButton
          presence={presenceSource}
          pubkey={row.authorId}
          size={
            avatarSize === "xlarge"
              ? "lg"
              : avatarSize === "large"
                ? "md"
                : "sm"
          }
          shape="round"
          aria-label={`View ${name} profile`}
          picture={picture}
          name={name}
          avatarSize={avatarSize}
          avatarShape={avatarShape}
        />
      }
    />
  ) : (
    <span className={styles.nestedAvatar}>
      <PresenceAvatar
        presence={presenceSource}
        pubkey={row.authorId}
        picture={picture}
        name={name}
        size={avatarSize}
        shape={avatarShape}
      />
    </span>
  );
  const managementItems = (group: "more" | "edit") =>
    session && overflowItems === undefined ? (
      <MessageManagementItems row={row} session={session} group={group} />
    ) : undefined;
  const messageActions = (target?: ReactElement, withToolbar?: boolean) => (
    <MessageActionBar
      withToolbar={withToolbar}
      rowRef={rowRef}
      actionHeaderRef={actionHeaderRef}
      menuTriggerRef={menuTrigger}
      messageId={row.id}
      onForward={forward ? () => forward(row) : undefined}
      onReply={reply}
      replyDisabled={replyDisabled}
      onSendToChannel={
        session &&
        !replyHeld &&
        listed &&
        !archived &&
        !readOnly &&
        row.threadRootId &&
        row.authorId === session.viewer &&
        !row.agentEnvelope &&
        !row.diff &&
        (!row.delivery || ["accepted", "seen"].includes(row.delivery)) &&
        session.outbox?.supports(9)
          ? () => {
              session.messages.sendToChannel(row, getThreadRoot?.());
            }
          : undefined
      }
      link={messageCopyLink(row, scope)}
      copyText={() =>
        messageCopyText(row, directory.profiles, directory.agents)
      }
      toolbarItems={
        <RowActions
          registry={extensions?.actions}
          row={row}
          session={session}
          select={(action) => shownPlacement(action, rowOpener) === "toolbar"}
          render={(action) => (
            <ToolbarAction
              key={contributionKey(action)}
              action={action}
              row={row}
              session={session}
              activate={activateAction}
            />
          )}
        />
      }
      quickControls={
        <>
          {stackPrevious && showTime && !flat && (
            <span
              className={styles.keyboardMessageTime}
              data-message-keyboard-time
              aria-hidden="true"
            >
              {formatItemTimestamp(row.createdAt, {
                withTime: true,
              })}
            </span>
          )}
          {quickControls ??
            (canReact && session && scope && extensions ? (
              <MessageReactionControls
                row={row}
                session={session}
                scope={scope}
                tools={extensions.tools}
                inline={extensions.inline}
                disabled={
                  !!row.delivery && !["accepted", "seen"].includes(row.delivery)
                }
              />
            ) : undefined)}
        </>
      }
      menuItems={{
        primary: (
          <>
            {session && <MessageReadStateItem row={row} session={session} />}
            {actionItems("primary", !!target)}
          </>
        ),
        share: actionItems("share", !!target),
        edit: managementItems("edit"),
        more: (
          <>
            {managementItems("more")}
            {overflowItems}
            <DownloadImagesMenuItem
              messageId={row.id}
              attachments={attachmentGroups.flat()}
              drawn={drawn}
              media={attachmentList.media}
            />
            {activityItem}
            {actionItems("more", !!target)}
          </>
        ),
        report: reportItem,
      }}
    >
      {target}
    </MessageActionBar>
  );
  const overlays = (
    <>
      {opened && session && extensions?.actions && (
        <ContributionBoundary key={contributionKey(opened)} fallback={null}>
          <WithTargetOpener
            component={opened.component}
            props={{
              message: row,
              session,
              // A late close from an action the user has since replaced
              // leaves the newer one open.
              close: () =>
                setOpenAction((current) =>
                  current?.action === opened ? undefined : current,
                ),
            }}
            registry={extensions.actions}
            entry={opened}
          />
        </ContributionBoundary>
      )}
    </>
  );
  // Accessories may only point at a thread the row could open or start.
  const summaryThread =
    startsThreads || row.replyCount > 0 ? onOpenThread : undefined;
  const summaryParticipants = summaryWithoutAuthor
    ? row.participants.filter((id) => id !== row.authorId)
    : row.participants;
  const renderMessageSummary = (activity?: MessageSummaryActivity) => {
    const remainingThreadAgents = threadAgents.filter(
      (agent) => !activity?.participants.includes(agent.pubkey),
    );
    const remainingWorkingLabel = remainingThreadAgents.length
      ? `${remainingThreadAgents.map(({ pubkey, name }) => resolveName(pubkey, name)).join(", ")} ${threadWaiting ? "waiting" : "working"}`
      : undefined;
    return (
      ((row.replyCount > 0 ||
        (startsThreads &&
          !row.threadRootId &&
          (threadAgents.length > 0 || threadDraft)) ||
        activity) &&
        onOpenThread && (
          <Button
            ref={(node: HTMLButtonElement | null) => {
              const forwarded = activity?.ref;
              if (typeof forwarded === "function") forwarded(node);
              else if (forwarded) forwarded.current = node;
              return () => {
                if (typeof forwarded === "function") forwarded(null);
                else if (forwarded) forwarded.current = null;
                if (node) handBackSummaryFocus(node);
              };
            }}
            variant="ghost"
            size="sm"
            data-thread-summary=""
            data-activity-summary={activity ? "" : undefined}
            data-reply-connector={
              (!activity && row.replyCount > 0) || undefined
            }
            data-first-participant-shape={
              agentPubkeys?.has(summaryParticipants[0] ?? "")
                ? "squircle"
                : "circle"
            }
            type="button"
            aria-label={
              row.replyCount > 0
                ? `View thread: ${row.replyCount} ${row.replyCount === 1 ? "reply" : "replies"}${unreadLabel ? `. ${unreadLabel}` : ""}${workingLabel ? `. ${workingLabel}` : ""}${activity ? `. ${activity.label}` : ""}${threadDraft ? ". Draft reply" : ""}`
                : `View thread: ${[
                    ...(activity
                      ? [remainingWorkingLabel, activity.label]
                      : threadAgents.length > 0
                        ? [threadWorkingLabel]
                        : []),
                    threadDraft && "Draft reply",
                  ]
                    .filter(Boolean)
                    .join(". ")}`
            }
            onClick={(event) => {
              event.currentTarget.focus();
              onOpenThread(openThreadMessageId, openThreadRootId);
            }}
            {...springLoadedThread}
          >
            <ReplySummary
              hideEmptyLabel={!!activity}
              fitAvatars={
                !activity &&
                row.replyCount > 0 &&
                !threadDraft &&
                !threadAgents.length
              }
              draft={threadDraft}
              replied={row.replyCount > 0}
              count={activity ? 0 : row.replyCount}
              participants={summaryParticipants}
              profiles={participantProfiles}
              agentPubkeys={agentPubkeys}
              resolveName={resolveName}
              media={media}
              unreadLabel={unreadLabel}
              workingParticipants={[
                ...threadAgents.map((agent) => agent.pubkey),
                ...(activity?.participants ?? []),
              ]}
              activity={
                <>
                  {remainingThreadAgents.length > 0 ? (
                    <span
                      className={`${styles.threadWorking} buzz-arrive`}
                      data-thread-working=""
                      aria-hidden="true"
                    >
                      {remainingThreadAgents.slice(0, 2).map((agent) => {
                        const name = resolveName(agent.pubkey, agent.name);
                        return (
                          <Avatar
                            key={agent.pubkey}
                            src={avatarMedia(
                              identityPicture(
                                participantProfiles?.get(agent.pubkey),
                                agent.avatar,
                              ),
                              media,
                            )}
                            alt=""
                            fallback={name}
                            size="compact"
                            shape="squircle"
                          />
                        );
                      })}
                      {remainingThreadAgents.length > 2 && (
                        <span>+{remainingThreadAgents.length - 2}</span>
                      )}
                      <TypingDots
                        state={threadWaiting ? "waiting" : "working"}
                      />
                    </span>
                  ) : null}
                  {activity?.content}
                </>
              }
            />
          </Button>
        )) ||
      null
    );
  };
  const openSummaryThread = summaryThread
    ? () => {
        summaryThread(openThreadMessageId, openThreadRootId);
        return true;
      }
    : undefined;
  // The summary line: the reply summary, then any summary accessories inline
  // after it. The host owns the line's wrapping and own-row mirroring.
  const renderSummaryLine = (activity?: MessageSummaryActivity) => {
    const summary = renderMessageSummary(activity);
    return summary && session && scope && extensions?.accessories ? (
      <div
        ref={summaryLineRef}
        className={styles.summaryLine}
        data-summary-line=""
      >
        {summary}
        <ComposerAccessories
          registry={extensions.accessories}
          placement="summary"
          messageLayout={layout}
          session={session}
          scope={scope}
          channelId={row.channelId}
          threadRootId={row.threadRootId}
          message={row}
          onFocusedRemoval={() =>
            menuTrigger.current?.focus({ preventScroll: true })
          }
          openThread={openSummaryThread}
          canOpen={canOpenLink ?? (() => false)}
          open={openLink}
        />
      </div>
    ) : (
      summary
    );
  };
  // An accessory may decorate the thread summary; without accessories the
  // summary shows alone. A one-line row places the bare summary in its line.
  const summaryContent = (line = true) =>
    active && session && scope && extensions?.accessories ? (
      <ComposerAccessories
        registry={extensions.accessories}
        renderMessageSummary={
          summaryThread
            ? line
              ? renderSummaryLine
              : renderMessageSummary
            : undefined
        }
        session={session}
        scope={scope}
        channelId={row.channelId}
        threadRootId={row.threadRootId}
        message={row}
        onFocusedRemoval={() =>
          menuTrigger.current?.focus({ preventScroll: true })
        }
        openThread={openSummaryThread}
        canOpen={canOpenLink ?? (() => false)}
        open={openLink}
      />
    ) : (
      renderMessageSummary()
    );
  // Work the message started, such as an agent's activity and its controls.
  const responseContent = () =>
    active && session && scope && extensions?.accessories ? (
      <MessageGroupContext value={messageGroup}>
        <ComposerAccessories
          registry={extensions.accessories}
          placement="response"
          representedAgents={representedAgents}
          repliedAgents={repliedAgents}
          followingAgents={followingAgents}
          anchoredAgents={anchoredAgents}
          anchorsWork={anchorsWork}
          stoppedRequest={stoppedRequest}
          messageLayout={layout}
          session={session}
          scope={scope}
          channelId={row.channelId}
          threadRootId={row.threadRootId}
          message={row}
          onFocusedRemoval={() =>
            menuTrigger.current?.focus({ preventScroll: true })
          }
          openThread={openSummaryThread}
          canOpen={canOpenLink ?? (() => false)}
          open={openLink}
        />
      </MessageGroupContext>
    ) : null;
  const reactionsInBubble =
    !attachmentOnly && !row.huddle && !shownRow && !emojiOnly && !row.diff;
  // A plugin card keeps reactions in its bubble, so its mark goes above them.
  const editedInBubble = !editedInBody && reactionsInBubble;
  const reactionContent = interactiveReactionContext ? (
    <MessageReactions
      onFocusedRemoval={() =>
        menuTrigger.current?.focus({ preventScroll: true })
      }
      row={row}
      session={interactiveReactionContext.session}
      scope={interactiveReactionContext.scope}
      tools={interactiveReactionContext.extensions.tools}
      inline={interactiveReactionContext.extensions.inline}
      profiles={directory.profiles}
      disabled={
        !canReact ||
        (!!row.delivery && !["accepted", "seen"].includes(row.delivery))
      }
    />
  ) : (
    fallbackReactions &&
    fallbackReactions.length > 0 && (
      // biome-ignore lint/a11y/useSemanticElements: This groups reactions, not form fields.
      <div
        className={`${styles.reactions} ${styles.reactionFallback}`}
        data-message-reactions
        role="group"
        aria-label="Reactions"
        data-copy-text={fallbackReactions
          .map(({ reaction, count }) => `${reaction.content} ${count}`)
          .join(", ")}
      >
        {fallbackReactions.map(({ reaction, count }) => (
          <span
            key={JSON.stringify([reaction.content, reaction.emoji?.url])}
            aria-label={`${reaction.content}: ${count} ${count === 1 ? "person" : "people"}`}
            data-reaction={reaction.content}
            data-reaction-url={reaction.emoji?.url}
            role="img"
          >
            <span
              className={styles.reactionGlyph}
              data-grouped=""
              aria-hidden="true"
            >
              <span className={styles.reactionFallbackLabel}>
                {extensions ? (
                  <InlineText
                    registry={extensions.inline}
                    content={{
                      text: reaction.content,
                      message: row,
                      reaction,
                    }}
                    media={media}
                  />
                ) : (
                  reaction.content
                )}
              </span>
              <span className={styles.reactionCount}>{count}</span>
            </span>
          </span>
        ))}
      </div>
    )
  );
  const message = (
    <div
      data-message-id={renderMessage ? undefined : row.id}
      aria-current={!renderMessage && threadOpen ? true : undefined}
      data-huddle-row={row.huddle ? "" : undefined}
    >
      {day && <DayDivider createdAt={row.createdAt} />}
      <div
        ref={rowRef}
        className={styles.message}
        data-highlight-surface=""
        data-thread-open={threadOpen || undefined}
        data-layout={layout}
        data-full-width={fullWidth || undefined}
        data-nested-avatar={nestedAvatar || undefined}
        data-stack-previous={stackPrevious || undefined}
        data-stack-next={stackNext || undefined}
        data-unboxed-row={unboxed || undefined}
        data-previous-unboxed={previousOwnsSurface || undefined}
        data-viewer-message={viewerAligned ? "" : undefined}
        data-own={(!attachmentOnly && !row.huddle && ownBubble) || undefined}
      >
        {!renderMessage && <span className={styles.messageGutter} />}

        <div className={styles.messageBody}>
          {!renderMessage && overlays}
          <div
            className={styles.messageContent}
            data-bubble={
              (!attachmentOnly && !row.huddle && !shownRow) || undefined
            }
          >
            {/* A live append must not remove the reader's current focus target. */}
            {!renderMessage && (!stackPrevious || avatarFocused) && (
              // biome-ignore lint/a11y/noStaticElementInteractions: observes focus in the avatar and its preview; the avatar's button is the control.
              <div
                ref={ownAvatar}
                className={styles.messageAvatar}
                data-message-avatar=""
                onFocus={(event) => {
                  ownAvatarFocus.current = event.target;
                  setAvatarFocused(true);
                }}
              >
                {avatar}
              </div>
            )}
            {!renderMessage && flat && stackPrevious && (
              <span className={styles.continuationTime}>
                <MessageTimestamp
                  createdAt={row.createdAt}
                  visible={showTime}
                  compact
                />
              </span>
            )}
            <div className={styles.messageHeader}>
              {!row.membership &&
                !row.huddle &&
                !renderMessage &&
                messageActions()}
              {/* A selection holding the whole byline copies it as one line,
                name then time (selection-copy.ts). A grouped row's byline is
                otherwise screen-reader text that stays out of selections. */}
              <div
                className={
                  stackPrevious ? "sr-only select-none" : styles.byline
                }
                data-copy-author={
                  row.workflowOwnerId && workflowOwnerName ? "Workflow" : name
                }
                data-copy-time={showTime ? row.createdAt : undefined}
              >
                {row.workflowOwnerId && workflowOwnerName ? (
                  <WorkflowByline
                    ownerId={row.workflowOwnerId}
                    ownerName={workflowOwnerName}
                    canOpenLink={canOpenLink}
                    onOpenLink={openLink}
                  />
                ) : (
                  <span className={styles.authorWithStatus}>
                    <strong className={styles.author} data-row-author="">
                      {clickable && !stackPrevious ? (
                        // The avatar is the group's keyboard stop and preview;
                        // the name only answers a click. Text, not a button, so
                        // a selection can start on it and a copy keeps it as
                        // plain prose (no profile target).
                        // biome-ignore lint/a11y/useSemanticElements: a <button> would block starting a text selection on the name
                        <span
                          role="button"
                          tabIndex={-1}
                          data-message-author=""
                          className={styles.authorLink}
                          onClick={(event) => {
                            // A click arriving with text selected (the end of
                            // a drag, or the second click of a double-click)
                            // is a selection, not a request. A double-click's
                            // first click opens the profile like any click.
                            const selection =
                              event.currentTarget.ownerDocument.getSelection();
                            if (selection && !selection.isCollapsed) return;
                            // WebKit skips focusing on pointer click, so the
                            // profile tab's close would have no origin.
                            event.currentTarget.focus();
                            openLink(target);
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ")
                              return;
                            event.preventDefault();
                            openLink(target);
                          }}
                        >
                          {authorName}
                        </span>
                      ) : (
                        authorName
                      )}
                    </strong>
                    {session && !stackPrevious && (
                      <UserStatusDisplay
                        session={session}
                        userId={row.authorId}
                        compact
                        focusable={false}
                      />
                    )}
                  </span>
                )}
                {agentAuthor && !stackPrevious && (
                  <RemoteAgentHint
                    session={session}
                    viewer={viewer}
                    pubkey={row.authorId}
                  />
                )}
                {ownerLabel && (
                  <span className={styles.authorOwner}>
                    <span aria-hidden="true">· </span>
                    {ownerLabel}
                  </span>
                )}
                {!stackPrevious && (
                  <span className={styles.timestampWithPin}>
                    <MessageTimestamp
                      createdAt={row.createdAt}
                      visible={showTime}
                    />
                    {session?.relayAuthor && !row.membership && !row.huddle && (
                      <PinnedLineMark session={session} row={row} />
                    )}
                  </span>
                )}
                {!stackPrevious && canViewTranscript && taskCompleted && (
                  <span className="text-caption">
                    <button
                      type="button"
                      className={referenceStyles.link}
                      onClick={() => openActivity(transcriptView)}
                    >
                      View activity
                    </button>
                  </span>
                )}
                {session && (
                  <RowActions
                    registry={extensions?.actions}
                    row={row}
                    session={session}
                    select={(action) => !!action.marker}
                    render={(action) =>
                      action.marker && (
                        <ContributionBoundary
                          key={contributionKey(action)}
                          fallback={null}
                        >
                          <action.marker message={row} session={session} />
                        </ContributionBoundary>
                      )
                    }
                  />
                )}
              </div>
              {stackPrevious &&
                session?.relayAuthor &&
                !row.membership &&
                !row.huddle && (
                  <PinnedLineMark session={session} row={row} continuation />
                )}
            </div>
            {sentFromThread && (
              <div className={styles.sentFromThread}>
                Sent from{" "}
                <MessageLink
                  url={`buzz://message?${new URLSearchParams({ channel: row.channelId, id: sentFromThread.rootId, thread: sentFromThread.rootId })}`}
                  registry={extensions?.links}
                  session={session}
                  scope={scope}
                  communityOrigin={communityOrigin}
                  onOpenLink={openLink}
                  label={
                    sentFromThread.excerpt
                      ? `Thread — ${sentFromThread.excerpt}`
                      : "Thread"
                  }
                />
              </div>
            )}
            <MessageTimestampHint
              createdAt={
                !renderMessage && stackPrevious && !flat
                  ? row.createdAt
                  : undefined
              }
              attachments={attachmentGroups.length > 0}
            >
              {bodyShown && (
                <div
                  className={
                    shownRow || row.huddle ? undefined : styles.messageBubble
                  }
                  data-message-action-anchor
                  data-emoji-only={emojiOnly || undefined}
                  data-unboxed={unboxed || undefined}
                  data-own={ownBubble || undefined}
                >
                  {timeReply && (
                    <div className={styles.mediaTimeLink} data-media-timecode>
                      {onMediaTime ? (
                        <Button
                          variant="subtle"
                          size="inline"
                          title="Open video"
                          type="button"
                          onClick={() => onMediaTime(timeReply.anchor.seconds)}
                        >
                          <span className={styles.mediaTimeDigits}>
                            {timeReply.label}
                          </span>
                        </Button>
                      ) : (
                        <span className={styles.mediaTimeLabel}>
                          {timeReply.label}
                        </span>
                      )}
                    </div>
                  )}
                  {extensions?.messages ? (
                    <MessageCard
                      registry={extensions.messages}
                      renderer={messageRenderer}
                      message={row}
                      onFailedChange={(renderer, failed) =>
                        setFailedRenderer((current) =>
                          failed
                            ? renderer
                            : current === renderer
                              ? undefined
                              : current,
                        )
                      }
                    >
                      {body}
                    </MessageCard>
                  ) : (
                    body
                  )}
                  {editedInBubble && shown.edited && <EditedMarker />}
                  {reactionsInBubble && !withoutReactions && reactionContent}
                </div>
              )}
              {attachmentContent()}
              {(previewed.length > 0 || cards.length > 0) && (
                <LinkDismissalScope row={shown} session={session}>
                  <LinkPreviews
                    {...railProps}
                    links={previewed}
                    registry={linkPreviewRegistry}
                    settings={extensions?.settings}
                    attachments={cards}
                    align={viewerAligned ? "end" : "start"}
                  />
                </LinkDismissalScope>
              )}
              {!editedInBody && !editedInBubble && shown.edited && (
                <EditedMarker />
              )}
            </MessageTimestampHint>
          </div>
          {!reactionsInBubble && !withoutReactions && reactionContent}
          <DeliveryNotice row={row} retry={retry} />
          {session && scope && (
            <AgentDeclineNotes
              session={session}
              scope={scope}
              channelId={row.channelId}
              messageId={row.id}
            />
          )}
          {summaryContent()}
        </div>
      </div>
      {branchSummary}
      {responseContent()}
    </div>
  );
  return renderMessage ? (
    <>
      {messageActions(
        renderMessage(message, menuTrigger, {
          summary: summaryThread ? summaryContent(false) : null,
          response: responseContent(),
          reactions: withoutReactions ? null : reactionContent,
          toolbar: withToolbar ? messageActions() : null,
          rowRef,
          open: rowOpener && {
            title: rowOpener.title,
            activate: () => activateAction(rowOpener),
          },
        }),
        withToolbar,
      )}
      {overlays}
    </>
  ) : row.membership || row.huddle ? (
    message
  ) : (
    messageActions(message, true)
  );
}
// A mounted row can distinguish a new numeric request from its initial props.
// On mount, an existing request must respect groups the reader already hid.
function useNumericMediaSeek({
  row,
  scope,
  mediaSeekTo,
  mediaSeekRequest,
}: MessageRowProps) {
  const capture = (keepHidden: boolean) => ({
    id: row.id,
    scope,
    seek:
      mediaSeekTo === undefined
        ? undefined
        : createMediaSeek(
            scope,
            row,
            mediaSeekTo,
            mediaSeekRequest,
            keepHidden,
          ),
  });
  const [previous, setPrevious] = useState(() => capture(true));
  const sameRow = previous.id === row.id && previous.scope === scope;
  let seek = previous.seek;
  if (
    !sameRow ||
    !Object.is(seek?.seconds, mediaSeekTo) ||
    (seek && !Object.is(seek.request, mediaSeekRequest))
  ) {
    const next = capture(!sameRow);
    setPrevious(next);
    seek = next.seek;
  }
  useLayoutEffect(() => seek?.observeHides(), [seek]);
  return seek;
}

/** Coordination between agents reads as one quiet line in time order: who
 * wrote it, who it is for, and its first paragraph. Opening the line shows
 * the whole message. The mentions it opens with become the line's recipients,
 * so they are not repeated in its text. */
export const MessageRow = memo(function AudienceMessageRow(
  inputs: InternalMessageRowProps,
) {
  const numericSeek = useNumericMediaSeek(inputs);
  const props = numericSeek
    ? { ...inputs, mediaSeek: inputs.mediaSeek ?? numericSeek }
    : inputs;
  // Only a full row places its branch summary. A quiet line draws itself, so
  // the summary follows it.
  const { branchSummary, ...line } = props;
  const { onOpenLink, canOpenLink, row } = props;
  const rootId = row.threadRootId ?? row.id;
  const view = useComposerScope();
  // A message renderer that claims a thread title keeps its card.
  const titleRenderer = useMessageRenderer(
    row.threadTitle ? props.extensions?.messages : undefined,
    row,
  );
  // Plugin content in this row opens targets as the row's own links do.
  return (
    <TargetOpenerProvider
      canOpen={(target) => canOpenLink?.(target) ?? false}
      open={(target) =>
        onOpenLink(target, {
          rootId,
          ...(view && { view: { rootId: view.rootId } }),
        })
      }
    >
      {row.notice === "execution-failure" &&
      !row.edited &&
      !row.attachments.length ? (
        props.recordedActivity?.container === "history" ? (
          <FullMessageRow
            {...props}
            {...(props.recordedActivity.showAuthor
              ? { stackPrevious: false, stackNext: false }
              : {})}
          />
        ) : (
          <>
            <AgentsMessageRow {...line} failure />
            {branchSummary}
          </>
        )
      ) : isVerifiedRelay(row) ? (
        <>
          <RelayedMessageRow {...line} />
          {branchSummary}
        </>
      ) : titleLine(props, titleRenderer) ? (
        <>
          <ThreadTitleRow {...line} />
          {branchSummary}
        </>
      ) : row.audience === "agents" ? (
        <>
          <AgentsMessageRow {...line} />
          {branchSummary}
        </>
      ) : (
        <FullMessageRow {...props} />
      )}
    </TargetOpenerProvider>
  );
}, sameRowProps);

const explicitProfileLinks = /nostr:npub1[023456789acdefghjklmnpqrstuvwxyz]+/g;
const rowStaticProfileIds = new WeakMap<ChannelMessage, readonly string[]>();

/** Every profile key a message row can render from its own immutable payload:
 * signed profile ids, forwarded mention labels, and explicit nostr:npub links. */
function staticProfileIds(row: ChannelMessage): readonly string[] {
  let ids = rowStaticProfileIds.get(row);
  if (!ids) {
    const unique = new Set<string>(rowProfileIds(row));
    for (const label of row.forward?.snapshot.mentionLabels ?? []) {
      unique.add(label.id);
    }
    for (const text of [row.content, row.forward?.snapshot.content]) {
      if (!text?.includes("nostr:npub1")) continue;
      for (const match of text.matchAll(explicitProfileLinks)) {
        const key = profileKey(match[0]);
        if (key) unique.add(key);
      }
    }
    ids = [...unique];
    rowStaticProfileIds.set(row, ids);
  }
  return ids;
}

/** Hosts pass every row the profiles and agent keys of the whole list, which
 * change whenever anyone's profile loads. A row redraws only when the people
 * it renders (or a one-to-one DM peer for View activity, or the uniqueness of
 * a verified handle it shows) change, so one new author does not redraw every
 * row. */
function sameRowProps(
  previous: InternalMessageRowProps,
  next: InternalMessageRowProps,
) {
  const keys = Object.keys(next) as (keyof InternalMessageRowProps)[];
  if (keys.length !== Object.keys(previous).length) return false;
  let people: readonly string[] | undefined;
  const named = () => {
    if (people) return people;
    const base = staticProfileIds(next.row);
    const channel = (next.references ?? next.session)?.channels
      ?.list()
      .channels.find((item) => item.id === next.row.channelId);
    if (channel?.channelType === "dm" && channel.members?.length === 2) {
      const unique = new Set(base);
      for (const member of channel.members) unique.add(member);
      people = [...unique];
    } else {
      people = base;
    }
    return people;
  };
  return keys.every((key) => {
    if (!Object.hasOwn(previous, key)) return false;
    const before = previous[key];
    const after = next[key];
    if (Object.is(before, after)) return true;
    if (key === "participantProfiles") {
      const prevProfiles = previous.participantProfiles;
      const nextProfiles = next.participantProfiles;
      if (!prevProfiles || !nextProfiles) return false;
      return named().every((id) => {
        const prevProfile = prevProfiles.get(id);
        if (prevProfile !== nextProfiles.get(id)) return false;
        const handle = checkedHandle(prevProfile);
        if (!handle) return true;
        return (
          (holdersOf(prevProfiles).get(handle) ?? 0) <= 1 ===
          (holdersOf(nextProfiles).get(handle) ?? 0) <= 1
        );
      });
    }
    if (key === "agentPubkeys")
      return (
        !!before &&
        !!after &&
        named().every(
          (id) => next.agentPubkeys?.has(id) === previous.agentPubkeys?.has(id),
        )
      );
    return false;
  });
}

// What can hold focus in an activity entry. Its line is the first.
const focusStops =
  "a[href], button, input, select, textarea, summary, audio[controls], video[controls], [tabindex]";
function AgentsMessageRow(
  props: InternalMessageRowProps & { failure?: boolean },
) {
  const {
    row,
    session,
    media,
    participantProfiles,
    agentPubkeys,
    failure = false,
  } = props;
  const view = useComposerScope();
  const flat = useMessageDensity() === "compact";
  const references = props.references ?? session;
  const [open, setOpen] = useState(false);
  const activity = failure ? undefined : props.recordedActivity;
  const showTime = useMessageTimeVisible(references?.channels, row.channelId);
  const inExpandedGroup = useContext(ExpandedActivityGroupContext);
  // An opened row keeps its time even when it repeats the minute above.
  const timeShown = showTime && (open || inExpandedGroup !== "repeat");
  const bubble =
    failure ||
    activity?.container === "bubble" ||
    activity?.container === "standalone";
  const live = useActivityIndicator(
    session,
    row,
    activity?.ownsLive ?? false,
    undefined,
    activity?.requestId,
  );
  const active = live || (activity?.active ?? false);
  const authorId = effectiveMessageAuthor(row);
  // Its dots are then its request's working cue, so the conversation shows
  // no second one for that request until a newer message follows its run.
  useActivityTypingReplacement(
    session && activity?.requestId
      ? {
          session,
          channelId: row.channelId,
          threadRootId: row.threadRootId,
          pubkey: authorId,
          requestId: activity.requestId,
          presence: true,
        }
      : undefined,
    active && !!activity?.requestId && !activity.followed,
  );
  const keepMounted = props.keepMounted;
  useEffect(() => {
    if (open) return keepMounted?.(row.id);
  }, [open, keepMounted, row.id]);
  // Changing container replaces the entry. A reader whose focus was in it
  // stays on the same stop in its replacement, or else on its line, so Tab
  // continues from this row. Focus that had left the entry is not moved.
  const entry = useRef<HTMLDivElement | null>(null);
  const focused = useRef<{ entry: Element; stop: Element } | null>(null);
  useLayoutEffect(() => {
    void bubble;
    const was = focused.current;
    const now = entry.current;
    if (!was || !now || was.stop.isConnected) return;
    const stops = (root: Element) => [
      ...root.querySelectorAll<HTMLElement>(focusStops),
    ];
    const [line, ...rest] = stops(now);
    const same = rest[stops(was.entry).indexOf(was.stop as HTMLElement) - 1];
    (same?.tagName === was.stop.tagName ? same : line)?.focus({
      preventScroll: true,
    });
  }, [bubble]);
  const resolveName = useChannelIdentityNames(references, row.channelId);
  const directory = useReferenceDirectory(references, participantProfiles);
  const shown = useMemo(() => {
    if (!row.relayedFrom?.verified) return row;
    const content = withoutRelayNotice(row.content, row.relayedFrom.notice);
    const removed = row.content.length - content.length;
    // Attachment seams are offsets into the content, so they move with it.
    const attachmentSeams = row.attachmentSeams?.flatMap((seam) =>
      seam >= removed ? [seam - removed] : [],
    );
    return {
      ...row,
      content,
      ...(attachmentSeams ? { attachmentSeams } : {}),
    };
  }, [row]);
  const { recipients: addressedRecipients, body } = useMemo(
    () =>
      addressedMessage(
        shown,
        profileMentionParts(shown, directory.profiles, directory.agents),
      ),
    [shown, directory.profiles, directory.agents],
  );
  const recipients = row.relayedFrom?.verified
    ? addressedRecipients.filter((pubkey) => pubkey !== authorId)
    : addressedRecipients;
  const person = (pubkey: string, profile: Profile | undefined) => {
    const name = resolveName(pubkey, profile?.name ?? pubkey.slice(0, 10));
    const agent =
      agentPubkeys?.has(pubkey) ||
      !!profile?.isAgent ||
      directory.agents.some((item) => item.pubkey === pubkey);
    return {
      pubkey,
      name,
      picture: avatarMedia(profile?.picture, media),
      shape: agent ? ("squircle" as const) : ("circle" as const),
    };
  };
  const author = person(
    authorId,
    authorId === row.authorId
      ? props.profile
      : directory.profiles.get(authorId),
  );
  const to = recipients.map((pubkey) =>
    person(pubkey, directory.profiles.get(pubkey)),
  );
  const excerpt = Array.from(
    messagePreviewText(body.content).replace(/\s+/g, " "),
  );
  const preview =
    excerpt.length > 280
      ? `${excerpt.slice(0, 279).join("")}…`
      : excerpt.join("");
  const addressedPreview = Array.from(
    `${to.length ? `${to.map((who) => `@${who.name}`).join(", ")} ` : ""}${preview}`,
  );
  const visiblePreview =
    addressedPreview.length > 280
      ? `${addressedPreview.slice(0, 279).join("")}…`
      : addressedPreview.join("");
  const avatar = (who: typeof author) => (
    <span className={styles.audienceAvatar} title={who.name}>
      <AgentAvatar
        session={session}
        agentPubkey={who.pubkey}
        channelId={row.channelId}
        src={who.picture}
        alt=""
        fallback={who.name}
        size="fill"
        shape={who.shape}
      />
    </span>
  );
  const content = (
    <FullMessageRow
      {...props}
      shownRow={shown}
      alignViewer={false}
      day={false}
      layout="continuation"
      stackPrevious
      stackNext
      renderMessage={(message, trigger) =>
        failure ? (
          <div data-message-id={row.id} data-message-notice="execution-failure">
            <ActivityDisclosure
              expanded={open}
              onToggle={() => setOpen((value) => !value)}
              trigger={trigger}
              label={`${open ? "Collapse" : "Show"} activity history: ${author.name}: Couldn’t finish`}
              summary={<ActivityOutcome state="error" />}
              expandedSummary={<ActivityOutcome state="error" />}
              actions={
                open &&
                props.canOpenLink?.(
                  profileActivityViewTarget(author.pubkey) ?? "",
                ) && (
                  <IconButton
                    size="sm"
                    variant="subtle"
                    aria-label="View transcript"
                    icon={<InfoIcon aria-hidden="true" />}
                    onClick={() => {
                      const target = profileActivityViewTarget(author.pubkey);
                      if (target)
                        openProfileTranscript(target, props.onOpenLink);
                    }}
                  />
                )
              }
            >
              {message}
            </ActivityDisclosure>
          </div>
        ) : (
          <div
            className={styles.audienceRow}
            data-audience="agents"
            data-coordination={to.length > 0 || undefined}
            data-layout={props.layout ?? "timeline"}
            data-stack-previous={props.stackPrevious || undefined}
            data-stack-next={props.stackNext || undefined}
            data-viewer-message={
              !flat &&
              (props.alignViewer ?? true) &&
              !row.relayedFrom?.verified &&
              !row.workflowOwnerId &&
              row.authorId === (props.viewer ?? session?.viewer)
                ? ""
                : undefined
            }
            data-open={open || undefined}
          >
            {props.day && !bubble && <DayDivider createdAt={row.createdAt} />}
            {/* Keep the address column stable while details open and close. */}
            <Collapsible.Root
              open={open}
              onOpenChange={setOpen}
              className={styles.audienceEntry}
              data-highlight-surface=""
              data-thread-open={props.threadOpen || undefined}
              aria-current={props.threadOpen ? true : undefined}
              ref={entry}
              onFocus={(event) => {
                focused.current = {
                  entry: event.currentTarget,
                  stop: event.target,
                };
              }}
              onBlur={() => {
                focused.current = null;
              }}
              // One stable anchor survives both animation directions. Not the
              // button: revealing an anchor takes it out of the Tab order.
              data-message-id={row.id}
              // Open, a click anywhere in the box folds it, except on its own
              // controls and links or at the end of a text selection.
              onClick={(event) => {
                const target = event.target as Element;
                if (
                  !open ||
                  !event.currentTarget.contains(target) ||
                  target.closest(
                    "a, button, input, textarea, select, summary, [role='button'], [role='menuitem'], [contenteditable='true']",
                  ) ||
                  !target.ownerDocument.getSelection()?.isCollapsed
                )
                  return;
                setOpen(false);
              }}
            >
              <Collapsible.Trigger
                ref={trigger}
                data-buzz-ui=""
                className={styles.audienceLine}
                aria-label={`${author.name}${to.length ? ` to ${to.map((who) => who.name).join(", ")}` : ""}: ${preview}${row.edited ? " (edited)" : ""}`}
              >
                {!bubble && avatar(author)}
                {!open && (
                  <RemoteWorkIcon
                    session={session}
                    viewer={props.viewer ?? session?.viewer}
                    pubkey={authorId}
                    active={active}
                  />
                )}
                {active && <TypingDots size="message" />}
                {open && bubble && "Collapse"}
                {!open && (
                  <span className={styles.audiencePreviewText}>
                    <ShimmerText active={active}>{visiblePreview}</ShimmerText>
                  </span>
                )}
                {!open && row.edited && <EditedMarker />}
              </Collapsible.Trigger>
              {/* Expanded, each line keeps its send time, so the gaps between
                  agents' messages stay readable. Outside the trigger: a
                  tooltip can't nest in a button. */}
              {(inExpandedGroup || open) && (
                <span className={timeShown ? styles.audienceTime : "sr-only"}>
                  <MessageTimestamp
                    createdAt={row.createdAt}
                    visible={timeShown}
                  />
                </span>
              )}
              <Collapsible.Panel
                className={`${styles.audiencePanel} ${styles.audienceBody}`}
                inert={!open || undefined}
                aria-hidden={!open || undefined}
              >
                <div className={styles.activityExpansionContent}>
                  <div className={styles.audienceContent}>{message}</div>
                </div>
              </Collapsible.Panel>
            </Collapsible.Root>
          </div>
        )
      }
    />
  );
  return bubble ? (
    <>
      {props.day && <DayDivider createdAt={row.createdAt} />}
      <AgentResponsePreview
        name={author.name}
        pubkey={author.pubkey}
        canOpenProfile={props.canOpenLink}
        openProfile={(target) =>
          props.onOpenLink(target, {
            rootId: row.threadRootId ?? row.id,
            ...(view && { view: { rootId: view.rootId } }),
          })
        }
        bylineHint={
          <>
            <RemoteAgentHint
              session={session}
              viewer={props.viewer ?? session?.viewer}
              pubkey={author.pubkey}
            />
            <AgentOwnerHint
              session={session}
              viewer={props.viewer ?? session?.viewer}
              pubkey={author.pubkey}
              resolveName={resolveName}
            />
          </>
        }
        participants={[
          {
            id: author.pubkey,
            name: author.name,
            picture: author.picture,
          },
        ]}
        stackPrevious={!failure && activity?.container !== "standalone"}
        picture={author.picture}
        layout={props.layout === "thread" ? "thread" : "timeline"}
      >
        <div className={styles.standaloneActivity}>{content}</div>
      </AgentResponsePreview>
    </>
  ) : (
    content
  );
}

/** Tracks openRequest tokens the reader already dismissed, so remounting a
 * folded row in a virtualized list or re-expanded branch does not re-open it. */
const dismissedOpenRequests = new WeakSet<object>();

/** Another agent's message that its owner relayed here from another chat. It
 * reads as that agent's quiet line, never as the signer's own message, and
 * opens to the text without the notice older clients show in its place. */
function RelayedMessageRow(props: InternalMessageRowProps) {
  const { row, session, media, participantProfiles, agentPubkeys } = props;
  const source = row.relayedFrom;
  const references = props.references ?? session;
  const isFreshRequest = (value: object | undefined) =>
    value !== undefined && !dismissedOpenRequests.has(value);
  const [localOpen, setLocalOpen] = useState(() =>
    isFreshRequest(props.openRequest),
  );
  const controlled = props.relayOpen !== undefined;
  const open = controlled ? props.relayOpen : localOpen;
  const handledOpenRequest = useRef(props.openRequest);
  if (
    props.openRequest !== undefined &&
    !Object.is(props.openRequest, handledOpenRequest.current)
  ) {
    handledOpenRequest.current = props.openRequest;
    if (isFreshRequest(props.openRequest) && !controlled && !localOpen)
      setLocalOpen(true);
  } else if (props.openRequest === undefined) {
    handledOpenRequest.current = undefined;
  }
  const keepMounted = props.keepMounted;
  useEffect(() => {
    if (open) return keepMounted?.(row.id);
  }, [open, keepMounted, row.id]);
  const resolveName = useChannelIdentityNames(references, row.channelId);
  const directory = useReferenceDirectory(references, participantProfiles);
  const showTime = useMessageTimeVisible(references?.channels, row.channelId);
  // The button's name carries the full date, so it follows time zone changes.
  useLocalDay();
  const shown = useMemo(() => {
    const content = withoutRelayNotice(row.content, row.relayedFrom?.notice);
    const removed = row.content.length - content.length;
    // Attachment seams are offsets into the content, so they move with it.
    const attachmentSeams = row.attachmentSeams?.flatMap((seam) =>
      seam >= removed ? [seam - removed] : [],
    );
    return {
      ...row,
      content,
      ...(attachmentSeams ? { attachmentSeams } : {}),
    };
  }, [row]);
  if (!source) return null;
  const name = (pubkey: string) =>
    resolveName(
      pubkey,
      (pubkey === row.authorId ? props.profile : directory.profiles.get(pubkey))
        ?.name ?? pubkey.slice(0, 10),
    );
  const agent = {
    name: name(source.agent),
    profile: directory.profiles.get(source.agent),
  };
  const recipients = row.mentions
    .filter((pubkey) => pubkey !== source.agent)
    .map(name);
  // Only the reader's own chats are named; anyone else sees the agent alone.
  const chat = directory.channels.find((item) => item.id === source.channelId);
  const chatLabel =
    chat && `${chat.channelType === "dm" ? "" : "#"}${chat.name}`;
  const excerpt = Array.from(
    messagePreviewText(shown.content).replace(/\s+/g, " "),
  );
  const preview =
    excerpt.length > 280
      ? `${excerpt.slice(0, 279).join("")}…`
      : excerpt.join("");
  return (
    <FullMessageRow
      {...props}
      shownRow={shown}
      withoutReactions
      alignViewer={false}
      day={false}
      layout="continuation"
      stackPrevious
      stackNext
      renderMessage={(message, trigger) => (
        <div
          className={styles.relayedRow}
          data-relayed=""
          data-layout={props.layout ?? "timeline"}
          data-open={open || undefined}
        >
          {props.day && <DayDivider createdAt={row.createdAt} />}
          <Collapsible.Root
            open={open}
            onOpenChange={(next) => {
              if (!next && props.openRequest !== undefined)
                dismissedOpenRequests.add(props.openRequest);
              if (!controlled) setLocalOpen(next);
              props.onRelayOpenChange?.(row.id, next);
            }}
            className={styles.relayedEntry}
            data-highlight-surface=""
            data-thread-open={props.threadOpen || undefined}
            aria-current={props.threadOpen ? true : undefined}
            data-message-id={row.id}
          >
            {/* The whole line opens it; only the source chat link sits above. */}
            <div className={styles.relayedHeader} data-open={open || undefined}>
              <Collapsible.Trigger
                ref={trigger}
                data-buzz-ui=""
                className={styles.relayedTrigger}
                aria-label={`${agent.name}${chatLabel ? ` from ${chatLabel}` : ""}: ${preview}${row.edited ? " (edited)" : ""}${row.replyCount > 0 ? `, ${row.replyCount === 1 ? "1 reply" : `${row.replyCount} replies`}` : ""}, ${formatFullTimestamp(row.createdAt)}`}
              />
              <span className={styles.relayedAvatar} aria-hidden="true">
                <AgentAvatar
                  session={session}
                  agentPubkey={source.agent}
                  channelId={row.channelId}
                  src={avatarMedia(agent.profile?.picture, media)}
                  alt=""
                  fallback={agent.name}
                  size="fill"
                  shape={
                    agentPubkeys?.has(source.agent) || agent.profile?.isAgent
                      ? "squircle"
                      : "circle"
                  }
                />
              </span>
              <span className={styles.relayedName} aria-hidden="true">
                {agent.name}
              </span>
              {chat && (
                <>
                  <span
                    className={styles.relayedSubtle}
                    data-relayed-source=""
                    data-relayed-from={chat.channelType === "dm" ? "dm" : ""}
                    aria-hidden="true"
                  >
                    from
                  </span>
                  <span className={styles.relayedChat} data-relayed-source="">
                    <MessageLink
                      url={`buzz://channel/${encodeURIComponent(chat.id)}`}
                      label={chatLabel}
                      registry={props.extensions?.links}
                      onOpenLink={(url) => props.onOpenLink(url)}
                      session={session}
                      scope={props.scope}
                      channelPrivate={!!chat.private}
                    />
                  </span>
                </>
              )}
              <span className={styles.relayedPreview} aria-hidden="true">
                {!open && preview}
              </span>
              {!open && row.edited && (
                <span aria-hidden="true">
                  <EditedMarker />
                </span>
              )}
              {/* Opening the line shows the thread control and its unread cue. */}
              {!open && row.replyCount > 0 && (
                <span className={styles.relayedSubtle} aria-hidden="true">
                  {row.replyCount === 1
                    ? "1 reply"
                    : `${row.replyCount} replies`}
                </span>
              )}
              <span className={styles.relayedTime} aria-hidden="true">
                <MessageTimestamp
                  createdAt={row.createdAt}
                  visible={showTime}
                />
              </span>
              <CaretRightIcon
                className={styles.relayedCaret}
                aria-hidden="true"
              />
            </div>
            <Collapsible.Panel
              className={styles.relayedPanel}
              inert={!open || undefined}
              aria-hidden={!open || undefined}
            >
              <div className={styles.relayedBody}>
                {message}
                <p className={styles.relayedFooter}>
                  Sent as{" "}
                  {row.authorId === (props.viewer ?? session?.viewer)
                    ? "you"
                    : name(row.authorId)}
                  {recipients.length > 0 && ` · to ${recipients.join(", ")}`}
                </p>
              </div>
            </Collapsible.Panel>
          </Collapsible.Root>
        </div>
      )}
    />
  );
}

/** A thread title is one line only in the timeline, where it can open its
 * thread, and only while the title is all there is to show: a failed send
 * keeps its Retry; a body an edit added, a message renderer's card, forwards
 * and agent or workflow rows keep their own presentation. */
const titleLine = (
  {
    row,
    layout = "timeline",
    onOpenThread,
    startsThreads = true,
  }: MessageRowProps,
  renderer: MessageRenderer | undefined,
) =>
  layout === "timeline" &&
  !!onOpenThread &&
  !renderer &&
  isThreadTitleLine(row, startsThreads);

/** A top-level message whose signer marked it as only its thread's title
 * reads as one line in the timeline: who started it, the title, the thread's
 * summary and the time. The line opens the thread, where the root is shown in
 * full, unless a plugin action placed `open` claims it; Reply and the summary
 * still open the thread. The message menu keeps its usual actions. */
function ThreadTitleRow(props: MessageRowProps) {
  const { row, session, media, agentPubkeys, onOpenThread } = props;
  const references = props.references ?? session;
  const resolveName = useChannelIdentityNames(references, row.channelId);
  const directory = useReferenceDirectory(
    references,
    props.participantProfiles,
  );
  const showTime = useMessageTimeVisible(references?.channels, row.channelId);
  // The button's name carries the full date, so it follows time zone changes.
  useLocalDay();
  const authorId = effectiveMessageAuthor(row);
  const authorProfile =
    authorId === row.authorId
      ? props.profile
      : (directory.profiles.get(authorId) ??
        session?.profiles.snapshot().get(authorId));
  const name = resolveName(
    authorId,
    authorProfile?.name ?? authorId.slice(0, 10),
  );
  const shown = useMemo(() => {
    if (!row.relayedFrom?.verified) return row;
    const content = withoutRelayNotice(row.content, row.relayedFrom.notice);
    const removed = row.content.length - content.length;
    const attachmentSeams = row.attachmentSeams?.flatMap((seam) =>
      seam >= removed ? [seam - removed] : [],
    );
    return {
      ...row,
      content,
      ...(attachmentSeams ? { attachmentSeams } : {}),
    };
  }, [row]);
  const bodyTitle = threadTitleText(shown.content);
  const title = bodyTitle || threadTitleText(shown.content, row.attachments);
  // The line shows the kind badge its gutter mark and hover row show.
  const mark = matchingGutterMark(
    useGutterMarks(props.extensions?.gutterMarks),
    row,
  );
  const attachmentCount = row.attachments.length;
  const attachmentNotice =
    bodyTitle && attachmentCount
      ? `, ${attachmentCount === 1 ? "1 attachment" : `${attachmentCount} attachments`}`
      : !bodyTitle && isAttachmentFilenameTitle(row.attachments)
        ? ", 1 attachment"
        : "";
  return (
    <FullMessageRow
      {...props}
      shownRow={shown}
      withToolbar
      opensRow
      summaryWithoutAuthor
      alignViewer={false}
      day={false}
      layout="continuation"
      stackPrevious
      stackNext
      renderMessage={(
        _message,
        trigger,
        { summary, response, reactions, toolbar, rowRef, open },
      ) => (
        <div
          className={styles.relayedRow}
          data-thread-title=""
          data-layout="timeline"
        >
          {props.day && <DayDivider createdAt={row.createdAt} />}
          <div
            ref={rowRef}
            className={styles.relayedEntry}
            data-highlight-surface=""
            data-thread-open={props.threadOpen || undefined}
            aria-current={props.threadOpen ? true : undefined}
            data-message-id={row.id}
          >
            <div className={styles.relayedHeader} data-message-action-anchor="">
              <button
                ref={trigger}
                type="button"
                data-buzz-ui=""
                className={styles.relayedTrigger}
                aria-label={`${open ? `${open.title}: ` : ""}${mark?.title ?? "Thread"} by ${name}: ${title}${attachmentNotice}${row.edited ? " (edited)" : ""}, ${formatFullTimestamp(row.createdAt)}`}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  if (open?.activate()) return;
                  if (props.onOpenTitle) props.onOpenTitle();
                  else onOpenThread?.(row.id, row.id);
                }}
              />
              <span className={styles.relayedAvatar} aria-hidden="true">
                <AgentAvatar
                  session={session}
                  agentPubkey={authorId}
                  channelId={row.channelId}
                  src={avatarMedia(authorProfile?.picture, media)}
                  alt=""
                  fallback={name}
                  size="fill"
                  shape={
                    row.relayedFrom?.verified ||
                    agentPubkeys?.has(authorId) ||
                    authorProfile?.isAgent
                      ? "squircle"
                      : "circle"
                  }
                />
              </span>
              <span className={styles.relayedName} aria-hidden="true">
                {name}
              </span>
              <span className={styles.threadTitleIcon} aria-hidden="true">
                <GutterMarkBadge mark={mark} />
              </span>
              <span className={styles.threadTitleText} aria-hidden="true">
                {props.extensions && bodyTitle ? (
                  <InlineText
                    registry={props.extensions.inline}
                    content={{ text: title, message: shown }}
                    media={media}
                  />
                ) : (
                  title
                )}
              </span>
              {attachmentCount > 0 && (
                <span
                  className={styles.threadTitleAttachments}
                  aria-hidden="true"
                >
                  <PaperclipIcon className={styles.threadTitleAttachmentIcon} />
                  {bodyTitle && attachmentCount > 1 && attachmentCount}
                </span>
              )}
              {row.edited && (
                <span aria-hidden="true">
                  <EditedMarker />
                </span>
              )}
              {summary && (
                <span className={styles.threadTitleSummary}>{summary}</span>
              )}
              <span className={styles.relayedTime} aria-hidden="true">
                <MessageTimestamp
                  createdAt={row.createdAt}
                  visible={showTime}
                />
              </span>
              {session?.relayAuthor && (
                <PinnedLineMark session={session} row={row} />
              )}
              {toolbar}
            </div>
            {(reactions || response) && (
              <div className={styles.threadTitleBelow}>
                {reactions}
                {response}
              </div>
            )}
          </div>
        </div>
      )}
    />
  );
}

// Subscribe only for mounted thread buttons. Evidence and reading remain session-owned;
// rendering a row must not initiate per-thread reads or acknowledge unseen replies.
function useThreadUnread(
  unread: UnreadCapability | undefined,
  channelId: string,
  rootId: string,
) {
  const subscribe = useCallback(
    (listener: () => void) =>
      unread?.subscribe({ kind: "thread", channelId, rootId }, listener) ??
      (() => {}),
    [unread, channelId, rootId],
  );
  const get = useCallback(
    () => unread?.snapshot({ kind: "thread", channelId, rootId }),
    [unread, channelId, rootId],
  );
  return useSyncExternalStore(subscribe, get, get);
}
const noSubscribe = () => () => {};
const none: readonly never[] = [];

type RowAction = ReturnType<
  NonNullable<ConversationExtensions["actions"]>["snapshot"]
>[number];
/** The registered actions that `select` keeps and that match the row, read on
 * every render as before. A registry change that leaves them as they were
 * returns the same array, so it renders nothing. An action with `subscribe`
 * says when `matches` may answer differently for this row, such as when an
 * asynchronous check settles, and the row matches again. */
function useRowActions(
  registry: ConversationExtensions["actions"] | undefined,
  row: ChannelMessage,
  session: RelaySession | undefined,
  select: (action: RowAction) => boolean,
) {
  const shown = useRef<readonly RowAction[]>(none);
  // Counts the notices of actions' own subscriptions, which leave the
  // registry snapshot as it was.
  const changes = useRef(0);
  // React reads the snapshot during render and again after commit. Reads of
  // one registry snapshot by this render's closure share one matcher pass;
  // the next render matches again with its own row and session.
  let matched: readonly RowAction[] | undefined;
  let matchedChanges = -1;
  const read = () => {
    const all = registry && session ? registry.snapshot() : none;
    if (all === matched && changes.current === matchedChanges)
      return shown.current;
    matched = all;
    matchedChanges = changes.current;
    const next =
      all !== none && session
        ? all
            .filter((action) => {
              if (!select(action)) return false;
              try {
                return action.matches(row, session);
              } catch {
                return false; // A broken optional action leaves the menu usable.
              }
            })
            .sort(
              (a, b) =>
                actionOrder(a) - actionOrder(b) ||
                (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
            )
        : none;
    const last = shown.current;
    if (
      next.length === last.length &&
      next.every((action, index) => action === last[index])
    )
      return last;
    shown.current = next;
    return next;
  };
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!registry) return noStop;
      let stops: (() => void)[] = [];
      const stopActions = () => {
        for (const stop of stops) {
          try {
            stop();
          } catch {
            // Ignore teardown failures from optional actions.
          }
        }
        stops = [];
      };
      const changed = () => {
        changes.current++;
        listener();
      };
      const follow = () => {
        stopActions();
        for (const action of registry.snapshot()) {
          if (!action.subscribe) continue;
          try {
            const stop = action.subscribe(changed);
            if (typeof stop === "function") stops.push(stop);
          } catch {
            // A broken optional action leaves the row usable.
          }
        }
      };
      follow();
      const stopRegistry = registry.subscribe(() => {
        follow();
        listener();
      });
      return () => {
        stopRegistry();
        stopActions();
      };
    },
    [registry],
  );
  return useSyncExternalStore(subscribe, read, read);
}
const noStop = () => {};
/** A toggle action's on state, read again on the action's own notices.
 * Undefined for an action that is not a toggle. */
function usePressed(
  action: MessageAction,
  row: ChannelMessage,
  session: RelaySession | undefined,
) {
  const subscribe = useCallback(
    (listener: () => void) => {
      try {
        const stop = action.subscribe?.(listener);
        return typeof stop === "function" ? stop : noStop;
      } catch {
        return noStop; // A broken optional action leaves the row usable.
      }
    },
    [action],
  );
  const read = () => {
    if (!action.pressed || !session) return undefined;
    try {
      return action.pressed(row, session) === true;
    } catch {
      return false;
    }
  };
  return useSyncExternalStore(subscribe, read, read);
}
type ActionControlProps = {
  action: RowAction;
  row: ChannelMessage;
  session: RelaySession | undefined;
  activate(action: RowAction): boolean;
};
/** One button per action, so a toggle keeps focus as its state flips. */
function ToolbarAction({ action, row, session, activate }: ActionControlProps) {
  const pressed = usePressed(action, row, session);
  return (
    <IconButton
      hint="helpful"
      title={action.title}
      aria-label={action.title}
      aria-pressed={pressed}
      size="sm"
      icon={
        action.icon ? (
          <ContributionBoundary key={contributionKey(action)} fallback={null}>
            <action.icon pressed={pressed} />
          </ContributionBoundary>
        ) : (
          <DotsThreeIcon />
        )
      }
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        activate(action);
      }}
    />
  );
}
function ToggleMenuItem({
  action,
  row,
  session,
  activate,
}: ActionControlProps) {
  return (
    <MenuCheckboxItem
      checked={usePressed(action, row, session) === true}
      closeOnClick
      onCheckedChange={() => activate(action)}
    >
      {action.title}
    </MenuCheckboxItem>
  );
}
function RowActions({
  registry,
  row,
  session,
  select,
  render,
}: {
  registry: ConversationExtensions["actions"] | undefined;
  row: ChannelMessage;
  session: RelaySession | undefined;
  select: (action: RowAction) => boolean;
  render: (action: RowAction) => ReactNode;
}) {
  return useRowActions(registry, row, session, select).map(render);
}
/** Where a row shows an action: an `open` action at its fallback, except on
 * the row whose tap it claims. Null leaves it out of the menus and toolbar. */
function shownPlacement(
  action: MessageAction,
  claimed: MessageAction | undefined,
): "menu" | "toolbar" | undefined | null {
  if (action.placement !== "open") return action.placement;
  if (action === claimed) return null;
  if (action.openFallback === "toolbar") return "toolbar";
  if (action.openFallback === "menuItem") return undefined;
  return null;
}
const actionOrder = (action: MessageAction) =>
  Number.isFinite(action.order) ? (action.order ?? 0) : 0;
// A group this host does not know, from a newer plugin, joins the default.
const actionGroup = ({ group }: MessageAction): MessageActionGroup =>
  group === "primary" || group === "share" ? group : "more";
const noLibrary = () => undefined;
// A failed player can still report paused false.
const playingIn = (list: Element) =>
  [...list.querySelectorAll<HTMLMediaElement>("audio, video")].some(
    (player) => !player.paused && !player.error,
  );
// Confirmed lifecycle evidence wins; legacy agents retain public typing fallback.
// A joined-key snapshot keeps unrelated typing from re-rendering the row. Like
// the sidebar, only the viewer's own agents count: the library is read while
// someone types here, so an agent no loaded row names yet is still recognized.
function useThreadAgents(
  session: RelaySession | undefined,
  channelId: string,
  rootId: string,
  messageId: string,
  messageThreadRootId: string | undefined,
) {
  const represented = useReplacedTypers(
    session,
    channelId,
    messageThreadRootId,
  );
  const get = () =>
    channelTyping(session?.typing, channelId)
      .filter((entry) => entry.threadRootId === rootId)
      .map((entry) => entry.pubkey)
      .join(",");
  const keys = useSyncExternalStore(
    useChannelTypingSubscription(session?.typing, channelId),
    get,
    get,
  );
  // Subscribe to this thread's working agents, not every activity step.
  const subscribeWork = useChannelActivitySubscription(
    session?.agentActivity,
    channelId,
  );
  const getWork = () => {
    const activity = session?.agentActivity?.snapshot(channelId);
    const typers = threadWorkingAgents(
      activity,
      keys ? keys.split(",") : [],
      channelId,
      rootId,
      { messageId, agents: represented },
    );
    const local = localActivity(
      {
        local: (activity?.local ?? []).filter(
          (row) => row.messageId !== messageId || !represented.has(row.agent),
        ),
      },
      channelId,
      rootId,
    );
    const waiting =
      typers.length > 0 && typers.every((agent) => breathing(local.get(agent)));
    return `${waiting ? "waiting" : "working"}:${typers.join(",")}`;
  };
  const work = useSyncExternalStore(subscribeWork, getWork, getWork);
  const [state, joined = ""] = work.split(/:(.*)/s);
  const typers = joined ? joined.split(",") : [];
  const hasWork = typers.length > 0;
  const getLibrary = (hasWork && session?.agentChoices.snapshot) || noLibrary;
  const library = useSyncExternalStore(
    (hasWork && session?.agentChoices.subscribe) || noSubscribe,
    getLibrary,
    getLibrary,
  );
  return {
    agents:
      library?.identities.filter(({ pubkey }) => typers.includes(pubkey)) ?? [],
    waiting: state === "waiting",
  };
}

function PinnedLineMark({
  session,
  row,
  continuation,
}: {
  session: RelaySession;
  row: ChannelMessage;
  continuation?: boolean;
}) {
  const openPinned = useContext(OpenPinnedMessagesContext);
  const pins = usePinnedMessages(session, row.channelId);
  if (!pins.set.has(row.id)) return null;
  const mark =
    openPinned?.channelId === row.channelId ? (
      <span className={styles.pinnedMarker}>
        <IconButton
          size="xs"
          variant="glyph"
          data-message-pin=""
          aria-label="View pinned messages"
          title="View pinned messages"
          icon={<PinIcon size={12} aria-hidden="true" />}
          onClick={(event) => {
            event.stopPropagation();
            openPinned.open(row.channelId, event.currentTarget);
          }}
        />
      </span>
    ) : (
      <span
        className={styles.pinnedMarker}
        role="img"
        aria-label="Pinned"
        title="Pinned"
      >
        <PinIcon size={12} aria-hidden="true" />
      </span>
    );
  return continuation ? <div className={styles.byline}>{mark}</div> : mark;
}
