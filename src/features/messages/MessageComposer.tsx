import { createPortal } from "react-dom";
import { ForwardDisclosure } from "./ForwardDisclosure";
import { pastedForward } from "./forward-clipboard";
import {
  pageComposerDefault,
  usePluginComposerDefault,
} from "./composer-default";
import { ComposerForward, useComposerForward } from "./ComposerForward";
import { draftEditorId, traceDraft } from "../../shared/draft-diagnostics";
import {
  soloModelPicksKey,
  confirmedSoloModelPicks,
  parseSoloModelPicks,
  readSoloModelPicks,
  dropSoloModelPicks,
  rememberSoloModelPicks,
  type SavedSoloModelPicks,
  updateSoloModelPicks,
} from "./solo-model-picks";
import { subscribeModelPicks } from "./solo-model-picks-storage";
import { useChatLinkSharing } from "./useChatLinkSharing";
import {
  draftGif,
  useGifDraftPreview,
} from "../../bundled/emoji/GifDraftPreview";
import { accentButtonStyle } from "../../shared/theme/accent";
import { restoreChatLinks } from "./composer-chat-cards";
import { pastedFiles } from "./composer-clipboard";
import { readUnexposedClipboardImage } from "./native-clipboard-image";
import { pastedMentionResolver } from "./pasted-mentions";
import { chatLinkIds } from "./chat-cards";
import { useConversationPresentation } from "../conversation/ConversationPresentation";
import { TypingPresentation } from "../conversation/typing-presentation";
import { useTypingBroadcast } from "./useTypingBroadcast";
import { TypingIndicator } from "./TypingIndicator";
import { useComposerDockRef, useComposerScope } from "./composer-overlay";
import { useComposerWrites } from "./composer-writes";
import { LayerAddressContext, layerInView } from "./view-layer";
import { retireReplyTarget, threadDraftKey } from "./reply-target";
import { useEffectEvent } from "react";
import { useMessageEditScope } from "./MessageEditScope";
import { selectNewestMessage } from "./message-selection";
import { useMessageDeletion } from "./MessageManagement";
import { animate, useReducedMotion } from "motion/react";
import {
  ToastNotice,
  useToastNotification,
} from "../../shared/design-system/ui/Toast";
import { writeClipboardText } from "../../shared/clipboard";
import {
  AddressedAgentsContext,
  SelectedMentionContext,
} from "./selected-mention-context";
import { DraftMentionRoster } from "./draft-mention-roster";
import {
  allowsOutsideMentions,
  directMessageAddsAgents,
  FixedDirectMessage,
  outsideMentionReferences,
  pickedAgents,
  mentionAdmission,
  mentionChannel,
  pastedMentionRecipient,
} from "./mention-admission";
import { rememberMention } from "./mention-history";
import {
  composerChips,
  readComposerSnapshot,
  composerMarkdownContext,
  markdownRanges,
} from "./composer-document";
import { useMessageEdit, lastEditableMessage } from "./useMessageEdit";
import { editMentionText, messageEditText } from "./message-edit";
import { MEDIA_TARGET_TAG, type ChannelMessage } from "../relay/contracts";
import { useListedChannel } from "../relay/listed-channel";
import { FileDropOverlay } from "./FileDropOverlay";
import { useFileDrop } from "./use-file-drop";
import { Button } from "../../shared/design-system/ui/Button";
import { Checkbox } from "../../shared/design-system/ui/Checkbox";
import { LoadingRegion } from "../../shared/design-system/ui/LoadingRegion";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { useBringAgents } from "./useBringAgents";
import { useOutsideMentions } from "./useOutsideMentions";
import { OutsideReferenceNotice } from "./OutsideReferenceNotice";
import { ComposerRecoveryNotice } from "./ComposerRecoveryNotice";
import { useOldAgentMentions } from "./useOldAgentMentions";
import { useKnownAgentPubkeys } from "../agents/use-known";
import { knownAgentPubkeys } from "../agents/known";
import {
  latestOwnMessage,
  rememberedMentions,
  seedAgents,
  seedEvidenceSettled,
  seedMentions,
} from "./remembered-mentions";
import { rememberAgentsPreference } from "./mention-preferences";
import { useSendWithModEnterPreference } from "./send-key-preference";
import { useEditWithUpArrowPreference } from "./edit-key-preference";
import { matches } from "../shortcuts/bindings";
import { isApplePlatform } from "../shortcuts/format";
import { firstAvailable, useStandingAgents } from "../solo/default-agent";
import { soloAudience } from "../solo/recipients";
import { agentUnavailable } from "../agents/choices";
import { useAgentChoices } from "../agents/use-choices";
import {
  soloAgentsOnly,
  soloHasPeople,
  soloRoster,
  useSoloMembers,
} from "../solo/people";
import {
  ArrowUpIcon,
  ChatCircleIcon,
  LockIcon,
  PaperclipIcon,
  PencilSimpleIcon,
  XIcon,
} from "../../shared/design-system/icons/index";
import { channelIcon } from "../channels/channel-icon";
import { channelIconClass } from "../../shared/inline-reference";
import { useVoiceCapture } from "./useVoiceCapture";
import { registerPendingSave, useUnsavedEdits } from "./unsaved-edits";
import { ComposerAttachments } from "./ComposerAttachments";
import { ComposerLinkPreviews, useSettledLinks } from "./ComposerLinkPreviews";
import {
  attachmentDraft,
  MAX_ATTACHMENT_FILES,
  unsupportedTypes,
  uploadedItem,
  useAttachmentDraft,
  type AttachmentDraft,
} from "./attachment-draft";
import {
  sendInBackground,
  useBackgroundSendPending,
} from "./background-upload";
import { BackgroundUploadStatus } from "./BackgroundUploadStatus";
import { splitPartition } from "../relay/partition";
import { selectProfiles } from "../relay/profile-selection";
import {
  attachmentMarkdown,
  imetaAttachments,
  validateUploadResult,
  type UploadedAttachment,
} from "../relay/attachments";
import {
  useContext,
  useEffect,
  useCallback,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { fullSession, type ComposerSession } from "./composer-session";
import { sendWithOwnerMentions } from "../relay/owner-mentions";
import {
  draftTokens,
  MESSAGE_TOKENS_TAG,
  messageTokenTags,
  readMessageTokens,
  signMessageTokens,
} from "./message-tokens";
import type { RelaySession } from "../relay/session";
import {
  conflictDraftKey,
  draftRetirementCursor,
  draftWasRetired,
  parseDraftView,
  readView,
  writeView,
  viewRevision,
  viewScopePurgeToken,
  replaceView,
  replaceViewRevision,
  retireViewDraft,
  subscribeView,
} from "../../shared/view-state";
import styles from "./Messages.module.css";
import { messageViewKey } from "./view-key";
import { isEmojiOnly, usesLargeEmojiPresentation } from "./emoji-size";
import {
  legacyFollowupDraft,
  MAX_DRAFT_GIFS,
  mentionBoundary,
  mentionDraft,
  editorMention,
  hasHumanMentionSelection,
  hostComposerProvenance,
  stageableGif,
  type MentionDraft,
  type MentionRecipient,
} from "./mention-draft";
import { useShowingDraft } from "./draft-places";
import { normalizeName } from "../search/person-match";
import { ComposerAccessories } from "../conversation/ComposerAccessories";
import { ComposerTools } from "../conversation/ComposerTools";
import { ComposerLinkDialog } from "./ComposerLinkDialog";
import { ComposerLinkMenu } from "./ComposerLinkMenu";
import { ComposerFormattingTools } from "./ComposerFormattingTools";
import { useMarkdownAsTypedPreference } from "./markdown-input-preference";
import { AgentsContext, useSessionState } from "../agents/react";
import { ComposerModels, type DraftPicks } from "./ComposerModels";
import type { MentionPicks } from "../relay/messages";
import type {
  ConversationExtensions,
  CompletionPending,
  CompletionQuery,
  CompletionResolution,
  ComposerObservation,
  ComposerChip,
  ComposerResource,
} from "../conversation/contracts";
import { pluginChip } from "./ComposerPluginChip";
import { composerToken, type ComposerToken } from "./composer-token";
import { ComposerCompletions } from "../conversation/ComposerCompletions";
import {
  chosenWorkspace,
  WorkspaceCompletion,
  type WorkspaceCompletionTarget,
} from "../conversation/workspace-completion";
import {
  MENTION_RESOLVE_TIMEOUT_MS,
  type HostCompletionEdit,
} from "../conversation/completion";
import { useCompletionEditor } from "../conversation/useCompletionEditor";
import { ComposerAnnotators } from "../conversation/ComposerAnnotators";
import { AnnotationMenu } from "./AnnotationMenu";
import type { AnnotationMenuRequest } from "./composer-dom";
import { formatMediaTime, mediaTimeReply } from "./media-timecode";
import { RichComposerInput } from "./RichComposerInput";
import type { MessageLinkOrigin } from "./MessageRow";
import { composerMarkdown } from "./composer-markdown";
import type {
  ComposerInputElement,
  ComposerLinkEdit,
  ComposerFormat,
} from "./composer-dom";
import { TargetOpenerProvider } from "../conversation/opener";
import { channelText } from "../channels/channel-icon";
import { avatarMedia } from "../../shared/avatar-source";
import { followUpBehaviorPreference } from "./follow-up-preference";
import { followUpQueue } from "./follow-up-queue";
import { followUpMessage } from "./follow-up-message";
import { heldBySendGate } from "./outgoing-message";
import { QueuedFollowUps } from "./QueuedFollowUps";
import {
  carryHeldDraft,
  endRelease,
  StillHeld,
  useReplyHold,
} from "./reply-hold";
import {
  ComposerScheduledBar,
  requestScheduledEdit,
  SchedulePopover,
  ScheduleSend,
  sendTimePhrase,
  useScheduledEditRequest,
} from "./ScheduleSend";
import { foldMessages } from "../relay/fold";
import {
  ScheduleUnconfirmed,
  type ScheduledSend,
} from "../relay/scheduled-sends";

const noChannels: ReturnType<ComposerSession["channels"]["list"]> = {
  status: "idle",
  channels: [],
};
const noSubscription = () => () => {};
const noAgents: readonly string[] = [];
const cannotOpen = () => false;

type DraftSaveResult = "saved" | "changed" | "failed";
type FlushDraft = () => DraftSaveResult | undefined;
const pendingDraftSaves = new Map<string, Set<FlushDraft>>();

function registerDraftSave(key: string, flush: FlushDraft) {
  let pending = pendingDraftSaves.get(key);
  if (!pending) {
    pending = new Set();
    pendingDraftSaves.set(key, pending);
  }
  pending.add(flush);
  return () => {
    pending.delete(flush);
    if (!pending.size) pendingDraftSaves.delete(key);
  };
}

// Held draft keys whose composer had focus when the hold released.
const typingThroughRelease = new Set<string>();

/** Operations that retire or replace a saved draft must see pending edits. */
export function flushPendingDraft(scope: string, key: string) {
  for (const flush of pendingDraftSaves.get(`${scope}:${key}`) ?? []) {
    const result = flush();
    if (result === "changed" || result === "failed") return false;
  }
  return true;
}

type AcceptedDraft = {
  next: MentionDraft;
  revision: string | null | undefined;
  retirementCursor: number | undefined;
  retiredByOwner?: boolean;
  /** The accepted message, once published. A background send clears its
   * draft first, so its cleanup may run before the id is known. */
  sent?: string;
};
// Failed post-acceptance cleanup survives composer remounts within this session.
// This is recovery evidence only, not another persistent draft inventory.
const acceptedDrafts = new WeakMap<
  ComposerSession,
  Map<string, AcceptedDraft>
>();
type RecoveredSend = {
  draft: MentionDraft;
  picks?: DraftPicks;
  preparationError?: unknown;
};
const recoveryListeners = new WeakMap<
  ComposerSession,
  Map<string, Set<(recovered: RecoveredSend) => void>>
>();
// A recovery that no mounted composer consumed replays on remount. Only the
// unpersisted parts need it: the pick snapshot and a preparation failure. The
// saved draft and attachment store remain the owners of the recovered content.
const missedRecovery = new WeakMap<
  ComposerSession,
  Map<string, RecoveredSend>
>();
function takeMissedRecovery(session: ComposerSession, key: string) {
  const byKey = missedRecovery.get(session);
  const recovered = byKey?.get(key);
  byKey?.delete(key);
  return recovered;
}
function notifyRecovered(
  session: ComposerSession,
  key: string,
  recovered: RecoveredSend,
) {
  let byKey = missedRecovery.get(session);
  if (!byKey) {
    byKey = new Map();
    missedRecovery.set(session, byKey);
  }
  byKey.set(key, recovered);
  for (const listener of recoveryListeners.get(session)?.get(key) ?? [])
    listener(recovered);
}
function errorForRecovery(reason: unknown) {
  return reason instanceof Error
    ? reason.message
    : reason !== undefined
      ? String(reason)
      : undefined;
}
/** What `MentionRecipient` promises, checked where one arrives from a
 * contribution: a 64-hex pubkey and a non-empty name. */
function wellFormedRecipient(
  recipient: unknown,
): recipient is MentionRecipient {
  if (typeof recipient !== "object" || recipient === null) return false;
  const { pubkey, name } = recipient as { pubkey?: unknown; name?: unknown };
  return (
    typeof pubkey === "string" &&
    /^[0-9a-f]{64}$/.test(pubkey) &&
    typeof name === "string" &&
    !!name.trim()
  );
}
/** Why a pending mention returned to prose, as the send it held tells it. */
const pendingRefusals = {
  unresolved: "could not be confirmed as one person or agent",
  unavailable: "could not be tagged here",
  limit: "could not be tagged: a message can tag at most 32 recipients",
  length: "could not be tagged: the message would be too long",
} as const;
type PendingRefusal = { name: string; reason: keyof typeof pendingRefusals };
function subscribeRecovery(
  session: ComposerSession,
  key: string,
  listener: (recovered: RecoveredSend) => void,
) {
  let byKey = recoveryListeners.get(session);
  if (!byKey) {
    byKey = new Map();
    recoveryListeners.set(session, byKey);
  }
  let listeners = byKey.get(key);
  if (!listeners) {
    listeners = new Set();
    byKey.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) byKey.delete(key);
  };
}
function recoveryFor(session: ComposerSession) {
  let recovery = acceptedDrafts.get(session);
  if (!recovery) {
    recovery = new Map();
    acceptedDrafts.set(session, recovery);
  }
  return recovery;
}

export type MessageComposerProps = {
  extensions?: ConversationExtensions | undefined;
  scope: string;
  session: ComposerSession | RelaySession;
  channelId: string;
  channelName: string;
  forwardAudience?: string;
  label?: string | undefined;
  placeholder?: string | undefined;
  soloConversation?: boolean | undefined;
  ownSoloConversation?: boolean | undefined;
  /** Seeds an empty draft, or an unaddressed submission that requires a recipient. */
  defaultMention?: MentionRecipient | undefined;
  /** Whether a retained tab shows this composer, apart from its read policy.
   * A composer shown again may reseed its remembered agents (see seedMentions). */
  shown?: boolean | undefined;
  /** Sending needs at least one tagged recipient. */
  requireMention?: boolean | undefined;
  chatPresentation?: boolean | undefined;
  trailingTool?: ReactNode;
  /** Only while the chat is new: `#` then offers its workspaces first. */
  workspace?: WorkspaceCompletionTarget | undefined;
  inviteAgents?: boolean | undefined;
  /** Narrows a submission's agents to those its owner accepts. */
  agentFilter?: ((pubkey: string) => boolean) | undefined;
  onSend?: (id: string) => void;
  /** A plain slash command with no recipients or attachments may be consumed by
   * its conversation owner. Return false to send it as an ordinary message. */
  onCommand?:
    | ((command: string, signal: AbortSignal) => boolean | Promise<boolean>)
    | undefined;
  /** Inbox may retire only after saving the replacement or confirming no
   * draft remains. Receives the id of the send the cleanup followed, if it
   * was published by then: a background send is cleaned up before it is. */
  onDraftSaved?: ((sent: string | undefined) => void) | undefined;
  /** Before a focused form detaches, its host can hand focus to retained content. */
  onFocusedRemoval?: (() => void) | undefined;
  /** Threads supply their own retained rows; channels use the shared window. */
  editMessages?: readonly ChannelMessage[] | undefined;
  onOpenLink?:
    | ((target: string, origin?: MessageLinkOrigin) => boolean)
    | undefined;
  canOpenLink?: ((target: string) => boolean) | undefined;
  threadRootId?: string;
  allowChannelBroadcast?: boolean;
  /** Physical source thread when threadRootId is a task anchor. */
  sourceRootId?: string | undefined;
  /** The viewer's latest message in this thread, once the thread has loaded.
   * An empty thread composer starts with the agents it notified (see
   * seedMentions); other composers read their own channel window. */
  threadSeed?: Pick<ChannelMessage, "id" | "mentions"> | undefined;
  replyParentId?: string | undefined;
  /** Bind a timecoded reply to the selected gallery attachment. */
  mediaTargetUrl?: string | undefined;
  replyContext?: ReactNode;
  mediaTimeSeconds?: number;
  clearMediaTime?(): void;
  /** Focus once on entry; an owner can cancel its target before a delayed mount. */
  autoFocus?: boolean | RefObject<HTMLElement | null>;
  focusRequest?: number;
  hideMediaTimeIndicator?: boolean;
  disabled?: boolean;
  /** A new conversation owns persistence and delivery before a channel exists. */
  submission?: {
    draftKey: string;
    initialDraft?: MentionDraft | string | undefined;
    /** A durable operation overrides disposable view state during recovery. */
    recoveredDraft?: MentionDraft | undefined;
    locked: boolean;
    disabled: boolean;
    /** Files upload before the conversation exists; submit sends them. */
    attachments?: boolean;
    /** DMs can start with files alone; named Solo chats still require text. */
    allowAttachmentOnly?: boolean;
    /** New Solo chats keep their picks on the stable draft until creation. */
    modelPicksKey?: string;
    /** Told after each save whether the editor holds a draft it could not
     * save, which view state then misses. */
    unsaved?: ((held: boolean) => void) | undefined;
    /** Hears each edit, whether or not saving it succeeded. */
    onDraftChange?: ((draft: MentionDraft) => void) | undefined;
    /** False when the host's own button submits: Enter still does. */
    sendButton?: false;
    /** Below the composer's own limit when the host's payload is smaller. */
    maxLength?: number;
    /** `addressed`: the toolbar's agents, when they are held apart from the text. */
    submit: (
      draft: MentionDraft,
      attachments: AttachmentDraft,
      addressed?: readonly MentionRecipient[],
      picks?: MentionPicks,
      draftPicks?: DraftPicks,
      draftPicksRevision?: string | null,
      explicitRecipientIds?: readonly string[],
    ) => void;
  };
};

/** Safe to retarget through ordinary props; callers do not own internal remount keys. */
export function MessageComposer(
  props: MessageComposerProps & {
    evidenceOwner?: typeof hostComposerProvenance;
  },
) {
  return (
    <TargetComposer
      key={`${props.submission?.draftKey ?? ""}:${messageViewKey(
        props.session,
        props.scope,
        props.channelId,
        props.threadRootId,
      )}`}
      {...props}
    />
  );
}

function TargetComposer({
  evidenceOwner,
  ...props
}: MessageComposerProps & { evidenceOwner?: typeof hostComposerProvenance }) {
  const ownerProvenance = evidenceOwner === hostComposerProvenance;
  const hold = useReplyHold();
  // The confirmed target's composer takes the held text before it shows its
  // draft. It can mount long after the release, once its thread loads.
  const heldKey = props.submission ? undefined : hold.draftKey;
  const release = !hold.held && heldKey ? hold.release : undefined;
  // Nothing to carry only if the slot is empty and no mounted composer can
  // still save an edit to it.
  const empty = () =>
    !!heldKey &&
    viewRevision(props.scope, heldKey) == null &&
    !pendingDraftSaves.has(`${props.scope}:${heldKey}`);
  const [carried, setCarried] = useState(() => (empty() ? release : undefined));
  const carrying = release !== undefined && carried !== release;
  // A held composer stays, with its focus, until its text has moved. So does
  // text that could not move yet, so it never leaves the screen.
  const shownHeld = useRef(false);
  const [stuck, setStuck] = useState<number>();
  const keepHeld = carrying && (shownHeld.current || stuck === release);
  // Held text has its own draft; a release reopens the target's.
  const key = (hold.held || keepHeld) && hold.draftKey ? hold.draftKey : "";
  // A carry that failed tries again once the held text is saved again.
  const [, retry] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!heldKey || !carrying || stuck !== release) return;
    return subscribeView(props.scope, retry, heldKey);
  }, [props.scope, heldKey, carrying, stuck, release]);
  useLayoutEffect(() => {
    shownHeld.current = hold.held;
    if (release === undefined || !heldKey) return;
    if (carrying) {
      if (
        flushPendingDraft(props.scope, heldKey) &&
        carryHeldDraft(
          props.scope,
          heldKey,
          props.threadRootId
            ? threadDraftKey(
                props.channelId,
                props.threadRootId,
                props.sourceRootId,
              )
            : `draft:${props.channelId}`,
        )
      )
        setCarried(release);
      else setStuck(release);
    }
    if (empty()) endRelease(release);
  });
  if (carrying && !keepHeld) return null;
  return (
    // The same tree either way, so the held composer is not remounted. Tools
    // and dialogs inside it see the hold but not the held draft.
    <StillHeld active={keepHeld}>
      <TypingPresentation active key={key}>
        <TargetOpenerProvider
          canOpen={props.canOpenLink}
          open={props.onOpenLink}
        >
          {props.ownSoloConversation ? (
            <PersonalComposer
              {...props}
              ownerProvenance={ownerProvenance}
              heldSlot={hold.draftKey}
              workspaceDefault={hold.composerDefault}
            />
          ) : (
            <Composer
              {...props}
              ownerProvenance={ownerProvenance}
              heldSlot={hold.draftKey}
              workspaceDefault={hold.composerDefault}
            />
          )}
        </TargetOpenerProvider>
      </TypingPresentation>
    </StillHeld>
  );
}

type OwnedComposerProps = MessageComposerProps & {
  ownerProvenance: boolean;
  /** The workspace's held slot, which only this editor may read. */
  heldSlot?: string | undefined;
  /** The workspace's `composerDefault`, when this is its main composer. */
  workspaceDefault?: string | undefined;
};
function PersonalComposer(props: OwnedComposerProps) {
  const { session, channelId, submission, agentFilter } = props;
  const choices = useAgentChoices(session, true, true);
  const profiles = useSyncExternalStore(
    session.profiles.subscribe,
    session.profiles.snapshot,
    session.profiles.snapshot,
  );
  const agentPubkeys = useKnownAgentPubkeys(session, profiles);
  const members = useListedChannel(
    session.channels,
    channelId,
    (channel) => channel?.members,
  );
  // A saved chat keeps its people; agents are only the owner's available ones.
  const roster = useMemo(
    () =>
      submission
        ? agentFilter
          ? choices.selectable.filter((agent) => agentFilter(agent.pubkey))
          : choices.selectable
        : soloRoster(
            members,
            session.viewer,
            profiles,
            agentPubkeys,
            choices.selectable,
          ),
    [
      submission,
      agentFilter,
      choices.selectable,
      members,
      agentPubkeys,
      profiles,
      session.viewer,
    ],
  );
  // The agents still loading may include the name a Space was typed for. That
  // pending mention resolves against the first roster committed once they
  // settle. Each loading period has its own promise: a Retry after a failed
  // read must not hand out the one the failure settled with an empty roster.
  const loading = choices.pending && choices.status !== "ready";
  const settling = useRef<{
    promise: Promise<readonly MentionRecipient[]>;
    resolve: (roster: readonly MentionRecipient[]) => void;
  }>(undefined);
  if (loading && !settling.current) {
    let resolve!: (roster: readonly MentionRecipient[]) => void;
    const promise = new Promise<readonly MentionRecipient[]>((done) => {
      resolve = done;
    });
    settling.current = { promise, resolve };
  }
  const pending = loading ? settling.current?.promise : undefined;
  useLayoutEffect(() => {
    if (loading || !settling.current) return;
    settling.current.resolve(roster);
    settling.current = undefined;
  }, [loading, roster]);
  const value = useMemo(
    () => ({ recipients: roster, ...(pending ? { pending } : {}) }),
    [roster, pending],
  );

  return (
    <DraftMentionRoster.Provider value={value}>
      <Composer {...props} />
    </DraftMentionRoster.Provider>
  );
}

function routedKey(agents: readonly MentionRecipient[]) {
  return agents.map((agent) => agent.pubkey).join(",");
}

/** No text, mention, chat card or GIF: nothing the user has put in yet. */
function untouchedDraft(draft: MentionDraft) {
  return (
    !draft.text &&
    !draft.recipients.length &&
    !draft.chatCards?.length &&
    !draft.gifs?.length &&
    !draft.forward
  );
}

/** The link that opens a conversation, or a thread in it. */
function conversationLink(channelId: string, threadRootId?: string) {
  return threadRootId
    ? `buzz://message?${new URLSearchParams({ channel: channelId, id: threadRootId, thread: threadRootId })}`
    : `buzz://channel/${encodeURIComponent(channelId)}`;
}

function sameAttachmentSelection(
  left: readonly { id: string }[],
  right: readonly { id: string }[],
) {
  return (
    left.length === right.length &&
    left.every((item, index) => item.id === right[index]?.id)
  );
}

function Composer({
  heldSlot,
  workspaceDefault,
  session,
  extensions,
  scope,
  channelId,
  channelName,
  forwardAudience,
  label: customLabel,
  placeholder,
  onSend,
  onCommand,
  onDraftSaved,
  onFocusedRemoval,
  editMessages,
  onOpenLink,
  canOpenLink,
  threadRootId,
  allowChannelBroadcast,
  sourceRootId,
  threadSeed: historySeed,
  replyParentId,
  mediaTargetUrl,
  replyContext,
  mediaTimeSeconds,
  clearMediaTime,
  autoFocus = false,
  focusRequest,
  hideMediaTimeIndicator = false,
  disabled: requestedDisabled = false,
  submission,
  soloConversation,
  ownSoloConversation = false,
  defaultMention: pageDefaultMention,
  shown = true,
  requireMention = false,
  chatPresentation = false,
  inviteAgents = false,
  trailingTool,
  workspace,
  ownerProvenance,
}: OwnedComposerProps) {
  const active = useConversationPresentation();
  // Previews replace the list on every message; subscribe to this channel's facts.
  const listed =
    session.channels?.get || soloConversation ? session.channels : undefined;
  const channels = () => (listed?.list() ?? noChannels).channels;
  const writable = useListedChannel(
    listed,
    channelId,
    (channel) => !!channel && !channel.readOnly && !channel.archived,
  );
  const readOnly = !submission && !!session.channels?.get && !writable;
  const { cached, readingOnly } = useComposerWrites(
    session,
    channelId,
    soloConversation,
  );
  const disabled = requestedDisabled || readOnly;
  const [alsoSendToChannel, setAlsoSendToChannel] = useState(false);
  // A held page still takes typing; nothing sends until it confirms where.
  const hold = useReplyHold();
  const replyHeld = hold.held;
  const heldDraftKey = replyHeld && !submission ? heldSlot : undefined;
  const sendHeld = useRef(replyHeld);
  sendHeld.current = replyHeld;
  const [sending, setSending] = useState(false);
  const sendAttempt = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => sendAttempt.current?.abort(), []);
  useLayoutEffect(() => {
    if (disabled || !active || replyHeld) sendAttempt.current?.abort();
  }, [disabled, active, replyHeld]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retargeting invalidates an in-flight send, not the root-keyed draft.
  useLayoutEffect(
    () => () => sendAttempt.current?.abort(),
    [replyParentId, mediaTargetUrl],
  );
  const inputId = useId();
  const forwardDisclosureId = useId();
  const threadKey = threadRootId
    ? threadDraftKey(channelId, threadRootId, sourceRootId)
    : undefined;
  const draftKey =
    heldDraftKey ?? submission?.draftKey ?? threadKey ?? `draft:${channelId}`;
  // Held text can still wait in the composer that this one replaces.
  useState(() => heldDraftKey && flushPendingDraft(scope, heldDraftKey));
  const [admitting, setAdmitting] = useState(false);
  const admission = useRef(false);
  const live = useRef(true);
  const permitted = useRef(!disabled);
  permitted.current = !disabled && active;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const mentionRoster = useContext(DraftMentionRoster)?.recipients;
  const fixedDm = useContext(FixedDirectMessage);
  // A pending mention settles after later renders; admit it against the roster then.
  const currentRoster = useRef(mentionRoster);
  currentRoster.current = mentionRoster;
  const solo = !!soloConversation || ownSoloConversation;
  // Only a saved Solo chat subscribes; other composers never read this.
  const { withPeople, agentsOnly } = useSoloMembers(
    session,
    channelId,
    solo && !submission,
  );
  const channelType = useListedChannel(
    listed,
    channelId,
    (channel) => channel?.channelType,
  );
  const dmMembers = useListedChannel(listed, channelId, (channel) =>
    channel?.channelType === "dm" ? channel.members : undefined,
  );
  // A DM or Solo chat is one conversation; elsewhere a top-level message
  // starts a thread of its own.
  const startsThread =
    !threadRootId && !solo && channelType !== "dm" && channelType !== "solo";
  const host = fullSession(session);
  const agentChoices = inviteAgents || solo;
  // A top-level composer whose page supplies no default takes the first
  // plugin's (see ComposerDefault), ahead of the viewer's latest message. A
  // workspace's main composer, thread or not, takes the workspace's instead.
  const workspaceDefaults = useMemo(
    () =>
      workspaceDefault ? pageComposerDefault(workspaceDefault) : undefined,
    [workspaceDefault],
  );
  const composerDefaults = workspaceDefaults ?? extensions?.composerDefaults;
  const pluginSeeds =
    !!composerDefaults &&
    !pageDefaultMention &&
    (!!workspaceDefaults || !threadRootId) &&
    !submission;
  const pluginDefault = usePluginComposerDefault(
    composerDefaults,
    session,
    channelId,
    pluginSeeds,
    agentChoices,
    mentionRoster,
  );
  const defaultMention = pageDefaultMention ?? pluginDefault;
  // Once that default can be tagged, it stands in for the thread's history
  // seed, as it does for the channel window's.
  const threadSeed = pluginSeeds && defaultMention ? undefined : historySeed;
  const recoveryKey = `${scope}:${draftKey}`;
  const sendPending = useBackgroundSendPending(session, recoveryKey);
  const [accepted, setAccepted] = useState(() => {
    if (submission) return;
    const recovery = recoveryFor(session);
    const pending = recovery.get(recoveryKey);
    const current = viewRevision(scope, draftKey);
    if (pending && current !== undefined && current !== pending.revision) {
      recovery.delete(recoveryKey); // Deleted or replaced while unmounted.
      return;
    }
    return pending;
  });
  const [initialRevision] = useState(() => viewRevision(scope, draftKey));
  const [purgeToken] = useState(() => viewScopePurgeToken(scope));
  const revision = useRef(initialRevision);
  const [initialCursor] = useState(() =>
    draftRetirementCursor(scope, draftKey),
  );
  const savedCursor = useRef(initialCursor);
  // A losing edit belongs to this window until the user resolves it.
  const conflictKey = useMemo(
    () => conflictDraftKey(scope, draftKey),
    [scope, draftKey],
  );
  const [conflictOnOpen] = useState(() => {
    if (submission || accepted || purgeToken === undefined) return;
    try {
      const raw = sessionStorage.getItem(conflictKey);
      if (!raw) return;
      const split = raw.indexOf("\n");
      if (split < 0) return { stale: raw };
      const savedRevision = raw.slice(split + 1);
      const [savedPurgeToken, savedCursor] = JSON.parse(raw.slice(0, split));
      const cursor = typeof savedCursor === "number" ? savedCursor : undefined;
      if (
        savedRevision === initialRevision ||
        savedPurgeToken !== purgeToken ||
        draftWasRetired(scope, draftKey, savedRevision, cursor)
      )
        return { stale: raw };
      const saved = parseDraftView(savedRevision);
      if (saved && saved !== "oversized")
        return {
          draft: mentionDraft(saved.value),
          revision: savedRevision,
          cursor,
        };
    } catch {
      // The canonical draft remains available if session storage is blocked.
    }
  });
  const reopenedConflict = conflictOnOpen?.draft;
  const staleConflict = conflictOnOpen?.stale;
  useLayoutEffect(() => {
    if (!staleConflict) return;
    try {
      if (sessionStorage.getItem(conflictKey) === staleConflict)
        sessionStorage.removeItem(conflictKey);
    } catch {
      // The discarded backup cannot be recovered.
    }
  }, [conflictKey, staleConflict]);
  const conflictDraft = useRef<
    | {
        draft: MentionDraft;
        saved?: {
          draft: MentionDraft;
          revision: string;
          cursor: number | undefined;
        };
      }
    | undefined
  >(
    conflictOnOpen?.draft
      ? { draft: conflictOnOpen.draft, saved: conflictOnOpen }
      : undefined,
  );
  const flushConflict = useCallback(() => {
    const pending = conflictDraft.current;
    if (!pending || pending.draft === pending.saved?.draft) return;
    if (purgeToken === undefined || viewScopePurgeToken(scope) !== purgeToken)
      return;
    try {
      const saved =
        pending.draft === draftAtRevision.current
          ? revision.current
          : undefined;
      const raw = saved ?? JSON.stringify(pending.draft);
      const cursor =
        saved == null
          ? draftRetirementCursor(scope, draftKey)
          : savedCursor.current;
      sessionStorage.setItem(
        conflictKey,
        `${JSON.stringify([purgeToken, cursor])}\n${raw}`,
      );
      pending.saved = { draft: pending.draft, revision: raw, cursor };
    } catch {
      // Keep the edit available in the mounted editor if storage fails.
    }
  }, [conflictKey, draftKey, purgeToken, scope]);
  function forgetConflict() {
    if (!conflictDraft.current) return;
    conflictDraft.current = undefined;
    try {
      sessionStorage.removeItem(conflictKey);
    } catch {
      // A successful canonical save also supersedes an identical backup.
    }
  }
  const [diagnosticEditor] = useState(draftEditorId);
  function diagnose(
    operation: Parameters<typeof traceDraft>[2],
    expected: string | null | undefined,
    current: string | null | undefined,
    next = JSON.stringify(valueRef.current),
  ) {
    traceDraft(scope, draftKey, operation, diagnosticEditor, {
      expected,
      current,
      next,
      flags:
        Number(dirty.current) |
        (Number(writing.current) << 1) |
        (Number(!!sendAttempt.current) << 2),
    });
  }
  // Whether this mount seeded the shortcut's initial text, rather than
  // restoring a saved draft that may already have had its tag removed.
  const [seededKey] = useState(() =>
    !accepted?.next &&
    !reopenedConflict &&
    !submission?.recoveredDraft &&
    (revision.current === null || revision.current === "null")
      ? draftKey
      : undefined,
  );
  // `dirty`: an edit that is not in storage. `edited`: typed in since the
  // draft was last loaded, saved or not.
  const dirty = useRef(!!reopenedConflict);
  const edited = useRef(!!reopenedConflict);
  const writing = useRef(false);
  const [conflict, setConflict] = useState(!!reopenedConflict);
  // A shown conflict protects the text until the user resolves it, whatever
  // the draft's saved state was when it was raised.
  function reportConflict(draft = valueRef.current) {
    dirty.current = true;
    // Only a distinct edit needs a backup when the shared draft is absent.
    if (
      !conflictDraft.current &&
      (viewRevision(scope, draftKey) !== null ||
        JSON.stringify(draft) !== revision.current)
    ) {
      conflictDraft.current = { draft };
      flushConflict();
    }
    setConflict(true);
  }
  const [storageFailed, setStorageFailed] = useState(false);
  // A composer with nothing saved starts with the agents the viewer's latest
  // message in its conversation notified, in memory only: a draft is saved
  // once the user types, removes a mention or sends here, and relay history,
  // not that draft, is what every device seeds from. ThreadPanel supplies a
  // thread's message; the other composers read their channel window. The
  // seed is this mount's initial draft, not an editor reset: a StrictMode
  // remount between effects would undo one.
  const seedsFromWindow = !submission && !threadRootId && !defaultMention;
  const windowSeed = () => {
    const window = session.channels.window?.(channelId);
    return window?.status === "ready" && session.viewer
      ? latestOwnMessage(session.viewer, window.rows)
      : undefined;
  };
  const seedKey = (source: Pick<ChannelMessage, "id">) =>
    `${draftKey}\n${source.id}`;
  const [initial] = useState(() => {
    if (reopenedConflict)
      return { value: reopenedConflict, applied: undefined, automatic: false };
    const stored = mentionDraft(
      accepted?.next ??
        submission?.recoveredDraft ??
        readView<unknown>(scope, draftKey, submission?.initialDraft ?? ""),
    );
    // A follow-up an earlier release saved is this composer's prefill, not
    // the user's draft: history seeds it now, and the first save replaces it.
    const saved = restoreChatLinks(
      legacyFollowupDraft(stored) ? mentionDraft("") : stored,
    );
    // An own Solo chat alone with agents seeds its toolbar, not the text.
    const source =
      threadSeed ??
      (seedsFromWindow && !(ownSoloConversation && agentsOnly && !withPeople)
        ? windowSeed()
        : undefined);
    if (!source || submission || !untouchedDraft(saved))
      return { value: saved, applied: undefined, automatic: false };
    // A seed from settled evidence is final; one taken while agent evidence
    // is partial stays provisional, replaced as names resolve (see the seed
    // effect below).
    const applied = seedEvidenceSettled(session, source)
      ? seedKey(source)
      : undefined;
    const seed = seedMentions(session, source);
    return seed.recipients.length
      ? { value: seed, applied, automatic: true }
      : { value: saved, applied, automatic: false };
  });
  const [value, updateDraft] = useState(initial.value);
  // The seed applied, or settled by the user's edit, for this draft key and
  // message, and whether content the user put in has closed seeding, each
  // until the composer is shown again.
  const seedApplied = useRef<string | undefined>(initial.applied);
  const seedClosed = useRef(false);
  // The draft as this composer last prefilled it; the user's edits clear it.
  const automaticTag = useRef<string | undefined>(
    initial.automatic ? JSON.stringify(initial.value) : undefined,
  );
  const chatCards = value.chatCards;
  const gifs = value.gifs;
  const editorDraft = useMemo(() => {
    if (!value.chatCards && !value.gifs) return value;
    const { chatCards: _cards, gifs: _gifs, ...caption } = value;
    return caption;
  }, [value]);
  const draft = value.text;
  const forwarded = useComposerForward(
    session,
    value.forward,
    channelId,
    draft,
  );
  const recipientKey = JSON.stringify(
    value.recipients.map(({ pubkey, name }) => ({ pubkey, name })),
  );
  const recipients = useMemo(
    () => JSON.parse(recipientKey) as readonly MentionRecipient[],
    [recipientKey],
  );
  const valueRef = useRef(value);
  const draftAtRevision = useRef(value);
  // Only a composer holding nothing but its own prefill reads its window, so
  // typing never rescans the history and the always-mounted composers
  // subscribe only while they could seed. Nothing is loaded here: the host
  // owns the window.
  const presented = active && shown;
  const presentedRef = useRef(presented);
  presentedRef.current = presented;
  useEffect(
    () => () => {
      presentedRef.current = false;
    },
    [],
  );
  useShowingDraft(scope, draftKey, presented);
  const seeking =
    seedsFromWindow &&
    presented &&
    ((!value.recipients.length && !value.text.trim()) ||
      (automaticTag.current !== undefined &&
        automaticTag.current === JSON.stringify(value)));
  const subscribeRows = useCallback(
    (listener: () => void) =>
      seeking
        ? (session.channels.subscribeWindow?.(channelId, listener) ??
          noSubscription())
        : noSubscription(),
    [seeking, session.channels, channelId],
  );
  const windowSource = useSyncExternalStore(subscribeRows, () =>
    seeking ? windowSeed() : undefined,
  );
  const seedSource = threadSeed ?? windowSource;
  // Agent evidence (profiles, the inventory) re-runs the seed effect below
  // while a seed is pending, so no composer re-renders per profile batch or
  // library transition once it has seeded or holds the user's content.
  const seedPending =
    !!seedSource &&
    !seedClosed.current &&
    seedApplied.current !== seedKey(seedSource);
  useSyncExternalStore(
    seedPending ? session.profiles.subscribe : noSubscription,
    session.profiles.snapshot,
    session.profiles.snapshot,
  );
  useSyncExternalStore(
    seedPending ? session.agentChoices.subscribe : noSubscription,
    session.agentChoices.snapshot,
    session.agentChoices.snapshot,
  );
  // A Solo chat keeps its explicit model/effort picks across turns and mounts.
  const stickyPicks = !!ownSoloConversation;
  const stickyPicksKey =
    submission?.modelPicksKey ?? soloModelPicksKey(channelId);
  // A remount reuses the picks another composer confirmed, so Send needs no
  // read. New chat keeps its loading gate: its settings, outside this
  // composer, stay editable until it starts.
  const reusePicks = stickyPicks && !submission;
  const [mountedPicks] = useState(() =>
    reusePicks ? confirmedSoloModelPicks(scope, stickyPicksKey) : undefined,
  );
  const [picksSnapshot, setPicksSnapshot] = useState<{
    picks: DraftPicks;
    revision: string | null | undefined;
  }>(() =>
    mountedPicks
      ? {
          picks: parseSoloModelPicks(mountedPicks.revision),
          revision: mountedPicks.version,
        }
      : { picks: {}, revision: stickyPicks ? undefined : null },
  );
  const [pickReadFailed, setPickReadFailed] = useState(false);
  const [picksLoaded, setPicksLoaded] = useState(
    !stickyPicks || !!mountedPicks,
  );
  const [pickReadPending, setPickReadPending] = useState(
    stickyPicks && !mountedPicks,
  );
  const committedPicks = useRef(picksSnapshot);
  const awaitingPickCommit = useRef<typeof picksSnapshot | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    committedPicks.current = picksSnapshot;
    if (awaitingPickCommit.current === picksSnapshot)
      awaitingPickCommit.current = undefined;
  }, [picksSnapshot]);
  const { picks } = picksSnapshot;
  const picksRevision = useRef(picksSnapshot.revision);
  const latestPicks = useRef(picksSnapshot);
  const setPicks = useCallback((next: DraftPicks, acknowledgeSave = false) => {
    const snapshot = { picks: next, revision: picksRevision.current };
    if (acknowledgeSave || awaitingPickCommit.current)
      awaitingPickCommit.current = snapshot;
    latestPicks.current = snapshot;
    setPicksSnapshot(snapshot);
  }, []);
  const unsavedDraft = useRef(false);
  /** Whether this submission composer's latest text failed to save. */
  const [submissionUnsaved, setSubmissionUnsaved] = useState(false);
  const unsavedPicks = useRef(
    new Map<
      string,
      { pick: DraftPicks[string] | undefined; pending: boolean }
    >(),
  );
  const pendingPickSaves = useRef(0);
  const [pickStorageFailed, setPickStorageFailed] = useState(false);
  const pickReadRequest = useRef(0);
  // A peer's change notification can arrive after its write commits, so a
  // copy is unconfirmed until this mount reads. Send waits for the newest
  // read in flight; from the first render, that is the mount's read, which
  // its effect starts.
  const [mountPickRead] = useState(() => {
    let start: (read: Promise<void>) => void = () => {};
    const read = new Promise<void>((resolve) => {
      start = resolve;
    });
    return { read, start };
  });
  const pendingPickRead = useRef<Promise<void> | undefined>(
    stickyPicks ? mountPickRead.read : undefined,
  );
  const applyPicks = useCallback(
    ({ revision, version }: SavedSoloModelPicks) => {
      const unchanged =
        latestPicks.current.revision === version && !unsavedPicks.current.size;
      picksRevision.current = version;
      if (!unchanged) {
        const merged = { ...parseSoloModelPicks(revision) };
        for (const [pubkey, { pick }] of unsavedPicks.current) {
          if (pick) merged[pubkey] = pick;
          else delete merged[pubkey];
        }
        setPicks(merged, true);
      }
      setPickReadFailed(false);
      setPicksLoaded(true);
      setPickReadPending(false);
      setPickStorageFailed(
        [...unsavedPicks.current.values()].some((intent) => !intent.pending),
      );
    },
    [setPicks],
  );
  // `reuse`: start from confirmed picks and reread without holding Send. A
  // change notification always holds Send until its reread.
  const refreshPicks = useCallback(
    (reuse = false) => {
      const request = ++pickReadRequest.current;
      const confirmed = reuse
        ? confirmedSoloModelPicks(scope, stickyPicksKey)
        : undefined;
      const read = readSoloModelPicks(scope, stickyPicksKey);
      const current = () => live.current && request === pickReadRequest.current;
      if (confirmed) applyPicks(confirmed);
      else {
        picksRevision.current = undefined;
        setPickReadPending(true);
      }
      const settled = (async () => {
        try {
          const saved = await read;
          if (!current()) return;
          applyPicks(saved);
          rememberSoloModelPicks(scope, stickyPicksKey, saved);
        } catch {
          if (current()) {
            dropSoloModelPicks(scope, stickyPicksKey);
            picksRevision.current = undefined;
            setPickReadFailed(true);
            setPickReadPending(false);
          }
        }
      })();
      pendingPickRead.current = settled;
      mountPickRead.start(settled);
      void settled.then(() => {
        if (pendingPickRead.current === settled)
          pendingPickRead.current = undefined;
      });
      return settled;
    },
    [scope, stickyPicksKey, applyPicks, mountPickRead],
  );
  useEffect(() => {
    if (!stickyPicks) return;
    const stop = subscribeModelPicks(scope, () => void refreshPicks());
    void refreshPicks(reusePicks);
    return () => {
      stop();
      pickReadRequest.current++;
    };
  }, [scope, stickyPicks, reusePicks, refreshPicks]);
  const changePicks = (
    next: DraftPicks,
    resetPubkeys: readonly string[] = [],
  ) => {
    const before = picks;
    const changedKeys = new Set([...Object.keys(before), ...Object.keys(next)]);
    for (const pubkey of [...changedKeys])
      if (JSON.stringify(before[pubkey]) === JSON.stringify(next[pubkey]))
        changedKeys.delete(pubkey);
    for (const pubkey of resetPubkeys) changedKeys.add(pubkey);
    if (!stickyPicks) {
      setPicks(next);
      return;
    }
    // Each queued action owns only its mutations, plus previously failed edits.
    // Replaying another pending action here could undo a later cross-window edit.
    const edits = new Map(
      [...unsavedPicks.current].filter(([, intent]) => !intent.pending),
    );
    for (const pubkey of changedKeys) {
      const intent = { pick: next[pubkey], pending: true };
      unsavedPicks.current.set(pubkey, intent);
      edits.set(pubkey, intent);
    }
    for (const intent of edits.values()) intent.pending = true;
    setPicks(next);
    submission?.unsaved?.(true);
    pendingPickSaves.current++;
    void updateSoloModelPicks(
      scope,
      stickyPicksKey,
      new Map([...edits].map(([pubkey, { pick }]) => [pubkey, pick])),
    )
      .then(async () => {
        for (const [pubkey, intent] of edits)
          if (unsavedPicks.current.get(pubkey) === intent)
            unsavedPicks.current.delete(pubkey);
        // Reread after commit: a peer may already have committed another edit.
        await refreshPicks();
      })
      .catch(() => {
        for (const intent of edits.values()) intent.pending = false;
      })
      .finally(() => {
        pendingPickSaves.current--;
        if (live.current) {
          setPickStorageFailed(
            [...unsavedPicks.current.values()].some(
              (intent) => !intent.pending,
            ),
          );
          submission?.unsaved?.(
            unsavedDraft.current || unsavedPicks.current.size > 0,
          );
        }
      });
  };
  // Solo, alone with agents: the toolbar holds who hears the message unless
  // its text opens with a tag, and keeps at least one agent unless a tag
  // addresses the draft.
  const [routed, setRouted] = useState<readonly MentionRecipient[]>([]);
  // Removing the toolbar's last agent while tags address the draft sets the
  // remembered agents aside for it: the main agent stands in if the tags go.
  const [replacedKey, setReplacedKey] = useState<string>();
  const replaced = replacedKey === draftKey;
  const resolvedPicks = useRef<
    | {
        source: typeof picksSnapshot;
        pubkeys: readonly string[];
        value: MentionPicks | null;
        error: string | undefined;
      }
    | undefined
  >(undefined);
  const agents = useContext(AgentsContext);
  /** Who a draft may address here now, the owner's agents from their other
   * communities included. */
  const admits = () =>
    mentionAdmission(
      session,
      channelId,
      agentChoices,
      currentRoster.current,
      new Set((agents?.joinable() ?? []).map((agent) => agent.pubkey)),
    );
  const sessionPlace = useMemo(
    () => ({
      channelId,
      ...(!solo &&
      channelType !== "dm" &&
      channelType !== "solo" &&
      threadRootId
        ? { root: threadRootId }
        : {}),
    }),
    [channelId, solo, channelType, threadRootId],
  );
  // A one-to-one DM wakes its other member without an explicit mention.
  // Include that session in both the rendered state and late send rechecks.
  const sessionTargets = (pubkeys: readonly string[]) =>
    dmMembers?.length === 2
      ? [
          ...new Set([
            ...pubkeys,
            ...dmMembers.filter((key) => key !== session.viewer),
          ]),
        ]
      : pubkeys;
  // Read at send time, as `addressed` is rendered. A reference addresses
  // nobody, so it goes along with whoever the message is for.
  const sendRecipients = () => {
    const { text, recipients: typed } = valueRef.current;
    return routing
      ? soloAudience(text, typed, routed, (key) => !referenced(key)).recipients
      : typed;
  };
  const compactingNow = (
    recipients = sendRecipients().map((item) => item.pubkey),
  ) =>
    sessionTargets(recipients).some((pubkey) => {
      const key = agents?.find(pubkey)?.key;
      return !!key && agents?.sessionState(key, sessionPlace) === "compacting";
    });

  const caret = useRef<number | undefined>(undefined);
  const input = useRef<ComposerInputElement>(null);
  const typedThroughRelease = useRef(false);
  // Typing continues across a release, which remounts this composer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: A hold and its release each mount their own composer.
  useLayoutEffect(() => {
    const key = !submission && heldSlot;
    if (!key) return;
    const editor = input.current;
    // Focus that moved on while the target loaded stays where it went.
    const resting =
      !document.activeElement || document.activeElement === document.body;
    const carried = typingThroughRelease.delete(key) && resting;
    // Effect replay recreates the editor at its start; the focused editor
    // keeps this release's caret after the draft.
    const replayed =
      typedThroughRelease.current && !!editor?.contains(document.activeElement);
    if (editor && (carried || replayed)) {
      typedThroughRelease.current = true;
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }
    if (replyHeld)
      return () => {
        if (input.current?.contains(document.activeElement))
          typingThroughRelease.add(key);
      };
  }, []);
  const hasFocused = useRef(false);
  const focusFromControl = useRef(
    typeof autoFocus === "object" ? autoFocus : undefined,
  );
  const focusOnMount = useRef(
    autoFocus && typeof document !== "undefined"
      ? typeof autoFocus === "boolean"
        ? document.activeElement
        : autoFocus.current
      : undefined,
  );
  useEffect(() => {
    // A navigation/dialog owner may restore focus during this commit. Let that
    // explicit handoff win over the conversation's default initial focus. A
    // loading conversation defers it until its composer is first enabled.
    // Focus moved while the composer waits also ends it, even if that control
    // later unmounts: restoring an archived channel must not pull focus back.
    const endOnFocusMove = () => {
      const moved = (event: FocusEvent) => {
        if (event.target !== focusOnMount.current)
          focusOnMount.current = undefined;
      };
      document.addEventListener("focusin", moved, true);
      return () => document.removeEventListener("focusin", moved, true);
    };
    if (disabled) {
      // Disabling after the handoff ends it; re-enabling must not refocus.
      if (focusOnMount.current === input.current)
        focusOnMount.current = undefined;
      if (!focusOnMount.current) return;
      return endOnFocusMove();
    }
    if (!focusOnMount.current) return;
    const focus = () => {
      const handoff = focusFromControl.current;
      if (handoff && !handoff.current) return;
      const previous = focusOnMount.current;
      // A responsive draft detail hides its opening row while the thread loads.
      // That browser blur may leave body focused; a later focusin still cancels.
      if (
        !previous ||
        (previous !== document.activeElement &&
          (document.activeElement !== document.body ||
            (previous.isConnected &&
              (!focusFromControl.current ||
                previous.getClientRects().length > 0))))
      )
        return;
      const editor = input.current;
      if (!editor || editor.closest("[inert]")) return;
      // A conversation can finish loading behind an already-focused dialog,
      // menu, or open popup trigger. Its default focus must not interrupt that
      // explicit owner: moving focus away also dismisses non-modal menus. A
      // hover preview is transient and owns no focus.
      const owner = document.activeElement?.closest(
        'dialog[open], [aria-modal="true"], [role="menu"], [data-popup-open]:not([data-popup-preview])',
      );
      if (owner && !owner.contains(editor)) return;
      const end = editor.value.length;
      // Let the visit's listener recognize its own successful focus handoff.
      if (handoff) handoff.current = editor;
      editor.focus();
      if (document.activeElement !== editor) return;
      editor.setSelectionRange(end, end);
      // Effect replay recreates the editor; retain this successful focus handoff.
      focusOnMount.current = editor;
    };
    const inertAncestor = input.current?.closest("[inert]");
    if (inertAncestor) {
      const stopWatching = endOnFocusMove();
      const observer = new MutationObserver(() => {
        if (!inertAncestor.hasAttribute("inert")) {
          observer.disconnect();
          stopWatching();
          focus();
        }
      });
      observer.observe(inertAncestor, {
        attributes: true,
        attributeFilter: ["inert"],
      });
      return () => {
        observer.disconnect();
        stopWatching();
      };
    }
    focus();
  }, [disabled]);
  const linkSharing = useChatLinkSharing(
    fullSession(session),
    channelId,
    () => {
      if (permitted.current) input.current?.focus();
    },
  );
  const bringing = useBringAgents(session, agents, channelId, () => {
    if (permitted.current) input.current?.focus();
  });
  const outside = useOutsideMentions({
    session,
    channelId,
    channelName,
    recipients: value.recipients,
    sending: sending || admitting,
    focusComposer: () => {
      if (permitted.current) input.current?.focus();
    },
  });
  const oldAgents = useOldAgentMentions(agents, () => {
    if (permitted.current) input.current?.focus();
  });
  useEffect(() => {
    const editor = input.current;
    if (!focusRequest || !editor) return;
    // A new editor starts after its saved draft; a retained editor owns its caret.
    if (!hasFocused.current)
      editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.focus();
  }, [focusRequest]);
  const restoreSelection = useRef<{ start: number; end: number } | undefined>(
    undefined,
  );
  const [linkEdit, setLinkEdit] = useState<ComposerLinkEdit | null>(null);
  if (!active && linkEdit) setLinkEdit(null);
  const { enabled: markdownAsTyped } = useMarkdownAsTypedPreference();
  const [activeFormats, setActiveFormats] = useState<readonly ComposerFormat[]>(
    [],
  );
  const sendWithModEnter = useSendWithModEnterPreference();
  const editWithUpArrow = useEditWithUpArrowPreference();
  const pendingDraftSave = useRef<{
    timer: ReturnType<typeof setTimeout>;
    draft: MentionDraft;
    save(): DraftSaveResult;
  }>(null);
  const cancelDraftSave = useCallback(() => {
    const pending = pendingDraftSave.current;
    if (!pending) return;
    pendingDraftSave.current = null;
    clearTimeout(pending.timer);
    return pending;
  }, []);
  const flushDraft = useCallback(() => {
    const result = cancelDraftSave()?.save();
    flushConflict();
    return result ?? (conflictDraft.current ? "changed" : undefined);
  }, [cancelDraftSave, flushConflict]);
  useLayoutEffect(() => {
    if (!presented) flushDraft();
  }, [presented, flushDraft]);
  useLayoutEffect(() => {
    const unregister = registerDraftSave(recoveryKey, flushDraft);
    const unregisterPending = registerPendingSave(() => {
      const result = flushDraft();
      return result === "failed" || result === "changed";
    });
    const hide = () => {
      if (document.visibilityState === "hidden") flushDraft();
    };
    const unload = () => flushDraft();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", unload);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", unload);
      unregister();
      unregisterPending();
      flushDraft();
    };
  }, [flushDraft, recoveryKey]);

  const saveDraft = (
    next: MentionDraft,
    source: "action" | "editor" | "prefill" = "action",
  ) => {
    const { chatCards, forward, gifs } = valueRef.current;
    if (chatCards || forward !== undefined || gifs)
      next = restoreChatLinks({
        ...next,
        ...(chatCards ? { chatCards: next.chatCards ?? chatCards } : {}),
        ...(forward !== undefined
          ? { forward: next.forward !== undefined ? next.forward : forward }
          : {}),
        ...(gifs ? { gifs: next.gifs ?? gifs } : {}),
      });
    else next = restoreChatLinks(next);
    if (
      source === "action" &&
      JSON.stringify(next) === JSON.stringify(valueRef.current)
    )
      return;
    valueRef.current = next;
    updateDraft(next);
    // An edit's draft never saves over the message draft. The edit marker is
    // set before an edit's first change, while its target is still pending.
    if (
      source === "prefill" ||
      editing.target ||
      replacingRef.current ||
      beforeEdit.current
    )
      return;

    if (submission) {
      // Submission recovery checks the durable prompt before restoring a
      // rejected send. It must see newer edits made in another window.
      unsavedDraft.current = !writeView(scope, draftKey, next);
      setSubmissionUnsaved(unsavedDraft.current);
      submission.unsaved?.(
        unsavedDraft.current || unsavedPicks.current.size > 0,
      );
      submission.onDraftChange?.(next);
      return;
    }
    cancelDraftSave();
    dirty.current = true;
    edited.current = true;
    if (conflictDraft.current) conflictDraft.current.draft = next;
    else if (conflict && !accepted) reportConflict(next);
    if (conflict || conflictDraft.current || accepted) return;
    if (source === "editor")
      pendingDraftSave.current = {
        timer: setTimeout(flushDraft, 300),
        draft: next,
        save: () => persist(next),
      };
    else persist(next);
  };
  function persist(
    next: MentionDraft,
    expected = revision.current,
    acceptedDraft?: AcceptedDraft,
  ) {
    const currentPurgeToken = viewScopePurgeToken(scope);
    if (currentPurgeToken !== undefined && currentPurgeToken !== purgeToken)
      return "changed";
    const serialized = JSON.stringify(next);
    const current = viewRevision(scope, draftKey);
    diagnose("persist", expected, current, serialized);
    if (acceptedDraft?.retiredByOwner && current === undefined) {
      setStorageFailed(true);
      return "failed";
    }
    writing.current = true;
    // Another writer can already have saved the same draft.
    let result = acceptedDraft?.retiredByOwner
      ? current === serialized
        ? "saved"
        : "changed"
      : acceptedDraft
        ? retireViewDraft(
            scope,
            draftKey,
            expected,
            serialized,
            acceptedDraft.retirementCursor,
          )
        : current === serialized
          ? "saved"
          : replaceViewRevision(scope, draftKey, expected, serialized);
    writing.current = false;
    const observed = viewRevision(scope, draftKey);
    if (
      result === "failed" &&
      observed !== undefined &&
      observed !== expected &&
      observed !== serialized
    )
      result = "changed";
    diagnose(result, expected, observed, serialized);
    if (result === "saved") {
      revision.current = serialized;
      draftAtRevision.current = next;
      savedCursor.current = draftRetirementCursor(scope, draftKey);
      forgetConflict();
      // Saved text has no unsaved edits left to protect: a later change made
      // elsewhere is loaded unless the user is in this composer.
      dirty.current = false;
    }
    if (result === "changed" && next === valueRef.current && dirty.current)
      reportConflict(next);
    else
      setConflict((alreadyConflicted) =>
        result === "saved" ? false : alreadyConflicted || result === "changed",
      );
    setStorageFailed(result === "failed");
    return result;
  }
  const [error, setError] = useState<string>();
  const [pasteTooLong, setPasteTooLong] = useState(false);
  const [pendingImagePastes, setPendingImagePastes] = useState(0);
  const [attachmentError, setAttachmentError] =
    useState<Readonly<{ title: string; description: string }>>();
  /** Nothing was attached, for this one reason. */
  const refuseAttachment = (description: string) =>
    setAttachmentError({ title: "Could not attach file", description });
  const focusRestoredDraft = useRef(false);
  const beforeEdit = useRef<
    { value: MentionDraft; restore(): void } | undefined
  >(undefined);
  const restoreBeforeEdit = () => {
    const saved = beforeEdit.current;
    if (!saved) return;
    valueRef.current = saved.value;
    updateDraft(saved.value);
    saved.restore();
    focusRestoredDraft.current = true;
    beforeEdit.current = undefined;
    setError(undefined);
    caret.current = undefined;
    setLinkEdit(null);
    completion.invalidate();
  };
  const editing = useMessageEdit(session, restoreBeforeEdit);
  /** The scheduled message the composer is rewriting, its send time, the
   * reply parent and media target it keeps, and whether its files show as
   * chips (in `scheduledFiles`) rather than links in its text. */
  const [replacing, setReplacing] = useState<{
    id: string;
    at: number;
    parentId?: string;
    mediaTargetUrl?: string;
    chips?: true;
    /** The chip tag it was opened with: a save refuses once another device
     * changed the chips, which its text can't show. */
    chipTag?: string;
  }>();
  const replacingRef = useRef(replacing);
  replacingRef.current = replacing;
  /** The banner's send time, which opens the picker to change it. */
  const [replacingTime, setReplacingTime] = useState<HTMLElement | null>(null);
  const [retiming, setRetiming] = useState(false);
  const closeScheduledEdit = () => {
    replacingRef.current = undefined;
    setReplacing(undefined);
    scheduledFiles.store.clear();
    restoreBeforeEdit();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: A changed draft or edit target retires feedback about the previous paste.
  useEffect(() => {
    // Clear only shown feedback. Even an unchanged value schedules a render
    // here, inside each keystroke's commit, so fast typing would never let
    // React's nested-update count reset (React error #185).
    if (pasteTooLong) setPasteTooLong(false);
  }, [draft, editing.target]);
  const editScope = useMessageEditScope();
  const editableRows = () =>
    editMessages ??
    editScope?.exactRows?.() ??
    (threadRootId
      ? []
      : (session.channels.window?.(channelId).rows ?? [])
    ).filter((row) => !row.threadRootId);
  // A member not yet known to be an agent (say, an unloaded profile) is a
  // person: routing stays off and mentions in the text decide.
  const routing =
    solo && !withPeople && agentsOnly && !editing.target && !replacing;
  /** A Solo chat only references a person outside it: that tag notifies
   * nobody, so it neither replaces the toolbar's agents nor joins them. Until
   * the session has read all its agents, an outside name may be the viewer's
   * agent, so it is named, not a reference: the send reads again. */
  function referenced(pubkey: string) {
    if (!solo) return false;
    const chat = mentionChannel(session, channelId);
    const agents = pickedAgents(session.agentChoices);
    return (
      !!agents &&
      !chat?.members?.includes(pubkey) &&
      outsideMentionReferences(chat, agents, pubkey)
    );
  }
  /** A DM or Solo chat adds no people, so the draft shows who it only names:
   * a DM's outside keys the strip doesn't speak for (a New message's
   * recipients are its roster), and a Solo chat's references. An edit adds no
   * recipients at all. */
  const place = mentionChannel(session, channelId);
  const namedOnly = editing.target
    ? []
    : place?.channelType === "dm"
      ? value.recipients.filter(
          (person) =>
            person.pubkey !== session.viewer &&
            !outside.covered.includes(person.pubkey) &&
            !(
              mentionRoster?.map((member) => member.pubkey) ?? place.members
            )?.includes(person.pubkey),
        )
      : value.recipients.filter((person) => referenced(person.pubkey));
  const outsidePlace =
    place?.channelType === "dm" ? "DM" : solo ? "chat" : "channel";
  const named = routing
    ? recipients.filter((person) => !referenced(person.pubkey))
    : recipients;
  /** Who hears this message: a draft that opens with a tag is for whoever it
   * tags; otherwise its tags join the toolbar's agents. */
  const routedAudience = routing
    ? soloAudience(
        draft,
        value.recipients.filter((person) => !referenced(person.pubkey)),
        routed,
        () => true,
      )
    : undefined;
  // True while the text's tags alone decide, so menu picks edit those tags.
  const tagsDecide = !routing || !!routedAudience?.opensWithTag;
  const addressed = routedAudience
    ? routedAudience.recipients.map(({ pubkey, name }) => ({ pubkey, name }))
    : named;
  // The agents a send addresses: model, effort and session controls are
  // offered for each, so a one-to-one DM with an agent always has them.
  const addressedKeys = sessionTargets(addressed.map((item) => item.pubkey));
  const sessionState = useSessionState(agents, addressedKeys, sessionPlace);
  const compacting = sessionState === "compacting";
  // An explicit pick stays with its draft across remounts. Saved chats clear
  // it on send and then seed from history; SoloDraft consumes it when a new
  // chat starts.
  const pillKey = `${draftKey}:agents`;
  const keepPick = (people: readonly MentionRecipient[] | null) => {
    writeView(scope, pillKey, people?.length ? people : null);
  };
  const choose = (people: readonly MentionRecipient[]) => {
    seededRoute.current = undefined;
    setReplacedKey(undefined);
    setRouted(people);
    keepPick(people);
  };
  // The viewer emptied the toolbar while other tags address the draft. Saved
  // as an empty pick, so the draft reopens without those agents.
  const setAside = () => {
    seededRoute.current = undefined;
    setRouted([]);
    writeView(scope, pillKey, []);
    setReplacedKey(draftKey);
  };
  const audience = routing
    ? {
        recipients: addressed,
        named: tagsDecide,
        only(people: readonly MentionRecipient[]) {
          if (!people.length) return;
          const team = people.map(({ pubkey, name }) => ({ pubkey, name }));
          // While tags in the text decide, a team replaces those tags, as a
          // pick edits them. Otherwise it replaces the toolbar's agents, and
          // tags further in the text still join them.
          if (!tagsDecide) choose(team);
          else {
            if (
              !replaceRecipients([
                ...team,
                ...recipients.filter((person) => referenced(person.pubkey)),
              ])
            )
              return;
            // Once the team's tags no longer open the text, they would join
            // the toolbar's agents; the team becomes those agents, so the
            // pick still reaches the team alone.
            const now = valueRef.current;
            if (
              !soloAudience<MentionRecipient>(
                now.text,
                now.recipients.filter((person) => !referenced(person.pubkey)),
                [],
                () => true,
              ).opensWithTag
            )
              choose(team);
          }
          // Typing resumes in the draft, at its caret.
          input.current?.focus();
        },
        toggle({ pubkey, name }: MentionRecipient) {
          // The menu offers agents only: a reference never joins the route.
          if (referenced(pubkey)) return;
          // A tag in the text is removed from the text, wherever it is, and
          // from the toolbar's agents if it is there too.
          if (!tagsDecide && named.some((person) => person.pubkey === pubkey)) {
            // The toolbar keeps at least one agent: with no other tag to
            // address the draft, its only agent stays, and so does its tag.
            if (
              routed.length === 1 &&
              routed[0]?.pubkey === pubkey &&
              !named.some((person) => person.pubkey !== pubkey)
            )
              return;
            if (
              !input.current?.replaceRecipients(
                recipients.filter((person) => person.pubkey !== pubkey),
              )
            )
              return;
            completion.invalidate();
            if (routed.some((person) => person.pubkey === pubkey)) {
              if (routed.length > 1)
                choose(routed.filter((person) => person.pubkey !== pubkey));
              else if (named.some((person) => person.pubkey !== pubkey))
                setAside();
            }
            return;
          }
          // While tags in the text decide, a pick edits those tags, so it
          // always changes who gets the message. Focus and the caret stay
          // put, and only an added agent must be admissible.
          if (tagsDecide) {
            if (!recipients.some((person) => person.pubkey === pubkey)) {
              keepProseCaret(
                (at) =>
                  insert(`@${name} `, { pubkey, name }, at, undefined, false),
                false,
              );
              return;
            }
            const others = named.filter((person) => person.pubkey !== pubkey);
            // Without another tag the toolbar's agents address the draft
            // again, so its only agent stays, and so does its tag.
            if (
              !others.length &&
              routed.length === 1 &&
              routed[0]?.pubkey === pubkey
            )
              return;
            if (
              !input.current?.replaceRecipients(
                recipients.filter((person) => person.pubkey !== pubkey),
              )
            )
              return;
            completion.invalidate();
            // Once no tag opens the text, the tags left would join the
            // toolbar's agents; set those aside, so the message still goes
            // to whoever was shown, less the removed agent.
            const now = valueRef.current;
            const stillNamed = now.recipients.filter(
              (person) => !referenced(person.pubkey),
            );
            if (
              stillNamed.length &&
              !soloAudience<MentionRecipient>(
                now.text,
                stillNamed,
                [],
                () => true,
              ).opensWithTag
            )
              setAside();
            else if (routed.some((person) => person.pubkey === pubkey)) {
              // The tags left still open the text, but the pill must lose
              // the agent too, or a word typed before them brings it back.
              if (routed.length > 1)
                choose(routed.filter((person) => person.pubkey !== pubkey));
              else if (stillNamed.length) setAside();
            }
            return;
          }
          if (!routed.some((person) => person.pubkey === pubkey)) {
            // An added agent replaces any the message can no longer reach,
            // which the menu cannot uncheck.
            const admitted = admits();
            const reachable = routed.filter(
              (person) => admitted(person.pubkey) && !referenced(person.pubkey),
            );
            if (reachable.length < 32) choose([...reachable, { pubkey, name }]);
          } else if (routed.length > 1)
            choose(routed.filter((person) => person.pubkey !== pubkey));
          // Tags still address the draft, so its last agent can go.
          else if (named.length) setAside();
        },
      }
    : undefined;
  const editLocked = useListedChannel(
    listed,
    channelId,
    (channel) => !!channel?.archived || !!channel?.readOnly,
  );
  const editDisabled = disabled || editLocked;
  const chips = useMemo(
    () => composerChips(readComposerSnapshot(value.document)),
    [value.document],
  );
  const editingDisabled =
    disabled ||
    admitting ||
    sending ||
    !!accepted ||
    !!submission?.locked ||
    (editing.target && (editing.locked || editDisabled)) ||
    false;
  /** Chips coming back into a reopened message rewrite its text as no one
   * typed it, so that change is no edit of the viewer's. */
  const restoring = useRef(false);
  const notifyTyping = useTypingBroadcast(
    session.typing?.send,
    channelId,
    threadRootId,
    // A held workspace tells no one it is typing until its target is confirmed.
    active &&
      !replyHeld &&
      !editingDisabled &&
      !editing.target &&
      !submission &&
      !cached,
  );
  // The editor's placeholder is text, so a channel's own placeholder is drawn
  // over it with its sidebar icon; DMs, threads and edits keep their text.
  const ChannelIcon = useListedChannel(listed, channelId, channelIcon);
  const channelLabel =
    !editing.target && customLabel === undefined && !threadRootId;
  const iconPlaceholder =
    channelLabel && placeholder === undefined && ChannelIcon !== ChatCircleIcon;
  const label = channelLabel
    ? `Message ${ChannelIcon === LockIcon ? "" : "#"}${channelName}`
    : editing.target
      ? "Edit message"
      : (customLabel ?? "Reply to thread");
  const gifPreview = useGifDraftPreview(extensions?.tools);
  const attachments = useAttachmentDraft(
    session,
    `${scope}:${draftKey}`,
    channelId,
    !!submission?.attachments,
    host ? [scope, `${draftKey}:files`] : undefined,
  );
  // A scheduled edit's files, kept and added, apart from the draft's staged
  // ones. Each composer has its own: another composer on this draft (media
  // review beside a thread) never touches this one's edit.
  const scheduledFiles = useAttachmentDraft(
    session,
    `${scope}:${draftKey}:scheduled:${inputId}`,
    channelId,
  );
  const composerFiles = replacing ? scheduledFiles : attachments;
  const sentFiles = composerFiles.items;
  // The relay refuses a type only at upload, after the file's chip is shown.
  // Its notice names the files refused while this composer held them, until
  // dismissed. A file that arrives already refused is left to its chip: its
  // draft returned with it, or a failed send restored it under that send's
  // own notice.
  const held = useRef(attachments.items);
  const [refusedTypes, setRefusedTypes] = useState<readonly string[]>([]);
  useEffect(() => {
    const before = held.current;
    held.current = attachments.items;
    const refused = attachments.items.filter(
      (item) =>
        item.unsupported &&
        before.some((prior) => prior.id === item.id && !prior.unsupported),
    );
    if (refused.length)
      setRefusedTypes((ids) => [...ids, ...refused.map((item) => item.id)]);
  }, [attachments.items]);
  const unsupported = attachments.items.filter((item) =>
    refusedTypes.includes(item.id),
  );
  const picker = useRef<HTMLInputElement>(null);
  const pickerFocus = useRef<
    { ids: readonly string[]; owner: Element | null } | undefined
  >(undefined);
  const form = useRef<HTMLFormElement>(null);
  const composerView = useComposerScope();
  // Rows above draw their readers in this dock, around the form.
  const dockRef = useComposerDockRef();
  const layerAddress = useContext(LayerAddressContext);
  const [announcementHost, setAnnouncementHost] = useState<Element | null>(
    null,
  );
  useLayoutEffect(() => {
    const node = form.current;
    if (node)
      setAnnouncementHost(
        node.closest('[role="dialog"][aria-modal="true"]') ??
          node.ownerDocument.body,
      );
  }, []);
  const notify = useToastNotification();
  const handOffFocus = useEffectEvent(() => {
    if (!form.current?.contains(document.activeElement)) return;
    const text = input.current?.value ?? "";
    onFocusedRemoval?.();
    if (!text.trim() || !session.channels?.get?.(channelId)?.archived) return;
    const copy = async () => {
      try {
        await writeClipboardText(text);
        notify("Text copied", "success");
      } catch {
        notify("Couldn’t copy text", "error", {
          label: "Try again",
          onClick: () => void copy(),
          timeout: Infinity,
        });
      }
    };
    notify(`${solo ? "Chat" : "Channel"} archived: ${channelName}`, "info", {
      label: "Copy text",
      onClick: () => void copy(),
      timeout: Infinity,
    });
  });
  useLayoutEffect(() => () => handOffFocus(), []);
  const canAttach = submission
    ? !!submission.attachments && !!session.attachments?.uploadForNewChat
    : !!session.attachments;
  const voice = useVoiceCapture(
    attachments.store,
    !active ||
      editingDisabled ||
      !!editing.target ||
      !!replacing ||
      !canAttach ||
      replyHeld,
    refuseAttachment,
  );
  useEffect(() => {
    if (disabled) attachments.store.cancel();
    else attachments.store.resume();
  }, [disabled, attachments.store]);
  // Queued uploads wait for the release too; they resume where they were.
  // The hold starts in the commit that holds Send, before an upload settles.
  // It ends with the passive effects, after a closing composer's store
  // subscription ends, so only a view that stays open resumes the queue.
  const uploadHold = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (replyHeld) uploadHold.current = attachments.store.hold();
  }, [replyHeld, attachments.store]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each hold the layout effect takes ends here.
  useEffect(() => {
    const release = uploadHold.current;
    uploadHold.current = undefined;
    return release;
  }, [replyHeld, attachments.store]);
  useEffect(() => {
    const pending = pickerFocus.current;
    if (!pending) return;
    const selected = pending.ids.map((id) =>
      sentFiles.find((item) => item.id === id),
    );
    if (
      !presented ||
      editingDisabled ||
      editing.target ||
      document.activeElement !== pending.owner ||
      selected.some((item) => !item || item.status === "error")
    ) {
      pickerFocus.current = undefined;
      return;
    }
    if (selected.every((item) => item?.status === "ready")) {
      pickerFocus.current = undefined;
      input.current?.focus();
      return;
    }
    // A later upload must not undo a deliberate focus move, even a round trip.
    const moved = (event: FocusEvent) => {
      if (event.target !== pending.owner) pickerFocus.current = undefined;
    };
    document.addEventListener("focusin", moved, true);
    return () => document.removeEventListener("focusin", moved, true);
  }, [sentFiles, presented, editingDisabled, editing.target]);
  const dragging = useFileDrop(
    form,
    active &&
      canAttach &&
      !replyHeld &&
      !editingDisabled &&
      !editing.target &&
      !voice.capturing,
    attachFiles,
  );
  function attachFiles(files: readonly File[], folders?: ReadonlySet<File>) {
    if (
      !permitted.current ||
      editingDisabled ||
      voice.isCapturing() ||
      !files.length
    )
      return;
    if (editing.target) {
      refuseAttachment("Finish editing before attaching new files.");
      return;
    }
    // A release moves only text, so files wait for the confirmed target.
    if (sendHeld.current) {
      refuseAttachment(
        "Attach files after the page confirms where replies go.",
      );
      return;
    }
    if (!canAttach) {
      refuseAttachment(
        submission?.attachments
          ? "Create this conversation before attaching files."
          : submission
            ? "Files can’t be attached here."
            : "Uploads are unavailable on this connection.",
      );
      return;
    }
    // A drop can hold folders, which the notice must not call files.
    const kind = !folders?.size
      ? "file"
      : folders.size === files.length
        ? "folder"
        : "item";
    const store = (replacingRef.current ? scheduledFiles : attachments).store;
    try {
      const before = store.snapshot().length;
      const left = store.add(files, undefined, folders);
      const added = store
        .snapshot()
        .slice(before)
        .map((item) => item.id);
      const refused = files.length - added.length;
      setAttachmentError(
        left.length
          ? {
              title: added.length
                ? `Could not attach ${refused} of ${files.length} ${kind}s`
                : `Could not attach ${refused} ${kind}s`,
              description: left.join(" "),
            }
          : undefined,
      );
      return added;
    } catch (reason) {
      setAttachmentError({
        title: `Could not attach ${kind}`,
        description:
          reason instanceof Error ? reason.message : "Could not attach files.",
      });
    }
  }
  const attachCurrentFiles = useRef(attachFiles);
  attachCurrentFiles.current = attachFiles;
  const outbox = session.outbox;
  const canBroadcast =
    allowChannelBroadcast &&
    !replyParentId &&
    !replyHeld &&
    !disabled &&
    !editing.target &&
    !replacing &&
    !value.forward &&
    outbox?.supports(9);
  const emptyDraft = untouchedDraft(value) && !sentFiles.length;
  useLayoutEffect(() => {
    if (!canBroadcast || !presented || emptyDraft) setAlsoSendToChannel(false);
  }, [canBroadcast, presented, emptyDraft]);
  const emojiCatalog = useSyncExternalStore(
    session.emoji.subscribe,
    session.emoji.snapshot,
    session.emoji.snapshot,
  );
  const largeEmojiDraft = usesLargeEmojiPresentation(
    draft,
    emojiCatalog.entries,
  );
  const completion = useCompletionEditor(
    input,
    active && !editingDisabled && !!outbox?.supports(9),
  );
  const [annotationMenu, setAnnotationMenu] = useState<AnnotationMenuRequest>();
  const closeAnnotationMenu = useCallback(
    () => setAnnotationMenu(undefined),
    [],
  );
  function loadSaved(raw: string | null) {
    diagnose("load", revision.current, raw);
    let next: MentionDraft;
    try {
      next = restoreChatLinks(mentionDraft(JSON.parse(raw ?? "null")));
    } catch {
      next = mentionDraft("");
    }
    cancelDraftSave();
    forgetConflict();
    revision.current = raw;
    draftAtRevision.current = next;
    savedCursor.current = draftRetirementCursor(scope, draftKey);
    dirty.current = false;
    edited.current = false;
    valueRef.current = next;
    updateDraft(next);
    input.current?.reset(next);
    setAlsoSendToChannel(false);
    // A replaced draft keeps none of the outside-mention switches.
    outside.reset();
    completion.invalidate();
    setLinkEdit(null);
    restoreSelection.current = undefined;
    caret.current = undefined;
    setConflict(false);
    setStorageFailed(false);
  }
  function visibleDraftWasRetired(current: string | null, removed?: string) {
    const backup = conflictDraft.current?.saved;
    const local = valueRef.current;
    const unchangedBackup = backup?.draft === local;
    const raw = unchangedBackup
      ? backup.revision
      : draftAtRevision.current === local
        ? revision.current
        : undefined;
    const cursor = unchangedBackup ? backup.cursor : savedCursor.current;
    return (
      raw != null &&
      current !== raw &&
      (raw === removed || draftWasRetired(scope, draftKey, raw, cursor))
    );
  }
  // Message-local picks return with their recovered draft. Solo preferences
  // remain the chat's current choices, including edits made during an upload.
  const reconcileDraft = useEffectEvent(
    (
      restored?: MentionDraft,
      recoveredPicks?: DraftPicks,
      deletedRevision?: string,
      // The draft was hidden until now, behind a message edit.
      hidden = false,
    ) => {
      traceDraft(scope, draftKey, "reconcile", diagnosticEditor);
      if (
        submission ||
        editing.target ||
        replacingRef.current ||
        writing.current
      )
        return;
      const currentPurgeToken = viewScopePurgeToken(scope);
      if (currentPurgeToken !== undefined && currentPurgeToken !== purgeToken) {
        setAccepted(undefined);
        loadSaved(null);
        return;
      }
      if (accepted) {
        // The recovered revision can precede attachment adoption. The explicit
        // recovery notification below reconciles the mounted owner afterward.
        if (recoveryFor(session).get(recoveryKey) === accepted) return;
        const current = viewRevision(scope, draftKey);
        if (current !== undefined) {
          setAccepted(undefined);
          loadSaved(current);
          if (!stickyPicks && restored && current === JSON.stringify(restored))
            setPicks(recoveredPicks ?? {});
        }
        return;
      }
      const current = viewRevision(scope, draftKey);
      if (current === undefined) return;
      if (visibleDraftWasRetired(current, deletedRevision)) {
        loadSaved(current);
        return;
      }
      diagnose("reconcile", revision.current, current);
      const recovering = !!restored && current === JSON.stringify(restored);
      if (current === revision.current) {
        // The storage listener usually loads the recovered revision before
        // its notification arrives.
        if (!stickyPicks && recovering && !dirty.current)
          setPicks(recoveredPicks ?? {});
        return;
      }
      const empty =
        !valueRef.current.text.trim() &&
        !valueRef.current.recipients.length &&
        !composerMarkdown(valueRef.current).trim();
      // An explicit successful recovery may replace only the cleared follow-up,
      // never a meaningful unsaved edit. Ordinary external revisions keep their
      // conflict behavior. The storage notification may have just backed up
      // that empty follow-up before the explicit recovery reaches this editor.
      if (recovering && empty && !sendAttempt.current) loadSaved(current);
      else if (
        dirty.current ||
        sendAttempt.current ||
        // Loading closes an open link dialog and discards what it holds.
        linkEdit ||
        // Text typed here is never replaced under the user: storage can lose
        // a save that read back, and another window can write mid-typing. The
        // user is here while focus is in this composer, its controls included.
        // A composer holding nothing has nothing to offer back.
        (edited.current &&
          !(empty && !valueRef.current.forward) &&
          !hidden &&
          form.current?.contains(document.activeElement) &&
          document.hasFocus())
      ) {
        const pending = cancelDraftSave();
        // Two windows can independently arrive at the same draft before saving.
        if (pending && current === JSON.stringify(pending.draft)) {
          revision.current = current;
          draftAtRevision.current = pending.draft;
          savedCursor.current = draftRetirementCursor(scope, draftKey);
          setStorageFailed(false);
        } else {
          diagnose("changed", revision.current, current);
          reportConflict();
        }
        return;
      } else loadSaved(current);
      if (!stickyPicks && recovering) setPicks(recoveredPicks ?? {});
    },
  );
  const editingDraft = !!editing.target || !!replacing;
  // Only this editor holds an open edit of a sent or scheduled message (its
  // text and new files skip the saved draft) until Save or Cancel, and the
  // edits a failed save or a conflict keeps here.
  useUnsavedEdits(
    editingDraft || storageFailed || conflict || submissionUnsaved,
  );
  const deferredRecovery = useRef<RecoveredSend | undefined>(undefined);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (submission) return;
    const stop = subscribeView(
      scope,
      (_key, removed) =>
        reconcileDraft(
          undefined,
          undefined,
          removed?.find(({ key }) => key === draftKey)?.revision,
        ),
      draftKey,
    );
    // Reconcile changes while message-edit mode or mounting paused this listener.
    // The draft restored on leaving an edit was hidden throughout it, so a
    // fully saved one follows wherever focus lands afterwards.
    reconcileDraft(
      deferredRecovery.current?.draft,
      deferredRecovery.current?.picks,
      undefined,
      wasEditing.current && !editingDraft,
    );
    wasEditing.current = editingDraft;
    if (!editingDraft && deferredRecovery.current) {
      takeMissedRecovery(session, recoveryKey);
      setError(errorForRecovery(deferredRecovery.current.preparationError));
      deferredRecovery.current = undefined;
    }
    return stop;
  }, [scope, submission, editingDraft, session, recoveryKey, draftKey]);
  const receiveRecovery = useEffectEvent((recovered: RecoveredSend) => {
    const hidden = editing.target || replacingRef.current;
    if (hidden) deferredRecovery.current = recovered;
    reconcileDraft(recovered.draft, recovered.picks);
    if (!hidden) {
      takeMissedRecovery(session, recoveryKey);
      setError(errorForRecovery(recovered.preparationError));
    }
  });
  useEffect(() => {
    const stop = subscribeRecovery(session, recoveryKey, (recovered) =>
      receiveRecovery(recovered),
    );
    // Recovery may have completed between unmount and this subscription. Replay
    // only if its saved caption still owns the draft; never attach an old error
    // to a replacement written while the composer was away.
    const missed = missedRecovery.get(session)?.get(recoveryKey);
    if (missed) {
      if (viewRevision(scope, draftKey) === JSON.stringify(missed.draft))
        receiveRecovery(missed);
      else takeMissedRecovery(session, recoveryKey);
    }
    return stop;
  }, [session, recoveryKey, scope, draftKey]);
  function resolveDraft(keep: boolean) {
    cancelDraftSave();
    const current = viewRevision(scope, draftKey);
    diagnose(keep ? "keep" : "use-saved", revision.current, current);
    if (current === undefined) {
      setStorageFailed(true);
      return;
    }
    if (keep && !visibleDraftWasRetired(current)) {
      dirty.current = true;
      persist(valueRef.current, current);
    } else loadSaved(current);
  }
  function finishDraft(pending: AcceptedDraft) {
    if (recoveryFor(session).get(recoveryKey) !== pending) {
      reconcileDraft();
      return;
    }
    const result = persist(pending.next, pending.revision, pending);
    // No stale sent text needs cleanup if nothing was saved and absence is
    // still readable.
    if (
      result === "failed" &&
      (pending.revision !== null || viewRevision(scope, draftKey) !== null)
    )
      return;
    const peerRevision =
      result === "changed" ? viewRevision(scope, draftKey) : undefined;
    if (result === "changed" && peerRevision === undefined) return;
    recoveryFor(session).delete(recoveryKey);
    setAccepted(undefined);
    // Another editor owns this revision. Acceptance cannot erase its work.
    if (peerRevision !== undefined) {
      loadSaved(peerRevision);
      return;
    }
    dirty.current = false;
    edited.current = false;
    onDraftSaved?.(pending.sent);
  }
  useEffect(() => {
    if (outbox?.supports(9)) void session.emoji.ensure();
  }, [session, outbox]);
  useLayoutEffect(() => {
    // Delivery closes while the input is still disabled. Focus only after React
    // has committed the restored, editable draft; preserve its saved selection.
    if (focusRestoredDraft.current) {
      focusRestoredDraft.current = false;
      input.current?.focus();
    }
    if (restoreSelection.current) {
      const { start, end } = restoreSelection.current;
      input.current?.focus();
      input.current?.setSelectionRange(start, end);
      restoreSelection.current = undefined;
      return;
    }
    if (caret.current === undefined) return;
    input.current?.focus();
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });
  const requestDeletion = useMessageDeletion();
  const startEdit = useEffectEvent((row: ChannelMessage) => {
    if (
      !permitted.current ||
      editingDisabled ||
      editDisabled ||
      submission ||
      !input.current
    )
      return;
    const current = editableRows().find((item) => item.id === row.id);
    if (!current || !lastEditableMessage(session, [current])) {
      setError("This message is no longer available to edit.");
      return;
    }
    if (editing.target || replacingRef.current) {
      setError("Finish or cancel your current edit first.");
      input.current.focus();
      return;
    }
    flushDraft();
    completion.invalidate();
    beforeEdit.current = {
      value: valueRef.current,
      restore: input.current.checkpoint(),
    };
    const next = mentionDraft(
      editing.start(current, (body) => composerMarkdown(mentionDraft(body))),
    );
    valueRef.current = next;
    updateDraft(next);
    input.current.reset(next);
    setLinkEdit(null);
    caret.current = next.text.length;
    setError(undefined);
  });
  const startQueuedEdit = (id: string) => {
    if (
      !host ||
      !permitted.current ||
      editingDisabled ||
      submission ||
      !input.current
    )
      return;
    if (editing.target || replacingRef.current) {
      setError("Finish or cancel your current edit first.");
      input.current.focus();
      return;
    }
    try {
      const queue = followUpQueue(host);
      const entry = queue
        .snapshot()
        .find((entry) => entry.id === id && entry.channelId === channelId);
      if (!entry?.message)
        throw new Error("This queued message is no longer available to edit.");
      const lease = queue.edit(id);
      flushDraft();
      completion.invalidate();
      beforeEdit.current = {
        value: valueRef.current,
        restore: input.current.checkpoint(),
      };
      const body = editing.startDraft({
        id,
        content: entry.text,
        // The edit keeps the chips still in it, so a removed chip's context
        // never sends.
        saveDraft: (text) => lease.save(text, draftTokens(valueRef.current)),
        cancelDraft: lease.cancel,
      });
      const next = mentionDraft(body);
      valueRef.current = next;
      updateDraft(next);
      input.current.reset(next);
      // Its chips come back as chips where their text is unambiguous; the
      // rest stay text and send no context.
      restoring.current = true;
      try {
        input.current.restoreChips(entry.message.tokens ?? []);
      } finally {
        restoring.current = false;
      }
      setLinkEdit(null);
      caret.current = next.text.length;
      setError(undefined);
    } catch (reason) {
      // An edit that never opened mustn't keep the draft from saving.
      beforeEdit.current = undefined;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const startScheduledEdit = (item: ScheduledSend) => {
    if (
      !item.message ||
      !permitted.current ||
      editingDisabled ||
      submission ||
      !input.current
    )
      return;
    if (editing.target || replacingRef.current) {
      setError("Finish or cancel your current edit first.");
      input.current.focus();
      return;
    }
    flushDraft();
    completion.invalidate();
    beforeEdit.current = {
      value: valueRef.current,
      restore: input.current.checkpoint(),
    };
    const [row] = foldMessages(channelId, "", [item.message], {
      includeReplies: true,
    });
    const text = row
      ? messageEditText(
          row,
          session.profiles.snapshot(),
          session.agentLibrary.snapshot().identities,
        )
      : item.message.content;
    // Its uploads show as chips, as they did before it was scheduled, when
    // the text ends with exactly the links attachmentMessage appended for
    // them; the rest of the text stays as written. Otherwise it is edited
    // as text, links and all.
    // Only uploads this community's relay holds, as a new send checks them.
    const origin = splitPartition(session.scope)?.communityOrigin;
    const uploads = imetaAttachments(item.message.tags);
    const ours =
      !!origin &&
      uploads.length <= MAX_ATTACHMENT_FILES &&
      uploads.length ===
        item.message.tags.filter(([name]) => name === "imeta").length &&
      uploads.every((upload) => {
        try {
          validateUploadResult(upload, origin, upload.size, upload.name);
          return true;
        } catch {
          return false;
        }
      });
    const links = uploads
      .map((upload) => attachmentMarkdown(upload.name, upload))
      .join("\n\n");
    const caption = !(ours && uploads.length)
      ? undefined
      : text === links
        ? ""
        : text.endsWith(`\n\n${links}`)
          ? text.slice(0, -links.length - 2)
          : undefined;
    const next = mentionDraft(caption ?? text);
    const chipTag = item.message.tags.find(
      ([name]) => name === MESSAGE_TOKENS_TAG,
    )?.[1];
    let signed: readonly ComposerToken[] = [];
    try {
      signed = readMessageTokens(item.message);
    } catch {
      // Invalid chips were never shown; the edit restores none of them.
    }
    const at = item.sendAt ?? Math.floor(Date.now() / 1000);
    const kept = (name: string, marker?: string) =>
      item.message?.tags.find(
        (tag) => tag[0] === name && (marker === undefined || tag[3] === marker),
      )?.[1];
    const parentId = kept("e", "reply");
    const media = kept(MEDIA_TARGET_TAG);
    replacingRef.current = {
      id: item.id,
      at,
      ...(parentId ? { parentId } : {}),
      ...(media ? { mediaTargetUrl: media } : {}),
      ...(caption === undefined ? {} : { chips: true as const }),
      ...(chipTag === undefined ? {} : { chipTag }),
    };
    scheduledFiles.store.clear();
    if (caption !== undefined)
      scheduledFiles.store.adopt(uploads.map(uploadedItem));
    setReplacing(replacingRef.current);
    valueRef.current = next;
    updateDraft(next);
    input.current.reset(next);
    // Its chips come back as chips where their text is unambiguous; the rest
    // stay text and send no context.
    restoring.current = true;
    try {
      input.current.restoreChips(signed);
    } finally {
      restoring.current = false;
    }
    setLinkEdit(null);
    caret.current = next.text.length;
    setError(undefined);
    input.current.focus();
  };
  // A scheduled reply is filed under the root its send names.
  useScheduledEditRequest(
    channelId,
    threadRootId ? (sourceRootId ?? threadRootId) : undefined,
    startScheduledEdit,
  );
  useEffect(() => {
    if (!editScope) return;
    const start = (row: ChannelMessage) => startEdit(row);
    editScope.current = start;
    editScope.input.current = input.current;
    return () => {
      if (editScope.current === start) {
        editScope.current = undefined;
        editScope.input.current = null;
      }
    };
  }, [editScope]);
  // DOM props are committed before child layout effects; closures can still
  // carry the preceding render's enabled state during that interval.
  const editable = () =>
    permitted.current &&
    !editingDisabled &&
    !!outbox?.supports(9) &&
    !!input.current?.isConnected &&
    !input.current.disabled &&
    !input.current.readOnly;
  /** Like `insertTerminated`, counting a typed terminator alone as inserted. */
  function insert(...args: Parameters<typeof insertTerminated>) {
    return !!insertTerminated(...args);
  }
  function insertTerminated(
    text: string,
    recipient?: MentionRecipient,
    range?: CompletionQuery,
    /** The typed key that ended the query: a closing emoji colon, or the key
     * that follows a mention in place of its space. */
    terminator?: string,
    focus = true,
  ) {
    const field = input.current;
    if (!editable() || !field || typeof text !== "string") return false;
    // Edits replace prose; they do not change the original notification recipients.
    if (editing.target && recipient) {
      text = editMentionText(recipient, terminator);
      recipient = undefined;
      terminator = undefined;
    }
    if (recipient && !admits()(recipient.pubkey)) {
      setError(
        "This recipient is no longer available. Remove it or refresh choices.",
      );
      return false;
    }
    if (recipient && valueRef.current.recipients.length >= 32) {
      setError("Choose at most 32 recipients");
      return false;
    }
    completion.invalidate();
    const selected = recipient && editorMention(recipient);
    const inserted = field.insertText(text, selected, range, terminator, focus);
    if (!inserted) {
      setError("Message is too long to insert text");
      return false;
    }
    if (recipient) rememberMention(session, channelId, recipient.pubkey);
    setError(undefined);
    return inserted;
  }
  /** Completed and picked emoji are followed by a space, so typing continues
   * as a new word. A space or tab already at `at` is reused: the caret moves
   * past it instead of doubling it. */
  function insertEmoji(
    text: string,
    at: number,
    range?: CompletionQuery,
    terminator?: string,
  ) {
    const separated = /^[ \t]/.test(valueRef.current.text.slice(at));
    const start = range?.start ?? input.current?.selectionStart ?? at;
    const value =
      /^:\d{1,64}:/.test(text) &&
      /\d/.test(valueRef.current.text[start - 1] ?? "")
        ? ` ${text}`
        : text;
    const inserted = insertTerminated(
      separated ? value : `${value} `,
      undefined,
      range,
      terminator,
    );
    if (!inserted) return false;
    const field = input.current;
    const end = field?.selectionEnd ?? 0;
    // A typed colon can land without conversion at the length limit; the
    // caret then stays after the literal colon.
    if (separated && field?.value.slice(end - text.length, end) === text)
      field.setSelectionRange(end + 1, end + 1);
    return inserted;
  }
  function insertToolText(text: string) {
    const end = input.current?.selectionEnd;
    return (
      attachGif(text) ??
      (end !== undefined && isEmojiOnly(text, emojiCatalog.entries)
        ? !!insertEmoji(text, end)
        : insert(text))
    );
  }
  /** A tool's lone GIF joins the attachment row, sent after the caption like
   * the row's other media, rather than sitting in prose at the caret. An edit
   * has no attachment row, so its GIF stays in the text. */
  function attachGif(text: string) {
    if (
      !gifPreview ||
      editing.target ||
      replacingRef.current ||
      !stageableGif(text) ||
      !draftGif(text, session.media)
    )
      return;
    if (!editable()) return false;
    const current = valueRef.current.gifs ?? [];
    if (!current.includes(text)) {
      if (current.length >= MAX_DRAFT_GIFS) {
        setError(`Attach at most ${MAX_DRAFT_GIFS} GIFs per message.`);
        return false;
      }
      const next = { ...valueRef.current, gifs: [...current, text] };
      if (composerMarkdown(next).length > 16000) {
        setError("Message is too long to attach this GIF");
        return false;
      }
      saveDraft(next);
    }
    setError(undefined);
    input.current?.focus();
    return true;
  }
  // A Space typed before the chooser could decide holds its name as a chip
  // with no recipient; the provider's resolver settles it off-screen. The
  // chip's id keys its resolver here, and the draft says which chips exist.
  const pendingMentions = useRef(
    new Map<
      string,
      {
        resolve: CompletionPending["resolve"];
        explicit?: true;
        controller?: AbortController | undefined;
        /** Settles with the typed name and why when the chip returned to prose. */
        settled?: Promise<PendingRefusal | undefined> | undefined;
      }
    >(),
  );
  function settlePendingMention(
    id: string,
    recipient: MentionRecipient | null,
    signal: AbortSignal,
  ) {
    const entry = pendingMentions.current.get(id);
    if (!entry || signal.aborted) return;
    // Exactly what Tab would have inserted: well formed (the resolution is a
    // provider's answer), admitted now, within the cap.
    const reason: PendingRefusal["reason"] | undefined = !wellFormedRecipient(
      recipient,
    )
      ? "unresolved"
      : !admits()(recipient.pubkey)
        ? "unavailable"
        : valueRef.current.recipients.length >= 32
          ? "limit"
          : undefined;
    const accepted =
      recipient && !reason
        ? {
            pubkey: recipient.pubkey,
            name: recipient.name,
            ...(entry.explicit ? { explicit: true as const } : {}),
            ...(recipient.agent === true ? { agent: true as const } : {}),
          }
        : null;
    const name = valueRef.current.pending?.find((chip) => chip.id === id)?.name;
    // Held through an IME composition, the outcome is a promise: the chip is
    // still pending until the replay, so the entry stays until it lands.
    return Promise.resolve(
      input.current?.settlePendingMention(id, accepted) ?? false,
    ).then((applied) => settled(id, accepted, applied, name ?? "", reason));
  }
  function settled(
    id: string,
    accepted: MentionRecipient | null,
    applied: boolean,
    name: string,
    reason: PendingRefusal["reason"] | undefined,
  ): PendingRefusal | undefined {
    const entry = pendingMentions.current.get(id);
    if (!entry) return;
    if (!applied) {
      // The chip left the draft in the commit before the effect below could
      // abort this resolution. Keep its resolver: redo restores the chip under
      // the same id, and the effect starts it again.
      entry.controller = undefined;
      entry.settled = undefined;
      return;
    }
    pendingMentions.current.delete(id);
    if (
      accepted &&
      valueRef.current.recipients.some((p) => p.pubkey === accepted.pubkey)
    ) {
      rememberMention(session, channelId, accepted.pubkey);
      return;
    }
    // Accepted but written as text: its current name overran the length limit.
    return {
      name,
      reason:
        reason ??
        (valueRef.current.recipients.length >= 32 ? "limit" : "length"),
    };
  }
  function resolvePendingMention(id: string) {
    const entry = pendingMentions.current.get(id);
    if (!entry) return;
    if (!entry.controller) {
      const controller = new AbortController();
      entry.controller = controller;
      entry.settled = resolveChip(
        id,
        (s) => bounded(entry.resolve, s),
        controller.signal,
      );
    }
    return entry.settled;
  }
  /** One resolution per chip, through the longer names it continues into:
   * a chip whose name only longer known names kept from selecting extends
   * over the words typed after it when they complete one, and that name is
   * resolved under the same signal. Anything else returns it to prose, and
   * the promise settles with the typed name it returned and why. */
  async function resolveChip(
    id: string,
    resolve: CompletionPending["resolve"],
    signal: AbortSignal,
  ): Promise<PendingRefusal | undefined> {
    const outcome = await resolve(signal).catch(() => null);
    if (signal.aborted) return;
    if (!outcome || !("continued" in outcome))
      return settlePendingMention(id, outcome, signal);
    const next = typedContinuation(id, outcome.continued);
    const extended =
      next &&
      (await Promise.resolve(
        input.current?.extendPendingMention(id, next.remainder) ?? false,
      ));
    if (signal.aborted) return;
    if (next && extended)
      return resolveChip(id, (s) => bounded(next.resolve, s), signal);
    return settlePendingMention(id, null, signal);
  }
  /** `resolve` held to `MENTION_RESOLVE_TIMEOUT_MS`. The contract does not
   * ask a provider to time itself, so the host bounds every link: the first
   * resolution and each longer name a chip extends into. The bundled resolver
   * races its first resolution against the same constant, redundant under
   * this but harmless, and answers a chained resolve at once over the page it
   * already read. Expiry is null, prose, as the resolver's own bound is.
   * The provider gets its own signal, which follows the chip's and is also
   * aborted at expiry, so work that outlives the bound is told to stop; and
   * the chip's abort clears the timer, so a provider that ignores it leaves
   * nothing running after Backspace or unmount. */
  function bounded(
    resolve: CompletionPending["resolve"],
    signal: AbortSignal,
  ): Promise<CompletionResolution> {
    return new Promise((settle) => {
      const own = new AbortController();
      const timer = setTimeout(() => {
        settle(null);
        end();
      }, MENTION_RESOLVE_TIMEOUT_MS);
      const end = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", end);
        own.abort();
      };
      signal.addEventListener("abort", end, { once: true });
      resolve(own.signal)
        .then(settle, () => settle(null))
        .finally(end);
    });
  }
  /** The longest of `continued` that the chip's name plus the words typed
   * after it, up to a name boundary, spell: the name Space would have needed
   * typed in full. None when the words complete no name or stop mid-word.
   * The remainder ends on the name's last character: `normalizeName` trims,
   * so `Example ` spells the same name as `Example`, and extending over the
   * separator would join the chip to whatever is typed after it. */
  function typedContinuation(
    id: string,
    continued: readonly CompletionPending[],
  ) {
    const chip = valueRef.current.pending?.find((item) => item.id === id);
    if (!chip) return undefined;
    const { text } = valueRef.current;
    const names = new Map(continued.map((c) => [normalizeName(c.name), c]));
    const longest = Math.max(...[...names.keys()].map((n) => n.length));
    let found:
      | { remainder: string; resolve: CompletionPending["resolve"] }
      | undefined;
    for (let end = chip.end + 1; end <= text.length; end++) {
      const remainder = text.slice(chip.end, end);
      const name = normalizeName(chip.name + remainder);
      if (name.length > longest) break;
      if (/\s$/u.test(remainder) || !mentionBoundary(text, end)) continue;
      const next = names.get(name);
      if (next) found = { remainder, resolve: next.resolve };
    }
    return found;
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reconciles resolvers against the chips in the draft; the helpers read current refs.
  useEffect(() => {
    const alive = new Set(value.pending?.map((chip) => chip.id));
    for (const [id, entry] of pendingMentions.current) {
      if (alive.has(id)) resolvePendingMention(id);
      else if (entry.controller) {
        // Backspace, undo or Clear removed the chip. Redo brings it back under
        // the same id, and this effect starts its resolution again.
        entry.controller.abort();
        entry.controller = undefined;
        entry.settled = undefined;
      }
    }
  }, [value.pending]);
  useEffect(
    () => () => {
      for (const entry of pendingMentions.current.values())
        entry.controller?.abort();
    },
    [],
  );
  function insertMention(recipient: MentionRecipient) {
    if (!wellFormedRecipient(recipient)) return false;
    if (!solo || editing.target)
      return insert(`@${recipient.name} `, recipient);
    return keepProseCaret((at) =>
      insert(`@${recipient.name} `, recipient, at, undefined, false),
    );
  }
  /** Solo chats address agents up front: a picked tag joins the leading tags,
   * wherever the caret is. The insertion maps the caret, so the caret and its
   * Undo both stay in the prose it was in. */
  function keepProseCaret(add: (at: CompletionQuery) => boolean, focus = true) {
    const before = valueRef.current;
    let start = 0;
    for (const tag of [...before.recipients].sort(
      (a, b) => a.start - b.start,
    )) {
      if (tag.start !== start || !/[ \t]/.test(before.text[tag.end] ?? ""))
        break;
      start = tag.end;
      while (/[ \t]/.test(before.text[start] ?? "")) start++;
    }
    const caret = input.current?.selectionStart ?? before.text.length;
    if (!add({ start, end: start, query: "" })) return false;
    // A caret among the leading tags has no prose to stay in.
    if (caret < start)
      input.current?.setSelectionRange(
        valueRef.current.text.length,
        valueRef.current.text.length,
      );
    if (focus) input.current?.focus();
    return true;
  }
  function insertMentions(
    recipients: readonly MentionRecipient[],
    range?: CompletionQuery,
  ) {
    if (
      !Array.isArray(recipients) ||
      !recipients.length ||
      recipients.some(
        (person) =>
          !person ||
          typeof person.pubkey !== "string" ||
          !/^[0-9a-f]{64}$/.test(person.pubkey) ||
          typeof person.name !== "string" ||
          !person.name.trim(),
      )
    )
      return false;
    const unique = [
      ...new Map(
        recipients.map((person) => [person.pubkey, editorMention(person)]),
      ).values(),
    ];
    if (unique.length > 32) {
      setError("Choose at most 32 recipients");
      return false;
    }
    if (
      !permitted.current ||
      editingDisabled ||
      !outbox?.supports(9) ||
      !input.current?.isConnected ||
      input.current.disabled ||
      input.current.readOnly
    )
      return false;
    // Message edits only add references, never new notification intent.
    if (editing.target)
      return insert(
        unique.map((person) => editMentionText(person)).join(""),
        undefined,
        range,
      );
    const admitted = admits();
    if (unique.some((person) => !admitted(person.pubkey))) {
      setError(
        "A team member is no longer available. Refresh choices before trying again.",
      );
      return false;
    }
    const text = unique.map((person) => `@${person.name} `).join("");
    if (
      !(solo && !range
        ? keepProseCaret(
            (at) =>
              !!input.current?.insertText(text, unique, at, undefined, false),
          )
        : input.current.insertText(text, unique, range))
    ) {
      setError(
        "The team would exceed the message length or 32-recipient limit. Nothing was added.",
      );
      return false;
    }
    completion.invalidate();
    for (const person of unique)
      rememberMention(session, channelId, person.pubkey);
    setError(undefined);
    return true;
  }
  function replaceRecipients(recipients: readonly MentionRecipient[]) {
    if (
      !Array.isArray(recipients) ||
      recipients.some(
        (person) =>
          !person ||
          typeof person.pubkey !== "string" ||
          !/^[0-9a-f]{64}$/.test(person.pubkey) ||
          typeof person.name !== "string" ||
          !person.name.trim(),
      ) ||
      !permitted.current ||
      editingDisabled ||
      editing.target ||
      !outbox?.supports(9) ||
      !input.current?.isConnected ||
      input.current.disabled ||
      input.current.readOnly
    )
      return false;
    const unique = [
      ...new Map(recipients.map((person) => [person.pubkey, person])).values(),
    ];
    const admitted = admits();
    if (unique.length > 32 || unique.some((person) => !admitted(person.pubkey)))
      return false;
    if (!input.current.replaceRecipients(unique.map(editorMention)))
      return false;
    completion.invalidate();
    setError(undefined);
    return true;
  }
  function replaceRecipientsIfEmpty(recipients: readonly MentionRecipient[]) {
    const current = valueRef.current;
    const prose = [...current.recipients]
      .sort((a, b) => b.start - a.start)
      .reduce(
        (text, tag) => text.slice(0, tag.start) + text.slice(tag.end),
        current.text,
      );
    return !prose.trim() && replaceRecipients(recipients);
  }
  function insertResource(resource: ComposerResource): true | string {
    if (
      !permitted.current ||
      editingDisabled ||
      !outbox?.supports(9) ||
      !input.current?.isConnected
    )
      return "The message can't be edited right now";
    completion.invalidate();
    return input.current.insertResource(resource);
  }
  function replaceCompletion(
    edit: HostCompletionEdit,
    query: CompletionQuery,
    observation: ComposerObservation,
    key?: string,
  ) {
    if (
      !completion.valid(observation) ||
      valueRef.current.text !== observation.text
    )
      return false;
    // A typed terminator (Space, closing punctuation after a name, the closing
    // emoji colon) stays literal in code. Tab, Enter and a click are not typed.
    const typed = key?.length === 1 ? key : undefined;
    if (typed) {
      const doc = readComposerSnapshot(valueRef.current.document);
      const context = doc
        ? composerMarkdownContext(doc)
        : { text: observation.text, protected: [] };
      if (
        [...context.protected, ...markdownRanges(context.text).literal].some(
          (r) => query.start < r.end && query.end > r.start,
        )
      )
        return false;
    }
    const chosen = chosenWorkspace(edit);
    if (chosen !== undefined) {
      // The chat's workspace leaves no text behind; the control shows it.
      if (!workspace || editing.target || !insert("", undefined, query))
        return false;
      workspace.choose(chosen);
      return true;
    }
    if ("pending" in edit && edit.pending) {
      // Edits replace prose and add no recipients, so a chip that may become
      // one has no place there: the typed key stays literal.
      const field = input.current;
      if (editing.target || !editable() || !field) return false;
      completion.invalidate();
      const id = field.insertPendingMention(edit.pending.name, query, typed);
      if (!id) return false;
      pendingMentions.current.set(id, {
        resolve: edit.pending.resolve,
        ...(hasHumanMentionSelection() ? { explicit: true } : {}),
      });
      setError(undefined);
      return true;
    }
    if ("mentions" in edit && edit.mentions)
      return insertMentions(edit.mentions, query);
    if ("mention" in edit && edit.mention)
      return insert(`@${edit.mention.name} `, edit.mention, query, typed);
    if ("token" in edit && edit.token) {
      if (editing.target) return false;
      completion.invalidate();
      return input.current?.insertToken(edit.token, query) ?? false;
    }
    if (typeof edit.text !== "string") return false;
    const terminator = key === ":" ? key : undefined;
    return isEmojiOnly(edit.text, emojiCatalog.entries)
      ? insertEmoji(edit.text, query.end, query, terminator)
      : insertTerminated(`${edit.text} `, undefined, query, terminator);
  }
  const currentAdmission = () =>
    live.current &&
    permitted.current &&
    !sendAttempt.current?.signal.aborted &&
    (!ownSoloConversation ||
      session.channels.list().channels.find((item) => item.id === channelId)
        ?.channelType === "solo");
  // A new Solo chat is seeded with its default agent each time it is shown,
  // while its draft is empty and untagged; a saved chat seeds from its window
  // like every other composer. Once it has content, respect edits and
  // removals until the composer is shown again. Like the window's seed, the
  // tag is this composer's own prefill and isn't saved until the viewer edits
  // the draft, so showing the chat again tags the current default agent.
  const seedMention = defaultMention;
  // Alone with agents, the toolbar holds every agent of the viewer's latest
  // message instead, keys joined so the snapshot keeps its identity.
  const seekingAgents =
    routing && presented && !submission && !threadRootId && !routed.length;
  const subscribeAgents = useCallback(
    (listener: () => void) => {
      if (!seekingAgents) return noSubscription();
      const rows = session.channels.subscribeWindow?.(channelId, listener);
      const choices = session.agentChoices.subscribe(listener);
      return () => {
        rows?.();
        choices();
      };
    },
    [seekingAgents, session.channels, session.agentChoices, channelId],
  );
  const standingAgents = useStandingAgents(session, scope);
  const lastAgents = useSyncExternalStore(subscribeAgents, () => {
    if (!seekingAgents || defaultMention) return undefined;
    const history = session.channels.window?.(channelId);
    // The history decides before any stand-in does.
    if (
      !replaced &&
      (history?.status === "idle" || history?.status === "loading")
    )
      return undefined;
    // Once the viewer set the remembered agents aside for tags, the history
    // is skipped. A reference is never a remembered agent.
    const admitted = mentionAdmission(
      session,
      channelId,
      agentChoices,
      mentionRoster,
    );
    return seedAgents(
      session,
      channelId,
      replaced ? [] : (history?.rows ?? []),
      (key) => admitted(key) && !referenced(key),
      firstAvailable(standingAgents, session.agentChoices.snapshot())?.pubkey,
      standingAgents.settled,
    ).join(",");
  });
  const seededAgents: readonly MentionRecipient[] = !routing
    ? []
    : defaultMention
      ? mentionAdmission(
          session,
          channelId,
          agentChoices,
          mentionRoster,
        )(defaultMention.pubkey)
        ? [defaultMention]
        : []
      : (lastAgents?.split(",") ?? []).flatMap(
          (key) =>
            pastedMentionRecipient(
              session,
              channelId,
              key,
              agentChoices,
              mentionRoster,
            ) ?? [],
        );
  const autoTagged = useRef<string | undefined>(undefined);
  // The draft key the viewer edited while this composer is shown, and the
  // draft as a plugin's default last prefilled it (see ComposerDefault).
  const viewerEdited = useRef<string | undefined>(undefined);
  const pluginTag = useRef<string | undefined>(undefined);
  // Whether that prefill came from the workspace's composerDefault, which
  // still owns it after the workspace clears the value.
  const workspaceTag = useRef(false);
  const seeding = useRef(false);
  const prefill = (apply: () => boolean) => {
    seeding.current = true;
    try {
      if (!apply()) return false;
    } finally {
      seeding.current = false;
    }
    automaticTag.current = JSON.stringify(valueRef.current);
    return true;
  };
  const seededRoute = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!presented) {
      autoTagged.current = undefined;
      viewerEdited.current = undefined;
      // Hidden untouched, the pill refills for the current default when shown.
      if (
        seededRoute.current === routedKey(routed) &&
        untouchedDraft(valueRef.current) &&
        !attachments.store.snapshot().length
      )
        setRouted([]);
      seededRoute.current = undefined;
    }
    if (
      !presented ||
      conflict ||
      sendPending ||
      completion.composing.current ||
      // The draft's seed belongs to the draft, never to an edit.
      editing.target ||
      replacingRef.current
    )
      return;
    // Alone with agents, the agent joins the toolbar, never the text. An empty
    // pill is always refilled, even after a send, so removed mentions fall back.
    if (routing) {
      if (routed.length || (named.length && replaced)) return;
      // A saved pick is restored whole, however discovery stands; the send
      // checks each agent and asks the viewer about any it can't reach.
      const chosen = readView<unknown>(scope, pillKey, null);
      // An empty pick: the viewer set the agents aside for the draft's tags.
      // Reopened, it stays aside while they remain; once they are gone, the
      // main agent stands in.
      if (Array.isArray(chosen) && !chosen.length) {
        if (!replaced) {
          setReplacedKey(draftKey);
          return;
        }
        writeView(scope, pillKey, null);
      }
      const kept = Array.isArray(chosen)
        ? chosen
            .filter(wellFormedRecipient)
            .map(({ pubkey, name }) => ({ pubkey, name }))
        : [];
      if (kept.length) {
        setRouted(kept);
        return;
      }
      if (seededAgents.length) {
        setRouted(seededAgents.map(({ pubkey, name }) => ({ pubkey, name })));
        seededRoute.current = routedKey(seededAgents);
      }
      return;
    }
    const automatic =
      automaticTag.current !== undefined &&
      automaticTag.current === JSON.stringify(valueRef.current);
    const tagged = valueRef.current.recipients;
    // An attachment is the viewer's content, as for the history seed.
    const attached = pluginSeeds && attachments.items.length > 0;
    // A workspace's untouched prefill is withdrawn once the workspace clears
    // its default, even where no plugin seeds the composer any longer.
    if (
      !pluginSeeds &&
      workspaceTag.current &&
      automatic &&
      pluginTag.current === automaticTag.current &&
      !attachments.items.length
    ) {
      workspaceTag.current = false;
      if (tagged.length && !prefill(() => replaceRecipients([]))) return;
      automaticTag.current = undefined;
      pluginTag.current = undefined;
      autoTagged.current = undefined;
      return;
    }
    // A plugin's untouched prefill follows its later answers while shown, and
    // is withdrawn when it no longer answers, so a later answer tags again.
    if (
      pluginSeeds &&
      automatic &&
      !attached &&
      pluginTag.current === automaticTag.current
    ) {
      if (!seedMention) {
        if (tagged.length && !prefill(() => replaceRecipients([]))) return;
        automaticTag.current = undefined;
        pluginTag.current = undefined;
        autoTagged.current = undefined;
        return;
      }
      const kept =
        tagged.length === 1 && tagged[0]?.pubkey === seedMention.pubkey;
      if (!kept && !prefill(() => replaceRecipients([seedMention]))) return;
      pluginTag.current = automaticTag.current;
      workspaceTag.current = !!workspaceDefaults;
      autoTagged.current = draftKey;
      return;
    }
    if (autoTagged.current === draftKey) return;
    // Shown again untouched, the prefill retags for the current default. A
    // saved draft is the viewer's, however it was addressed.
    if (automatic && attached) {
      autoTagged.current = draftKey;
      return;
    }
    if (automatic) {
      // Until the default can be tagged, as when its evidence is loading. A
      // plugin's default replaces a seed that tags anyone else as well.
      if (
        seedMention &&
        (((!pluginSeeds || tagged.length === 1) &&
          seedMention.pubkey === tagged[0]?.pubkey) ||
          prefill(() => replaceRecipients([seedMention])))
      ) {
        autoTagged.current = draftKey;
        if (pluginSeeds) {
          pluginTag.current = automaticTag.current;
          workspaceTag.current = !!workspaceDefaults;
        }
      }
      return;
    }
    // Required submissions can restore prose or receive a default after typing.
    // Other drafts keep their saved recipients, including an absent tag.
    const untouchedInitial =
      seededKey === draftKey &&
      typeof submission?.initialDraft === "string" &&
      draft === submission.initialDraft;
    // A plugin's default, like the history seed, tags only a draft that holds
    // nothing the viewer put in or edited since it was shown.
    if (
      value.recipients.length ||
      (draft.trim() && !untouchedInitial && !(submission && requireMention)) ||
      (pluginSeeds &&
        (viewerEdited.current === draftKey ||
          seedClosed.current ||
          !untouchedDraft(valueRef.current) ||
          attached))
    ) {
      autoTagged.current = draftKey;
      return;
    }
    if (seedMention && admits()(seedMention.pubkey)) {
      if (
        prefill(() =>
          insert(
            `@${seedMention.name} `,
            seedMention,
            { start: 0, end: 0, query: "" },
            undefined,
            false,
          ),
        )
      ) {
        if (pluginSeeds) {
          pluginTag.current = automaticTag.current;
          workspaceTag.current = !!workspaceDefaults;
        }
        input.current?.setSelectionRange(
          valueRef.current.text.length,
          valueRef.current.text.length,
        );
      }
    }
  });
  // The seed's message or the evidence classifying its agents may arrive
  // after mount (the window or thread page lands; mentioned profiles are
  // ensured on open; the library is idle until a chooser runs), and each send
  // changes the viewer's latest message. The seed then fills an empty
  // composer, or replaces its own earlier prefill, once per message and
  // showing (an edit of the user's settles it): a removed chip stays removed
  // until the composer is shown again, a newer message of the viewer's
  // lands, or a send here replaces the draft with the composer's own
  // follow-up. reset() replaces the editor without a change event, so
  // nothing persists; focus stays with its current owner, and the caret
  // follows the prefill.
  useEffect(() => {
    if (!presented) {
      seedApplied.current = undefined;
      seedClosed.current = false;
      return;
    }
    if (
      conflict ||
      editing.target ||
      replacingRef.current ||
      completion.composing.current
    )
      return;
    // Content the user put in, unlike this effect's own prefill, closes the
    // seed until the composer is shown again, even once it is cleared.
    const automatic =
      automaticTag.current !== undefined &&
      automaticTag.current === JSON.stringify(valueRef.current);
    // Alone with agents, the toolbar holds them, never the text: a prefill
    // made before that was known is withdrawn.
    if (routing) {
      if (automatic && valueRef.current.recipients.length) {
        const empty = mentionDraft("");
        valueRef.current = empty;
        updateDraft(empty);
        input.current?.reset(empty);
        automaticTag.current = undefined;
      }
      return;
    }
    if (!untouchedDraft(valueRef.current) && !automatic) {
      seedClosed.current = true;
      return;
    }
    if (
      seedClosed.current ||
      !seedSource ||
      submission ||
      sendPending ||
      accepted ||
      attachments.items.length
    )
      return;
    const key = seedKey(seedSource);
    if (seedApplied.current === key) return;
    if (!rememberAgentsPreference()) {
      // Opting out changes future prefills, not the current draft.
      seedApplied.current = key;
      return;
    }
    // Partial agent evidence may name a subset of the agents: that seed shows
    // now and is replaced as names resolve, final once the evidence settles.
    // An empty seed waits for settled evidence before ending a prefilled
    // chain; settled, it ends one whether the message tagged people or no one.
    const seed = seedMentions(session, seedSource);
    const settled = seedEvidenceSettled(session, seedSource);
    if (settled) seedApplied.current = key;
    if (!seed.recipients.length && !settled) return;
    if (JSON.stringify(seed) === JSON.stringify(valueRef.current)) return;
    valueRef.current = seed;
    updateDraft(seed);
    input.current?.reset(seed);
    automaticTag.current = seed.recipients.length
      ? JSON.stringify(seed)
      : undefined;
    // reset() leaves the caret at the start. Put it after the prefill even
    // while unfocused: a retained editor keeps its caret when focused later.
    input.current?.setSelectionRange(seed.text.length, seed.text.length);
  });
  // Alone in a Solo chat, a send addresses agents; with people it is a conversation.
  const needsRecipient = (requireMention || solo) && !withPeople;
  const recipientHint = routing
    ? "Choose an agent to send"
    : submission
      ? "Tag an agent to send"
      : "Tag a person or agent to send";
  // A pending mention may yet become the recipient; sending waits for it.
  const untagged =
    needsRecipient &&
    !editing.target &&
    !addressed.length &&
    !value.pending?.length;
  async function prepareRecipients(
    explicit: readonly string[],
    fromPill = false,
  ) {
    const channel = await session.channelWrites.refreshMembership(channelId);
    if (!currentAdmission())
      throw new Error("The session changed. Review its channel and retry.");
    // The pill stands in only while the chat is the viewer and agents; a
    // person who joined since needs the agents tagged by name.
    if (
      fromPill &&
      !soloAgentsOnly(
        channel.members,
        session.viewer,
        knownAgentPubkeys(
          session.profiles.snapshot(),
          session.agentChoices.snapshot(),
        ),
      )
    )
      throw new Error("Someone joined this chat. Tag an agent to send.");
    let references: readonly string[] = [];
    if (explicit.some((key) => !channel.members?.includes(key))) {
      // Only your agents join. Anyone else outside the chat is a reference,
      // as in a DM; only a complete agent read can tell a name is not yours.
      await session.agentChoices.refresh();
      if (!currentAdmission())
        throw new Error("The session changed. Review its channel and retry.");
      const agents = session.agentChoices.snapshot();
      references = explicit.filter(
        (key) =>
          !channel.members?.includes(key) &&
          outsideMentionReferences(channel, agents.identities, key),
      );
      if (references.length && !agents.complete)
        throw new Error("Could not load your agents. Retry.");
    }
    const recipients = explicit.filter((key) => !references.includes(key));
    // Membership may have changed since the render's check: a reference that
    // joined in the meantime notifies too, so check the cap again here,
    // before anyone is added or the message queues.
    if (recipients.length > 32) throw new Error("Choose at most 32 recipients");
    if (!recipients.length) {
      // An untagged send relies on a person being present; confirm it against
      // the fresh roster and agent inventory, not the rendered snapshot.
      await session.agentChoices.refresh();
      if (!currentAdmission())
        throw new Error("The session changed. Review its channel and retry.");
      const profiles = session.profiles.snapshot();
      if (
        !soloHasPeople(
          channel.members,
          session.viewer,
          profiles,
          knownAgentPubkeys(profiles, session.agentChoices.snapshot()),
        )
      )
        throw new Error("Tag an agent to send.");
    }
    const missing = recipients.filter((key) => !channel.members?.includes(key));
    if (missing.length) {
      if (
        missing.some(
          (key) =>
            !session.agentChoices
              .snapshot()
              .selectable.some((agent) => agent.pubkey === key),
        )
      )
        throw new Error(
          "Tag a person already in this chat or one of your available agents.",
        );
      await session.channelWrites.addAgents(
        channelId,
        missing,
        currentAdmission,
      );
      if (!currentAdmission())
        throw new Error("The session changed. Review its channel and retry.");
    }
    return { recipients, references };
  }
  async function send(human = false, at?: number) {
    const broadcast = canBroadcast && alsoSendToChannel;
    const replaced = replacingRef.current;
    if (replaced) at = replaced.at;
    if (
      !permitted.current ||
      sendHeld.current ||
      voice.isCapturing() ||
      forwarded.blocked
    )
      return;
    if (editing.target) {
      if (editDisabled || editing.locked) return;
      if ("saveDraft" in editing.target) {
        editing.save(composerMarkdown(valueRef.current), undefined);
        return;
      }
      if (
        !valueRef.current.text.trim() &&
        !valueRef.current.chatCards?.length
      ) {
        if (editing.target.attachments.length) {
          setError(
            "Keep attachment links unchanged. To remove this message, use Delete message.",
          );
          return;
        }
        if (requestDeletion && session.outbox?.supports(5)) {
          const checkpoint = beforeEdit.current;
          requestDeletion(editing.target, (focus) => {
            if (beforeEdit.current !== checkpoint) return;
            editing.close();
            focusRestoredDraft.current = focus;
          });
        }
        return;
      }
      editing.save(
        composerMarkdown(valueRef.current),
        editableRows().find((row) => row.id === editing.target?.id),
      );
      return;
    }
    if (
      disabled ||
      compactingNow() ||
      accepted ||
      conflict ||
      admission.current ||
      submission?.disabled ||
      (!submission && (input.current?.readOnly || input.current?.disabled)) ||
      (replaced ? scheduledFiles : attachments).blocked ||
      pendingImagePastes > 0 ||
      sendPending ||
      sendAttempt.current ||
      !outbox
    )
      return;
    if (valueRef.current.pending?.length) {
      // Enter straight after Space is the case a pending mention exists for.
      // Wait for its recipient rather than send prose; the composer shows
      // its sending state meanwhile. The wait is bounded: `resolveChip`
      // holds each link of a resolution, the first and each longer name the
      // chip extends into, to `MENTION_RESOLVE_TIMEOUT_MS` (the contract
      // lets a provider's resolve do I/O without timing itself); plus an IME
      // composition that was already open when Send was clicked, since a
      // settle landing under it is held until the composition ends.
      const wait = new AbortController();
      sendAttempt.current = wait;
      setSending(true);
      setError(undefined);
      let outcomes:
        | PromiseSettledResult<PendingRefusal | undefined>[]
        | undefined;
      try {
        outcomes =
          (await Promise.race([
            Promise.allSettled(
              valueRef.current.pending.map((chip) =>
                resolvePendingMention(chip.id),
              ),
            ),
            new Promise<void>((resolve) => {
              wait.signal.addEventListener("abort", () => resolve(), {
                once: true,
              });
            }),
          ])) || undefined;
      } finally {
        if (sendAttempt.current === wait) {
          sendAttempt.current = null;
          if (live.current) setSending(false);
        }
      }
      if (wait.signal.aborted || !live.current || !permitted.current) return;
      // A chip this send waited on that returned to prose would go out as a
      // name that notifies no one, after the user saw it held. Keep the
      // draft and say why, so the user can fix it (a recipient over the cap)
      // or send again to send it as text, since nothing is pending by then.
      const prose = (outcomes ?? []).flatMap((outcome) =>
        outcome.status === "fulfilled" && outcome.value ? [outcome.value] : [],
      );
      if (prose.length) {
        const why = Object.entries(pendingRefusals).flatMap(
          ([reason, says]) => {
            const names = prose
              .filter((chip) => chip.reason === reason)
              .map((chip) => `@${chip.name}`);
            return names.length ? [`${names.join(", ")} ${says}.`] : [];
          },
        );
        setError(
          [
            ...why,
            needsRecipient && !sendRecipients().length
              ? `${recipientHint}.`
              : `Send again to send ${prose.length > 1 ? "them" : "it"} as text.`,
          ].join(" "),
        );
        return;
      }
    }
    // Picks shown from a saved chat's copy wait for this mount's read. A newer
    // version stops Send, so the user sees the new picks before they are sent.
    // New chat never shows a copy; its rereads stay on the missing-revision guard.
    const shownPicksVersion = committedPicks.current.revision;
    if (
      reusePicks &&
      shownPicksVersion !== undefined &&
      pendingPickRead.current
    ) {
      const wait = new AbortController();
      sendAttempt.current = wait;
      setSending(true);
      setError(undefined);
      // Loading a saved draft or a retirement can replace the draft meanwhile.
      const clicked = valueRef.current;
      const files = () =>
        attachments.store
          .snapshot()
          .map((item) => item.id)
          .join();
      const clickedFiles = files();
      try {
        // A change notification replaces the read; wait for its replacement.
        for (
          let read: Promise<void> | undefined = pendingPickRead.current;
          read;
        ) {
          await Promise.race([
            read,
            new Promise<void>((resolve) => {
              wait.signal.addEventListener("abort", () => resolve(), {
                once: true,
              });
            }),
          ]);
          if (wait.signal.aborted) break;
          read =
            pendingPickRead.current === read
              ? undefined
              : pendingPickRead.current;
        }
      } finally {
        if (sendAttempt.current === wait) {
          sendAttempt.current = null;
          if (live.current) setSending(false);
        }
      }
      if (wait.signal.aborted || !live.current || !permitted.current) return;
      if (valueRef.current !== clicked || files() !== clickedFiles) {
        setError(
          "The message changed while it waited. Check it and send again.",
        );
        return;
      }
      if (
        picksRevision.current !== undefined &&
        picksRevision.current !== shownPicksVersion
      ) {
        setError(
          "Saved model and effort choices changed. Check them and send again.",
        );
        return;
      }
    }
    const recipientsNow = sendRecipients();
    if (needsRecipient && !recipientsNow.length) {
      setError(recipientHint);
      return;
    }
    // Tags further in the text join the toolbar's agents; together they
    // still notify at most 32, checked before anyone joins or it queues.
    if (
      routing &&
      recipientsNow.filter((person) => !referenced(person.pubkey)).length > 32
    ) {
      setError("Choose at most 32 recipients");
      return;
    }
    // Named conversations require text unless their owner explicitly permits files alone.
    if (
      !draft.trim() &&
      !value.forward &&
      !chatCards?.length &&
      ((!!submission && !submission.allowAttachmentOnly) ||
        (!sentFiles.length && !gifs?.length))
    )
      return;
    const recovering = !submission && recoveryFor(session).get(recoveryKey);
    if (recovering) {
      setAccepted(recovering);
      valueRef.current = recovering.next;
      updateDraft(recovering.next);
      input.current?.reset(recovering.next);
      setAlsoSendToChannel(false);
      return;
    }
    const flushed = flushDraft();
    if (!submission) {
      const current = viewRevision(scope, draftKey);
      diagnose("send-start", revision.current, current);
      if (flushed === "changed" || current !== revision.current) {
        diagnose("send-start-conflict", revision.current, current);
        reportConflict();
        return;
      }
    }
    const choicesNow = resolvedPicks.current;
    const picksNow = choicesNow?.source ?? committedPicks.current;
    if (pickReadFailed) return;
    if (pendingPickSaves.current || awaitingPickCommit.current) {
      setError(
        "Model and effort choices are still saving. Try sending again shortly.",
      );
      return;
    }
    // A failed save acknowledgement revokes Send before its error render commits.
    if (stickyPicks && picksRevision.current === undefined) return;
    if (
      stickyPicks &&
      (choicesNow?.value === null ||
        sessionTargets(recipientsNow.map((item) => item.pubkey)).some(
          (pubkey) => {
            const saved = picksNow.picks[pubkey];
            return (
              (saved?.model || saved?.effort) &&
              !choicesNow?.pubkeys.includes(pubkey)
            );
          },
        ))
    ) {
      setError(
        choicesNow?.error ??
          "Saved model and effort choices are still loading. Try sending again shortly.",
      );
      return;
    }
    const savedRevision = revision.current;
    const retirementCursor = draftRetirementCursor(scope, draftKey);
    let retiredByOwner = false;
    const attempt = new AbortController();
    sendAttempt.current = attempt;
    const captured = valueRef.current;
    if (broadcast) setAlsoSendToChannel(false);
    const explicit =
      human && ownerProvenance
        ? captured.recipients
            .filter((person) => person.explicit)
            .map((person) => person.pubkey)
        : undefined;
    const capturedRecipients = routing ? recipientsNow : captured.recipients;
    // A scheduled edit sends its own files; the draft's stay staged.
    const sendingStore = (replaced ? scheduledFiles : attachments).store;
    const capturedAttachments = sendingStore.snapshot();
    const sendingFiles = () => sendingStore.snapshot();
    // Mention resolution can update recipients before their picker commits.
    // Capture only a snapshot validated for the saved choices being sent.
    const capturedPicks = picksNow.picks;
    const capturedPicksRevision = picksNow.revision;
    const capturedRunPicks = stickyPicks
      ? { ...(choicesNow?.value ?? {}) }
      : { ...capturedPicks, ...(choicesNow?.value ?? {}) };
    const command =
      onCommand &&
      at === undefined &&
      !captured.recipients.length &&
      !captured.pending?.length &&
      !captured.forward &&
      !captured.chatCards?.length &&
      !captured.gifs?.length &&
      !capturedAttachments.length &&
      captured.text.trim().startsWith("/")
        ? captured.text.trim()
        : undefined;
    // The toolbar's agents go along unless the text opens with a tag.
    const fromPill =
      routing &&
      capturedRecipients.some(
        (person) =>
          !captured.recipients.some((item) => item.pubkey === person.pubkey),
      );
    const queueable =
      at === undefined &&
      !!host &&
      ownSoloConversation &&
      !threadRootId &&
      followUpBehaviorPreference() === "queue";
    // Agents a send added are announced with Undo once its message is out; a
    // send that stops before handing off its message still names them.
    let releaseAdded = () => {};
    let handedOff = false;
    try {
      const tokens = draftTokens(captured);
      messageTokenTags(tokens, composerMarkdown(captured));
      if (command && onCommand) {
        const handled = onCommand(command, attempt.signal);
        if (handled !== false) {
          setSending(true);
          if (await handled) {
            attempt.signal.throwIfAborted();
            if (valueRef.current !== captured) return;
            const current = viewRevision(scope, draftKey);
            if (current !== savedRevision) {
              diagnose("send-upload-conflict", savedRevision, current);
              reportConflict();
              return;
            }
            const next = mentionDraft("");
            saveDraft(next);
            completion.invalidate();
            caret.current = undefined;
            input.current?.reset(next);
            input.current?.focus();
            setError(undefined);
            automaticTag.current = undefined;
            seedClosed.current = false;
            viewerEdited.current = undefined;
            return;
          }
        }
      }
      const bringable = new Set(
        (agents?.joinable() ?? []).map((agent) => agent.pubkey),
      );
      if (
        capturedRecipients.some((p) =>
          agentUnavailable(session, p.pubkey, bringable),
        )
      )
        throw new Error(
          fromPill
            ? "An agent you're sending to is archived or being deleted. Choose another agent to send."
            : "A selected recipient is archived or being deleted. Remove it before sending.",
        );
      // Until agents are known, the new chat's start reads them and decides.
      if (
        ownSoloConversation &&
        submission &&
        pickedAgents(session.agentChoices) &&
        capturedRecipients.some(
          (person) =>
            !referenced(person.pubkey) &&
            !session.agentChoices
              .snapshot()
              .selectable.some((agent) => agent.pubkey === person.pubkey),
        )
      )
        throw new Error(
          "Only your available agents can be mentioned in Solo chats. Remove the unavailable recipient and retry.",
        );
      if (submission) {
        // SoloDraft filters the captured choices against its final recipient set.
        submission.submit(
          captured,
          attachments.store,
          routing ? capturedRecipients : undefined,
          ownSoloConversation ? capturedRunPicks : undefined,
          ownSoloConversation ? capturedPicks : undefined,
          ownSoloConversation ? capturedPicksRevision : undefined,
          ...(explicit ? [explicit] : []),
        );
        return;
      }
      let references: readonly string[] = [];
      // Undo for the agents this send added, offered once the message is out.
      let announceAdded = (_id: string, _root: string) => {};
      let recipients = capturedRecipients.map((item) => item.pubkey);
      let declinedImports: readonly string[] = [];
      if (soloConversation || ownSoloConversation) {
        admission.current = true;
        setAdmitting(true);
        ({ recipients, references } = await prepareRecipients(
          recipients,
          fromPill,
        ));
      } else if (recipients.length) {
        // An agent only an earlier Buzz runs would not answer; offer it here first.
        const lookup = oldAgents.find(captured.recipients);
        const old = lookup instanceof Promise ? await lookup : lookup;
        if (old.length) {
          setSending(true);
          setError(undefined);
          const decision = await oldAgents.ask(
            old,
            attempt.signal,
            () =>
              valueRef.current === captured &&
              sameAttachmentSelection(sendingFiles(), capturedAttachments) &&
              permitted.current,
          );
          if (decision === null) return;
          declinedImports = decision;
        }
        const channel = session.channels
          .list()
          .channels.find((item) => item.id === channelId);
        if (channel?.members && allowsOutsideMentions(channel)) {
          const current = () =>
            valueRef.current === captured &&
            sameAttachmentSelection(sendingFiles(), capturedAttachments) &&
            permitted.current;
          // The owner's agents from their other communities join first.
          let added: readonly string[] = [];
          const elsewhere = new Map(
            (agents?.joinable() ?? []).map((agent) => [agent.pubkey, agent]),
          );
          // One entry per person, however often the draft names them.
          const named = [
            ...new Map(
              captured.recipients.map((person) => [person.pubkey, person]),
            ).values(),
          ];
          const bring = named.flatMap((person) => {
            const agent = elsewhere.get(person.pubkey);
            return agent && !channel.members?.includes(person.pubkey)
              ? [agent]
              : [];
          });
          const dm = channel.channelType === "dm";
          const addsAgents =
            dm && directMessageAddsAgents(session, channel, fixedDm);
          if (bring.length && (!dm || addsAgents)) {
            setSending(true);
            setError(undefined);
            const brought = await bringing.prepare(
              bring,
              attempt.signal,
              current,
            );
            if (brought === null) return;
            added = brought;
          }
          const missing = named.filter(
            (person) =>
              !channel.members?.includes(person.pubkey) &&
              !added.includes(person.pubkey),
          );
          if (missing.length) {
            // The draft carries the decision: the viewer's own agents and
            // the people switched on join first, everyone else is a reference.
            // In a DM only agents have a switch.
            setSending(true);
            setError(undefined);
            const decision = await outside.prepare(
              missing,
              attempt.signal,
              current,
            );
            references = decision.references;
            announceAdded = decision.announce;
            releaseAdded = decision.release;
          }
          recipients = recipients.filter((key) => !references.includes(key));
        }
      }
      attempt.signal.throwIfAborted();
      if (sendingFiles().some((item) => item.status === "error")) return;
      if (
        valueRef.current !== captured ||
        !sameAttachmentSelection(sendingFiles(), capturedAttachments)
      )
        return;
      const preparedRevision = viewRevision(scope, draftKey);
      if (preparedRevision !== savedRevision) {
        diagnose("send-prepare-conflict", savedRevision, preparedRevision);
        reportConflict();
        return;
      }
      const content =
        threadRootId && mediaTimeSeconds !== undefined
          ? mediaTimeReply(mediaTimeSeconds, composerMarkdown(captured))
          : composerMarkdown(captured);
      const explicitRecipientIds = explicit?.filter((id) =>
        recipients.includes(id),
      );
      // Alone with agents, the toolbar keeps the agents; the next draft starts empty.
      const next = routing
        ? mentionDraft("")
        : rememberedMentions(session, captured, recipients);
      // Only agents this message still addresses are asked for a model or effort.
      const addressedNow = sessionTargets(recipients);
      const sentPicks: MentionPicks = Object.fromEntries(
        Object.entries(capturedRunPicks).filter(([key]) =>
          addressedNow.includes(key),
        ),
      );
      const tuned = Object.keys(sentPicks).length > 0;
      const linkedChats = chatLinkIds(
        content,
        channels(),
        splitPartition(scope)?.communityOrigin,
      );
      if (linkedChats.length) {
        setSending(true);
        setError(undefined);
        const current = () =>
          permitted.current &&
          valueRef.current === captured &&
          viewRevision(scope, draftKey) === savedRevision &&
          sameAttachmentSelection(sendingFiles(), capturedAttachments);
        if (!(await linkSharing.prepare(linkedChats, attempt.signal, current)))
          return;
        attempt.signal.throwIfAborted();
        const publishRevision = viewRevision(scope, draftKey);
        if (publishRevision !== savedRevision) {
          diagnose("send-publish-conflict", savedRevision, publishRevision);
          reportConflict();
          return;
        }
        if (!current()) return;
      }
      // Every prompt passed, so this message goes out to who was declined.
      oldAgents.decline(declinedImports);
      // The reader keeps the reply this draft is aimed at beside the draft. A
      // send that lands once this composer is gone, where its reader cannot
      // hear of it, still answers that reply.
      const answered = (sent: string) => {
        if (threadKey)
          retireReplyTarget(session, scope, threadKey, replyParentId);
        announceAdded(
          sent,
          threadRootId ? (sourceRootId ?? threadRootId) : sent,
        );
      };
      // Destination and content are fixed here; a background send never retargets.
      function publishNow(
        uploaded: readonly UploadedAttachment[],
        sender: RelaySession,
      ): string;
      function publishNow(
        uploaded: readonly UploadedAttachment[],
        sender: ComposerSession,
      ): string | Promise<string>;
      function publishNow(
        uploaded: readonly UploadedAttachment[],
        sender: ComposerSession,
      ) {
        if (compactingNow(recipients))
          throw new Error("Wait for compaction to finish, or interrupt it.");
        const publish = () =>
          sendWithOwnerMentions(
            sender,
            explicitRecipientIds,
            () => publishMessage(uploaded, sender),
            sourceRootId && threadRootId
              ? { anchorId: threadRootId, threadId: sourceRootId }
              : undefined,
          );
        if (!tokens.length) return publish();
        // A detached window's relay connection would drop the chips.
        const main = fullSession(sender);
        if (!main) throw new Error("Send chips from the main window.");
        return signMessageTokens(tokens, publish);
      }
      function publishMessage(
        uploaded: readonly UploadedAttachment[],
        sender: ComposerSession,
      ) {
        if (at !== undefined) {
          const main = fullSession(sender);
          if (!main?.scheduledSends)
            throw new Error("Schedule messages from the main window.");
          const rootId = sourceRootId ?? threadRootId;
          const template = rootId
            ? main.messages.replyTemplate(
                channelId,
                rootId,
                content,
                recipients,
                uploaded,
                // An edit keeps the reply's parent and media target.
                replaced ? replaced.parentId : replyParentId,
                references,
                sentPicks,
                replaced ? replaced.mediaTargetUrl : mediaTargetUrl,
                ...(broadcast ? [true] : []),
              )
            : main.messages.sendTemplate(
                channelId,
                content,
                recipients,
                uploaded,
                references,
                sentPicks,
              );
          if (replaced)
            return main.scheduledSends
              .edit(
                replaced.id,
                template,
                replaced.chips && uploaded.map((file) => file.url),
                replaced.chipTag ?? "",
              )
              .then(() => {
                notify(
                  replaced.at <= Date.now() / 1000
                    ? "Updated and sending now"
                    : "Scheduled message updated",
                  "success",
                );
                return "";
              });
          // No row appears until it is sent, so there is no id to report.
          return main.scheduledSends.schedule(template, at).then(
            (id) => {
              notify(`Message scheduled for ${sendTimePhrase(at)}`, "success", {
                label: "Edit",
                onClick: () => {
                  const scheduled = main.scheduledSends;
                  const item = scheduled
                    ?.snapshot()
                    .schedules.find((entry) => entry.id === id);
                  if (
                    !scheduled?.limits.accepting ||
                    !item ||
                    item.state !== "pending" ||
                    item.unconfirmed ||
                    !item.message
                  ) {
                    notify(
                      "This scheduled message can no longer be edited.",
                      "info",
                    );
                    return;
                  }
                  requestScheduledEdit(item);
                  if (!presentedRef.current)
                    onOpenLink?.(
                      conversationLink(
                        item.channelId ?? channelId,
                        item.rootId,
                      ),
                    );
                },
              });
              return "";
            },
            (error: unknown) => {
              // It may be scheduled: its row shows the check, so the draft
              // goes rather than tempting a second copy.
              // Unless no copy was kept: then the draft is the only one.
              if (!(error instanceof ScheduleUnconfirmed) || !error.saved)
                throw error;
              notify(error.message, "info");
              return "";
            },
          );
        }
        if (sender.sendDraft && !threadRootId) {
          return sender
            .sendDraft({
              text: content,
              ...(captured.forward ? { forward: captured.forward } : {}),
              draft: savedRevision ?? "null",
              retirementCursor,
              mentions: recipients,
              attachments: uploaded,
              references,
              picks: sentPicks,
            })
            .then(({ id, retirement }) => {
              retiredByOwner = retirement !== "failed";
              return id;
            });
        }
        if (captured.forward) {
          const main = fullSession(sender);
          if (!main && sender.forwarding)
            return sender.forwarding.send(
              captured.forward,
              content,
              recipients,
              uploaded,
              references,
              sentPicks,
            );
          if (!main || !forwarded.row || forwarded.blocked)
            throw new Error(
              "Couldn't load this message. Remove it or try pasting again.",
            );
          return main.messages.forward(
            channelId,
            forwarded.row,
            forwarded.name,
            content,
            undefined,
            {
              ...(threadRootId ? { rootId: sourceRootId ?? threadRootId } : {}),
              ...(replyParentId ? { parentId: replyParentId } : {}),
              ...(mediaTargetUrl ? { mediaTargetUrl } : {}),
              mentions: recipients,
              references,
              attachments: uploaded,
              picks: sentPicks,
            },
          );
        }
        return threadRootId
          ? sender.messages.reply(
              channelId,
              sourceRootId ?? threadRootId,
              content,
              recipients,
              uploaded,
              ...(replyParentId ||
              references.length ||
              tuned ||
              mediaTargetUrl ||
              broadcast
                ? [replyParentId]
                : []),
              ...(references.length || tuned || mediaTargetUrl || broadcast
                ? [references]
                : []),
              ...(tuned || mediaTargetUrl || broadcast ? [sentPicks] : []),
              ...(mediaTargetUrl || broadcast ? [mediaTargetUrl] : []),
              ...(broadcast ? [true] : []),
            )
          : references.length || tuned
            ? sender.messages.send(
                channelId,
                content,
                recipients,
                uploaded,
                undefined,
                references,
                ...(tuned ? [sentPicks] : []),
              )
            : sender.messages.send(channelId, content, recipients, uploaded);
      }
      const pending: AcceptedDraft = {
        next: mentionDraft(""),
        revision: savedRevision,
        retirementCursor,
      };
      const publish = (
        uploaded: readonly UploadedAttachment[],
        validated = false,
      ) => {
        if (compactingNow(recipients))
          throw new Error("Wait for compaction to finish, or interrupt it.");
        // A send is an agent follow-up unless it addresses a confirmed person
        // (a loaded, non-agent profile). Those, and untagged conversation in
        // a shared chat, go out now; recipients still being classified keep
        // the owner's queue preference. The recipients are the fresh ones,
        // without references: someone may have joined or left since.
        const profiles = session.profiles.snapshot();
        if (
          !queueable ||
          !host ||
          !recipients.length ||
          soloHasPeople(
            recipients,
            session.viewer,
            profiles,
            knownAgentPubkeys(profiles, session.agentChoices.snapshot()),
          )
        ) {
          // Gates decide what goes out now. A held message can't keep its
          // send time, so a scheduled send or edit is never offered to them.
          const gate =
            host &&
            !captured.forward &&
            at === undefined &&
            heldBySendGate(
              extensions?.sendGates,
              {
                channelId,
                ...(threadRootId
                  ? { threadRootId: sourceRootId ?? threadRootId }
                  : {}),
                ...(threadRootId && replyParentId
                  ? { parentId: replyParentId }
                  : {}),
                ...(broadcast ? { broadcast: true } : {}),
                text: content,
                recipients,
                references,
                attachments: uploaded,
                picks: sentPicks,
                ...(threadRootId && mediaTargetUrl
                  ? { mediaTarget: mediaTargetUrl }
                  : {}),
                ...(tokens.length ? { tokens } : {}),
              },
              host,
            );
          if (gate === true) return undefined;
          if (gate) throw new Error(gate.refuse);
          return publishNow(uploaded, session);
        }
        const message = {
          channelId,
          ...(captured.forward ? { forward: captured.forward } : {}),
          text: content,
          recipients,
          attachments: uploaded,
          references,
          picks: sentPicks,
          ...(explicitRecipientIds ? { explicitRecipientIds } : {}),
          ...(tokens.length ? { tokens } : {}),
        };
        const send = followUpMessage(
          host,
          message,
          captured.forward && forwarded.row
            ? { row: forwarded.row, name: forwarded.name }
            : undefined,
        );
        handedOff = true;
        return followUpQueue(host).submit(
          {
            ...message,
            message,
            beforeRelease: send.beforeRelease,
            ready: send.ready,
            publish: (recovery) => {
              if (compactingNow(recipients))
                throw new Error(
                  "Wait for compaction to finish, or interrupt it.",
                );
              return send.publish(recovery);
            },
            onSend: (id) => {
              // A queued send publishes after its draft was cleared, so a
              // retried cleanup must learn the id here.
              pending.sent = id;
              answered(id);
              if (live.current) onSend?.(id);
            },
          },
          validated,
        );
      };
      let id: string | undefined;
      if (!replaced && capturedAttachments.length && !fullSession(session)) {
        setSending(true);
        const uploaded = await attachments.store.prepareForSend(attempt.signal);
        attempt.signal.throwIfAborted();
        // The detached owner receives the revision captured for this send.
        const current = viewRevision(scope, draftKey);
        if (current !== savedRevision) {
          diagnose("send-publish-conflict", savedRevision, current);
          reportConflict();
          return;
        }
        id = await publish(uploaded);
      } else if (!replaced && capturedAttachments.length) {
        // The revision acceptance saves; remembered agents are not a draft.
        const followup = JSON.stringify(mentionDraft(""));
        // Name it as the sidebar does; a thread link opens the thread.
        const listed = channels().find((channel) => channel.id === channelId);
        const name = channelText({ ...listed, name: channelName });
        handedOff = true;
        sendInBackground(
          session,
          recoveryKey,
          channelId,
          {
            name: threadRootId ? `thread in ${name}` : name,
            // A huddle opens from its entry point, never by its room's link.
            ...(listed?.huddle
              ? {}
              : { link: conversationLink(channelId, threadRootId) }),
          },
          capturedAttachments,
          async (uploaded) => {
            // Report a synchronous publication before the new row can render.
            const result = publish(uploaded);
            const sent = typeof result === "string" ? result : await result;
            if (sent) {
              pending.sent = sent;
              answered(sent);
            }
            if (sent && live.current) onSend?.(sent);
          },
          (files, preparationError) => {
            // Only the original saved draft or the untouched follow-up can be
            // restored. A later edit belongs to its author, not this job.
            if (!flushPendingDraft(scope, draftKey)) return "conflict";
            const current = viewRevision(scope, draftKey);
            const capturedRevision = JSON.stringify(captured);
            const cleared = (raw: string | null | undefined) => {
              if (!raw) return false;
              try {
                const draft = mentionDraft(JSON.parse(raw));
                return (
                  !draft.text.trim() &&
                  !draft.recipients.length &&
                  !draft.forward &&
                  !composerMarkdown(draft).trim()
                );
              } catch {
                return false;
              }
            };
            if (
              live.current &&
              !cleared(JSON.stringify(valueRef.current)) &&
              (valueRef.current.text !== next.text ||
                JSON.stringify(valueRef.current.recipients) !==
                  JSON.stringify(next.recipients) ||
                JSON.stringify(valueRef.current.chatCards ?? []) !==
                  JSON.stringify(next.chatCards ?? []) ||
                JSON.stringify(valueRef.current.forward) !==
                  JSON.stringify(next.forward) ||
                JSON.stringify(valueRef.current.gifs ?? []) !==
                  JSON.stringify(next.gifs ?? [])) &&
              JSON.stringify(valueRef.current) !== capturedRevision
            )
              return "conflict";
            if (
              current !== savedRevision &&
              current !== followup &&
              current !== capturedRevision &&
              !(
                cleared(current) &&
                (!live.current || cleared(JSON.stringify(valueRef.current)))
              ) &&
              !(
                live.current &&
                current === JSON.stringify(valueRef.current) &&
                valueRef.current.text === next.text &&
                JSON.stringify(valueRef.current.recipients) ===
                  JSON.stringify(next.recipients) &&
                JSON.stringify(valueRef.current.chatCards ?? []) ===
                  JSON.stringify(next.chatCards ?? []) &&
                JSON.stringify(valueRef.current.forward) ===
                  JSON.stringify(next.forward) &&
                JSON.stringify(valueRef.current.gifs ?? []) ===
                  JSON.stringify(next.gifs ?? [])
              )
            )
              return "conflict";
            const target = attachmentDraft(
              session,
              recoveryKey,
              channelId,
              false,
              host ? [scope, `${draftKey}:files`] : undefined,
            );
            if (target.snapshot().length) return "conflict";
            if (
              current !== capturedRevision &&
              replaceView(scope, draftKey, current, captured) !== "saved"
            )
              return false;
            if (!target.adopt(files)) return false;
            recoveryFor(session).delete(recoveryKey);
            // The whole captured pick set returns with the whole draft; the
            // recipient filter above applies again on the next send.
            notifyRecovered(session, recoveryKey, {
              draft: captured,
              picks: capturedPicks,
              preparationError,
            });
            return true;
          },
          attachments.store,
        );
      } else {
        // prepareRecipients just refreshed membership; nothing awaited since,
        // unless a scheduled edit waited for its new files to upload.
        const waits = capturedAttachments.some((item) => !item.uploaded);
        if (waits) setSending(true);
        const uploaded = capturedAttachments.length
          ? await sendingStore.prepareForSend(attempt.signal)
          : [];
        attempt.signal.throwIfAborted();
        const result = publish(uploaded, !waits);
        if (typeof result !== "string") setSending(true);
        id = typeof result === "string" ? result : await result;
        if (id)
          announceAdded(id, threadRootId ? (sourceRootId ?? threadRootId) : id);
      }
      // Nothing is saved for the remembered agents: this composer shows them
      // in memory, and any composer here, on any device, seeds them from the
      // sent message once it lands (see seedMentions).
      const followUp = next;
      pending.retiredByOwner = retiredByOwner;
      if (id) pending.sent = id;
      recoveryFor(session).set(recoveryKey, pending);
      setAccepted(pending);
      // A send answers the details read over this composer, as ✕ closes them.
      // It names the details it was sent under: by now the reader may have
      // opened another layer, which stays.
      const details = layerAddress?.open;
      if (
        composerView &&
        details?.messageId &&
        layerInView(details, channelId, composerView)
      )
        layerAddress?.dismiss(details);
      sendingStore.clear();
      completion.invalidate();
      clearMediaTime?.();
      const changed =
        JSON.stringify(followUp) !== JSON.stringify(valueRef.current);
      valueRef.current = followUp;
      updateDraft(followUp);
      // The toolbar keeps whoever heard this message for the follow-up; a
      // reference named only this message.
      if (routing) {
        setRouted(
          capturedRecipients.filter((person) =>
            recipients.includes(person.pubkey),
          ),
        );
        setReplacedKey(undefined);
        keepPick(null);
      }
      if (!stickyPicks) setPicks({});
      // An unchanged prefill may not render. Do not leave a caret command for
      // the next keystroke to consume after inserting its first character.
      caret.current = changed ? followUp.text.length : undefined;
      input.current?.reset(followUp);
      input.current?.focus();
      if (!changed)
        input.current?.setSelectionRange(
          followUp.text.length,
          followUp.text.length,
        );
      setError(undefined);
      // A saved scheduled edit brings back the draft set aside for it, seed
      // and all, so only a send of the draft settles the draft's seed.
      if (!replaced) {
        // A plugin's default addresses each new message: a follow-up that
        // addresses no one is tagged for it again.
        autoTagged.current =
          pluginDefault && !followUp.recipients.length ? undefined : draftKey;
        automaticTag.current = followUp.recipients.length
          ? JSON.stringify(followUp)
          : undefined;
        // The typed draft that closed seeding is gone: the follow-up is this
        // composer's own, settled for the message on screen like an edit, so
        // a newer message of the viewer's seeds over it once it lands. The
        // typed draft was not seeking, so the window is read here, not from
        // render.
        seedClosed.current = false;
        viewerEdited.current = undefined;
        const latest =
          threadSeed ?? (seedsFromWindow ? windowSeed() : undefined);
        if (latest) seedApplied.current = seedKey(latest);
      }
      if (id) onSend?.(id);
      if (replaced) {
        // The edit never wrote the saved draft. The draft set aside for it
        // comes back, and leaving the edit reads any newer saved one.
        recoveryFor(session).delete(recoveryKey);
        setAccepted(undefined);
        replacingRef.current = undefined;
        setReplacing(undefined);
        restoreBeforeEdit();
      } else finishDraft(pending);
    } catch (reason) {
      if (live.current && !attempt.signal.aborted)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!handedOff) releaseAdded();
      admission.current = false;
      if (sendAttempt.current === attempt) {
        // A change saved elsewhere during an attempt that did not send is a
        // conflict even if its notification arrives after the attempt ends.
        reconcileDraft();
        sendAttempt.current = null;
        if (live.current) {
          setSending(false);
          setAdmitting(false);
        }
      }
    }
  }
  const isEmptyForShortcuts = () =>
    !editingDisabled &&
    !editDisabled &&
    !submission &&
    !editing.target &&
    ((valueRef.current.text === "" &&
      !valueRef.current.recipients.length &&
      composerMarkdown(valueRef.current) === "") ||
      // The draft's own prefill, never an edit that reads like it.
      (!replacingRef.current &&
        automaticTag.current === JSON.stringify(valueRef.current))) &&
    !valueRef.current.chatCards?.length &&
    !valueRef.current.forward &&
    !valueRef.current.gifs?.length &&
    !attachments.items.length;
  // A scheduled message being edited changes its time from the banner.
  const retimeable = replacing && fullSession(session)?.scheduledSends;
  // Forum posts, forwards, edits and a Solo chat not yet started are not
  // scheduled.
  const schedulingSession =
    !editing.target &&
    !replacing &&
    !submission &&
    !value.forward &&
    channels().find((channel) => channel.id === channelId)?.channelType !==
      "forum"
      ? fullSession(session)
      : undefined;
  const [settledLinks, settleLinks] = useSettledLinks(
    editing.target ? undefined : draft,
  );
  const linked = !!extensions?.linkPreviews && !!settledLinks;
  const [linksDrawn, setLinksDrawn] = useState(false);
  // The attachments section animates out over 150 ms; the form's gap and
  // padding (data-attachments) collapse when it has, not when the list empties.
  // Blank link cards alone keep the section mounted but hidden, which needs no
  // exit. An edit unmounts the section at once, so no exit completes during one.
  const hasAttachments = sentFiles.length > 0 || (!replacing && !!gifs?.length);
  const railMounted = hasAttachments || linked;
  const railDrawn = hasAttachments || (linked && linksDrawn);
  const [attachmentsExiting, setAttachmentsExiting] = useState(false);
  const [railWasDrawn, setRailWasDrawn] = useState(railDrawn);
  if (railWasDrawn !== railDrawn) {
    setRailWasDrawn(railDrawn);
    setAttachmentsExiting(!railMounted);
  }
  if (attachmentsExiting && (editing.target || railMounted))
    setAttachmentsExiting(false);
  // Keystrokes re-render the composer; stable commands let contributed tools
  // and accessories skip those renders while still calling the latest code.
  const toolCommands = useLatestCallbacks({
    insertText: insertToolText,
    insertMention,
    insertMentions,
    replaceRecipients,
    replaceRecipientsIfEmpty,
    insertResource,
    focus: () => input.current?.focus(),
  });
  const voiceCommands = useLatestCallbacks({ capture: voice.begin });
  const queuedCommands = useLatestCallbacks({ onEdit: startQueuedEdit });
  const leadingCommands = useLatestCallbacks({
    /** Every remove X, a toolbar avatar's or a chip's own, removes one
     * recipient the same way. In a routed Solo chat, an addressed agent with
     * another agent left to address the draft, tagged or picked, is
     * unchecked, which also drops its tag; anywhere else, or for a
     * reference, the tag alone goes. */
    removeMention: (pubkey: string) => {
      const others = (person: MentionRecipient) => person.pubkey !== pubkey;
      const person =
        routing && (addressed.some(others) || routed.some(others))
          ? addressed.find((item) => item.pubkey === pubkey)
          : undefined;
      if (person) audience?.toggle(person);
      else input.current?.removeRecipient(pubkey);
      // The removed avatar took focus with it; typing resumes in the draft.
      input.current?.focus();
    },
    attach: (files: File[]) => {
      const ids = attachFiles(files);
      if (ids?.length)
        pickerFocus.current = { ids, owner: document.activeElement };
    },
  });
  // Each keystroke projects new arrays; equal ones keep mention consumers still.
  const selectedRecipients = useEqualList(
    value.recipients,
    (a, b) => a.pubkey === b.pubkey && a.name === b.name,
  );
  const addressedAgents = useEqualList(addressedKeys, Object.is);
  // Availability is read during render, so it stays a prop that changes with
  // the host's panels; dispatch goes through the latest handler.
  const accessoryCommands = useLatestCallbacks({
    open: (target: string) => onOpenLink?.(target) ?? false,
    insertChip: (owner: string, chip: ComposerChip) => {
      if (editing.target || !input.current) return false;
      const token = composerToken({
        kind: "plugin",
        id: chip?.id,
        label: chip?.label,
        owner,
        ...(chip?.context !== undefined ? { context: chip.context } : {}),
      });
      return !!token && input.current.insertChip(token);
    },
    updateChip: (owner: string, chip: ComposerChip) => {
      if (editing.target || !input.current) return false;
      const token = composerToken({
        kind: "plugin",
        id: chip?.id,
        label: chip?.label,
        owner,
        ...(chip?.context !== undefined ? { context: chip.context } : {}),
      });
      return (
        !!token &&
        input.current.updateChips(
          (item) =>
            item.kind === "plugin" &&
            item.owner === owner &&
            item.id === chip.id,
          token,
        )
      );
    },
    removeChip: (owner: string, id: string) =>
      input.current?.removeChips(
        (token) =>
          token.kind === "plugin" && token.owner === owner && token.id === id,
      ) ?? false,
  });
  const pluginChips = useMemo(
    () =>
      chips.flatMap(({ token }) =>
        token.kind === "plugin"
          ? [{ ...pluginChip(token), owner: token.owner }]
          : [],
      ),
    [chips],
  );
  const draftChips = useMemo(
    () => ({
      list: pluginChips,
      insert: accessoryCommands.insertChip,
      remove: accessoryCommands.removeChip,
      update: accessoryCommands.updateChip,
    }),
    [pluginChips, accessoryCommands],
  );
  const context = (
    <div className={styles.composerContext}>
      {!cached && !submission && (
        <TypingIndicator
          audience="humans"
          presented={presented}
          session={session}
          channelId={channelId}
          threadRootId={threadRootId}
        />
      )}
      {host && extensions?.accessories && (
        <ComposerAccessories
          registry={extensions.accessories}
          session={host}
          scope={scope}
          channelId={channelId}
          threadRootId={threadRootId}
          canOpen={canOpenLink ?? cannotOpen}
          open={accessoryCommands.open}
          onFocusedRemoval={toolCommands.focus}
          draftChips={editing.target ? undefined : draftChips}
        />
      )}
    </div>
  );
  // Several agents show as avatars that remove on hover, ahead of the
  // toolbar's agent menu; one stays, since a message always goes to someone.
  const severalAddressed = routing && addressed.length > 1;
  const stableAddressed = useEqualList(
    addressed,
    (a, b) => a.pubkey === b.pubkey && a.name === b.name,
  );
  const stableNamedPubkeys = useEqualList(
    named.map((person) => person.pubkey),
    (a, b) => a === b,
  );
  const attachDisabled = editingDisabled || !!editing.target || replyHeld;
  const renderLeadingTools = useCallback(
    (tools: ReactNode) => (
      <>
        <div
          className={styles.composerLeadingTools}
          data-recipients={
            (routing ? severalAddressed : !!selectedRecipients.length) ||
            undefined
          }
        >
          {severalAddressed && (
            <RecipientAvatars
              session={session}
              recipients={stableAddressed}
              mentions={stableNamedPubkeys}
              disabled={editingDisabled}
              remove={leadingCommands.removeMention}
            />
          )}
          {tools}
          {!routing && !!selectedRecipients.length && (
            <RecipientAvatars
              session={session}
              recipients={selectedRecipients}
              mentions
              disabled={editingDisabled}
              remove={leadingCommands.removeMention}
            />
          )}
        </div>
        {canAttach && (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Choose attachments"
              onChange={(event) => {
                leadingCommands.attach(
                  Array.from(event.currentTarget.files ?? []),
                );
                event.currentTarget.value = "";
              }}
            />
            <IconButton
              hint="familiar"
              size="sm"
              type="button"
              aria-label="Attach files"
              title="Attach files"
              disabled={attachDisabled}
              onClick={() => picker.current?.click()}
              icon={<PaperclipIcon size={16} />}
            />
          </>
        )}
      </>
    ),
    [
      routing,
      severalAddressed,
      selectedRecipients,
      session,
      stableAddressed,
      stableNamedPubkeys,
      editingDisabled,
      leadingCommands,
      canAttach,
      attachDisabled,
    ],
  );
  const disclosure =
    !editing.target && forwarded.disclosure ? (
      <ForwardDisclosure
        audience={
          forwardAudience ??
          (channelType === "dm" || channelType === "solo" || solo
            ? "The recipients"
            : `Everyone in #${channelName}`)
        }
      />
    ) : null;
  if (readingOnly)
    return (
      <>
        {context}
        <ComposerDockSlot dockRef={composerView ? dockRef : undefined}>
          {active && <ComposerRecoveryNotice recovery={session.recovery} />}
          <footer className={styles.composer} data-composer-surface="">
            This relay connection supports reading only.
          </footer>
        </ComposerDockSlot>
      </>
    );
  return (
    <SelectedMentionContext.Provider value={selectedRecipients}>
      {context}
      {active && bringing.dialog}
      {active && oldAgents.dialog}
      {active && linkSharing.dialog}
      {!submission && !threadRootId && host && (
        <QueuedFollowUps
          session={host}
          channelId={channelId}
          disabled={disabled || !active || replyHeld || !!editing.target}
          onEdit={queuedCommands.onEdit}
          focusComposer={toolCommands.focus}
        />
      )}
      {/* Stay inside a modal host, but outside workspace modal-isolation boundaries. */}
      {announcementHost &&
        createPortal(
          <div
            id={`${inputId}-forward-announcement`}
            aria-live="polite"
            aria-atomic="true"
            className="sr-only"
          >
            {presented ? disclosure : null}
          </div>,
          announcementHost,
        )}
      <ComposerDockSlot dockRef={composerView ? dockRef : undefined}>
        {active && !editing.target && !submission ? outside.strip : null}
        {active && outsidePlace !== "channel" ? (
          <OutsideReferenceNotice people={namedOnly} place={outsidePlace} />
        ) : null}
        {active && <ComposerRecoveryNotice recovery={session.recovery} />}
        {active &&
          !editing.target &&
          !replacing &&
          schedulingSession?.scheduledSends && (
            <ComposerScheduledBar
              scheduled={schedulingSession.scheduledSends}
              session={schedulingSession}
              channelId={channelId}
              {...(threadRootId
                ? { rootId: sourceRootId ?? threadRootId }
                : {})}
              notify={notify}
            />
          )}
        <form
          ref={form}
          className={styles.composer}
          data-composer-surface=""
          data-message-composer=""
          data-thread={!!threadRootId || undefined}
          data-chat-presentation={chatPresentation || undefined}
          data-file-drag={dragging || undefined}
          data-editing={!!editing.target || undefined}
          data-conversation-controls={
            (active && !editing.target && !!trailingTool) || undefined
          }
          data-attachments={
            (!editing.target && (railDrawn || attachmentsExiting)) || undefined
          }
          onKeyDown={(event) => {
            if (
              (editing.target || replacing) &&
              event.key === "Escape" &&
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              !completion.composing.current
            ) {
              event.preventDefault();
              event.stopPropagation();
              if (replacing) {
                if (!sending) closeScheduledEdit();
              } else if (!editing.busy) editing.close();
            }
          }}
          onPasteCapture={(event) => {
            const files = pastedFiles(event.clipboardData);
            if (!files.length) {
              if (
                !canAttach ||
                !permitted.current ||
                editingDisabled ||
                editing.target ||
                voice.isCapturing()
              )
                return;
              const read = readUnexposedClipboardImage(event.nativeEvent);
              if (!read) return;
              event.preventDefault();
              event.stopPropagation();
              const owner = event.currentTarget;
              const scheduledEdit = replacingRef.current;
              setPendingImagePastes((count) => count + 1);
              const stillHere = () =>
                live.current &&
                permitted.current &&
                form.current === owner &&
                replacingRef.current === scheduledEdit &&
                !owner.hasAttribute("data-editing");
              void read
                .then((file) => {
                  if (file && stillHere()) attachCurrentFiles.current([file]);
                })
                .catch((error: unknown) => {
                  if (stillHere())
                    refuseAttachment(
                      typeof error === "string"
                        ? error
                        : "Could not read the clipboard image.",
                    );
                })
                .finally(() => {
                  if (live.current) setPendingImagePastes((count) => count - 1);
                });
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            attachFiles(files);
          }}
          aria-label={
            editing.target
              ? "Edit message"
              : threadRootId
                ? "Reply to thread"
                : `Send a message to ${channelName}`
          }
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <label className="sr-only" htmlFor={inputId}>
            {label}
          </label>
          {active && extensions?.completions && (
            <WorkspaceCompletion.Provider
              value={editing.target ? undefined : workspace}
            >
              <AddressedAgentsContext.Provider
                value={editing.target ? noAgents : addressedAgents}
              >
                <ComposerCompletions
                  registry={extensions.completions}
                  identityMarks={extensions.identityMarks}
                  editor={completion}
                  input={input}
                  session={session}
                  scope={scope}
                  channelId={channelId}
                  threadRootId={threadRootId}
                  inviteAgents={agentChoices && !editing.target}
                  replace={replaceCompletion}
                  resolved={chips.length ? { ...value, tokens: chips } : value}
                />
              </AddressedAgentsContext.Provider>
            </WorkspaceCompletion.Provider>
          )}
          {extensions?.annotators && (
            // Annotators see exactly what completion providers may observe.
            <ComposerAnnotators
              registry={extensions.annotators}
              input={input}
              enabled={active && !editingDisabled && !!outbox?.supports(9)}
              epoch={[
                scope,
                channelId,
                threadRootId ?? "",
                editing.target?.id ?? "",
              ].join("\n")}
              session={session}
              scope={scope}
              channelId={channelId}
              threadRootId={threadRootId}
              inviteAgents={agentChoices && !editing.target}
            />
          )}
          {annotationMenu && (
            <AnnotationMenu
              key={`${annotationMenu.revision}:${annotationMenu.mark.start}`}
              request={annotationMenu}
              input={input}
              onClose={closeAnnotationMenu}
            />
          )}
          <BackgroundUploadStatus
            session={session}
            focusTarget={input}
            here={
              presented ? conversationLink(channelId, threadRootId) : undefined
            }
            onOpenLink={onOpenLink}
          />
          {dragging && <FileDropOverlay composer={form} />}
          {attachmentError && (
            <ToastNotice
              title={attachmentError.title}
              description={attachmentError.description}
              onDismiss={() => setAttachmentError(undefined)}
            />
          )}
          {/* A composer under a covering tab keeps uploading. This notice
            names no conversation, so it waits until its own is shown. */}
          {presented && unsupported.length > 0 && (
            <ToastNotice
              title={
                unsupported.length === 1
                  ? "Could not attach file"
                  : `Could not attach ${unsupported.length} files`
              }
              description={unsupportedTypes(
                unsupported.map((item) => item.file.name),
              )}
              onDismiss={() => setRefusedTypes([])}
            />
          )}
          <ComposerContext key={editing.target || replacing ? "edit" : "reply"}>
            {editing.target ? (
              <div className={styles.replyContext}>
                <PencilSimpleIcon size={18} aria-hidden="true" />
                <div>Editing message</div>
                <IconButton
                  type="button"
                  size="sm"
                  aria-label={editing.locked ? "Close edit" : "Cancel edit"}
                  disabled={editing.busy}
                  onClick={editing.close}
                  icon={<XIcon size={16} aria-hidden="true" />}
                />
              </div>
            ) : replacing ? (
              <div className={styles.replyContext}>
                <PencilSimpleIcon size={18} aria-hidden="true" />
                <div>
                  Editing message scheduled for{" "}
                  <Button
                    ref={setReplacingTime}
                    variant="link"
                    size="inline"
                    aria-label={`Change time, ${sendTimePhrase(replacing.at)}`}
                    disabled={sending || !retimeable?.limits.accepting}
                    onClick={() => setRetiming(true)}
                  >
                    {sendTimePhrase(replacing.at)}
                  </Button>
                </div>
                {retimeable && (
                  <SchedulePopover
                    anchor={replacingTime}
                    open={retiming}
                    onOpenChange={setRetiming}
                    title="Change time"
                    confirmLabel="Save"
                    initial={
                      replacing.at > Date.now() / 1000
                        ? replacing.at
                        : undefined
                    }
                    maxAhead={retimeable.limits.maxAhead}
                    confirm={async (at) => {
                      // The new time saves now; the text saves with Save changes.
                      await retimeable.reschedule(replacing.id, at);
                      if (replacingRef.current?.id === replacing.id)
                        setReplacing({ ...replacingRef.current, at });
                      setRetiming(false);
                      notify(`Scheduled for ${sendTimePhrase(at)}`, "success");
                    }}
                  />
                )}
                <IconButton
                  type="button"
                  size="sm"
                  aria-label="Cancel edit"
                  disabled={sending}
                  onClick={closeScheduledEdit}
                  icon={<XIcon size={16} aria-hidden="true" />}
                />
              </div>
            ) : (
              replyContext
            )}
          </ComposerContext>
          <div className={styles.composerContent}>
            {!editing.target && value.forward && (
              <ComposerForward
                session={host}
                state={forwarded}
                scope={scope}
                disabled={editingDisabled}
                onRemove={() => {
                  saveDraft({ ...valueRef.current, forward: null });
                  setError(undefined);
                  input.current?.focus();
                }}
              />
            )}
            {!editing.target && (
              <ComposerAttachments
                // A scheduled message's files are its conversation's media.
                media={
                  replacing
                    ? (url: string) => session.media(url, undefined, channelId)
                    : session.media
                }
                renderers={extensions?.attachments}
                items={sentFiles}
                gifs={
                  replacing
                    ? undefined
                    : gifs?.map((markdown) => ({
                        markdown,
                        // The alt text names the tile even when its media is unavailable.
                        title:
                          markdown.slice(2, markdown.indexOf("](")) || "GIF",
                        source: draftGif(markdown, session.media)?.source,
                      }))
                }
                removeGif={(markdown) => {
                  saveDraft({
                    ...valueRef.current,
                    gifs:
                      valueRef.current.gifs?.filter(
                        (item) => item !== markdown,
                      ) ?? [],
                  });
                  input.current?.focus();
                }}
                disabled={editingDisabled}
                links={
                  linked && extensions?.linkPreviews ? (
                    <ComposerLinkPreviews
                      settled={settledLinks}
                      settle={settleLinks}
                      current={() => valueRef.current.text}
                      registry={extensions.linkPreviews}
                      settings={extensions.settings}
                      communityOrigin={splitPartition(scope)?.communityOrigin}
                      onOpenLink={(url) => onOpenLink?.(url) ?? false}
                      onDrawn={setLinksDrawn}
                      replace={({ start, end, text }) => {
                        const replaced = !!input.current?.insertText(
                          text,
                          undefined,
                          { start, end },
                          undefined,
                          false,
                        );
                        // The removed card took focus with it.
                        if (replaced) input.current?.focus();
                        return replaced;
                      }}
                    />
                  ) : undefined
                }
                linksDrawn={linksDrawn}
                onExitComplete={() => setAttachmentsExiting(false)}
                remove={(id) => {
                  const item = composerFiles.items.find(
                    (candidate) => candidate.id === id,
                  );
                  composerFiles.store.remove(id);
                  if (item?.status === "error" && item.error === error)
                    setError(undefined);
                  input.current?.focus();
                }}
                // An upload waits for the release, as a new file does.
                retry={
                  replyHeld
                    ? undefined
                    : (id) => {
                        if (sendHeld.current) return;
                        const item = composerFiles.items.find(
                          (candidate) => candidate.id === id,
                        );
                        composerFiles.store.retry(id);
                        if (item?.status === "error" && item.error === error)
                          setError(undefined);
                      }
                }
              />
            )}
            <ComposerLinkMenu
              active={presented}
              editor={input}
              className={styles.composerInput}
              panels={extensions?.linkPanels}
              communityOrigin={splitPartition(scope)?.communityOrigin}
              canOpenLink={canOpenLink}
              onOpenLink={
                onOpenLink && threadRootId
                  ? (target) =>
                      onOpenLink(target, {
                        rootId: sourceRootId ?? threadRootId,
                        ...(composerView && {
                          view: { rootId: composerView.rootId },
                        }),
                      })
                  : onOpenLink
              }
            >
              <RichComposerInput
                isEmptyForShortcuts={isEmptyForShortcuts}
                ref={input}
                id={inputId}
                disabled={editingDisabled}
                value={draft}
                draft={editorDraft}
                session={session}
                scope={scope}
                channelId={channelId}
                extensions={extensions}
                emoji={emojiCatalog.entries}
                muted={
                  outsidePlace !== "channel"
                    ? [
                        ...namedOnly.map((person) => person.pubkey),
                        ...(editing.target || submission ? [] : outside.muted),
                      ]
                    : editing.target || submission
                      ? undefined
                      : outside.muted
                }
                mutedPlace={outsidePlace}
                onRemoveMention={leadingCommands.removeMention}
                onSemanticPaste={(data) => {
                  const reference = pastedForward(data);
                  if (reference) {
                    if (editing.target || submission) {
                      setError(
                        "Finish this edit before pasting a forwarded message.",
                      );
                      return true;
                    }
                    if (valueRef.current.forward) {
                      setError(
                        "Only one forwarded message can be attached. Remove it before pasting another.",
                      );
                      return true;
                    }
                    const { note, ...source } = reference;
                    if (note && !insert(note)) return true;
                    saveDraft({ ...valueRef.current, forward: source });
                    return true;
                  }
                  return false;
                }}
                onPasteTooLong={() => setPasteTooLong(true)}
                aria-describedby={
                  pasteTooLong ? `${inputId}-paste-error` : undefined
                }
                onDraftChange={(next) => {
                  // Remounting the editor can replay our own prefill as a
                  // change; an edit always takes its own changes.
                  if (
                    !editing.target &&
                    !replacingRef.current &&
                    automaticTag.current !== undefined &&
                    automaticTag.current === JSON.stringify(next)
                  )
                    return;
                  setPasteTooLong(false);
                  const textChanged = next.text !== valueRef.current.text;
                  // The default tag's prefill shows without being saved.
                  if (seeding.current) {
                    saveDraft(next, "prefill");
                    return;
                  }
                  // Chips coming back are no one's edit: the draft saves, but
                  // the prefill stays the plugin's and no one is typing.
                  if (restoring.current) {
                    saveDraft(next, "editor");
                    return;
                  }
                  // An edit of a sent or scheduled message isn't the draft, so
                  // it leaves the draft's seed alone for when it is cancelled.
                  if (!editing.target && !replacingRef.current) {
                    // The user's edit settles the seed on screen, as settled
                    // evidence does: clearing it lasts until the composer is
                    // shown again, while a newer message of the viewer's, sent
                    // elsewhere, still seeds.
                    if (seedSource) seedApplied.current = seedKey(seedSource);
                    automaticTag.current = undefined;
                    viewerEdited.current = draftKey;
                  }
                  saveDraft(next, "editor");
                  completion.observe(true);
                  if (textChanged && next.text.trim()) notifyTyping();
                }}
                onFormatsChange={setActiveFormats}
                onEditLink={setLinkEdit}
                onAnnotationMenu={
                  extensions?.annotators ? setAnnotationMenu : undefined
                }
                // Pasted identity links notify admitted recipients under their
                // current names; edits never add recipients. Send still asks
                // before adding someone outside the channel.
                acceptRecipient={(pubkey) =>
                  editing.target
                    ? null
                    : pastedMentionRecipient(
                        session,
                        channelId,
                        pubkey,
                        agentChoices,
                        mentionRoster,
                      )
                }
                onPastedMentions={
                  editing.target
                    ? undefined
                    : (chips) => {
                        // Every handle shares one roster read. Pending chips already
                        // provide send-waiting, cancellation, limits and refusal UI.
                        const resolve = pastedMentionResolver(
                          session,
                          channelId,
                          agentChoices,
                          chips.map((chip) => chip.name),
                          () => currentRoster.current,
                        );
                        for (const { id, name } of chips)
                          pendingMentions.current.set(id, {
                            resolve: (signal) => resolve(name, signal),
                            ...(hasHumanMentionSelection()
                              ? { explicit: true as const }
                              : {}),
                          });
                      }
                }
                data-single-emoji={largeEmojiDraft || undefined}
                data-emoji-images-only={
                  (largeEmojiDraft &&
                    /^\s*(?::[a-z0-9_-]{1,64}:\s*)+$/i.test(draft)) ||
                  undefined
                }
                // Choosing this conversation's tab resumes typing here.
                data-tab-focus=""
                maxLength={Math.max(
                  0,
                  (submission?.maxLength ?? 16000) -
                    [...(chatCards ?? []), ...(gifs ?? [])].reduce(
                      (size, card) => size + card.length + 2,
                      0,
                    ),
                )}
                aria-label={label}
                placeholder={placeholder ?? label}
                onFocus={() => {
                  hasFocused.current = true;
                  completion.observe(true);
                }}
                onBlur={() => {
                  flushDraft();
                  completion.invalidate();
                }}
                onSelect={() => {
                  completion.observe();
                }}
                onCompositionStart={() => {
                  completion.composing.current = true;
                  completion.invalidate();
                }}
                onCompositionEnd={() => {
                  completion.composing.current = false;
                  completion.observe(true);
                }}
                onKeyDown={(event) => {
                  if (
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    completion.composing.current
                  )
                    return;
                  if (
                    event.shiftKey &&
                    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  ) {
                    completion.invalidate();
                    return;
                  }
                  if (completion.keys.current?.(event)) return;
                  // Enter ends an emoticon as Space does, before it sends or
                  // breaks the line; an open completion list keeps Enter above.
                  if (event.key === "Enter")
                    event.currentTarget.convertEmoticon();
                  if (
                    event.key === "ArrowUp" &&
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.repeat &&
                    !event.defaultPrevented &&
                    isEmptyForShortcuts()
                  ) {
                    // The default selects the newest message; the preference
                    // and ⌘↑ edit using the same conversation-scoped lookup.
                    if (
                      !event.metaKey &&
                      !editWithUpArrow &&
                      selectNewestMessage(editScope?.list.current)
                    ) {
                      event.preventDefault();
                      return;
                    }
                    const target = lastEditableMessage(session, editableRows());
                    if (target) {
                      event.preventDefault();
                      startEdit(target);
                    }
                    return;
                  }
                  // ⌘/Ctrl+Enter sends in either mode, even inside a list where
                  // Enter adds an item. With it chosen, plain Enter falls through
                  // to the editor's line break.
                  if (
                    matches(
                      [{ key: "Enter", mod: true }],
                      event.nativeEvent,
                      isApplePlatform(navigator.platform),
                    )
                  ) {
                    event.preventDefault();
                    if (!event.repeat) send(event.nativeEvent.isTrusted);
                    return;
                  }
                  if (
                    !sendWithModEnter &&
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey
                  ) {
                    event.preventDefault();
                    // Holding Enter must not send after an empty list item exits.
                    if (event.repeat) return;
                    if (
                      activeFormats.includes("bullet_list") ||
                      activeFormats.includes("ordered_list")
                    ) {
                      event.currentTarget.insertLineBreak();
                      return;
                    }
                    send(event.nativeEvent.isTrusted);
                  }
                }}
              />
              {iconPlaceholder && (
                // Its words are drawn by CSS, like the editor's own placeholder,
                // so find-in-page and copying skip them.
                <span
                  className={styles.channelPlaceholder}
                  aria-hidden="true"
                  data-lead="Message"
                  data-name={channelName}
                >
                  <ChannelIcon className={channelIconClass(ChannelIcon)} />
                </span>
              )}
            </ComposerLinkMenu>
          </div>
          {!editing.target &&
            threadRootId &&
            mediaTimeSeconds !== undefined &&
            !hideMediaTimeIndicator && (
              <div className={styles.mediaComposerAnchor}>
                <span>Commenting at {formatMediaTime(mediaTimeSeconds)}</span>
                <IconButton
                  size="compact"
                  type="button"
                  onClick={clearMediaTime}
                  aria-label="Remove video time"
                  icon={<XIcon size={13} />}
                />
              </div>
            )}
          {disclosure && (
            <div id={forwardDisclosureId} className="text-subtle">
              {disclosure}
            </div>
          )}
          {voice.element}
          <div className={styles.composerActions} hidden={voice.capturing}>
            <div className={styles.composerToolRow}>
              {active && (
                <ComposerFormattingTools
                  formatting={!markdownAsTyped}
                  disabled={editingDisabled}
                  singleRow={chatPresentation || !!trailingTool}
                  // Schedule follows the formatting toggle, then conversation
                  // controls (Berd's project).
                  trailing={
                    !editing.target ? (
                      <>
                        {!replacing && schedulingSession?.scheduledSends && (
                          <ScheduleSend
                            scheduled={schedulingSession.scheduledSends}
                            channelId={channelId}
                            {...(threadRootId
                              ? { rootId: sourceRootId ?? threadRootId }
                              : {})}
                            disabled={
                              disabled ||
                              replyHeld ||
                              (stickyPicks &&
                                (pickReadPending || pickReadFailed)) ||
                              untagged ||
                              compacting ||
                              !!accepted ||
                              conflict ||
                              sendPending ||
                              admitting ||
                              sending ||
                              attachments.blocked ||
                              pendingImagePastes > 0 ||
                              (!draft.trim() &&
                                !chatCards?.length &&
                                !attachments.items.length &&
                                !gifs?.length)
                            }
                            onSchedule={(at) => void send(true, at)}
                          />
                        )}
                        {trailingTool}
                      </>
                    ) : undefined
                  }
                  activeFormats={activeFormats}
                  toggleFormat={(format) => input.current?.toggleFormat(format)}
                  editLink={() => {
                    const edit = input.current?.editLink();
                    if (edit) setLinkEdit(edit);
                  }}
                >
                  {extensions ? (
                    <ComposerTools
                      registry={extensions.tools}
                      {...(canAttach && !editing.target && !replyHeld
                        ? { capture: voiceCommands.capture }
                        : {})}
                      renderLeading={renderLeadingTools}
                      session={session}
                      scope={scope}
                      channelId={channelId}
                      threadRootId={threadRootId}
                      disabled={editingDisabled}
                      inviteAgents={agentChoices && !editing.target}
                      recipients={recipients}
                      audience={audience}
                      {...toolCommands}
                    />
                  ) : (
                    renderLeadingTools(null)
                  )}
                </ComposerFormattingTools>
              )}
              {active &&
                !editing.target &&
                (!submission || ownSoloConversation) &&
                !!addressedKeys.length && (
                  <ComposerModels
                    profiles={session.profiles}
                    media={session.media}
                    pubkeys={addressedKeys}
                    value={picks}
                    disabled={editingDisabled || pickReadFailed || !picksLoaded}
                    resettable={stickyPicks}
                    explicitOnly={!!submission && stickyPicks}
                    onChange={changePicks}
                    focusAfterPickerRemoval={() => input.current?.focus()}
                    onResolved={(next, error) => {
                      resolvedPicks.current =
                        next === undefined
                          ? undefined
                          : {
                              source: picksSnapshot,
                              pubkeys: addressedKeys,
                              value: next,
                              error,
                            };
                    }}
                    onRetryInventory={() => void session.agentChoices.refresh()}
                    startsThread={startsThread}
                    place={sessionPlace}
                  />
                )}
              {active && !editing.target && extensions && (
                <ComposerTools
                  registry={extensions.tools}
                  placement="send"
                  {...(canAttach && !replyHeld
                    ? { capture: voiceCommands.capture }
                    : {})}
                  session={session}
                  scope={scope}
                  channelId={channelId}
                  threadRootId={threadRootId}
                  disabled={editingDisabled}
                  inviteAgents={agentChoices && !editing.target}
                  recipients={recipients}
                  audience={audience}
                  {...toolCommands}
                />
              )}
              {submission?.sendButton !== false && (
                <div
                  className={styles.composerSendGroup}
                  data-thread-broadcast={canBroadcast || undefined}
                >
                  {canBroadcast && (
                    <Checkbox
                      variant="toolbar"
                      size="sm"
                      label="Also send to channel"
                      checked={alsoSendToChannel}
                      disabled={editingDisabled || sendPending}
                      onCheckedChange={setAlsoSendToChannel}
                    />
                  )}
                  <IconButton
                    variant={
                      draft.trim() ||
                      value.forward ||
                      chatCards?.length ||
                      gifs?.length ||
                      sentFiles.length
                        ? "primary"
                        : "ghost"
                    }
                    size="toolbar"
                    type="submit"
                    onClick={(event) => {
                      if (!event.nativeEvent.isTrusted) return;
                      event.preventDefault();
                      void send(true);
                    }}
                    style={editing.target ? undefined : accentButtonStyle}
                    aria-label={
                      editing.target || replacing
                        ? "Save changes"
                        : "Send message"
                    }
                    aria-describedby={
                      !editing.target && forwarded.disclosure
                        ? forwardDisclosureId
                        : undefined
                    }
                    title={
                      replyHeld
                        ? "Checking where replies go…"
                        : editing.target || replacing
                          ? "Save changes"
                          : compacting
                            ? "Wait for compaction to finish, or interrupt it."
                            : untagged
                              ? recipientHint
                              : "Send message"
                    }
                    focusableWhenDisabled={
                      replyHeld ||
                      untagged ||
                      (!editing.target && compacting) ||
                      undefined
                    }
                    disabled={
                      disabled ||
                      replyHeld ||
                      (!editing.target &&
                        stickyPicks &&
                        (pickReadPending || pickReadFailed)) ||
                      untagged ||
                      (!editing.target && compacting) ||
                      (!editing.target &&
                        (!!accepted || conflict || sendPending)) ||
                      (!!editing.target && (editing.locked || editDisabled)) ||
                      admitting ||
                      sending ||
                      submission?.disabled ||
                      (!editing.target && forwarded.blocked) ||
                      (!editing.target &&
                        (composerFiles.blocked || pendingImagePastes > 0)) ||
                      (!draft.trim() &&
                        !value.forward &&
                        !chatCards?.length &&
                        ((!!submission && !submission.allowAttachmentOnly) ||
                          (!sentFiles.length && !gifs?.length)) &&
                        !(
                          editing.target &&
                          requestDeletion &&
                          session.outbox?.supports(5)
                        ))
                    }
                    icon={<ArrowUpIcon size={16} />}
                  />
                </div>
              )}
            </div>
          </div>
          {!editing.target && compacting && (
            <p className={styles.composerStatus} role="status">
              Compacting session…
            </p>
          )}
          {pasteTooLong && (
            <p id={`${inputId}-paste-error`} role="alert">
              This paste would make your message too long.{" "}
              {canAttach && !editing.target
                ? "Shorten it or attach the text as a file."
                : "Shorten the text and try again."}
            </p>
          )}
          {(error || editing.error) && (
            <p role="alert">{error ?? editing.error}</p>
          )}
          {stickyPicks && (pickReadPending || pickReadFailed) && (
            <div className={pickReadFailed ? undefined : "sr-only"}>
              <LoadingRegion
                pending={pickReadPending}
                label="Loading saved model and effort…"
                statusVisibility="screen-reader"
                feedback={
                  pickReadFailed ? (
                    <div>
                      <p role="alert">
                        Could not read saved model and effort for this chat on
                        this device. Retry before sending.
                      </p>
                      <Button
                        type="button"
                        disabled={pickReadPending}
                        onClick={() => void refreshPicks()}
                      >
                        Retry saved choices
                      </Button>
                    </div>
                  ) : undefined
                }
              >
                {null}
              </LoadingRegion>
            </div>
          )}
          {pickStorageFailed && (
            <p role="alert">
              Could not save model and effort for this chat on this device. The
              current choices remain until this composer closes.
            </p>
          )}
          {!editing.target &&
            !submission &&
            (accepted || conflict || storageFailed) && (
              <div>
                <p role="alert">
                  {accepted
                    ? "Message accepted. Could not update the saved draft. Retry cleanup before sending again."
                    : storageFailed
                      ? "Could not save this draft on this device. Your edits are kept here."
                      : "This draft changed elsewhere. Your edits are kept here; choose which draft to keep."}
                </p>
                {accepted ? (
                  <Button type="button" onClick={() => finishDraft(accepted)}>
                    Retry draft cleanup
                  </Button>
                ) : conflict ? (
                  <>
                    <Button type="button" onClick={() => resolveDraft(false)}>
                      Load saved draft
                    </Button>
                    <Button type="button" onClick={() => resolveDraft(true)}>
                      Keep my draft
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    onClick={() => persist(valueRef.current)}
                  >
                    Retry draft save
                  </Button>
                )}
              </div>
            )}
          {editing.retryable && (
            <>
              <p role="status">Your edit is still in the outbox.</p>
              <Button
                type="button"
                disabled={editDisabled}
                onClick={editing.retry}
              >
                Retry edit
              </Button>
            </>
          )}
          {(error || editing.error) && emojiCatalog.status === "error" && (
            <Button
              type="button"
              disabled={editingDisabled}
              onClick={() => {
                void session.emoji.refresh().then(() => {
                  if (
                    input.current?.isConnected &&
                    session.emoji.snapshot().status === "ready"
                  ) {
                    setError(undefined);
                    editing.clearError();
                  }
                });
              }}
            >
              Retry message preparation
            </Button>
          )}
        </form>
      </ComposerDockSlot>
      {active && linkEdit && (
        <ComposerLinkDialog
          edit={linkEdit}
          input={input}
          finalFocus={() => (permitted.current ? input.current : false)}
          disabled={editingDisabled}
          close={() => setLinkEdit(null)}
        />
      )}
    </SelectedMentionContext.Provider>
  );
}

/** Stable functions that call the latest of `callbacks`, which must keep the same keys. */
function useLatestCallbacks<
  T extends { [K in keyof T]: (...args: never[]) => unknown },
>(callbacks: T): T {
  const latest = useRef(callbacks);
  useLayoutEffect(() => {
    latest.current = callbacks;
  });
  const [stable] = useState(
    () =>
      Object.fromEntries(
        (Object.keys(callbacks) as (keyof T)[]).map((key) => [
          key,
          (...args: never[]) => latest.current[key](...args),
        ]),
      ) as T,
  );
  return stable;
}

/** The previous list while `list` holds the same entries, else `list`. */
function useEqualList<T>(
  list: readonly T[],
  same: (a: T, b: T) => boolean,
): readonly T[] {
  const [kept, setKept] = useState(list);
  if (
    kept !== list &&
    (kept.length !== list.length ||
      kept.some((item, index) => !same(item, list[index] as T)))
  ) {
    setKept(list);
    return list;
  }
  return kept;
}

/** Retain the last preview for collapse; context semantics clear immediately. */
function ComposerContext({ children }: { children: ReactNode }) {
  const open = !!children;
  const [lastContext, setLastContext] = useState(children);
  if (open && children !== lastContext) setLastContext(children);
  return (
    <div
      className={styles.composerReplySlot}
      data-open={open || undefined}
      inert={!open}
      aria-hidden={!open || undefined}
    >
      <div className={styles.composerReplyClip}>
        <div className={styles.composerReplyContent}>
          {open ? children : lastContext}
        </div>
      </div>
    </div>
  );
}

/** Presentation stays host-owned even when the optional mention tool is disabled. */
function RecipientAvatars({
  session,
  recipients,
  mentions,
  disabled,
  remove,
}: {
  session: ComposerSession | RelaySession;
  recipients: readonly MentionRecipient[];
  /** Which come from mentions in the text rather than the agents menu: all
   * of them, or these keys. */
  mentions: boolean | readonly string[];
  disabled: boolean;
  remove(pubkey: string): void;
}) {
  const reduceMotion = useReducedMotion();
  const enter = useCallback(
    (node: HTMLButtonElement | null) => {
      if (
        !node ||
        document.documentElement.hasAttribute("data-keyboard-navigation") ||
        reduceMotion
      )
        return;
      const animation = animate(
        node,
        { transform: ["scale(0.9)", "scale(1)"] },
        { type: "spring", duration: 0.24, bounce: 0.15 },
      );
      return () => animation.stop();
    },
    [reduceMotion],
  );
  const unique = [
    ...new Map(recipients.map((item) => [item.pubkey, item])).values(),
  ];
  // Only the chips' own profiles: others arriving must not redraw the bar.
  const key = unique.map((item) => item.pubkey).join(":");
  const selection = useMemo(
    () => selectProfiles(session.profiles, key ? key.split(":") : []),
    [session.profiles, key],
  );
  const profiles = useSyncExternalStore(
    selection.subscribe,
    selection.snapshot,
    selection.snapshot,
  );
  const agentPubkeys = useKnownAgentPubkeys(session, profiles);
  const mentioned = (pubkey: string) =>
    typeof mentions === "boolean" ? mentions : mentions.includes(pubkey);
  return (
    <section
      className={styles.mentionRecipients}
      aria-label={
        unique.every((item) => mentioned(item.pubkey))
          ? "Explicit mentions"
          : "Sending to"
      }
    >
      {unique.map((recipient) => {
        const profile = profiles.get(recipient.pubkey);
        const mention = mentioned(recipient.pubkey);
        return (
          <IconButton
            key={recipient.pubkey}
            type="button"
            size="toolbar"
            ref={enter}
            data-mention-recipient=""
            data-avatar-shape={
              agentPubkeys.has(recipient.pubkey) ? "squircle" : "circle"
            }
            title={`Remove ${mention ? "explicit mention of " : ""}${recipient.name} (${recipient.pubkey.slice(0, 8)})`}
            aria-label={`Remove ${mention ? "mention" : "agent"} ${recipient.name} ${recipient.pubkey}`}
            disabled={disabled}
            onClick={() => remove(recipient.pubkey)}
            icon={
              <span
                className={styles.mentionRecipientArtwork}
                data-avatar-shape={
                  agentPubkeys.has(recipient.pubkey) ? "squircle" : "circle"
                }
                aria-hidden="true"
              >
                <Avatar
                  alt=""
                  fallback={recipient.name}
                  src={avatarMedia(profile?.picture, session.media)}
                  size="small"
                  shape={
                    agentPubkeys.has(recipient.pubkey) ? "squircle" : "circle"
                  }
                />
                <span className={styles.mentionRecipientRemove}>
                  <XIcon size={16} />
                </span>
              </span>
            }
          />
        );
      })}
    </section>
  );
}

/** In a view, the composer sits in a dock that sheets opened from its rows
 * are drawn inside, around it; elsewhere it stands alone. */
function ComposerDockSlot({
  dockRef,
  children,
}: {
  dockRef: ((element: HTMLElement | null) => void) | undefined;
  children: ReactNode;
}) {
  return dockRef ? (
    <div ref={dockRef} className={styles.composerDock} data-composer-dock="">
      {children}
    </div>
  ) : (
    children
  );
}
