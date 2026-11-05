import { hostComposerProvenance } from "./mention-draft";
import { MessageLoading } from "./MessageLoading";
import { TypingIndicator } from "./TypingIndicator";
import { workflowLabel } from "../relay/workflow-attribution";
import { MessageEditScope } from "./MessageEditScope";
import { useReviewSidebarMotion } from "./use-review-sidebar-motion";
import { readReviewOrigin } from "./use-review-entrance";
import { VideoPlayer, videoTime } from "./VideoPlayer";
import { useMediaElementSource } from "./use-media-element-source";
import {
  PanelHeader,
  PanelHeaderLabel,
} from "../../shared/design-system/ui/PanelHeader";
import { Checkbox } from "../../shared/design-system/ui/Checkbox";
import { Button } from "../../shared/design-system/ui/Button";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import {
  SidebarIcon,
  ChatCircleIcon,
  CaretLeftIcon,
  CaretRightIcon,
} from "../../shared/design-system/icons/index";
import type { ConversationExtensions } from "../conversation/contracts";
import type { Attachment, ChannelMessage } from "../relay/contracts";
import { safeMessageUrl } from "../relay/message-content";
import type { RelaySession } from "../relay/session";
import type { ThreadView } from "../relay/threads";
import { compareMessages } from "../relay/message-order";
import { useProfileGeneration, useRowProfiles } from "../relay/react";
import { rowProfileIds } from "../relay/membership";
import { useChannelIdentityNames } from "../identity-names/react";
import { useKnownAgentPubkeys } from "../agents/use-known";
import { MessageComposer } from "./MessageComposer";
import { ImageReviewStage } from "./ImageReviewStage";
import { MessageRow, type MessageLinkOrigin } from "./MessageRow";
import { ReplyBranch } from "./ReplyBranch";
import { ReplySummary } from "./ReplySummary";
import { replyTree } from "./reply-tree";
import {
  activityPresentation,
  useActivityHistorySnapshot,
  useStableRowActivity,
} from "./activity-presentation";
import { parseMediaTimeReply } from "./media-timecode";
import { VideoReviewReactions } from "./VideoReviewReactions";
import styles from "./Messages.module.css";
import { MediaReviewFrame } from "./MediaReviewFrame";
import { ComposerScopeProvider } from "./composer-overlay";
import { avatarMedia } from "../../shared/avatar-source";
import { LinkThreadTabContext } from "../conversation/LinkLabelContext";

type MediaReviewViewerProps = {
  attachment: Attachment;
  initialAttachments?: readonly Attachment[] | undefined;
  extensions?: ConversationExtensions | undefined;
  session: RelaySession;
  scope: string;
  channelId: string;
  channelName: string;
  messageId: string;
  initialTime: number;
  hasComments?: boolean;
  restoreFocus?: RefObject<HTMLElement | null>;
  canOpenLink?: ((target: string) => boolean) | undefined;
  onOpenLink(url: string, origin?: MessageLinkOrigin): boolean;
  close(): void;
};

export function MediaReviewViewer(props: MediaReviewViewerProps) {
  const { session, channelId, messageId } = props;
  const [{ origin, readingAnchor }] = useState(() => {
    const opener =
      props.restoreFocus?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    return {
      origin: readReviewOrigin(opener),
      readingAnchor: firstVisibleMessageId(opener),
    };
  });
  const [active, setActive] = useState(() => ({
    attachment: props.attachment,
    initialTime: props.initialTime,
    request: 0,
  }));
  const [view, setView] = useState<ThreadView>();
  const [threadError, setThreadError] = useState<string>();
  useEffect(() => {
    try {
      const owned = session.thread(channelId, messageId, { exact: true });
      setThreadError(undefined);
      setView(owned);
      void owned.refresh();
      return () => owned.dispose();
    } catch (error) {
      setThreadError(String(error));
    }
  }, [session, channelId, messageId]);
  const activeProps = {
    ...props,
    origin,
    readingAnchor,
    attachment: active.attachment,
    initialTime: active.initialTime,
    selectionRequest: active.request,
    selectAttachment: (attachment: Attachment, initialTime: number) =>
      setActive((current) => ({
        attachment,
        initialTime,
        request: current.request + 1,
      })),
  };
  // The review's comment box is its own view's composer, not the page's.
  return (
    <ComposerScopeProvider local>
      <ResolvedReview {...activeProps} view={view} threadError={threadError} />
    </ComposerScopeProvider>
  );
}

/** The reader's place in the conversation the review opens over. */
function firstVisibleMessageId(opener: HTMLElement | null) {
  const scroller = opener?.closest<HTMLElement>("[data-message-scroller]");
  if (!scroller) return undefined;
  const top = scroller.getBoundingClientRect().top;
  return [...scroller.querySelectorAll<HTMLElement>("[data-message-id]")].find(
    (row) => row.getBoundingClientRect().bottom > top,
  )?.dataset.messageId;
}

type ActiveReviewProps = MediaReviewViewerProps & {
  origin: ReturnType<typeof readReviewOrigin>;
  readingAnchor: string | undefined;
  selectionRequest: number;
  selectAttachment(attachment: Attachment, initialTime: number): void;
};

const noThreadSubscription = () => () => {};
const noThreadSnapshot = () => undefined;
const stopSelectionScrollEvents = [
  "wheel",
  "touchstart",
  "pointerdown",
  "keydown",
  "focusin",
] as const;

function ResolvedReview({
  view,
  threadError,
  ...props
}: ActiveReviewProps & {
  view: ThreadView | undefined;
  threadError: string | undefined;
}) {
  const snapshot = useSyncExternalStore(
    view?.subscribe ?? noThreadSubscription,
    view?.snapshot ?? noThreadSnapshot,
    view?.snapshot ?? noThreadSnapshot,
  );
  useEffect(() => {
    if (snapshot?.status === "ready" && snapshot.canLoadMore)
      void view?.loadMore();
  }, [view, snapshot?.status, snapshot?.canLoadMore]);
  const knownRows = [
    snapshot?.root,
    snapshot?.target,
    ...(snapshot?.replies ?? []),
  ].filter((row): row is ChannelMessage => !!row);
  const attachmentAvailable = knownRows.some((row) =>
    row.attachments.some((item) => item.url === props.attachment.url),
  );
  const resolved = snapshot?.status === "ready" && !snapshot.error;
  const invalidated =
    snapshot?.targetStatus === "unavailable" ||
    (resolved && (!snapshot.root || !attachmentAvailable)) ||
    (!!snapshot?.error &&
      (snapshot.status === "idle" || (snapshot.limited && !knownRows.length)));
  const authoritative =
    resolved &&
    !!snapshot.root &&
    attachmentAvailable &&
    snapshot.targetStatus === "ready";
  // A retry clears the thread's error before it has fresh evidence. Keep an
  // invalidated viewer closed to its opener's stale media until re-admitted.
  const [blockedView, setBlockedView] = useState<ThreadView>();
  if (view && invalidated && blockedView !== view) setBlockedView(view);
  else if (authoritative && blockedView === view) setBlockedView(undefined);
  const galleryAttachments = attachmentAvailable
    ? knownRows.flatMap((row) => row.attachments)
    : props.initialAttachments;
  const pendingProps = { ...props, galleryAttachments };
  if (threadError) return <ReviewShell {...pendingProps} error={threadError} />;
  if (!view || !snapshot) return <ReviewShell {...pendingProps} loading />;
  if (invalidated || (blockedView === view && !authoritative))
    return (
      <ReviewShell
        {...props}
        error={
          snapshot.error ??
          (snapshot.root
            ? "Attachment unavailable."
            : "Original message unavailable.")
        }
        unavailable
        retry={view.refresh}
      />
    );
  if (snapshot.error)
    return (
      <ReviewShell
        {...pendingProps}
        error={snapshot.error}
        retry={view.refresh}
      />
    );
  if (snapshot.status === "loading" || snapshot.status === "idle")
    return <ReviewShell {...pendingProps} loading />;
  if (!snapshot.root)
    return (
      <ReviewShell
        {...props}
        error="Original message unavailable."
        unavailable
        retry={view.refresh}
      />
    );
  const seen = new Set<string>();
  const replies = [snapshot.target, ...snapshot.replies]
    .filter((row): row is NonNullable<typeof row> => {
      if (!row || row.id === snapshot.root?.id || seen.has(row.id))
        return false;
      seen.add(row.id);
      return true;
    })
    .sort(compareMessages);
  const threadRows = [snapshot.root, ...replies];
  return (
    <ReviewShell
      {...props}
      rootId={snapshot.root.id}
      editMessages={threadRows}
      replies={replies}
      limited={snapshot.limited}
      timecodesSeekable={props.attachment.kind === "video"}
    />
  );
}

function ReviewShell({
  attachment,
  galleryAttachments = [],
  extensions,
  session,
  scope,
  channelId,
  channelName,
  initialTime,
  hasComments = false,
  origin,
  readingAnchor,
  close,
  onOpenLink,
  canOpenLink,
  rootId,
  replies = [],
  editMessages = [],
  limited = false,
  timecodesSeekable = false,
  loading = false,
  unavailable = false,
  error,
  retry,
  restoreFocus,
  selectAttachment,
  selectionRequest,
}: ActiveReviewProps & {
  galleryAttachments?: readonly Attachment[] | undefined;
  rootId?: string;
  editMessages?: readonly ChannelMessage[];
  replies?: ReturnType<ThreadView["snapshot"]>["replies"];
  limited?: boolean;
  timecodesSeekable?: boolean;
  loading?: boolean;
  unavailable?: boolean;
  error?: string;
  retry?: () => void | Promise<void>;
}) {
  const source = session.media(attachment.url, undefined, channelId);
  // Listener unavailability is not a playback error the selection resets.
  const sourceUnavailable = useMediaElementSource(
    attachment.kind === "video" ? source : undefined,
  ).unavailable;
  const frame = useRef<HTMLElement>(null);
  // A followed comment link drops the explicit return target. useModalBoundary
  // overrides focus moved during the close only when restoreFocus?.current is
  // set, so a destination that takes focus as the review closes keeps it.
  const followed = useRef(false);
  const latestRestore = useRef(restoreFocus);
  latestRestore.current = restoreFocus;
  const [returnFocus] = useState(() => ({
    get current() {
      return followed.current ? null : (latestRestore.current?.current ?? null);
    },
  }));
  const retryThread = () => {
    // Refresh removes Retry while loading; keep keyboard input in the viewer.
    frame.current?.focus({ preventScroll: true });
    void retry?.();
  };
  const video = useRef<HTMLVideoElement>(null);
  const [commentsChoice, setCommentsOpen] = useState<boolean>();
  const [selectedImageUrl, setSelectedImageUrl] = useState(attachment.url);
  const commentsOpen =
    commentsChoice ?? (loading ? hasComments : replies.length > 0 || !!error);
  useEffect(() => {
    if (rootId && !loading)
      setCommentsOpen((choice) => choice ?? replies.length > 0);
  }, [rootId, loading, replies.length]);
  const prepareSidebarMotion = useReviewSidebarMotion(frame, commentsOpen);
  const [commentsMotion, setCommentsMotion] = useState(false);
  const selectionCounter = useRef(0);
  const [selectedComment, setSelectedComment] = useState<{
    id: string;
    attachmentUrl: string;
    request: number;
  }>();
  const [revealedBranch, setRevealedBranch] = useState<{
    id?: string | undefined;
    request: number;
  }>();
  const revealBranch = (id?: string) =>
    setRevealedBranch((current) => ({
      id,
      request: (current?.request ?? 0) + 1,
    }));
  const profiles = useRowProfiles(session.profiles, replies);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [includeTime, setIncludeTime] = useState(true);
  const mediaAttachments = useMemo(() => {
    const seen = new Set<string>();
    return [
      ...galleryAttachments,
      ...editMessages.flatMap((row) => row.attachments),
      attachment,
    ].filter(
      (item) =>
        (item.kind === "image" || item.kind === "video") &&
        !!safeMessageUrl(item.url) &&
        !seen.has(item.url) &&
        !!seen.add(item.url),
    );
  }, [attachment, editMessages, galleryAttachments]);
  const attachmentOwner = editMessages.find((row) =>
    row.attachments.some((item) => item.url === attachment.url),
  );
  const videoCount = mediaAttachments.filter(
    (item) => item.kind === "video",
  ).length;
  const ownerId = attachmentOwner?.id;
  // Stable across playback ticks, so the comment list below can skip them.
  const timecodeApplies = useCallback(
    (row: ChannelMessage) => {
      if (row.mediaTargetUrl) return row.mediaTargetUrl === attachment.url;
      if (videoCount === 1) return true;
      // Older timed replies were always rooted at the thread, so their exact
      // gallery target cannot be recovered. Preserve their previous broad
      // visibility instead of hiding them from reply-owned videos.
      if (row.replyParentId === rootId) return true;
      return row.replyParentId === ownerId;
    },
    [attachment.url, videoCount, rootId, ownerId],
  );
  const markers = timecodesSeekable
    ? replies.flatMap((row) => {
        const parsed = parseMediaTimeReply(row.forward?.note ?? row.content);
        if (!parsed || !timecodeApplies(row)) return [];
        const displayId = row.workflowOwnerId ?? row.authorId;
        const profile = profiles.get(displayId);
        const name = profile?.name ?? displayId.slice(0, 10);
        return [
          {
            id: row.id,
            seconds: parsed.anchor.seconds,
            label: parsed.label,
            text: parsed.content,
            author: row.workflowOwnerId ? workflowLabel(name) : name,
            picture: row.workflowOwnerId
              ? undefined
              : avatarMedia(profile?.picture, session.media),
          },
        ];
      })
    : [];
  const mixedGallery =
    mediaAttachments.length > 1 &&
    mediaAttachments.some((item) => item.kind === "video");
  const displayedAttachment =
    !mixedGallery && attachment.kind === "image"
      ? (mediaAttachments.find((item) => item.url === selectedImageUrl) ??
        attachment)
      : attachment;
  const displayedOwner = editMessages.find((row) =>
    row.attachments.some((item) => item.url === displayedAttachment.url),
  );
  if (
    selectedComment &&
    selectedComment.attachmentUrl !== displayedAttachment.url
  )
    setSelectedComment(undefined);
  const activeSelectedComment =
    selectedComment?.attachmentUrl === displayedAttachment.url
      ? selectedComment
      : undefined;
  const mediaTitle =
    displayedAttachment.name?.trim() ||
    (displayedAttachment.kind === "video" ? "Video" : "Image");
  const mediaIndex = mediaAttachments.findIndex(
    (item) => item.url === attachment.url,
  );
  const navigateMedia = (direction: -1 | 1) => {
    const next = mediaAttachments[mediaIndex + direction];
    if (next) {
      video.current?.pause();
      // The stage may unmount and an end-arrow may become disabled.
      // Keep subsequent keyboard events inside the surviving dialog.
      frame.current?.focus({ preventScroll: true });
      selectAttachment(next, 0);
    }
  };
  const [mediaFailed, setMediaFailed] = useState(false);
  // selectionRequest intentionally re-applies a seek when the same URL/time is selected again.
  useEffect(() => {
    void selectionRequest;
    setMediaFailed(false);
    setSelectedImageUrl(attachment.url);
    const seconds = Math.max(0, initialTime);
    const element = video.current;
    if (attachment.kind !== "video" || !element) {
      setCurrentTime(seconds);
      return;
    }
    const apply = () => {
      if (!video.current) return;
      video.current.currentTime = seconds;
      setCurrentTime(video.current.currentTime);
    };
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA) apply();
    else element.addEventListener("loadedmetadata", apply, { once: true });
    return () => element.removeEventListener("loadedmetadata", apply);
  }, [attachment.url, attachment.kind, initialTime, selectionRequest]);
  // Stable: only refs and a state setter, so playback ticks don't reach the list.
  const seek = useCallback((seconds: number) => {
    if (!video.current) return;
    const duration = video.current.duration;
    video.current.currentTime = Math.max(
      0,
      Math.min(seconds, Number.isFinite(duration) ? duration : seconds),
    );
    setCurrentTime(video.current.currentTime);
    video.current.dispatchEvent(new Event("timeupdate"));
    void video.current.play().catch(() => {});
  }, []);
  return (
    <MediaReviewFrame
      title={mediaTitle}
      label={attachment.kind === "video" ? "Video review" : "Image viewer"}
      isVideo={attachment.kind === "video"}
      video={video}
      frame={frame}
      origin={origin}
      canReturnToOrigin={
        selectionRequest === 0 && selectedImageUrl === attachment.url
      }
      commentsOpen={commentsOpen}
      commentsMotion={commentsMotion}
      restoreFocus={returnFocus}
      close={close}
      navigate={mixedGallery ? navigateMedia : undefined}
      actions={
        <>
          {mixedGallery && (
            <div className={styles.imageReviewSwitcher}>
              <IconButton
                size="compact"
                aria-label="Previous media"
                disabled={mediaIndex <= 0}
                onClick={() => navigateMedia(-1)}
                icon={<CaretLeftIcon size={20} />}
              />
              <span aria-live="polite" aria-atomic="true">
                {mediaIndex + 1} / {mediaAttachments.length}
              </span>
              <IconButton
                size="compact"
                aria-label="Next media"
                disabled={mediaIndex >= mediaAttachments.length - 1}
                onClick={() => navigateMedia(1)}
                icon={<CaretRightIcon size={20} />}
              />
            </div>
          )}
          <IconButton
            size="compact"
            aria-label={commentsOpen ? "Hide comments" : "Show comments"}
            aria-pressed={commentsOpen}
            onClick={(event) => {
              prepareSidebarMotion(event.detail > 0);
              setCommentsMotion(event.detail > 0);
              setCommentsOpen(!commentsOpen);
            }}
            icon={<SidebarIcon size={20} />}
          />
        </>
      }
      sidebar={
        <aside
          data-review-chrome=""
          className={styles.mediaReviewConversation}
          inert={!commentsOpen}
          aria-hidden={!commentsOpen || undefined}
          aria-label="Media comments"
          data-attachment-drop-zone=""
        >
          <div className={styles.mediaReviewConversationContent}>
            <div className={styles.mediaReviewThreadHeading}>
              <PanelHeader
                variant="compact"
                title={
                  <PanelHeaderLabel
                    title="Comments"
                    icon={<ChatCircleIcon size={20} />}
                  />
                }
                actions={
                  rootId ? (
                    <span className={styles.mediaReviewCommentCount}>
                      {replies.length}
                    </span>
                  ) : undefined
                }
              />
            </div>
            {rootId && source ? (
              <MessageEditScope>
                <ReviewComments
                  key={rootId}
                  channelId={channelId}
                  threadRootId={rootId}
                  attachmentOwnerId={
                    displayedOwner?.id !== rootId
                      ? displayedOwner?.id
                      : undefined
                  }
                  selectedComment={activeSelectedComment}
                  revealedBranch={revealedBranch}
                  readingAnchor={readingAnchor}
                  replies={replies}
                  loadedRows={editMessages}
                  limited={limited}
                  session={session}
                  scope={scope}
                  extensions={extensions}
                  canOpenLink={canOpenLink}
                  onOpenLink={onOpenLink}
                  restoreFocus={restoreFocus}
                  close={() => {
                    followed.current = true;
                    close();
                  }}
                  selectAttachment={selectAttachment}
                  canSeekTimecode={timecodeApplies}
                  {...(attachment.kind === "video" && timecodesSeekable
                    ? { seek }
                    : {})}
                />
                {attachment.kind === "video" && (
                  <div className={styles.mediaReviewTimeOption}>
                    <span>{videoTime(currentTime)}</span>
                    <Checkbox
                      label="Comment at current frame"
                      checked={includeTime}
                      onCheckedChange={setIncludeTime}
                    />
                  </div>
                )}
                <div
                  className={styles.mediaReviewComposer}
                  onFocusCapture={() => {
                    if (attachment.kind === "video") video.current?.pause();
                  }}
                >
                  <MessageComposer
                    evidenceOwner={hostComposerProvenance}
                    shown={commentsOpen}
                    extensions={extensions}
                    session={session}
                    scope={scope}
                    channelId={channelId}
                    channelName={channelName}
                    threadRootId={rootId}
                    editMessages={editMessages}
                    onSend={() =>
                      revealBranch(
                        attachment.kind === "video" &&
                          includeTime &&
                          attachmentOwner &&
                          attachmentOwner.id !== rootId
                          ? attachmentOwner.id
                          : undefined,
                      )
                    }
                    {...(attachment.kind === "video" && includeTime
                      ? {
                          mediaTimeSeconds: currentTime,
                          replyParentId: attachmentOwner?.id ?? rootId,
                          mediaTargetUrl: attachment.url,
                        }
                      : {})}
                    hideMediaTimeIndicator
                  />
                </div>
              </MessageEditScope>
            ) : !error ? (
              <MessageLoading label="Loading comments…" />
            ) : (
              <p className={styles.empty} role="alert">
                {error}
                {retry && !unavailable && (
                  <Button size="sm" type="button" onClick={retryThread}>
                    Retry
                  </Button>
                )}
              </p>
            )}
          </div>
        </aside>
      }
    >
      {(!source &&
        (attachment.kind === "video" || mediaAttachments.length < 2)) ||
      unavailable ||
      sourceUnavailable ||
      mediaFailed ? (
        <p
          className={styles.mediaReviewUnavailable}
          role={error ? "alert" : "status"}
        >
          {error ?? (loading ? "Loading media…" : "Media unavailable")}
          {retry && unavailable && (
            <Button size="sm" type="button" onClick={retryThread}>
              Retry
            </Button>
          )}
        </p>
      ) : attachment.kind === "video" && source ? (
        <VideoPlayer
          key={source}
          attachmentUrl={attachment.url}
          downloadName={attachment.name ?? ""}
          videoRef={video}
          source={source}
          poster={
            (selectionRequest === 0 ? origin?.poster : undefined) ??
            (attachment.previewUrl
              ? session.media(attachment.previewUrl, undefined, channelId)
              : undefined)
          }
          initialTime={initialTime}
          markers={markers}
          onMarker={(id) => {
            selectionCounter.current += 1;
            setSelectedComment({
              id,
              attachmentUrl: displayedAttachment.url,
              request: selectionCounter.current,
            });
            setCommentsOpen(true);
          }}
          onError={() => setMediaFailed(true)}
          onTime={setCurrentTime}
        >
          {rootId && (
            <VideoReviewReactions
              session={session}
              scope={scope}
              channelId={channelId}
              rootId={rootId}
              replyParentId={attachmentOwner?.id ?? rootId}
              mediaTargetUrl={attachment.url}
              videoRef={video}
              extensions={extensions}
              onSend={() =>
                revealBranch(
                  attachmentOwner && attachmentOwner.id !== rootId
                    ? attachmentOwner.id
                    : undefined,
                )
              }
            />
          )}
        </VideoPlayer>
      ) : (
        <ImageReviewStage
          key={mixedGallery ? attachment.url : "images"}
          attachments={
            mixedGallery
              ? [attachment]
              : mediaAttachments.filter((item) => item.kind === "image")
          }
          selectedUrl={mixedGallery ? attachment.url : selectedImageUrl}
          select={setSelectedImageUrl}
          media={(url, size) => session.media(url, size, channelId)}
          onOpenLink={onOpenLink}
        />
      )}
    </MediaReviewFrame>
  );
}

const ReviewComments = memo(function ReviewComments({
  channelId,
  threadRootId,
  attachmentOwnerId,
  replies,
  loadedRows,
  selectedComment,
  revealedBranch,
  readingAnchor,
  limited,
  session,
  scope,
  extensions,
  canOpenLink,
  onOpenLink,
  restoreFocus,
  close,
  seek,
  canSeekTimecode,
  selectAttachment,
}: {
  channelId: string;
  threadRootId: string;
  attachmentOwnerId?: string | undefined;
  replies: ReturnType<ThreadView["snapshot"]>["replies"];
  loadedRows: readonly ChannelMessage[];
  selectedComment?: { id: string; request: number } | undefined;
  revealedBranch?: { id?: string | undefined; request: number } | undefined;
  readingAnchor: string | undefined;
  limited: boolean;
  session: RelaySession;
  scope: string;
  extensions?: ConversationExtensions | undefined;
  canOpenLink: ((target: string) => boolean) | undefined;
  onOpenLink(url: string, origin?: MessageLinkOrigin): boolean;
  restoreFocus: RefObject<HTMLElement | null> | undefined;
  close(): void;
  seek?: (seconds: number) => void;
  canSeekTimecode(row: ChannelMessage): boolean;
  selectAttachment(attachment: Attachment, initialTime: number): void;
}) {
  const profiles = useRowProfiles(session.profiles, replies);
  const agentPubkeys = useKnownAgentPubkeys(session, profiles);
  const activitySnapshot = useActivityHistorySnapshot(
    session.agentActivity,
    channelId,
  );
  const stableActivity = useStableRowActivity(replies);
  const resolveName = useChannelIdentityNames(session, channelId);
  const tree = useMemo(
    () => replyTree(replies, threadRootId),
    [replies, threadRootId],
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const anchorLoaded = replies.some((row) => row.id === readingAnchor);
  const comments = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const selectionScroll = useRef<{
    request: number | undefined;
    parent: string | undefined;
    stopped: boolean;
    teardown?: (() => void) | undefined;
  }>({ request: undefined, parent: undefined, stopped: false });
  const anchorScroll = useRef<{
    anchor: string | undefined;
    parent: string | undefined;
    placed: boolean;
    stopped: boolean;
  }>({ anchor: undefined, parent: undefined, placed: false, stopped: false });
  // Auto-expand each trigger's ancestors as they arrive (owning attachment,
  // reading anchor, timeline marker, or newly sent nested reply) without
  // fighting a manual collapse.
  const revealed = useRef({
    owner: { key: undefined as string | undefined, ids: new Set<string>() },
    anchor: { key: undefined as string | undefined, ids: new Set<string>() },
    selection: { key: undefined as number | undefined, ids: new Set<string>() },
    sent: { key: undefined as number | undefined, ids: new Set<string>() },
  });
  useLayoutEffect(() => {
    const state = revealed.current;
    // Tear down any previous selection scroll observer before branch expansion
    // resizes the list (for example after switching attachments or sending).
    if (
      selectionScroll.current.request !== undefined &&
      selectionScroll.current.request !== selectedComment?.request
    ) {
      selectionScroll.current.teardown?.();
    }
    if (revealedBranch && state.sent.key !== revealedBranch.request) {
      if (selectionScroll.current.request === selectedComment?.request)
        selectionScroll.current.stopped = true;
      selectionScroll.current.teardown?.();
      anchorScroll.current.stopped = true;
    }
    const next: string[] = [];
    const reveal = <Key extends string | number>(
      track: { key: Key | undefined; ids: Set<string> },
      key: Key | undefined,
      ids: readonly string[],
    ) => {
      if (track.key !== key) {
        track.key = key;
        track.ids = new Set();
      }
      if (key === undefined) return;
      for (const id of ids) {
        if (!track.ids.has(id)) {
          track.ids.add(id);
          next.push(id);
        }
      }
    };
    reveal(
      state.owner,
      attachmentOwnerId,
      attachmentOwnerId
        ? [
            ...tree.ancestors(attachmentOwnerId),
            ...(tree.children.get(attachmentOwnerId)?.length
              ? [attachmentOwnerId]
              : []),
          ]
        : [],
    );
    reveal(
      state.anchor,
      anchorLoaded ? readingAnchor : undefined,
      anchorLoaded && readingAnchor ? tree.ancestors(readingAnchor) : [],
    );
    reveal(
      state.selection,
      selectedComment?.request,
      selectedComment ? tree.ancestors(selectedComment.id) : [],
    );
    reveal(
      state.sent,
      revealedBranch?.request,
      revealedBranch?.id
        ? (() => {
            const ancestors = tree.ancestors(revealedBranch.id);
            return ancestors.length ? ancestors : [revealedBranch.id];
          })()
        : [],
    );
    if (!next.length) return;
    setExpanded((current) =>
      next.every((id) => current.has(id))
        ? current
        : new Set([...current, ...next]),
    );
  }, [
    attachmentOwnerId,
    readingAnchor,
    anchorLoaded,
    selectedComment,
    revealedBranch,
    tree,
  ]);
  const selectedLoaded =
    !!selectedComment && replies.some((row) => row.id === selectedComment.id);
  const selectedParent = selectedComment
    ? tree.parents.get(selectedComment.id)
    : undefined;
  const selectedVisible =
    selectedLoaded &&
    tree.ancestors(selectedComment.id).every((id) => expanded.has(id));
  useEffect(() => {
    const section = comments.current;
    const state = selectionScroll.current;
    const sameRequest =
      !!selectedComment && state.request === selectedComment.request;
    if (!selectedVisible) {
      if (sameRequest && state.parent === selectedParent) state.stopped = true;
      return;
    }
    if (!selectedComment || !section || (sameRequest && state.stopped)) return;
    const selector = `[data-review-comment="${CSS.escape(selectedComment.id)}"]`;
    if (!section.querySelector(selector)) return;
    state.request = selectedComment.request;
    state.parent = selectedParent;
    state.stopped = false;
    let observer: ResizeObserver | undefined;
    const teardown = () => {
      observer?.disconnect();
      observer = undefined;
      for (const type of stopSelectionScrollEvents)
        section.removeEventListener(type, stopByUser);
      if (state.teardown === teardown) state.teardown = undefined;
    };
    const stopByUser = () => {
      state.stopped = true;
      teardown();
    };
    const scrollToTarget = () => {
      const target = section.querySelector<HTMLElement>(selector);
      if (!target) {
        teardown();
        return;
      }
      target.scrollIntoView?.({ block: "nearest" });
    };
    scrollToTarget();
    // Media without declared dimensions in any expanded branch can load after
    // the first scroll and shift the selected comment. Stop signals tear down
    // the observer before focus, keyboard, pointer, or wheel input acts.
    const list = listRef.current;
    if (typeof ResizeObserver === "undefined" || !list) return;
    state.teardown = teardown;
    observer = new ResizeObserver(scrollToTarget);
    observer.observe(list);
    for (const type of stopSelectionScrollEvents)
      section.addEventListener(type, stopByUser, { passive: true });
    return teardown;
  }, [selectedComment, selectedParent, selectedVisible]);
  // Open where the reader was in the thread behind the review. Replies load in
  // pages, so place the anchor once it arrives and re-place if a later page
  // reparents it under an older parent before the reader scrolls or selects.
  const anchorParent = readingAnchor
    ? tree.parents.get(readingAnchor)
    : undefined;
  const anchorVisible =
    anchorLoaded &&
    !!readingAnchor &&
    tree.ancestors(readingAnchor).every((id) => expanded.has(id));
  useEffect(() => {
    const section = comments.current;
    if (!readingAnchor || !section) return;
    const stop = () => {
      anchorScroll.current.stopped = true;
      for (const type of stopSelectionScrollEvents)
        section.removeEventListener(type, stop);
    };
    if (selectedComment) {
      stop();
      return;
    }
    if (anchorScroll.current.stopped) return;
    for (const type of stopSelectionScrollEvents)
      section.addEventListener(type, stop, { passive: true });
    return () => {
      for (const type of stopSelectionScrollEvents)
        section.removeEventListener(type, stop);
    };
  }, [readingAnchor, selectedComment]);
  useLayoutEffect(() => {
    const section = comments.current;
    const state = anchorScroll.current;
    if (state.anchor !== readingAnchor) {
      state.anchor = readingAnchor;
      state.parent = undefined;
      state.placed = false;
      state.stopped = false;
    }
    if (!anchorVisible) {
      if (state.placed && state.parent === anchorParent) state.stopped = true;
      return;
    }
    if (
      !section ||
      !readingAnchor ||
      state.stopped ||
      selectedComment ||
      (state.placed && state.parent === anchorParent)
    )
      return;
    const row = section.querySelector(
      `[data-review-comment="${CSS.escape(readingAnchor)}"]`,
    );
    if (!row) return;
    state.placed = true;
    state.parent = anchorParent;
    section.scrollTop +=
      row.getBoundingClientRect().top - section.getBoundingClientRect().top;
  }, [readingAnchor, anchorParent, anchorVisible, selectedComment]);
  const authors = [...new Set(replies.flatMap(rowProfileIds))].sort().join(":");
  const profileGeneration = useProfileGeneration(session.profiles);
  useEffect(() => {
    void profileGeneration;
    if (authors)
      void session.profiles
        .ensure(authors.split(":"), "background")
        .catch(() => {});
  }, [session.profiles, authors, profileGeneration]);
  const activityByLevel = useMemo(() => {
    const map = new Map<
      string | undefined,
      ReturnType<typeof activityPresentation>
    >();
    const compute = (parent: string | undefined) => {
      const siblings = tree.children.get(parent);
      if (!siblings?.length) return;
      map.set(
        parent,
        activityPresentation(
          siblings,
          activitySnapshot,
          agentPubkeys,
          parent ?? threadRootId,
          (failure) => !tree.children.get(failure.id)?.length,
          loadedRows,
        ),
      );
    };
    compute(undefined);
    for (const id of expanded) compute(id);
    return map;
  }, [
    tree,
    expanded,
    activitySnapshot,
    agentPubkeys,
    threadRootId,
    loadedRows,
  ]);
  const topLevel = tree.children.get(undefined) ?? [];
  const lastTop = topLevel.at(-1);
  const lastVisible =
    lastTop && expanded.has(lastTop.id)
      ? (tree.children.get(lastTop.id)?.at(-1) ?? lastTop)
      : lastTop;
  function renderReplies(parent: string | undefined, depth = 0): ReactNode {
    const siblings = tree.children.get(parent) ?? [];
    const activity = activityByLevel.get(parent);
    // A working step joins the group above only when that row is its agent's
    // own comment with no branch beneath it. Earlier steps are history lines
    // here, not part of one group, so a step under one is named on its own.
    const stacks = (at: number) => {
      const previous = siblings[at - 1];
      const step = activity?.byRow.get(siblings[at]?.id ?? "");
      return (
        !!step?.active &&
        step.container === "bubble" &&
        !activity?.byRow.has(previous?.id ?? "") &&
        !tree.children.get(previous?.id ?? "")?.length
      );
    };
    return siblings.map((row, index) => {
      const recorded = activity?.byRow.get(row.id);
      const children = tree.children.get(row.id) ?? [];
      // Day dividers mark only the top level; a branch's replies can be newer
      // than the next top-level sibling.
      const day =
        depth === 0 &&
        (index === 0 ||
          new Date(
            (siblings[index - 1]?.createdAt ?? 0) * 1000,
          ).toDateString() !== new Date(row.createdAt * 1000).toDateString());
      return (
        <li
          key={row.id}
          className={styles.replyItem}
          data-reply-continuation={stacks(index) || undefined}
        >
          <ReplyBranch
            message={(summary) => (
              <MessageRow
                branchSummary={summary}
                row={row}
                recordedActivity={stableActivity.activity(
                  row.id,
                  recorded,
                  // A working step is this thread's indicator, laid out like
                  // one. Finished steps stay quiet history lines.
                  !recorded?.active
                    ? "history"
                    : stacks(index)
                      ? "bubble"
                      : "standalone",
                )}
                stackNext={stacks(index + 1)}
                smallAvatar
                extensions={extensions}
                session={session}
                scope={scope}
                profile={profiles.get(row.authorId)}
                agentPubkeys={agentPubkeys}
                media={session.media}
                canOpenLink={canOpenLink}
                onOpenLink={(url, origin) =>
                  leave(onOpenLink(url, { ...origin, returnFocus: opener() }))
                }
                day={day}
                retry={session.messages.retry}
                onOpenMediaReview={(_rowId, attachment, seconds) =>
                  selectAttachment(attachment, seconds)
                }
                {...(seek && canSeekTimecode(row) ? { onMediaTime: seek } : {})}
              />
            )}
            messageProps={{
              className: styles.mediaReviewComment,
              "data-review-comment": row.id,
              "data-selected": selectedComment?.id === row.id || undefined,
              // Row spacing follows this grouping, not the rows drawn inside.
              "data-stack-previous": stacks(index) || undefined,
              "data-stack-next": stacks(index + 1) || undefined,
            }}
            layout="thread"
            hasReplies={children.length > 0}
            label={`View ${children.length} ${children.length === 1 ? "reply" : "replies"}`}
            summary={
              <ReplySummary
                count={children.length}
                participants={[
                  ...new Set(children.map((reply) => reply.authorId).reverse()),
                ]}
                profiles={profiles}
                agentPubkeys={agentPubkeys}
                resolveName={resolveName}
                media={session.media}
              />
            }
            depth={depth}
            open={expanded.has(row.id)}
            onExpand={() =>
              setExpanded((current) => new Set([...current, row.id]))
            }
            collapseLabel={`Collapse ${children.length} ${children.length === 1 ? "reply" : "replies"}`}
            onCollapse={() =>
              setExpanded(
                (current) =>
                  new Set([...current].filter((id) => id !== row.id)),
              )
            }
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
  const opener = () => restoreFocus?.current ?? undefined;
  const openThreadTab = useContext(LinkThreadTabContext);
  // Following a comment link leaves the review, as a link leaves a dialog: the
  // host shows the destination, then the review closes. A refusal keeps it.
  const leave = (opened: boolean) => {
    if (opened) close();
    return opened;
  };
  return (
    <LinkThreadTabContext
      value={
        openThreadTab &&
        ((channel, message, root) =>
          leave(openThreadTab(channel, message, root, opener())))
      }
    >
      <section
        ref={comments}
        data-message-scroller
        className={styles.mediaReviewThread}
        aria-label="Media comments"
      >
        {topLevel.length > 0 && (
          <ol ref={listRef} className={styles.threadList}>
            {renderReplies(undefined)}
          </ol>
        )}
        <TypingIndicator
          session={session}
          channelId={channelId}
          threadRootId={threadRootId}
          audience="agents"
          inFlow
          previousAuthor={lastVisible?.authorId}
        />
        {!replies.length && (
          <p className={styles.threadNote}>
            No comments yet. Add the first below.
          </p>
        )}
        {limited && (
          <p className={styles.threadNote}>Thread history limit reached.</p>
        )}
      </section>
    </LinkThreadTabContext>
  );
});
