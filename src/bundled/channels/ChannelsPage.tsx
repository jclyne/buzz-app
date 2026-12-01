import { viewerMember } from "../../features/relay/membership";
import { splitPartition } from "../../features/relay/partition";
import { useChannelHistoryFocus } from "./useChannelHistoryFocus";
import type { Conversation } from "../../features/conversation/service";
import { StartLinkedChat, canStartLinkedChat } from "./StartLinkedChat";
import {
  readLinkedChat,
  linkedDraftKey,
} from "../../features/solo/linked-chat";
import { EmptyState } from "../../shared/design-system/ui/EmptyState";
import { LoadingRegion } from "../../shared/design-system/ui/LoadingRegion";
import { TypingDots } from "../../shared/design-system/ui/TypingDots";
import {
  openProfileTranscript,
  profileActivityViewTarget,
} from "../../features/profiles/target";
import type { Agents } from "../../features/agents/service";
import { SoloDraft } from "../../features/solo/SoloDraft";
import { useChannelNavigation } from "../../features/channel-navigation/ChannelNavigationState";
import { soloSuccessor } from "../../features/channel-navigation/solo-successor";
import { historyPanel, useConversationTabs } from "./useConversationTabs";
import type { MessageLinkOrigin } from "../../features/messages/MessageRow";
import { useComposerWrites } from "../../features/messages/composer-writes";
import { focusDock, useCoveredByDock } from "./useCoveredByDock";
import tabStyles from "./ChannelTabs.module.css";
import panelStyles from "../../features/panels/Panels.module.css";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { useToastNotification } from "../../shared/design-system/ui/Toast";
import { useReturnHighlight } from "../../features/messages/use-return-highlight";
import { useMessageOpening } from "../../features/messages/use-message-opening";
import {
  useOpeningFocus,
  usePendingRequest,
} from "../../features/messages/use-pending-request";
import { ChannelBody } from "./ChannelBody";
import { InlineThreadSheet } from "./InlineThreadSheet";
import {
  canonicalInline,
  type ConversationTarget,
  inlineDismissal,
  inlineToTab,
  layerDismissal,
  layerVisit,
  linkedInline,
  panelVisit,
  routedInline,
  sameScope,
  threadTabVisit,
} from "./inline-address";
import {
  LayerAddressContext,
  type LayerAddress,
  type OpenLayer,
  type PanelLayer as PanelLayerAddress,
} from "../../features/messages/view-layer";
import { LayerReader } from "../../features/messages/LayerReader";
import {
  setReplyTarget,
  threadDraftKey,
} from "../../features/messages/reply-target";
import {
  canHoldInline,
  composesIn,
  type InlineHost,
  placeIn,
  placeLinkedThread,
} from "./placement";
import {
  openedFromSide,
  openFromTab,
  repeatedOpening,
} from "../../features/panels/opening-pane";
import type { Seen } from "../../features/seen/service";
import {
  type ConversationTab,
  choseSince,
  entryPane,
  panelTabId,
  rootOfTab,
  type TabSelection,
  tabPane,
  threadTab,
  useChannelTabState,
} from "./useChannelTabState";
import { ChannelMembersDialog } from "./ChannelMembersDialog";
import { ChannelHeaderIdentity, memberAccess } from "./ChannelHeaderIdentity";
import {
  matchesConversation,
  newMessage,
  openEmptyChannels,
  soloDraft,
  soloDraftTarget,
} from "../../features/channel-navigation/routes";
import { WorkspaceControl } from "../../features/solo/WorkspaceControl";
import {
  newChat,
  useRegionWorkspace,
} from "../../features/solo/chat-workspace";
import type { ChannelLifecycleAction } from "../../features/relay/channel-lifecycle-protocol";
import type { CommunityMembership } from "../moderation/membership";
import { useFirstChannel } from "./first-channel";
import {
  SoloHeading,
  SoloToolbar,
  useSoloMoveRecovery,
  type SoloOpeners,
} from "./SoloHeading";
import { NewMessage } from "../../features/direct-messages/NewMessage";
import { Panel } from "../../shared/design-system/ui/Panel";
import { Button } from "../../shared/design-system/ui/Button";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { ChannelHeaderMenu } from "./ChannelHeaderMenu";
import { ChannelSettingsPanel } from "./ChannelSettingsPanel";
import { ChannelJoinNotice } from "../../features/messages/ChannelJoinNotice";
import { ComposerRecoveryNotice } from "../../features/messages/ComposerRecoveryNotice";
import { ChannelStateNotice, ChannelStateRegion } from "./ChannelStateNotice";
import {
  ChannelLifecycleActions,
  ChannelUnarchiveButton,
} from "./ChannelLifecycleActions";
import { lifecycleNoun } from "./ChannelLifecycleDialog";
import {
  messageLinkOffer,
  type PageNavigation,
} from "../../features/navigation/service";
import {
  type Navigation,
  visitBeneath,
} from "../../features/navigation/controller";
import { targetKey, type OpenTarget } from "../../features/navigation/targets";
import {
  dismissalOf,
  type DismissedVisits,
} from "../../features/navigation/history";
import {
  buzzLinkTarget,
  isBuzzLink,
  parseBuzzLink,
} from "../../features/navigation/buzz-links";
import { useChatConversions } from "../../features/solo/conversion";
import { ConvertToChannel } from "../../features/solo/ConvertToChannel";
import { UnreadOptions } from "./UnreadBadge";
import type { ConversationExtensions } from "../../features/conversation/contracts";
import { OpenPinnedMessagesContext } from "../../features/messages/use-pins";
import { LinkThreadTabContext } from "../../features/conversation/LinkLabelContext";
import { placeExactOpening } from "../../features/conversation/exact-opening";
import { confirmedChannel } from "../../features/conversation/ConfirmedChannel";
import { ThreadLinkOffer } from "../../features/messages/thread-link-offer";
import {
  holdsMessageLinkOffer,
  spendMessageLinkOffer,
} from "../../features/messages/use-message-link-offer";
import { flushSync } from "react-dom";
import {
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import {
  SidebarRightIcon,
  PlugIcon,
  CloudOffIcon,
  LockIcon,
  ChatCircleIcon,
  GearIcon,
} from "../../shared/design-system/icons/index";
import { channelIcon, channelText } from "../../features/channels/channel-icon";
import { communityRefusalTitle } from "../../features/federated-identity/CommunitySignIn";
import type { RelayData } from "../../features/relay/service";
import type { RelaySession } from "../../features/relay/session";
import {
  useChannelList,
  useChannelRoster,
  useRelayConnection,
} from "../../features/relay/react";
import {
  panelBeside,
  panelOpening,
  panelSide,
  type PanelOpening,
  type Panels,
  type RegisteredPanel,
} from "../../features/panels/service";
import { PanelWorkspace } from "../../features/panels/PanelWorkspace";
import { usePanelSplit } from "../../features/panels/usePanelSplit";
import { PanelDock } from "../../features/panels/PanelDock";
import { PaneShownScope } from "../../features/panels/pane-shown";
import { COMPANION_SPLIT, PanelFrame } from "../../features/panels/PanelFrame";
import { diagnosticsAvailable } from "../../features/developer/mode";
import { OutboxStatus } from "./OutboxStatus";
import { RelayTimings } from "./RelayTimings";
import { LiveStatus } from "./LiveStatus";
import {
  ConversationChannel,
  ConversationComposer,
} from "../../features/conversation/Conversation";
import { MessageManagementStatus } from "../../features/messages/MessageManagement";
import { OpenCommunitySwitcher } from "../../features/communities/CommunityPicker";
import type {
  Attachment,
  ChannelSummary,
} from "../../features/relay/contracts";
import { readView, writeView } from "../../shared/view-state";
import { useChannelLabels } from "./useChannelLabels";
import { useComposerSent } from "./useComposerSent";
import { useSidebarPreferences } from "./useSidebarPreferences";
import { channelHasUnread } from "./useSidebarFilters";
import { inFieldOutsideComposer } from "./conversation-rows";
import styles from "./Channels.module.css";
import { BOARD_MAIN_MIN_REM } from "./panel-split";
import type { CommunityReader } from "../../features/communities/service";
import { avatarMedia } from "../../shared/avatar-source";
import {
  type FocusPublisher,
  useConversationFocus,
} from "./useConversationFocus";

/** The open Solo conversation's Archive, published for the shortcut while its visit is live. */
export type ArchiveShortcut = {
  current?: { available(): boolean; run(): Promise<void> } | undefined;
};

/** The open conversation's Mark as read, published for the Escape shortcut while its visit is live. */
export type ReadShortcut = {
  current?: { available(): boolean; run(): Promise<void> } | undefined;
};

export function ChannelsPage({
  extensions,
  chatMenus,
  relay,
  panels,
  companion,
  navigation,
  navigator,
  agents,
  communities,
  archive,
  read,
  membership,
  seen,
  focus,
  claimsMessageLinks,
  claimsThreadOpens,
}: {
  extensions?: ConversationExtensions | undefined;
  chatMenus?: Conversation["chatMenus"] | undefined;
  /** For adding a whole team of the owner's agents from the members dialog. */
  agents?: Agents | undefined;
  communities?: CommunityReader | undefined;
  /** The viewer's community role, for the auto-join switch in Channel settings. */
  membership?: CommunityMembership | undefined;
  relay: RelayData;
  navigation?: PageNavigation | undefined;
  navigator: Navigation;
  panels: Panels;
  /** The open Solo conversation's Archive, for the Archive chat shortcut. */
  archive?: ArchiveShortcut | undefined;
  /** The open conversation's Mark as read, for the Escape shortcut. */
  read?: ReadShortcut | undefined;
  /** Publishes the conversation in view for the `conversationFocus` service. */
  focus?: FocusPublisher | undefined;
  companion?: ReactNode;
  /** Records one-time experiences, such as the inline thread intro. */
  seen?: Seen | undefined;
  /** Whether a page may claim a message link, which it is offered in the
   * link's conversation. */
  claimsMessageLinks?: (() => boolean) | undefined;
  /** Whether a page may claim a thread the viewer opens here. */
  claimsThreadOpens?: (() => boolean) | undefined;
}) {
  const session = useRelayConnection(relay);
  const openSwitcher = useContext(OpenCommunitySwitcher);
  const sessionNavigation = navigation?.forSession(relay, session);
  // An opening visit's deadline bounds Connecting; once it has settled, a
  // retrying connection is a failure that keeps trying, not a connection.
  // Only that case reads the visit, so only it follows the visit settling.
  const settled = () =>
    session.status === "error" &&
    session.retrying &&
    navigator.snapshot().status !== "opening";
  const visitSettled = useSyncExternalStore(
    navigator.subscribe,
    settled,
    settled,
  );
  const presentedSession = useRef<
    | {
        scope: typeof session.scope;
        entryId: string;
      }
    | undefined
  >(undefined);
  // Rebuild read-only addresses within the same account/community, including
  // reconnects and deliberate resets. Old session callbacks still expire.
  const retireDetail = !!(
    navigation?.target.kind === "conversation" &&
    navigation.target.detail &&
    presentedSession.current?.entryId === navigation.entryId &&
    session.scope &&
    presentedSession.current.scope !== session.scope
  );
  useLayoutEffect(() => {
    if (retireDetail && navigation?.target.kind === "conversation") {
      const { detail: _detail, ...target } = navigation.target;
      navigation.resolve(target);
    } else if (session.status === "ready" && navigation) {
      presentedSession.current = {
        scope: session.scope,
        entryId: navigation.entryId,
      };
    }
  }, [navigation, retireDetail, session.status, session.scope]);
  useEffect(() => {
    if (!navigation || !sessionNavigation) return;
    if (session.status === "disconnected" && navigation.target.kind === "page")
      sessionNavigation.complete({ status: "opened" });
    // A connection that is retrying on its own keeps the visit pending; the
    // visit deadline bounds the wait and the host reopens it once connected.
    else if (session.status === "error" && !session.cached && !session.retrying)
      sessionNavigation.complete(
        // A refusal is explained in place, beside its own Try again.
        session.denied
          ? { status: "failed", reason: "denied", presented: true }
          : { status: "failed", reason: "unavailable" },
      );
  }, [
    navigation,
    sessionNavigation,
    session.status,
    session.cached,
    session.retrying,
    session.denied,
  ]);
  return (
    <section className={styles.root} aria-label="Channels">
      {session.status !== "ready" && !session.cached ? (
        <PanelFrame scope={session.scope} companion={companion}>
          {session.status === "disconnected" ? (
            <div className={styles.connect}>
              <div className={styles.connectIcon}>
                <PlugIcon size={30} />
              </div>
              <h1>Your channels, one conversation.</h1>
              <p>
                Choose a community to see its channels, or join one. Your
                profile and settings work without a community.
              </p>
              {openSwitcher && (
                <Button type="button" variant="primary" onClick={openSwitcher}>
                  Choose a community
                </Button>
              )}
            </div>
          ) : session.status === "error" && session.denied ? (
            // The community refused this account. Its notice, on every page,
            // says what fixes it and offers that; this only says why it's empty.
            <div className={styles.failed}>
              <EmptyState
                icon={<LockIcon />}
                title={communityRefusalTitle(session.refusal)}
              />
            </div>
          ) : session.status === "error" &&
            (!session.retrying || visitSettled) ? (
            // Usually a failed visit's card covers this page, but a visit that
            // already opened from cached content keeps it: say so plainly.
            <div role="alert" className={styles.failed}>
              <EmptyState
                icon={<CloudOffIcon />}
                title="Can’t connect"
                description={
                  session.retrying
                    ? "Check your connection. We’ll keep trying."
                    : "Check your connection, then try again."
                }
                action={
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => relay.tryAgain()}
                  >
                    Try again
                  </Button>
                }
              />
            </div>
          ) : (
            // Only real connection work animates.
            <div className={styles.connect}>
              <LoadingRegion
                pending
                label={
                  <span className={styles.connecting}>
                    <TypingDots />
                    Connecting…
                  </span>
                }
              >
                {null}
              </LoadingRegion>
            </div>
          )}
        </PanelFrame>
      ) : (
        <ChannelWorkspace
          chatMenus={chatMenus}
          extensions={extensions}
          key={`${session.scope ?? "disconnected"}:${session.generation}`}
          scope={session.scope ?? "disconnected"}
          cached={!!session.cached}
          queries={session.session}
          relay={relay}
          navigation={retireDetail ? undefined : sessionNavigation}
          navigator={navigator}
          viewer={session.viewer}
          panels={panels}
          archive={archive}
          read={read}
          focus={focus}
          companion={companion}
          agents={agents}
          communities={communities}
          membership={membership}
          seen={seen}
          claimsMessageLinks={claimsMessageLinks}
          claimsThreadOpens={claimsThreadOpens}
        />
      )}
    </section>
  );
}

/** Recent ordering reads activity, which the workspace's roster ignores. */
function LiveNewMessage(
  props: Omit<React.ComponentProps<typeof NewMessage>, "channels">,
) {
  const { channels } = useChannelList(props.session.channels);
  return <NewMessage {...props} channels={channels} />;
}

/** The Solo header control that opened a panel, with the side tab whose
 * toolbar held it, or none for the main header. */
type SoloOpenerControl = {
  control: keyof SoloOpeners;
  tab: string | undefined;
};

/** Solo headers' registered openers, by pane. */
type SoloHeaders = {
  main?: SoloOpeners | undefined;
  side?: SoloOpeners | undefined;
};

/** The registered Solo header control that is `trigger`, if any. */
function soloControl(headers: SoloHeaders, trigger: HTMLElement) {
  for (const pane of ["main", "side"] as const)
    for (const control of ["share", "actions"] as const)
      if (headers[pane]?.[control].current === trigger)
        return { pane, control };
}

function ChannelWorkspace({
  extensions,
  chatMenus,
  queries,
  cached,
  relay,
  panels,
  scope,
  companion,
  navigation,
  navigator,
  viewer,
  agents,
  communities,
  archive,
  read,
  focus,
  membership,
  seen,
  claimsMessageLinks,
  claimsThreadOpens,
}: {
  extensions?: ConversationExtensions | undefined;
  chatMenus?: Conversation["chatMenus"] | undefined;
  agents?: Agents | undefined;
  membership?: CommunityMembership | undefined;
  companion?: ReactNode;
  communities?: CommunityReader | undefined;
  scope: string;
  navigation?: PageNavigation | undefined;
  navigator: Navigation;
  viewer?: string | undefined;
  queries: RelaySession;
  cached: boolean;
  relay: RelayData;
  panels: Panels;
  archive?: ArchiveShortcut | undefined;
  read?: ReadShortcut | undefined;
  focus?: FocusPublisher | undefined;
  seen?: Seen | undefined;
  claimsMessageLinks?: (() => boolean) | undefined;
  claimsThreadOpens?: (() => boolean) | undefined;
}) {
  const messageDraft =
    navigation?.target.kind === "page"
      ? newMessage(navigation.target.route?.params)
      : undefined;
  const composingMessage = messageDraft !== undefined;
  const draftTarget = navigation?.target;
  const draft = useMemo(
    () =>
      draftTarget?.kind === "page"
        ? soloDraft(draftTarget.route?.params)
        : undefined,
    [draftTarget],
  );
  // The draft consumes its source on creation. Keep this visit's source while
  // membership and first-send work settles; a later visit reads storage anew.
  const linkedSource = useMemo(
    () =>
      !navigation?.signal.aborted && draft?.linked
        ? readLinkedChat(scope, linkedDraftKey(draft.linked))
        : undefined,
    [draft?.linked, scope, navigation?.signal],
  );
  const list = useChannelRoster(queries.channels);
  const initialList = useRef(list);
  useFirstChannel({ scope, cached, queries, list, membership });
  const preferences = useSidebarPreferences(queries.sidebarPreferences);
  useEffect(() => {
    // Initial channel discovery cancels in-flight reads as it settles access.
    // Start the optional catalog afterward so opening Messages cannot strand it.
    if (list.status === "ready") queries.channelKit.ensure();
  }, [queries, list.status]);
  const [joinNoticeHeight, setJoinNoticeHeight] = useState(0);
  const [contentReadyChannel, setContentReadyChannel] = useState<string>();
  const [composerFocus, setComposerFocus] = useState(0);
  // A request lapses at the next input, so a later composer mount cannot replay it.
  const pendingComposerFocus = usePendingRequest(composerFocus);
  const [trackSoloMove, soloMoveNotices] = useSoloMoveRecovery(queries);
  const historyContainer = useRef<HTMLElement>(null);
  // The channel whose lost membership took focus from the conversation.
  const focusAfterLoss = useRef<string>(undefined);
  const backTrigger = useRef<HTMLButtonElement>(null);
  // What last took focus in the conversation pane, until focus moves to
  // another element outside it.
  const paneFocus = useRef<Element>(undefined);
  // The channel the conversation showed at the last commit.
  const shownChannel = useRef<string>(undefined);
  // A visit applied by a header opening must not take that opening's focus.
  const [preservedVisit, setPreservedVisit] = useState<PageNavigation>();
  // A started join focuses the composer when membership makes it writable,
  // however that membership arrives. Opening another channel drops the intent.
  const [joiningChannel, setJoiningChannel] = useState<string>();
  const [membersChannel, setMembersChannel] = useState<string>();
  const membersTrigger = useRef<HTMLButtonElement>(null);
  const membersHeaderTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    void queries.emoji.ensure();
  }, [queries]);
  useEffect(() => {
    if (list.status === "ready") void queries.unread.ensure();
  }, [queries, list.status]);
  const available = useSyncExternalStore(
    panels.subscribe,
    panels.snapshot,
    panels.snapshot,
  );
  const [selected, setSelected] = useState<string | undefined>(() =>
    readView(scope, "selected-channel", undefined),
  );
  const handoff = useChannelNavigation();
  const clearPreparingDm = handoff?.clearPreparingDm;
  useEffect(() => {
    if (!composingMessage) clearPreparingDm?.();
    return () => clearPreparingDm?.();
  }, [composingMessage, clearPreparingDm]);
  const navigate = useCallback(
    (id: string) => {
      setSelected(id);
      writeView(scope, "selected-channel", id);
      if (navigator && viewer) {
        void navigator.open({
          version: 1,
          kind: "conversation",
          channelId: id,
          scope: {
            viewer,
            communityOrigin: scope.slice(0, -(viewer.length + 1)),
          },
        });
      }
    },
    [navigator, viewer, scope],
  );
  // A send or open that finishes behind the Settings modal must not navigate
  // away from Settings, which would discard its unsaved edits.
  const behindSettings = () =>
    navigator?.snapshot().entry.target.kind === "settings";
  // A Solo start that finishes behind Settings stays put; a fresh draft
  // replaces the submitted one so its prompt cannot be started again. The
  // replacement never claims focus for the visit's original request, which
  // would pull typing out of the modal into the hidden composer.
  const [retiredSoloDraft, setRetiredSoloDraft] = useState<{
    generation: number;
    signal: AbortSignal | undefined;
  }>({ generation: 0, signal: undefined });
  const select = useCallback(
    (id: string) => {
      navigate(id);
    },
    [navigate],
  );
  const threadTrigger = useRef<HTMLElement | null>(null);
  const [sent, setSent] = useState<{ channelId: string; id: string }>();
  const roster = useMemo(
    () =>
      list.channels.filter(
        (channel) =>
          // Wait for metadata so temporary rooms never flash as unnamed channels.
          !channel.huddle && !channel.metadataPending,
      ),
    [list.channels],
  );
  const { channels, joined, profiles } = useChannelLabels(
    roster,
    queries.profiles,
    queries.names,
  );
  const metadataPending = list.channels.some(
    (channel) => channel.metadataPending,
  );
  const conversationAddress =
    navigation?.target.kind === "conversation" ? navigation.target : undefined;
  const requestedChannel = conversationAddress?.channelId;
  const presentedAddress = useRef<ConversationTarget>(undefined);
  // The next visit to this conversation may bind after the previous request
  // is withdrawn. Keep its channel and sheets visible during that handoff.
  const pendingAddress = navigation ? undefined : navigator.snapshot();
  const previousAddress = presentedAddress.current;
  const retainedAddress =
    previousAddress &&
    pendingAddress &&
    !pendingAddress.ingress &&
    sameScope(pendingAddress.entry.target, previousAddress)
      ? previousAddress
      : undefined;
  const destinationChannel = requestedChannel ?? retainedAddress?.channelId;
  const [resolved, setResolved] = useState<{
    request: PageNavigation;
    available: boolean;
  }>();
  const joinedRequest = list.channels.some(
    (channel) => channel.id === requestedChannel,
  );
  useEffect(() => {
    // Let initial membership discovery settle before resolving an omitted target.
    // A premature exact lookup publishes a one-channel list and starts readers
    // that the completing full roster then invalidates.
    if (
      cached ||
      !requestedChannel ||
      !navigation ||
      joinedRequest ||
      list.status === "idle" ||
      list.status === "loading" ||
      !queries.channels.resolve
    )
      return;
    const controller = new AbortController();
    void queries.channels
      .resolve([requestedChannel], {
        signal: AbortSignal.any([controller.signal, navigation.signal]),
        priority: "foreground",
      })
      .then(() => {
        if (!controller.signal.aborted && !navigation.signal.aborted)
          setResolved({ request: navigation, available: true });
      })
      .catch(() => {
        if (!controller.signal.aborted && !navigation.signal.aborted) {
          setResolved({ request: navigation, available: false });
          navigation.complete({ status: "failed", reason: "unavailable" });
        }
      });
    return () => controller.abort();
  }, [
    cached,
    requestedChannel,
    navigation,
    joinedRequest,
    queries,
    list.status,
  ]);
  const resolvingMembership =
    !!requestedChannel &&
    !joinedRequest &&
    !!queries.channels.resolve &&
    resolved?.request !== navigation;
  // Thread navigation revalidates access, but should not tear down the
  // already-visible preview in this channel while that lookup is pending.
  // Navigation can also briefly omit its request during the route handoff.
  const visiblePreview = useRef<{
    channelId: string;
    queries: RelaySession;
  }>(undefined);
  // The last resolved channel, saved or computed; see `requestedDestination`.
  const chosen = useRef<string>(undefined);
  const visiblePreviewChannel =
    !cached && visiblePreview.current?.queries === queries
      ? visiblePreview.current.channelId
      : undefined;
  const previewAvailable =
    navigation && resolved?.request === navigation
      ? resolved.available
      : visiblePreviewChannel === destinationChannel;
  // Lifecycle completion must not reopen retained archived/hidden membership
  // through the mounted workspace's saved selection or first-channel fallback.
  const emptyDestination =
    !!draft ||
    (navigation?.target.kind === "page" &&
      navigation.target.route?.params === "empty");
  const requestedDestination = emptyDestination
    ? undefined
    : destinationChannel
      ? (channels.find((channel) => channel.id === destinationChannel) ??
        // The sidebar omits some joined channels that can still be opened.
        list.channels.find((channel) => channel.id === destinationChannel) ??
        (previewAvailable
          ? queries.channels.get?.(destinationChannel)
          : undefined))
      : ((!navigation && visiblePreviewChannel
          ? queries.channels.get?.(visiblePreviewChannel)
          : undefined) ??
        channels.find((channel) => channel.id === selected) ??
        // A computed choice stays put while its channel is listed, so a channel
        // flagged or added later never swaps the one being read.
        channels.find((channel) => channel.id === chosen.current) ??
        // A new member lands in the community's default channel when it has one.
        channels.find(
          (channel) => channel.autoJoin && channel.channelType !== "solo",
        ) ??
        channels.find((item) => item.channelType !== "solo"));
  // Exact links and saved selections must respect the same Huddle-only entry point.
  const resolving =
    resolvingMembership ||
    (list.status !== "error" && !!requestedDestination?.metadataPending);
  const current =
    requestedDestination?.huddle || requestedDestination?.metadataPending
      ? undefined
      : requestedDestination;
  useLayoutEffect(() => {
    // An open draft resolves nothing; keep the choice for when it closes.
    if (requestedDestination) chosen.current = requestedDestination.id;
    visiblePreview.current =
      current?.readOnly && !current.cached && !cached
        ? { channelId: current.id, queries }
        : undefined;
  });
  // How the open channel was last named while joined, so losing that
  // membership while it is open is explained. Only relay-confirmed membership
  // counts, not membership downloaded from disk, and only a complete, ready
  // roster is evidence of the loss. The viewer's own submitted Leave or Delete
  // explains itself: its loss can arrive before its navigation, or,
  // unconfirmed, after its failure, until the relay answers for the channel by
  // dropping it or by a complete roster read that still lists it (see
  // `ownLosses`). Until it ends, the snapshot stays: one that fails before
  // publishing lost nothing, so a removal during it is someone else's. A
  // confirmation still open has lost nothing either: a loss behind it, or
  // after Cancel, is someone else's.
  const lifecycleDialog = handoff?.lifecycleDialog;
  const recordedLoss =
    !!requestedChannel &&
    !!handoff?.ownLosses.some(
      ({ channelId }) => channelId === requestedChannel,
    );
  const ownLoss =
    recordedLoss ||
    (!!requestedChannel &&
      lifecycleDialog?.channel.id === requestedChannel &&
      !!lifecycleDialog.submitted &&
      (lifecycleDialog.action === "leave" ||
        lifecycleDialog.action === "delete"));
  // From the roster, not the sidebar: an archived or hidden channel opened
  // from Search is joined too.
  const joinedHere =
    ownLoss || cached
      ? undefined
      : list.channels.find(
          (channel) =>
            channel.id === requestedChannel &&
            !channel.cached &&
            !channel.huddle &&
            !channel.metadataPending &&
            channel.channelType !== "solo" &&
            channel.channelType !== "dm",
        );
  const [joinedVisit, setJoinedVisit] = useState<{
    queries: RelaySession;
    id: string;
    label: string;
    /** The access check's answer while joined: one that still stands after
     * the loss predates it. */
    access: typeof resolved;
    /** Its loss has been shown, so access checks of later visits to the same
     * channel (a thread, a message link) keep it rather than flicker. */
    shown?: true;
  }>();
  if (joinedHere) {
    const label = channelText(joinedHere);
    if (
      joinedVisit?.queries !== queries ||
      joinedVisit.id !== joinedHere.id ||
      joinedVisit.label !== label ||
      joinedVisit.access !== resolved ||
      joinedVisit.shown
    )
      setJoinedVisit({ queries, id: joinedHere.id, label, access: resolved });
  } else if (
    joinedVisit &&
    (recordedLoss ||
      joinedVisit.id !== requestedChannel ||
      joinedVisit.queries !== queries)
  )
    setJoinedVisit(undefined);
  const removed =
    joinedVisit &&
    !ownLoss &&
    joinedVisit.id === requestedChannel &&
    joinedVisit.queries === queries &&
    !joinedRequest &&
    (!resolving || joinedVisit.shown) &&
    list.status === "ready" &&
    list.coverage !== "partial"
      ? joinedVisit
      : undefined;
  if (removed && !removed.shown) setJoinedVisit({ ...removed, shown: true });
  // Sidebar routing can update the same mounted page. Keep its saved default
  // aligned with the resolved conversation, not only page-local clicks.
  useEffect(() => {
    if (navigation?.target.kind !== "conversation" || !current) return;
    setSelected(current.id);
    writeView(scope, "selected-channel", current.id);
  }, [navigation?.target, current, scope]);
  useEffect(() => {
    if (!joiningChannel || !current) return;
    if (current.id !== joiningChannel) setJoiningChannel(undefined);
    else if (!current.readOnly || current.viewerRole === "guest") {
      setJoiningChannel(undefined);
      if (current.viewerRole === "guest")
        historyContainer.current?.focus({ preventScroll: true });
      else setComposerFocus((value) => value + 1);
    }
  }, [joiningChannel, current]);
  const CurrentChannelIcon = channelIcon(current);
  useEffect(() => {
    if (navigation?.signal.aborted) return;
    if (composingMessage || draft) {
      navigation?.complete({ status: "opened" });
      return;
    }
    if (
      !cached &&
      !resolving &&
      !current &&
      ((requestedChannel && list.status === "ready") ||
        (list.status === "error" &&
          // ensureList retries on mount, possibly after asynchronous cache restore.
          // Do not settle a new navigation using the previous attempt's error.
          list !== initialList.current &&
          metadataPending &&
          !emptyDestination))
    )
      navigation?.complete({ status: "failed", reason: "unavailable" });
    if (
      !requestedChannel &&
      !current &&
      list.status === "ready" &&
      (!metadataPending || emptyDestination)
    )
      navigation?.complete({ status: "opened" });
    if (!requestedChannel && current && navigation && viewer) {
      // Resolve the saved default within this attempt, keeping its caller and deadline.
      navigation.resolve({
        version: 1,
        kind: "conversation",
        channelId: current.id,
        scope: {
          viewer,
          communityOrigin: scope.slice(0, -(viewer.length + 1)),
        },
      });
    }
  }, [
    cached,
    composingMessage,
    metadataPending,
    emptyDestination,
    draft,
    requestedChannel,
    resolving,
    current,
    list,
    navigation,
    viewer,
    scope,
  ]);
  const requestedMessage =
    navigation?.target.kind === "conversation"
      ? navigation.target.messageId
      : undefined;
  const requestedThread =
    navigation?.target.kind === "conversation"
      ? navigation.target.threadRootId
      : undefined;
  // The inline thread an opening draws over the conversation.
  const requestedInline =
    navigation?.target.kind === "conversation"
      ? navigation.target.inline
      : undefined;
  // The bound request arrives after the composer's first render.
  const openingFocus = navigation?.focus ?? navigator?.snapshot().attempt.focus;
  // A thread's channel link names its root alone: the message is shown in
  // the channel's timeline with its thread closed, whatever replies it has.
  const requestedInChannel =
    navigation?.target.kind === "conversation" &&
    navigation.target.context === "channel" &&
    !requestedThread
      ? requestedMessage
      : undefined;
  const membersRequested =
    navigation?.target.kind === "conversation" &&
    navigation.target.panel === "members";
  const membersOpen =
    (navigator ? membersRequested : membersChannel === current?.id) &&
    !!current &&
    current.channelType !== "solo";
  useLayoutEffect(() => {
    // Solo chats have no Members surface. Canonicalize an old/handwritten route
    // before a child reader can complete it, retaining its exact message address.
    if (
      !cached &&
      current &&
      !current.cached &&
      current.channelType === "solo" &&
      navigation?.target.kind === "conversation" &&
      navigation.target.panel === "members" &&
      !navigation.signal.aborted
    ) {
      const { panel: _panel, ...target } = navigation.target;
      navigation.resolve(target);
    }
  }, [cached, current, navigation]);
  const currentId = current?.id;
  const addressed =
    conversationAddress ??
    (retainedAddress?.channelId === currentId ? retainedAddress : undefined);
  useLayoutEffect(() => {
    presentedAddress.current = addressed;
  }, [addressed]);
  // Inline threads draw over the composer, which these conversations lack,
  // as does a connection that can only read: its composer has no box.
  const { readingOnly } = useComposerWrites(
    queries,
    currentId,
    current?.channelType === "solo",
  );
  const composes = composesIn(current, readingOnly);
  const inlineRoot =
    addressed?.inline &&
    addressed.channelId === currentId &&
    composes &&
    current?.channelType !== "solo"
      ? addressed.inline
      : undefined;
  // The conversation that thread belongs to: this one, unless a link to
  // another's thread opened it here.
  const inlineChannelId = addressed?.inlineChannel ?? currentId;
  useEffect(() => {
    setMembersChannel((id) => (id === currentId ? id : undefined));
  }, [currentId]);
  const setMembersOpen = (open: boolean) => {
    if (!navigator) {
      setMembersChannel(open ? currentId : undefined);
      return;
    }
    if (
      !navigation ||
      navigation.signal.aborted ||
      navigation.target.kind !== "conversation" ||
      navigation.target.channelId !== currentId ||
      navigator.snapshot().entry.id !== navigation.entryId
    )
      return;
    // Passive history retains Members; explicit dismissal retires its visit.
    // The guard above keeps cleanup from overwriting a routed handoff.
    const { panel: _panel, ...target } = navigation.target;
    if (open) void navigator.open({ ...target, panel: "members" });
    else navigator.dismiss([navigation.entryId], target);
  };
  const openMembers = (trigger: HTMLButtonElement) => {
    membersTrigger.current = trigger;
    setMembersOpen(true);
  };
  const committedVisit = useRef<{
    currentId: string | undefined;
    queries: RelaySession;
    channelType: string | undefined;
    archived: boolean;
  }>(undefined);
  const continuingVisit =
    committedVisit.current?.currentId === currentId &&
    committedVisit.current?.queries === queries;
  useLayoutEffect(() => {
    committedVisit.current = {
      currentId,
      queries,
      channelType: current?.channelType,
      archived: !!current?.archived,
    };
  }, [currentId, queries, current?.channelType, current?.archived]);
  const tabState = useChannelTabState(
    queries,
    currentId,
    "messages",
    navigator,
  );
  useConversationFocus(
    focus,
    navigation,
    navigator,
    viewer && scope.endsWith(`:${viewer}`)
      ? { viewer, communityOrigin: scope.slice(0, -(viewer.length + 1)) }
      : undefined,
    composingMessage ? undefined : currentId,
    tabState,
  );
  const { settings, setSettings } = tabState;
  useEffect(() => {
    if (!currentId || composingMessage || draft) return;
    // Retire this visit's reveal intent without discarding a new-DM handoff.
    return () => {
      setSent((previous) =>
        previous?.channelId === currentId ? undefined : previous,
      );
    };
  }, [currentId, composingMessage, draft]);

  const conversions = useChatConversions(queries);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const [conversion, setConversion] = useState<{
    channelId: string;
    navigation: PageNavigation | undefined;
    trigger: HTMLElement | null;
  }>();
  // Type changes are the result, not a new visit. Actual navigation retires the form.
  useEffect(() => {
    setConversion((previous) =>
      previous &&
      (previous.channelId !== currentId || previous.navigation !== navigation)
        ? undefined
        : previous,
    );
  }, [currentId, navigation]);
  const [settingsFocus, requestSettingsFocus] = useState(0);
  const showingSettings =
    tabState.paneOpen &&
    !!settings &&
    settings.channelId === currentId &&
    tabState.selected === "settings";
  const closeSettings = () => {
    setSettings(undefined);
    afterClose("settings");
  };
  // The Solo treatment: an agent conversation. In the owner's own chat it
  // also files into a project; the conversation scope owns composer policy.
  const solo = current?.channelType === "solo";
  // Until a region's chat has a message, `#` can also file it, as its
  // workspace control does.
  const filed = useRegionWorkspace(queries, solo ? currentId : undefined);
  const watched = filed ? currentId : undefined;
  const fresh = useSyncExternalStore(
    useCallback(
      (listener: () => void) =>
        watched
          ? queries.channels.subscribeWindow(watched, listener)
          : () => {},
      [queries, watched],
    ),
    () => !!watched && newChat(queries.channels.window(watched)),
  );
  // Solo has no main tab workspace; its threads open beside the chat.
  const threadPane = solo ? ("side" as const) : undefined;
  // Confirmations belong to this visit; a Solo conversation that leaves the
  // owner's view opens its nearest sidebar neighbor, or else a new draft,
  // rather than an empty page.
  const chooseLifecycle = (
    channel: ChannelSummary,
    action: ChannelLifecycleAction,
    trigger?: HTMLElement,
  ) => {
    const origin = navigation?.signal;
    const neighbors = handoff?.soloNeighbors.current?.(channel.id) ?? [];
    handoff?.openLifecycle(channel, action, trigger, origin, {
      close() {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      },
      depart(visit) {
        const shown = new Set(handoff?.soloNeighbors.current?.(channel.id));
        const active =
          visit === "current"
            ? matchesConversation(
                navigator?.snapshot().entry.target,
                scope,
                channel.id,
              )
            : !origin?.aborted;
        // Unarchive restores the open chat; every other action leaves it.
        if (action !== "unarchive" && active && navigator)
          void navigator.open(
            soloSuccessor(
              scope,
              queries.channels.list().channels,
              neighbors.filter((id) => shown.has(id)),
              channel.id,
            ),
          );
      },
    });
  };
  const mute = handoff?.session === queries ? handoff.mute : undefined;
  // `/mute` toggles the same optimistic sidebar mute as the row menu, which
  // owns failure recovery.
  const toggleMute = (channel: ChannelSummary) => {
    if (!mute || !queries.sidebarPreferences.muteWritable || channel.cached)
      throw new Error("You can’t mute this conversation here.");
    if (!preferences.data)
      throw new Error("Mute settings aren’t loaded yet. Try /mute again.");
    const intent = mute.intents.get(channel.id);
    const muted = intent?.pending
      ? intent.muted
      : preferences.data.muted.includes(channel.id);
    // Confirmed only once saved; a failed save shows the failure notice alone.
    mute.change(channel.id, channel.name, !muted, () =>
      notify(`${muted ? "Unmuted" : "Muted"} ${channel.name}`, "success"),
    );
    return true;
  };
  const handleCommand = (command: string, signal: AbortSignal) => {
    if (!current || solo) return false;
    const name = command.toLowerCase();
    if (name === "/mute") return toggleMute(current);
    if (name !== "/leave") return false;
    return (async () => {
      const permissions = await queries.channelLifecycle.load(
        current.id,
        signal,
      );
      signal.throwIfAborted();
      if (!permissions.canLeave)
        throw new Error(
          permissions.leaveReason ??
            "You can’t leave this channel with your current permissions.",
        );
      const trigger =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : undefined;
      chooseLifecycle(current, "leave", trigger);
      return true;
    })();
  };
  // A Solo start that fails leaves its chat for New chat only while this
  // workspace still shows that chat.
  const showing = useRef(requestedChannel);
  const notify = useToastNotification();
  useLayoutEffect(() => {
    showing.current = requestedChannel;
  });
  useLayoutEffect(
    () => () => {
      showing.current = undefined;
    },
    [],
  );
  const chooseLatest = useRef(chooseLifecycle);
  useLayoutEffect(() => {
    chooseLatest.current = chooseLifecycle;
  });
  // Mail's Archive chord opens the same confirmation as the chat actions menu.
  const archivable =
    solo && !current?.readOnly && !current?.cached
      ? current?.archived
        ? undefined
        : current
      : undefined;
  const archivableLatest = useRef(archivable);
  useLayoutEffect(() => {
    archivableLatest.current = archivable;
  });
  const archivableId = archivable?.id;
  const lifecycle = queries.channelLifecycle;
  useLayoutEffect(() => {
    if (!archive || !archivableId || !lifecycle.available) return;
    const signal = navigation?.signal;
    const shortcut = {
      available: () => !signal?.aborted,
      // A fresh permission read: no Archive where current relay state has none.
      run: async () => {
        const trigger =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : undefined;
        const settings = await lifecycle
          .load(archivableId, signal)
          .catch(() => undefined);
        const channel = archivableLatest.current;
        if (
          settings?.canArchive &&
          archive.current === shortcut &&
          channel?.id === archivableId
        )
          chooseLatest.current(channel, "archive", trigger);
      },
    };
    archive.current = shortcut;
    return () => {
      if (archive.current === shortcut) archive.current = undefined;
    };
  }, [archive, archivableId, lifecycle, navigation]);
  // Escape marks the open conversation read, as its menu's Mark as read does:
  // the same read-sync gate and call, and a toast only for a failure.
  const notifyLatest = useRef(notify);
  useLayoutEffect(() => {
    notifyLatest.current = notify;
  });
  const readableId =
    !composingMessage && current && !current.readOnly && !current.cached
      ? current.id
      : undefined;
  useLayoutEffect(() => {
    if (!read || !readableId) return;
    const signal = navigation?.signal;
    const shortcut = {
      available: () =>
        !signal?.aborted &&
        queries.unread.sync().capability === "frontier-sync" &&
        channelHasUnread(queries.unread, readableId) &&
        !inFieldOutsideComposer(),
      run: async () => {
        try {
          await queries.unread.markChannelRead(readableId);
        } catch {
          notifyLatest.current("Couldn’t mark as read.", "error");
        }
      },
    };
    read.current = shortcut;
    return () => {
      if (read.current === shortcut) read.current = undefined;
    };
  }, [read, readableId, queries, navigation]);
  const onComposerSend = useComposerSent(currentId, setSent);
  const [exactOpening, setExactOpening] = useState<{
    request: PageNavigation;
    inTimeline: boolean;
    rootId?: string;
  }>();
  useEffect(() => {
    if (
      cached ||
      current?.cached ||
      !navigation ||
      !requestedMessage ||
      requestedThread === requestedMessage ||
      requestedInChannel ||
      !currentId ||
      navigation.signal.aborted
    )
      return;
    let selected = false;
    const choose = () => {
      if (selected || navigation.signal.aborted) return;
      const window = queries.channels.window(currentId);
      // A reply that names its root opens its thread at once rather than wait
      // for the channel head; the thread reads its own root and reports the
      // real one. A loaded head still places a top-level message in the
      // timeline.
      if (
        (window.status === "idle" || window.status === "loading") &&
        !requestedThread
      )
        return;
      selected = true;
      // Freeze the presentation for this attempt. An isolated lookup or later
      // live event must not move an already-opened thread into the timeline.
      setExactOpening({
        request: navigation,
        ...placeExactOpening(window, requestedMessage),
      });
    };
    const stop = queries.channels.subscribeWindow(currentId, choose);
    choose();
    return stop;
  }, [
    cached,
    current?.cached,
    navigation,
    requestedMessage,
    requestedThread,
    requestedInChannel,
    currentId,
    queries,
  ]);
  // A live connection can still be confirming its restored membership. Keep
  // the pending intent; an exact reader cannot use display-only authority.
  const exact = useMemo(
    () =>
      cached || current?.cached
        ? undefined
        : navigation && requestedInChannel
          ? { request: navigation, inTimeline: true }
          : navigation &&
              requestedMessage &&
              requestedThread === requestedMessage
            ? { request: navigation, inTimeline: false }
            : exactOpening?.request === navigation
              ? exactOpening
              : undefined,
    [
      cached,
      current?.cached,
      navigation,
      requestedMessage,
      requestedThread,
      requestedInChannel,
      exactOpening,
    ],
  );
  // The route addresses a thread; its tab owns presentation, the route only
  // selects it and supplies the reveal request.
  const detailSource =
    !solo &&
    navigation?.target.kind === "conversation" &&
    !!navigation.target.detail &&
    navigation.target.context === "channel";
  const detailReply = detailSource && requestedMessage !== requestedThread;
  // A held visit the person chose something else over; its tab opens behind.
  const supersededThread = useRef<PageNavigation>(undefined);
  // Its reader still reveals the visit's message, but leaves focus where the
  // person put it. Kept per visit, so the reader sees one request.
  const behindThread = useRef<{ from: PageNavigation; to: PageNavigation }>(
    undefined,
  );
  const preservingFocus = (from: PageNavigation) => {
    if (behindThread.current?.from !== from)
      behindThread.current = {
        from,
        to: Object.freeze(
          Object.create(from, {
            focus: { value: "preserve", enumerable: true },
          }) as PageNavigation,
        ),
      };
    return behindThread.current.to;
  };
  const routedThread = useMemo(
    () =>
      !cached &&
      current &&
      navigation &&
      requestedMessage &&
      exact &&
      !exact.inTimeline
        ? {
            channelId: current.id,
            messageId: requestedMessage,
            rootId: exact.rootId ?? requestedThread ?? requestedMessage,
            pane: detailReply ? ("main" as const) : threadPane,
            navigation,
          }
        : undefined,
    [
      cached,
      current,
      navigation,
      requestedMessage,
      requestedThread,
      exact,
      threadPane,
      detailReply,
    ],
  );
  // A visit in the channel's context shows its root in the timeline, reading
  // older pages to find it: the root alone, which the timeline reveals as any
  // exact message, or beside its thread, which keeps focus. Members covers
  // both. The target alone decides, so the list is held from the visit's
  // start. Like exact opening, it waits for a live session: cached rows decide
  // nothing, so they stay shown, and the seek runs beside them on connecting.
  const contextRoot =
    !cached &&
    current &&
    !current.cached &&
    !membersRequested &&
    navigation?.target.kind === "conversation" &&
    navigation.target.context === "channel"
      ? (requestedInChannel ??
        (exact?.inTimeline ? undefined : requestedThread))
      : undefined;
  // Each visit seeks again, Back and Forward included: the channel may have
  // dropped the older pages an earlier visit read.
  const contextVisit = useRef({ navigation, request: 0 });
  if (contextVisit.current.navigation !== navigation)
    contextVisit.current = {
      navigation,
      request: contextVisit.current.request + 1,
    };
  const contextInTimeline = useMessageOpening(
    queries.channels,
    currentId ?? "",
    contextRoot,
    contextVisit.current.request,
  );
  // A composer-focused opening focuses the conversation composer unless its
  // message opens in a thread, inline or not, which then owns focus, or the connection can
  // only read, leaving no box to focus. A live reader waits for the exact
  // placement, or for a message in the channel's context until its seek
  // decides; a cached one uses what it has.
  const composerOwnsOpening =
    !requestedThread &&
    !requestedInline &&
    !routedThread &&
    !readingOnly &&
    (!requestedMessage ||
      cached ||
      !!current?.cached ||
      (contextRoot ? contextInTimeline !== undefined : !!exact));
  // The conversation already shown keeps its composer mounted, so autofocus
  // cannot take it; request it once per opening.
  useOpeningFocus(
    navigation,
    !!currentId && currentId === requestedChannel && composerOwnsOpening,
    () => setComposerFocus((value) => value + 1),
  );
  // A root its channel's history no longer holds has no place to show: the
  // visit becomes the channel alone, which opens where the reader left it.
  useLayoutEffect(() => {
    if (
      requestedInChannel &&
      contextRoot === requestedInChannel &&
      contextInTimeline === false &&
      navigation?.target.kind === "conversation" &&
      !navigation.signal.aborted
    ) {
      const {
        messageId: _message,
        context: _context,
        ...target
      } = navigation.target;
      navigation.resolve(target);
    }
  }, [requestedInChannel, contextRoot, contextInTimeline, navigation]);
  const contextRouted = !!routedThread;
  const contextSignal = navigation?.signal;
  const contextTarget = useMemo(
    () =>
      contextRouted && contextRoot && contextInTimeline && contextSignal
        ? {
            messageId: contextRoot,
            signal: contextSignal,
            focus: false as const,
          }
        : undefined,
    [contextRouted, contextRoot, contextInTimeline, contextSignal],
  );
  // The channel whose list has shown since it opened. Hold only until then,
  // so the list mounts once, at the root; a later attempt, as when Members
  // closes, seeks with the list in place and reveals the root there.
  const [listed, setListed] = useState<string>();
  const contextHolding =
    !!contextRoot && contextInTimeline === undefined && listed !== current?.id;
  const listing =
    listed === current?.id ||
    (!contextHolding && contentReadyChannel === current?.id)
      ? current?.id
      : undefined;
  if (listing !== listed) setListed(listing);
  const conversationIcon = (item: (typeof channels)[number]) => {
    const person = item.participants?.[0];
    return (
      <ConversationIcon
        item={item}
        picture={person ? profiles.get(person)?.picture : undefined}
        media={queries.media}
      />
    );
  };
  const channelConversation = useRef<HTMLDivElement>(null);
  const highlightReturn = useReturnHighlight(channelConversation, currentId);
  const returnFocus = useRef<
    { trigger: HTMLElement; channelId: string | undefined } | undefined
  >(undefined);
  // A close's native return lands a task or more after its dismissal. Until
  // then the navigator still shows the retiring visit.
  const pendingReturn = useRef<{
    from: string;
    target: string;
    reopen?: PanelOpening;
  }>(undefined);
  const visitPanel = useCallback(
    (entry: PanelOpening) => {
      const { id, target } = navigator?.snapshot().entry ?? {};
      if (!navigator || target?.kind !== "conversation") return;
      // Opening now would revisit or stack on the retiring visit. The panel
      // takes its own visit once the return lands.
      if (pendingReturn.current?.from === id) {
        pendingReturn.current.reopen = entry;
        return;
      }
      const visit = panelVisit(target, entry);
      if (
        target.channelId === visit.channelId &&
        target.detail?.target === entry.target &&
        target.detail.rootId === entry.rootId &&
        target.detail.channelId === visit.detail.channelId
      )
        return;
      const from = navigator.snapshot().entry.id;
      tabState.leaveVisit();
      void navigator.open(visit);
      // A Solo opener's record adopts any visit pushed from one of its visits
      // in the same chat, such as an agent's owner opened from its profile.
      const opener = soloOpener.current;
      if (target.channelId === visit.channelId && opener?.visits.includes(from))
        opener.visits.push(navigator.snapshot().entry.id);
    },
    [navigator, tabState.leaveVisit],
  );
  // Closing selects locally first. Retire the closed content while preserving
  // its surviving neighbour, including a panel beside a main-pane thread.
  const closeTarget = (
    pane: "main" | "side",
    entries = tabState.entries,
    closing: readonly ConversationTab[] = [],
  ): OpenTarget | undefined => {
    const target = navigator?.snapshot().entry.target;
    if (target?.kind !== "conversation") return;
    // A tab's visit can hold the thread read inline over the conversation.
    // Closing the tab leaves that thread open, unless it is the one closing.
    const inline =
      target.channelId === currentId &&
      target.inline &&
      !closing.some(
        (tab) =>
          tab.kind === "thread" &&
          tab.channelId === (target.inlineChannel ?? currentId) &&
          rootOfTab(tab) === target.inline,
      )
        ? target.inline
        : undefined;
    const selected =
      pane === "main" ? tabState.getMainSelected() : tabState.getSelected();
    const panel = entries.find(
      (entry) => panelTabId(entry) === selected && historyPanel(entry),
    );
    const detail = panel && panelVisit(target, panel);
    const shown =
      tabState.tabs.find((tab) => tab.id === selected) ??
      (pane === "side"
        ? tabState.tabs.find((tab) => tab.id === tabState.getMainSelected())
        : undefined);
    // A side tab of another channel's thread is beside this conversation,
    // not its address: the conversation and its sheet stay, and the tab is
    // reselected locally (dismissContent).
    const thread =
      pane === "side" &&
      shown?.kind === "thread" &&
      currentId &&
      shown.channelId !== currentId
        ? undefined
        : shown;
    return {
      version: 1,
      kind: "conversation",
      scope: target.scope,
      channelId:
        detail?.channelId ??
        (thread?.kind === "thread" ? thread.channelId : undefined) ??
        currentId ??
        target.channelId,
      ...(detail
        ? {
            detail: detail.detail,
          }
        : thread?.kind === "thread"
          ? {
              messageId: thread.messageId,
              threadRootId: rootOfTab(thread),
            }
          : {}),
      ...(inline &&
      !detail &&
      (thread?.kind !== "thread" ||
        (thread.channelId === currentId && rootOfTab(thread) !== inline))
        ? {
            inline,
            ...(target.inlineMessage
              ? { inlineMessage: target.inlineMessage }
              : {}),
            ...(target.inlineChannel
              ? { inlineChannel: target.inlineChannel }
              : {}),
          }
        : {}),
    };
  };
  const dismissalReturn = useRef<{
    from: string;
    target: string;
    kept:
      | {
          id: string;
          pane: "main" | "side";
          /** The side pane's visibility to restore: a kept tab shows, and a
           * launcher's side panel keeps the visibility it had before the
           * close. */
          paneOpen: boolean;
        }
      | undefined;
    opener: SoloOpenerControl | undefined;
  }>(undefined);
  /** A local tab has no routed address, so the return of the dismissal made
   * from visit `from` would restore the selection `fallback` had over it.
   * Keep it for that matching return only, never for later navigation. */
  const keepTabForReturn = (
    from: string,
    fallback: OpenTarget,
    id: string,
    pane: "main" | "side",
    paneOpen: boolean,
  ) => {
    dismissalReturn.current = {
      from,
      target: targetKey(fallback),
      kept: { id, pane, paneOpen },
      opener: undefined,
    };
  };
  // A thread's visits are the ones whose address selected it: those this page
  // entered, by ID, and those restored after a reload, which it never
  // entered, by address. `also` names more visits to retire with them.
  const threadDismissal = (
    tabs: readonly ConversationTab[],
    also: readonly string[] = [],
  ): DismissedVisits => {
    const threads = tabs.filter(
      (tab): tab is Extract<ConversationTab, { kind: "thread" }> =>
        tab.kind === "thread",
    );
    const ids = [
      ...threads.flatMap((tab) =>
        tabState.threadVisits(tab.channelId, rootOfTab(tab)),
      ),
      ...also,
    ];
    const target = navigator?.snapshot().entry.target;
    if (!threads.length || target?.kind !== "conversation") return ids;
    return (visit, id) =>
      ids.includes(id) ||
      threads.some((tab) =>
        threadTabVisit(visit, target, tab.channelId, rootOfTab(tab)),
      );
  };
  const dismissContent = (
    visits: DismissedVisits,
    fallback: OpenTarget,
    pane: "main" | "side",
    entries = tabState.entries,
    opener?: SoloOpenerControl,
  ) => {
    dismissalReturn.current = undefined;
    if (!navigator) return;
    const keep =
      pane === "main" ? tabState.getMainSelected() : tabState.getSelected();
    const keptTab = tabState.tabs.find((tab) => tab.id === keep);
    const keptEntry = entries.find((entry) => panelTabId(entry) === keep);
    const current = navigator.snapshot().entry;
    const closesCurrent = dismissalOf([current], visits)(current);
    // A later close can retire more visits before the return lands, moving
    // where it lands. It takes that return even when it retires no visit of
    // its own, as for a profile queued behind it.
    const pending =
      pendingReturn.current?.from === current.id
        ? pendingReturn.current
        : undefined;
    const returns = !!pending || closesCurrent;
    const kept =
      keep !== undefined &&
      (keptTab ||
        keptEntry ||
        keep === "settings" ||
        (pane === "side" && tabState.sidePanel)) &&
      (keptTab?.kind !== "thread" ||
        (pane === "side" && keptTab.channelId !== currentId)) &&
      !(keptEntry && historyPanel(keptEntry))
        ? {
            id: keep,
            pane,
            paneOpen:
              !!(keptTab || keptEntry || keep === "settings") ||
              tabState.paneOpen,
          }
        : undefined;
    // A local survivor has no routed address, and a Solo opener's header
    // remounts. Restore them only on this dismissal's matching return, never
    // for unrelated later navigation.
    if ((kept || opener) && returns)
      dismissalReturn.current = {
        from: current.id,
        target: targetKey(fallback),
        kept,
        opener,
      };
    navigator.dismiss(visits, fallback);
    if (returns && navigator.snapshot().entry.id === current.id)
      pendingReturn.current = {
        ...pending,
        from: current.id,
        target: targetKey(fallback),
      };
  };
  const [mediaReview, setMediaReview] = useState<{
    channelId: string;
    channelName: string;
    messageId: string;
    attachment: Attachment;
    initialAttachments?: readonly Attachment[] | undefined;
    initialTime: number;
    hasComments: boolean;
    entryId?: string | undefined;
  }>();
  // The current destination may be an authorized public preview, which is
  // intentionally absent from the joined-channel list.
  const showingMediaReview = current?.archived
    ? undefined
    : mediaReviewForDestination(mediaReview, current?.id, navigation?.entryId);
  useEffect(() => {
    if (mediaReview && !showingMediaReview) setMediaReview(undefined);
  }, [mediaReview, showingMediaReview]);
  // The fullscreen media viewer takes over the page.
  const fullscreenMedia = showingMediaReview;
  // What this page can hold inline, the one input to every opening's
  // placement. Read when something opens, so it never re-renders rows.
  const inlineHost = useRef<InlineHost>({
    addressed: false,
    channelId: undefined,
    composes: false,
    threadsInPane: false,
  });
  inlineHost.current = {
    addressed:
      !!conversationAddress && conversationAddress.channelId === currentId,
    channelId: currentId,
    composes: !!composes && current?.channelType !== "solo",
    threadsInPane: !!threadPane,
  };
  // Panels a thread tab's links open can become dialogs on that tab's view;
  // `openInView`, below, decides.
  const inView =
    useRef<
      (
        opening: PanelOpening,
        view: Readonly<{ channelId: string; rootId?: string | undefined }>,
      ) => boolean
    >(undefined);
  // The main Solo header remounts for each visit, ending that visit's dialogs
  // and menus, and a side tab's toolbar unmounts while a panel covers its
  // chat. Either way the opener is gone by the dismissal's return, so the same
  // control in that chat's header takes focus back then. Only the record's
  // visits do: Back can restore the same panel from another opener.
  const soloOpener = useRef<
    SoloOpenerControl & { trigger: HTMLElement; visits: string[] }
  >(undefined);
  // Solo headers register their openers by pane. The dock shows only its
  // selected tab's toolbar.
  const soloHeaders = useRef<SoloHeaders>({});
  const registerSoloOpeners = useMemo(() => {
    const register = (pane: "main" | "side") => (openers: SoloOpeners) => {
      soloHeaders.current[pane] = openers;
      return () => {
        if (soloHeaders.current[pane] === openers)
          soloHeaders.current[pane] = undefined;
      };
    };
    return { main: register("main"), side: register("side") };
  }, []);
  // Member lists open profiles and DMs through this page. Side-tab Solo
  // toolbars render inside useConversationTabs, before canOpenLink and
  // openLink are declared, so these read them only when called.
  const memberLinks = {
    canOpenLink: (target: string) => canOpenLink(target),
    onOpenLink: (url: string, returnFocus?: HTMLElement) =>
      openLink(url, { returnFocus }),
    onOpenMessage:
      navigator && viewer ? (url: string) => openLink(url) : undefined,
  };
  const secondary = useConversationTabs({
    openInView: (opening, view) => inView.current?.(opening, view) ?? false,
    closeInlinePanel: () => dismissLayer(),
    inlinePanelKey:
      (addressed?.layer?.channelId ?? addressed?.channelId) === currentId &&
      addressed?.layer?.target?.startsWith("channel-panel:")
        ? addressed.layer.target.slice("channel-panel:".length)
        : undefined,
    state: tabState,
    relay,
    session: queries,
    panels,
    current,
    scope,
    // Sidebar visibility is not access: a tab shows an archived or hidden
    // channel the viewer has joined.
    channels: joined,
    profiles,
    conversationIcon,
    // A Solo chat beside another conversation keeps its own header actions.
    conversationToolbar: (channel, open) =>
      channel.channelType === "solo" && (
        <SoloToolbar
          chatMenus={chatMenus}
          key={channel.id}
          session={queries}
          scope={scope}
          channel={channel}
          navigator={navigator}
          signal={navigation?.signal}
          {...memberLinks}
          registerOpeners={registerSoloOpeners.side}
          onOpen={open}
          onLifecycle={(action, trigger) =>
            handoff?.openLifecycle(channel, action, trigger, navigation?.signal)
          }
          onMove={(move) => trackSoloMove(channel.id, move)}
        />
      ),
    extensions,
    leadingIds: settings ? ["settings"] : [],
    threadId: routedThread?.messageId,
    mainPane: !solo,
    // Side thread tabs leave during an image or video review; this is what
    // hands the thread draft back from the viewer. The viewer's comment
    // composer reads the thread's saved draft when it mounts, and a thread
    // composer reads a draft only when it mounts, so a side thread kept
    // mounted under the hidden dock would still show the text the viewer
    // replaced. Main-pane threads keep their place and state, as before.
    hostPanes: fullscreenMedia ? ["main"] : undefined,
    navigation: navigator,
    routed:
      routedThread && supersededThread.current === routedThread.navigation
        ? {
            ...routedThread,
            navigation: preservingFocus(routedThread.navigation),
          }
        : routedThread,
    onVisitPanel: visitPanel,
    onCloseTabs: (tabs, entries, keep) => {
      const remaining = tabState.entries.filter(
        (entry) => panelTabId(entry) === keep,
      );
      const keptTab = tabState.tabs.find((tab) => tab.id === keep);
      const keptEntry = remaining[0];
      // A launcher's side panel outlives the tabs, as when its last tab
      // closes. The return keeps the pane as it was, shown or hidden, even
      // when the channel visit it lands on had saved an open pane.
      const pane = keptTab
        ? tabPane(keptTab)
        : keptEntry
          ? entryPane(tabState.mainEntries, keptEntry)
          : tabState.sidePanel
            ? "side"
            : "main";
      const fallback = closeTarget(pane, remaining, tabs);
      if (!navigator || !fallback) return;
      const visits = threadDismissal(
        tabs,
        entries.flatMap((entry) =>
          historyPanel(entry)
            ? tabState.detailVisits(panelSide(entry), entry.target)
            : [],
        ),
      );
      dismissContent(
        visits,
        fallback,
        keep === "settings" ? "side" : pane,
        remaining,
      );
    },
    onClosePanel: (entry, remaining) => {
      if (!historyPanel(entry)) return;
      const pane = entryPane(tabState.mainEntries, entry);
      const fallback = closeTarget(pane, remaining);
      if (!fallback || !navigator) return;
      const visits = tabState.detailVisits(panelSide(entry), entry.target);
      // The recorded opener takes focus back only from one of its visits, and
      // only while it is still that panel's trigger. A main header opener
      // that reopened the panel already showing is still mounted, but the
      // return remounts its header. The dismissal retires this panel's
      // visits; once none of its own remain, it is forgotten.
      const opener = soloOpener.current;
      const returning =
        opener?.visits.includes(navigator.snapshot().entry.id) &&
        opener.trigger === panelTrigger.current &&
        (opener.tab === undefined || !opener.trigger.isConnected)
          ? { control: opener.control, tab: opener.tab }
          : undefined;
      if (opener) {
        opener.visits = opener.visits.filter((id) => !visits.includes(id));
        if (!opener.visits.length) soloOpener.current = undefined;
      }
      dismissContent(visits, fallback, pane, remaining, returning);
    },
    onCloseThread: (tab, active, last) => {
      // X is explicit dismissal; Back/Forward never comes through this path.
      // Retire this tab's addressed visits, including ones behind the cursor.
      const fallback = closeTarget(tabPane(tab), undefined, [tab]);
      if (navigator && fallback) {
        dismissContent(threadDismissal([tab]), fallback, tabPane(tab));
      }
      const trigger = threadTrigger.current;
      // While tabs remain, the opener takes focus only from within their pane.
      if (
        trigger &&
        (last ||
          trigger
            .closest("[data-panel-workspace], [data-main-workspace]")
            ?.hasAttribute(
              tabPane(tab) === "main"
                ? "data-main-workspace"
                : "data-panel-workspace",
            ))
      )
        returnFocus.current = { trigger, channelId: currentId };
      if (active && tab.channelId === currentId) highlightReturn(tab.rootId);
    },
    // The way back from Move to side panel: the tab's visits retire and the
    // conversation's, with the thread inline, takes their place. The draft is
    // keyed by thread, so it follows, with the reply it is aimed at.
    moveThreadInline: {
      can: (tab) =>
        tab.channelId === currentId &&
        canHoldInline({ kind: "thread" }, inlineHost.current, {
          channelId: tab.channelId,
        }),
      run: (tab) => {
        const current = navigator?.snapshot().entry;
        const target = current?.target;
        if (!navigator || target?.kind !== "conversation" || !currentId) return;
        const pane = tabPane(tab);
        // The sheet reads over the conversation, so the main pane shows it,
        // whichever tab it showed before.
        tabState.selectMain(undefined);
        const rootId = rootOfTab(tab);
        const inline: OpenTarget = {
          version: 1,
          kind: "conversation",
          scope: target.scope,
          channelId: currentId,
          inline: rootId,
          ...(tab.messageId && tab.messageId !== rootId
            ? { inlineMessage: tab.messageId }
            : {}),
        };
        const visits = threadDismissal([tab]);
        dismissContent(visits, inline, pane);
        // A tab selected locally is not the visit on screen, so retiring its
        // visits leaves that visit where it is: the thread opens as a row's
        // View thread does.
        if (!dismissalOf([current], visits)(current))
          void navigator.open(inline);
      },
    },
    onRetryNavigation: () => void navigator?.retry(),
    onOpenDrawer: () => setSettings(undefined),
    continuingVisit,
    navigationSignal: navigation?.signal,
    isLive: () => !destination.current.navigation?.signal.aborted,
    openLink: (url, pane) => openLink(url, { fromThread: true, pane }),
    // A Solo conversation has no channel menu; its history takes focus instead.
    fallbackFocus: solo ? historyContainer : settingsTrigger,
    openMembers: () => setMembersOpen(true),
    eligible: (entry) =>
      !entry.panel.channelMenu ||
      !!(
        current &&
        current.id === entry.channelId &&
        !cached &&
        entry.panel.channelMenu.eligible(current, queries)
      ),
  });
  const focusConversation = useRef(false);
  const closeAllTabs = () => {
    if (!secondary.closeAllTabs()) return false;
    returnFocus.current = undefined;
    focusConversation.current = true;
    return true;
  };
  const focusKept = useRef<string>(undefined);
  const closeOtherTabs = (id: string) => {
    if (!secondary.closeOtherTabs(id)) return false;
    returnFocus.current = undefined;
    focusKept.current = id;
    return true;
  };
  const tabMenu = {
    key: JSON.stringify([scope, currentId]),
    closeAll: closeAllTabs,
    closeOthers: closeOtherTabs,
  };
  // The channel owns this command, including Solo chats without a main tab strip.
  useLayoutEffect(() => {
    const close = (event: Event) => {
      const workspace = historyContainer.current?.closest(
        "[data-channel-workspace]",
      );
      if (
        event.defaultPrevented ||
        !workspace?.isConnected ||
        workspace.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !workspace.getClientRects().length ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      flushSync(() => {
        if (closeAllTabs()) event.preventDefault();
      });
    };
    window.addEventListener("buzz:close-all-tabs", close);
    return () => window.removeEventListener("buzz:close-all-tabs", close);
  });
  // The page's thread opener wins after the tab owner restores its fallback.
  useLayoutEffect(() => {
    if (focusConversation.current) {
      focusConversation.current = false;
      const focused = document.activeElement;
      // Keep typing in surviving content. A removed tab or closing context menu
      // needs a focus destination; clearing unrelated tabs does not.
      const preserved =
        focused instanceof HTMLElement &&
        focused !== document.body &&
        focused.isConnected &&
        !focused.closest(
          '[inert], [hidden], [aria-hidden="true"], [role="menu"]',
        );
      if (!preserved) {
        const target =
          channelConversation.current
            ?.closest("[data-main-workspace]")
            ?.querySelector<HTMLElement>(
              '[role="tab"][data-tab-value="conversation"], [data-workspace-identity] button',
            ) ?? (solo ? historyContainer.current : settingsTrigger.current);
        // A dock that outlives the close, as a launcher's side panel does,
        // still covers that target, so the dock takes focus instead.
        const cover = target?.closest("[inert]");
        if (cover) focusDock(cover.parentElement);
        else target?.focus({ preventScroll: true });
      }
    }
    // A pane whose selected tab closed refocuses its new selection; the kept
    // tab, where the menu was, takes focus back.
    const kept = focusKept.current;
    if (kept !== undefined) {
      focusKept.current = undefined;
      historyContainer.current
        ?.closest("[data-channel-workspace]")
        ?.querySelector<HTMLElement>(
          `[role="tab"][data-tab-value="${CSS.escape(kept)}"]`,
        )
        ?.focus({ preventScroll: true });
    }
    const pending = returnFocus.current;
    if (!pending) return;
    if (pending.channelId !== currentId || !pending.trigger.isConnected) {
      returnFocus.current = undefined;
      return;
    }
    // The close commit gets one focus handoff, never a deferred request that
    // can override a later, unrelated tab selection.
    returnFocus.current = undefined;
    if (pending.trigger.closest('[inert], [hidden], [aria-hidden="true"]'))
      return;
    if (!document.querySelector('dialog[open], [aria-modal="true"]'))
      pending.trigger.focus({ preventScroll: true });
  });
  const {
    open,
    drawer,
    drawerContext,
    selectedTab,
    selectPanelTab,
    afterClose,
    panelTrigger,
    splitTrigger,
  } = secondary;
  // The repeated opening whose thread was last reselected: once each.
  const reselected = useRef<string>(undefined);
  // Read as a visit is applied, so tab changes don't reapply it.
  const routingTabs = useRef(tabState.tabs);
  // A thread a page may claim is offered before its tab opens, as the inline
  // sheet's is: the conversation stays as it is until no page takes it.
  const [heldThread, setHeldThread] = useState<PageNavigation>();
  const releasedThread = useRef<PageNavigation>(undefined);
  // The selection when the hold began. Choosing another tab, showing or
  // hiding the side pane, or opening a side launcher during it ends the
  // offer, and the visit then opens behind that choice.
  const heldSelection = useRef<TabSelection>(undefined);
  // A thread chosen in this conversation and offered to pages first.
  const chosenThread = useRef<{
    channelId: string;
    messageId: string;
    rootId: string;
  }>(undefined);
  const releaseThread = useCallback(
    () =>
      setHeldThread((held) => {
        if (held) releasedThread.current = held;
        return undefined;
      }),
    [],
  );
  routingTabs.current = tabState.tabs;
  useLayoutEffect(() => {
    // Navigation temporarily withdraws the old presentation while preparing
    // the next destination. That handoff must not dismiss saved thread tabs.
    if (!navigation || navigation.signal.aborted) return;
    if (draft || composingMessage) open(undefined);
    // A thread opened by its address, as from a link to it or the sidebar,
    // reads inline over this conversation as one opened from its row does,
    // unless a tab already shows it or the visit began in a side-pane tab,
    // which opens the thread's tab; Open in channel reads it inline too. The
    // visit becomes that conversation with the thread inline, opened at the
    // reply it named. The address needn't know the root: a bare link names
    // its message as the thread until the sheet reads it and finds the root
    // (`resolveInlineRoot`), or says it's gone. So every link follows the
    // setting, whatever its sender knew.
    const routedTarget = navigation.target;
    if (
      routedThread &&
      routedTarget.kind === "conversation" &&
      // A visit that names an inline thread already is not asking for another.
      !routedTarget.inline &&
      !routedTarget.detail &&
      !routedTarget.panel &&
      !routedTarget.forward &&
      !routedTarget.layer &&
      placeIn(
        { kind: "thread" },
        inlineHost.current,
        {
          channelId: routedThread.channelId,
          fromSide: openedFromSide(navigator, navigation.entryId),
        },
        routingTabs.current.some(
          (tab) =>
            tab.kind === "thread" &&
            tab.channelId === routedThread.channelId &&
            rootOfTab(tab) === routedThread.rootId,
        ),
      ) === "inline"
    ) {
      const target = routedInline(routedTarget, routedThread.rootId);
      const offer = messageLinkOffer(navigation);
      const placed = offer?.available()
        ? offer.projectInline(target)
        : navigation.resolve(target);
      if (placed) return;
    }
    // Each visit is applied once: Back/Forward switch tabs, never close them,
    // and a closed tab is not reopened by a re-render of the same visit. A
    // message still resolving its placement waits rather than recording.
    if (
      routedThread &&
      !(
        navigation.target.kind === "conversation" && navigation.target.detail
      ) &&
      releasedThread.current !== navigation &&
      // A tab already showing the thread is only selected again; its reader
      // offers the visit as it reveals it. Back and Forward to a claimed
      // visit offer it again, before any tab, as its link did.
      !threadTab(
        routingTabs.current,
        routedThread.channelId,
        routedThread.rootId,
      ) &&
      // A tab whose root resolved elsewhere still hosts this message's visit.
      !routingTabs.current.some(
        (tab) =>
          tab.kind === "thread" &&
          tab.channelId === routedThread.channelId &&
          tab.messageId === routedThread.messageId,
      ) &&
      holdsMessageLinkOffer(navigation)
    ) {
      if (heldThread !== navigation) {
        heldSelection.current = tabState.getSelection();
        setHeldThread(navigation);
      }
      return;
    }
    if (routedThread || !requestedMessage || exact?.inTimeline) {
      const detail =
        navigation.target.kind === "conversation"
          ? navigation.target.detail
          : undefined;
      const pending = dismissalReturn.current;
      const kept = pending?.kept;
      const retained =
        kept &&
        (kept.pane === "main"
          ? tabState.getMainSelected()
          : tabState.getSelected()) === kept.id;
      // A panel opened before the close's return landed supersedes that
      // close, unless it has since closed or the return went elsewhere.
      const returned = pendingReturn.current;
      const reopen =
        returned?.reopen &&
        navigation.entryId !== returned.from &&
        targetKey(navigation.target) === returned.target &&
        [tabState.getSelected(), tabState.getMainSelected()].includes(
          panelTabId(returned.reopen),
        )
          ? returned.reopen
          : undefined;
      if (returned && navigation.entryId !== returned.from)
        pendingReturn.current = undefined;
      // A layer over a thread tab names that tab as its view, so its visit
      // selects the tab, as a thread's own visit does, reopening it if gone.
      // The visit's own thread or panel, if it names another, is applied
      // first and keeps its tab.
      const layer =
        navigation.target.kind === "conversation" &&
        navigation.target.layer?.rootId !== navigation.target.inline
          ? navigation.target.layer
          : undefined;
      const hostChannel = layer?.channelId ?? currentId;
      const hostTab =
        layer?.rootId && hostChannel
          ? threadTab(routingTabs.current, hostChannel, layer.rootId)
          : undefined;
      const host =
        layer?.rootId && hostChannel
          ? {
              channelId: hostChannel,
              messageId:
                hostTab?.kind === "thread" ? hostTab.messageId : layer.rootId,
              rootId: layer.rootId,
            }
          : undefined;
      const over =
        host &&
        !(
          routedThread?.channelId === host.channelId &&
          routedThread.rootId === host.rootId
        )
          ? host
          : undefined;
      // A thread opened from the side pane gets its tab there, whatever
      // pane the setting gives threads.
      const placed =
        routedThread &&
        !routedThread.pane &&
        openedFromSide(navigator, navigation.entryId)
          ? { ...routedThread, pane: "side" as const }
          : routedThread;
      const behind = !!placed && supersededThread.current === navigation;
      const fromSide = placed && behind ? { ...placed, behind } : placed;
      tabState.enterVisit(
        `${navigation.entryId}:${detail ? "detail" : routedThread ? "thread" : "channel"}`,
        detail && !detailReply ? undefined : fromSide,
        !!detail,
        detail && currentId
          ? { channelId: currentId, target: detail.target }
          : undefined,
        over,
      );
      // A thread chosen here, which no page took, opens as a choice does:
      // its reply box takes focus, so Escape closes its tab.
      const chosen = chosenThread.current;
      if (
        chosen &&
        routedThread &&
        !navigation.traversal &&
        navigation.target.kind === "conversation" &&
        navigation.target.messageLink &&
        chosen.channelId === routedThread.channelId &&
        chosen.messageId === routedThread.messageId &&
        chosen.rootId === routedThread.rootId
      ) {
        chosenThread.current = undefined;
        tabState.openThreadTab(
          chosen.channelId,
          chosen.messageId,
          chosen.rootId,
          undefined,
          fromSide?.pane ?? threadPane,
        );
      }
      // Its tab isn't shown, so no reader acknowledges the visit.
      if (behind) navigation.complete({ status: "opened" });
      // A link to the visit on screen restarts it, and a visit is applied
      // once. The link asked for its thread, so that thread's tab takes the
      // selection back from whatever was chosen since.
      const repeated = repeatedOpening(navigator);
      if (
        routedThread &&
        !behind &&
        repeated &&
        repeated !== reselected.current
      ) {
        reselected.current = repeated;
        tabState.selectThread(routedThread.channelId, routedThread.rootId);
      }
      // A re-render while the return is pending must not reapply the detail
      // that was just closed.
      if (detail && currentId && navigation.entryId !== returned?.from) {
        // The panel acts where it was opened, which the detail names when
        // it is not this conversation; its tab is beside this one.
        const origin = panelOpening(
          panels,
          detail.channelId ?? currentId,
          detail.target,
          detail.rootId,
        );
        const entry = origin && panelBeside(origin, currentId);
        if (entry && historyPanel(entry)) {
          open(entry, false, detailSource ? "side" : undefined);
          if (detailSource && !detailReply) tabState.selectMain(undefined);
          // The panel's tab is open again; the layer's view stays in front.
          if (over) tabState.selectThread(over.channelId, over.rootId);
        } else navigation.complete({ status: "failed", reason: "unavailable" });
      }
      // Reselect it over the restored selection and give it its own visit.
      // A Solo opener that queued it recorded the retiring visit, so it takes
      // the fresh one instead.
      if (reopen && returned) {
        open(reopen);
        const opener = soloOpener.current;
        if (opener?.visits.includes(returned.from)) {
          const fresh = navigator.snapshot().entry.id;
          opener.visits = opener.visits.map((visit) =>
            visit === returned.from ? fresh : visit,
          );
        }
      }
      if (pending && navigation.entryId !== pending.from) {
        dismissalReturn.current = undefined;
        if (targetKey(navigation.target) === pending.target) {
          if (kept && retained) {
            if (kept.pane === "main") tabState.selectMain(kept.id);
            else {
              tabState.select(kept.id);
              tabState.setPaneOpen(kept.paneOpen);
            }
          }
          // The opener's control in its remounted header takes focus, but
          // only while focus waits where the close left it: on the chat once
          // the pane emptied, or on the chat's tab that its pane selected
          // instead. A main header opener that was still mounted took focus
          // itself, and this commit's header remount removed it.
          const { opener } = pending;
          const focused = document.activeElement;
          const waiting = opener?.tab
            ? focused instanceof HTMLElement &&
              focused.dataset.tabValue === opener.tab
            : focused === historyContainer.current || focused === document.body;
          const control =
            opener &&
            waiting &&
            soloHeaders.current[opener.tab ? "side" : "main"]?.[opener.control]
              .current;
          if (control) control.focus({ preventScroll: true });
          // Otherwise the kept tab, where the close was, takes focus back.
          else if (kept && retained) focusKept.current = kept.id;
        }
      }
      if (navigation.focus === "preserve") setPreservedVisit(navigation);
    }
    const activity = handoff?.activityThread.current;
    if (
      activity &&
      activity.channelId === requestedChannel &&
      activity.messageId === requestedMessage &&
      activity.entryId === navigation?.entryId &&
      !activity.signal.aborted &&
      exact?.request === navigation
    ) {
      threadTrigger.current = activity.trigger;
      handoff.activityThread.current = undefined;
    }
    const activityAgent = handoff?.activityAgent.current;
    if (activityAgent && activityAgent.channelId === currentId) {
      const { transcript } = activityAgent;
      const target = profileActivityViewTarget(activityAgent.agent);
      const panel = target && panels.resolve(target);
      if (target && panel) {
        panelTrigger.current = activityAgent.trigger;
        const show = (next: string) => {
          open(
            {
              channelId: activityAgent.channelId,
              ...(transcript?.rootId && { rootId: transcript.rootId }),
              panel,
              target: next,
            },
            true,
          );
          return true;
        };
        // Only a known conversation asks for its transcript.
        if (transcript) openProfileTranscript(target, show);
        else show(target);
      }
      handoff.activityAgent.current = undefined;
    }
  }, [
    draft,
    composingMessage,
    requestedMessage,
    navigation,
    navigator,
    requestedChannel,
    open,
    handoff?.activityThread,
    exact?.request,
    exact?.inTimeline,
    routedThread,
    detailReply,
    detailSource,
    tabState.enterVisit,
    tabState.selectThread,
    tabState.select,
    tabState.selectMain,
    tabState.setPaneOpen,
    tabState.getSelected,
    tabState.getMainSelected,
    tabState.getSelection,
    handoff?.activityAgent,
    currentId,
    panels,
    panelTrigger,
    heldThread,
    tabState.openThreadTab,
    threadPane,
  ]);
  useLayoutEffect(() => {
    const held = heldThread;
    const from = heldSelection.current;
    if (!held || !from || !choseSince(from, tabState.selection)) return;
    // The person chose another tab while pages were offered the thread: no
    // page takes it now, and it opens behind their choice.
    supersededThread.current = held;
    chosenThread.current = undefined;
    spendMessageLinkOffer(held);
    releaseThread();
  }, [heldThread, tabState.selection, releaseThread]);
  const mounted = useRef(false);
  const channel = useRef(current?.id);
  useLayoutEffect(() => {
    channel.current = current?.id;
  }, [current?.id]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const hasThreadTab = useCallback(
    (channelId: string, rootId: string) =>
      tabState.tabs.some(
        (tab) =>
          tab.kind === "thread" &&
          tab.channelId === channelId &&
          rootOfTab(tab) === rootId,
      ),
    [tabState.tabs],
  );
  const openChannelThread = useCallback(
    (
      channelId: string,
      messageId: string,
      threadRootId: string,
      intent?: "reply",
    ) => {
      setSettings(undefined);
      threadTrigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      // Record where Back should return before this opening changes tabs.
      tabState.leaveVisit();
      // Retire transient details first; selecting the thread is the last word.
      open(undefined);
      chosenThread.current = undefined;
      // Reply asks for this thread's reply box: no page takes a visit still
      // being offered after it.
      if (intent === "reply") spendMessageLinkOffer(linkNavigation.current);
      // A page may claim the thread, as it may a link to it. Its address
      // reads it here as a link's does, inline or in its tab, when none
      // does. Only a live, confirmed channel's thread is offered; one shown
      // from the cache opens here at once.
      const live = linkChannel.current;
      if (
        navigator &&
        viewer &&
        intent !== "reply" &&
        live?.id === channelId &&
        confirmedChannel("thread", live, viewer) &&
        threadOpenClaims.current?.()
      ) {
        chosenThread.current = { channelId, messageId, rootId: threadRootId };
        void navigator.open({
          version: 1,
          kind: "conversation",
          channelId,
          messageId,
          threadRootId,
          messageLink: "thread",
          scope: {
            viewer,
            communityOrigin: scope.slice(0, -(viewer.length + 1)),
          },
        });
        return;
      }
      const target = navigator?.snapshot().entry.target;
      // Inline opens the thread over this conversation's composer, unless it
      // already has a tab, which is focused instead: never both.
      if (
        navigator &&
        target?.kind === "conversation" &&
        placeIn(
          { kind: "thread" },
          inlineHost.current,
          { channelId },
          hasThreadTab(channelId, threadRootId),
        ) === "inline"
      ) {
        // Reply on a row answers its thread, so a reply the thread's draft
        // was aimed at before is dropped, as a tab's reply request drops it.
        if (intent === "reply")
          setReplyTarget(
            queries,
            scope,
            threadDraftKey(channelId, threadRootId),
            undefined,
          );
        if (target.inline !== threadRootId || target.inlineChannel)
          void navigator.open({
            version: 1,
            kind: "conversation",
            scope: target.scope,
            channelId,
            inline: threadRootId,
          });
        return;
      }
      // Every opening keeps existing work: a new thread adds a tab and an
      // open one is selected wherever it was placed.
      tabState.openThreadTab(
        channelId,
        messageId,
        threadRootId,
        intent,
        threadPane,
      );
      if (
        navigator &&
        viewer &&
        !(
          target?.kind === "conversation" &&
          target.channelId === channelId &&
          target.messageId === messageId &&
          target.threadRootId === threadRootId
        )
      )
        void navigator.open({
          version: 1,
          kind: "conversation",
          channelId,
          messageId,
          threadRootId,
          scope: {
            viewer,
            communityOrigin: scope.slice(0, -(viewer.length + 1)),
          },
        });
    },
    [
      navigator,
      viewer,
      queries,
      scope,
      open,
      setSettings,
      threadPane,
      hasThreadTab,
      tabState.openThreadTab,
      tabState.leaveVisit,
    ],
  );
  // A thread is never inline and in a tab at once: its tab wins.
  const inlineThread =
    inlineRoot && inlineChannelId && !hasThreadTab(inlineChannelId, inlineRoot)
      ? inlineRoot
      : undefined;
  // Another conversation's thread, which a link to it opened over this one.
  const linkedInlineThread =
    !!inlineThread && !!inlineChannelId && inlineChannelId !== currentId;
  const inlineView =
    inlineThread && inlineChannelId
      ? secondary.inlineThread(
          inlineChannelId,
          inlineThread,
          addressed?.inlineMessage,
        )
      : undefined;
  // The inline reader owns this link's acknowledgement while it verifies the
  // reply and root. The channel timeline cannot settle the visit ahead of it.
  const inlineLinkNavigation =
    inlineThread &&
    navigation?.target.kind === "conversation" &&
    !navigation.target.messageId &&
    messageLinkOffer(navigation)
      ? navigation
      : undefined;
  // The selection when the inline sheet began holding its visit for pages.
  // Choosing another tab meanwhile ends the offer, as it does a held tab's:
  // the conversation stays mounted beneath that tab, so a late claim would
  // otherwise navigate away from it. The sheet then draws behind the choice.
  const inlineHold = useRef<{
    offer: NonNullable<ReturnType<typeof messageLinkOffer>>;
    from: TabSelection;
  }>(undefined);
  // The inline visit a choice superseded: its sheet draws without focus.
  // Keyed by its opening: a session rebinding the visit keeps it.
  const [inlineBehind, setInlineBehind] = useState<string>();
  const inlineBehindChoice =
    !!navigation && inlineBehind === navigation.openingId;
  useLayoutEffect(() => {
    const offer = messageLinkOffer(inlineLinkNavigation);
    if (!offer || !holdsMessageLinkOffer(inlineLinkNavigation)) {
      inlineHold.current = undefined;
      return;
    }
    const held = inlineHold.current;
    if (held?.offer !== offer) {
      inlineHold.current = { offer, from: tabState.getSelection() };
      return;
    }
    if (!choseSince(held.from, tabState.selection)) return;
    inlineHold.current = undefined;
    chosenThread.current = undefined;
    supersededThread.current = inlineLinkNavigation;
    setInlineBehind(inlineLinkNavigation?.openingId);
    spendMessageLinkOffer(inlineLinkNavigation);
  }, [inlineLinkNavigation, tabState.selection, tabState.getSelection]);
  // The inline thread's and the layer's openings and closings, as
  // transforms of the visit on screen (inline-address.ts).
  const dismissInline = (
    dismissal: NonNullable<ReturnType<typeof inlineDismissal>>,
  ) => {
    navigator.dismiss(
      inlineLinkNavigation ? [inlineLinkNavigation.entryId] : dismissal.visits,
      dismissal.fallback,
    );
  };
  const closeInline = (rootId: string) => {
    // A visit that names a tab beside the sheet leaves that tab to the side
    // pane's own selection.
    const dismissal = inlineDismissal(
      navigator?.snapshot().entry.target,
      rootId,
      !!routedThread,
      (visits) =>
        visitBeneath(
          navigator,
          inlineLinkNavigation ? [inlineLinkNavigation.entryId] : visits,
        )?.target,
    );
    if (dismissal) dismissInline(dismissal);
  };
  // The sheet stays mounted while its address moves from the link's message
  // to the root it read, so the thread isn't read or drawn again.
  const resolvedInline = useRef<{ root: string; key: string }>(undefined);
  const resolveInlineRoot = (from: string, root: string) => {
    const entry = navigator?.snapshot().entry;
    const tab = inlineChannelId
      ? threadTab(tabState.tabs, inlineChannelId, root)
      : undefined;
    const dismissal = canonicalInline(entry?.target, from, root, !!tab);
    if (!entry || !dismissal) return;
    resolvedInline.current = { root, key: from };
    // A tab already shows the thread: it is selected, at the message the
    // link named. Another conversation's tab has no visit to select it, so
    // it is kept over the selection the conversation's own visit restores.
    if (tab && inlineChannelId && inlineChannelId !== currentId) {
      tabState.openThreadTab(
        inlineChannelId,
        entry.target.kind === "conversation" && entry.target.inlineMessage
          ? entry.target.inlineMessage
          : from,
        root,
        "reveal",
      );
      keepTabForReturn(
        entry.id,
        dismissal.fallback,
        tab.id,
        tabPane(tab),
        true,
      );
    }
    navigator.dismiss(dismissal.visits, dismissal.fallback);
  };
  // Move to side panel hands the thread over: its tab opens in place of its
  // inline visits. The draft is keyed by thread, so it follows, and the reply
  // it is aimed at is kept with it: the tab focuses the reply box as it is.
  const moveInlineToTab = (rootId: string) => {
    const entry = navigator?.snapshot().entry;
    const target = entry?.target;
    const dismissal = inlineToTab(target, rootId);
    if (!entry || !dismissal || target?.kind !== "conversation") return;
    tabState.leaveVisit();
    tabState.openThreadTab(
      target.inlineChannel ?? target.channelId,
      rootId,
      rootId,
      "focus",
      "side",
    );
    // Another conversation's tab has no visit here, so the conversation's
    // own takes the sheet's place; the new tab is kept over the selection
    // that visit restores.
    const opened = tabState.getSelected();
    if (target.inlineChannel && opened)
      keepTabForReturn(entry.id, dismissal.fallback, opened, "side", true);
    dismissInline(dismissal);
  };
  // A layer (details or a panel) opens over the composer of the view it was
  // opened in; the address names that view, so reload and Back/Forward know
  // where it goes. Opening another replaces it with a visit of its own.
  const showLayer = useCallback(
    (layer: OpenLayer) => {
      const target = navigator?.snapshot().entry.target;
      if (!navigator || target?.kind !== "conversation") return;
      void navigator.open(layerVisit(target, layer));
    },
    [navigator],
  );
  /** ✕, Escape or a send: the layer's visits retire, and what was under it
   * stays. `fallback` lands somewhere else instead, as Move to side panel does.
   * `only` names the layer meant, and closes nothing once another is open. */
  const dismissLayer = useCallback(
    (fallback?: OpenTarget, only?: OpenLayer) => {
      const dismissal = layerDismissal(
        navigator?.snapshot().entry.target,
        fallback,
        only,
      );
      if (navigator && dismissal)
        navigator.dismiss(dismissal.visits, dismissal.fallback);
    },
    [navigator],
  );
  // Under inline, a panel opened from a view's message becomes a dialog on
  // that view: the conversation, its inline thread, or a thread tab. False
  // when it opens as a tab instead.
  const openInView = (
    opening: PanelOpening,
    view: Readonly<{ channelId: string; rootId?: string | undefined }>,
    trigger?: HTMLElement | null,
  ) => {
    // The channel-panel address only stores the panel key and channel ID.
    if (
      opening.channelContext &&
      (!opening.panel.channelMenu || opening.target !== opening.channelId)
    )
      return false;
    if (
      placeIn(
        { kind: "panel", panel: opening.panel },
        inlineHost.current,
        view,
        secondary.hasPanelTab(opening),
      ) !== "inline"
    )
      return false;
    setSettings(undefined);
    panelTrigger.current =
      trigger ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    showLayer({
      target: opening.channelContext
        ? `channel-panel:${opening.panel.key}`
        : opening.target,
      ...(opening.rootId ? { threadId: opening.rootId } : {}),
      channelId: view.channelId,
      ...(view.rootId ? { rootId: view.rootId } : {}),
    });
    return true;
  };
  inView.current = openInView;
  // Draws the addressed panel layer. Its own links stay in its view.
  const renderLayer = (layer: PanelLayerAddress) => {
    const menuPanel = layer.target.startsWith("channel-panel:");
    const panel = menuPanel
      ? available.find((panel) => layer.target === `channel-panel:${panel.key}`)
      : panels.resolve(layer.target);
    if (!panel) return undefined;
    if (
      menuPanel &&
      (!drawerContext ||
        drawerContext.channelId !== layer.channelId ||
        !current ||
        !panel.channelMenu?.eligible(current, queries))
    )
      return undefined;
    const opening: PanelOpening = {
      channelId: layer.channelId,
      ...(layer.threadId ? { rootId: layer.threadId } : {}),
      panel,
      target: menuPanel ? layer.channelId : layer.target,
      ...(menuPanel && drawerContext && { channelContext: drawerContext }),
    };
    // What leaves the linked thread's sheet for a tab stays beside the
    // conversation on screen, as the sheet keeps the reader in it. A thread
    // tab of another conversation is unchanged: its panels' tabs, like its
    // links, go to the thread's conversation.
    const leaving = (panel: PanelOpening) =>
      currentId &&
      linkedInlineThread &&
      layer.channelId === inlineChannelId &&
      layer.rootId === inlineThread
        ? panelBeside(panel, currentId)
        : panel;
    const content = secondary.renderLayerPanel(opening, {
      navigate: (target) => {
        const next = panelOpening(
          panels,
          layer.channelId,
          target,
          layer.threadId,
        );
        if (!next) return false;
        if (!openInView(next, layer)) open(leaving(next), true);
        return true;
      },
      close: () => dismissLayer(),
    });
    if (!content) return undefined;
    return {
      title: panel.title,
      content,
      openingTrigger:
        navigation && !navigation.traversal ? panelTrigger.current : null,
      moveToSidePanel: () => {
        const entry = navigator?.snapshot().entry;
        if (entry?.target.kind !== "conversation") return;
        const target = entry.target;
        const { layer: _layer, ...under } = target;
        const moved = leaving(opening);
        if (historyPanel(moved)) {
          // The tab's own address replaces the layer's, as Move to side
          // panel does for a thread.
          dismissLayer(panelVisit(target, moved));
          open(moved, true);
          return;
        }
        // A panel with no address leaves the visit beneath the layer, whose
        // return lands later and restores the tabs it had. The new tab is
        // kept over them, in the pane it opened in.
        open(moved, true);
        const id = panelTabId(moved);
        keepTabForReturn(
          entry.id,
          under,
          id,
          tabState.getMainSelected() === id ? "main" : "side",
          true,
        );
        dismissLayer(under);
      },
    };
  };
  const renderLayerRef = useRef(renderLayer);
  renderLayerRef.current = renderLayer;
  const layerTarget = addressed?.layer;
  const layerChannel = addressed?.channelId;
  const layerAddress = useMemo<LayerAddress | undefined>(() => {
    if (!navigator || !layerChannel) return undefined;
    const channelId = layerTarget?.channelId ?? layerChannel;
    return {
      open:
        layerTarget &&
        (layerTarget.messageId !== undefined
          ? {
              messageId: layerTarget.messageId,
              channelId,
              rootId: layerTarget.rootId,
            }
          : {
              target: layerTarget.target,
              threadId: layerTarget.threadId,
              channelId,
              rootId: layerTarget.rootId,
            }),
      show: showLayer,
      dismiss: (layer) => dismissLayer(undefined, layer),
      renderPanel: (layer) => renderLayerRef.current(layer),
    };
  }, [navigator, layerTarget, layerChannel, showLayer, dismissLayer]);
  const openThread = useCallback(
    (messageId: string, threadRootId: string, intent?: "reply") => {
      if (currentId)
        openChannelThread(currentId, messageId, threadRootId, intent);
    },
    [currentId, openChannelThread],
  );
  // Closing a linked thread returns focus to its link, as an opened thread does.
  const openLinkedThread = useCallback(
    (channelId: string, messageId: string, rootId: string) => {
      const trigger =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      if (!secondary.openLinkedThread(channelId, messageId, rootId))
        return false;
      threadTrigger.current = trigger;
      return true;
    },
    [secondary.openLinkedThread],
  );
  const mediaReviewTrigger = useRef<HTMLElement | null>(null);
  // Timeline rows are memoized; their callbacks read the shown destination at
  // call time so a new navigation request does not rerender every row.
  const destination = useRef({ current, navigation });
  useLayoutEffect(() => {
    destination.current = { current, navigation };
  }, [current, navigation]);
  const openMediaReview = useCallback(
    (
      messageId: string,
      attachment: Attachment,
      initialTime: number,
      hasComments = false,
      initialAttachments?: readonly Attachment[],
    ) => {
      const { current, navigation } = destination.current;
      if (!current) return;
      mediaReviewTrigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setMediaReview({
        channelId: current.id,
        channelName: current.name,
        messageId,
        attachment,
        initialTime,
        hasComments,
        initialAttachments,
        ...(navigation ? { entryId: navigation.entryId } : {}),
      });
    },
    [],
  );
  // Availability follows active contributions; dispatch still re-resolves at click time.
  const canOpenLink = useCallback(
    (target: string) =>
      available.some((candidate) => {
        try {
          return candidate.matches(target);
        } catch {
          return false;
        }
      }),
    [available],
  );
  const linkContext = useRef({
    channelId: currentId,
    routedThread: !!routedThread,
  });
  useLayoutEffect(() => {
    linkContext.current = {
      channelId: currentId,
      routedThread: !!routedThread,
    };
  }, [currentId, routedThread]);
  // Read when a link is chosen, so tab changes don't re-render every row.
  const linkTabs = useRef(tabState.tabs);
  const linkThreads = useRef(secondary.inlineThread);
  const linkClaims = useRef(claimsMessageLinks);
  const threadOpenClaims = useRef(claimsThreadOpens);
  const linkNavigation = useRef(navigation);
  const linkChannel = useRef(cached ? undefined : current);
  useLayoutEffect(() => {
    linkTabs.current = tabState.tabs;
    linkThreads.current = secondary.inlineThread;
    linkClaims.current = claimsMessageLinks;
    threadOpenClaims.current = claimsThreadOpens;
    linkNavigation.current = navigation;
    linkChannel.current = cached ? undefined : current;
  });
  const openLink = useCallback(
    (
      url: string,
      {
        fromThread = false,
        pane,
        returnFocus,
        rootId,
        view,
        channelId: viewChannel,
      }: {
        fromThread?: boolean;
        /** The conversation of the view the link is in, when it is not the
         * one on screen: a thread of another, read inline over this one. */
        channelId?: string | undefined;
        /** The pane of the tab the link was chosen in, when it was in one. */
        pane?: "main" | "side" | undefined;
        returnFocus?: HTMLElement | undefined;
        rootId?: string;
        /** The view of the message the link is in, when it is in one. */
        view?: MessageLinkOrigin["view"];
      } = {},
    ) => {
      const { current, navigation } = destination.current;
      const connection = relay.snapshot();
      if (
        !mounted.current ||
        channel.current !== current?.id ||
        connection.status !== "ready" ||
        connection.session !== queries ||
        navigation?.signal.aborted
      )
        return false;
      const communityOrigin = splitPartition(scope)?.communityOrigin;
      const parsed = parseBuzzLink(url, communityOrigin);
      const linkedChat =
        parsed?.format === "legacy" &&
        !parsed.messageId &&
        queries.channels
          .list()
          .channels.find(
            (item) =>
              item.id === parsed.channelId &&
              item.channelType === "solo" &&
              !item.cached &&
              !item.readOnly &&
              !item.archived &&
              viewerMember(item, queries.viewer),
          );
      if (linkedChat && linkedChat.id !== current?.id) {
        const id = `conversation:${linkedChat.id}`;
        // Inline opens no tabs: the link goes to the chat.
        if (
          navigator &&
          viewer &&
          placeIn(
            { kind: "chat" },
            inlineHost.current,
            { channelId: linkedChat.id },
            linkTabs.current.some((tab) => tab.id === id),
          ) === "inline"
        ) {
          void navigator.open({
            version: 1,
            kind: "conversation",
            channelId: linkedChat.id,
            scope: {
              viewer,
              communityOrigin: scope.slice(0, -(viewer.length + 1)),
            },
          });
          return true;
        }
        tabState.setTabs((tabs) =>
          tabs.some((tab) => tab.id === id)
            ? tabs
            : [...tabs, { id, kind: "conversation", channelId: linkedChat.id }],
        );
        tabState.select(id);
        return true;
      }
      // A plugin may expose the same document as a page and an addressable
      // panel. Only its own panel can keep its link beside this conversation.
      const linkedPanel =
        parsed?.format === "plugin" ? panels.resolve(url) : undefined;
      const pluginPanel =
        parsed?.format === "plugin" &&
        linkedPanel?.pluginId === parsed.pluginId &&
        linkedPanel.addressable;
      if (
        isBuzzLink(url, communityOrigin) &&
        navigator &&
        viewer &&
        communityOrigin &&
        !pluginPanel
      ) {
        const target = buzzLinkTarget(url, {
          viewer,
          communityOrigin,
        });
        // Internal panel targets also use buzz:. Only routable links belong
        // to the navigator; registered panels handle the remaining targets.
        if (target) {
          const opensAnotherChannel =
            target.kind === "conversation" && target.channelId !== current?.id;
          // A link to a thread of another conversation reads it over this
          // one, so the reader stays where they are, or selects the tab that
          // already shows it. Anything else goes to its conversation.
          const shown = navigator.snapshot().entry.target;
          if (
            opensAnotherChannel &&
            target.kind === "conversation" &&
            target.messageId &&
            shown.kind === "conversation" &&
            shown.channelId === current?.id
          ) {
            const root = target.threadRootId ?? target.messageId;
            const linked = linkThreads.current(
              target.channelId,
              root,
              target.messageId,
            ).channel;
            const place = placeLinkedThread(inlineHost.current, {
              fromPane: pane !== undefined,
              readable:
                !!confirmedChannel("thread", linked, viewer) &&
                linked?.channelType !== "solo",
              hasTab: !!threadTab(linkTabs.current, target.channelId, root),
              plain:
                target.threadRootId !== target.messageId &&
                placeExactOpening(
                  queries.channels.window(target.channelId),
                  target.messageId,
                ).inTimeline,
              claimed: !!linkClaims.current?.(),
            });
            const visit =
              place === "sheet" ? linkedInline(shown, target) : undefined;
            if (visit || place === "tab") {
              // Selecting a tab starts no visit, so there is none to leave:
              // Back to this one restores the tab the reader ends on.
              if (visit) tabState.leaveVisit();
              threadTrigger.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
              // A visit replaces the transient tabs, as every link's does.
              // Selecting a tab closes none: nothing would bring them back.
              if (visit) {
                open(undefined);
                void navigator.open(visit);
              } else
                tabState.openThreadTab(
                  target.channelId,
                  target.messageId,
                  root,
                  "reveal",
                );
              return true;
            }
          }
          if (target.kind === "conversation" && target.messageId) {
            if (!opensAnotherChannel) tabState.leaveVisit();
            threadTrigger.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }
          if (!opensAnotherChannel) open(undefined);
          openFromTab(navigator, target, pane);
          return true;
        }
      }
      const { routedThread, channelId: shownId } = linkContext.current;
      const channelId = viewChannel ?? shownId;
      const next = channelId && panelOpening(panels, channelId, url, rootId);
      if (
        next &&
        view &&
        inView.current?.(next, { channelId, rootId: view.rootId })
      )
        return true;
      if (next && shownId) {
        setSettings(undefined);
        const trigger =
          returnFocus ??
          (document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null);
        panelTrigger.current = trigger;
        // Find a Solo header's opener while its header has it registered.
        const header = trigger && soloControl(soloHeaders.current, trigger);
        const tab =
          header?.pane === "side" ? tabState.getSelected() : undefined;
        // Thread-origin details cover the live thread instead of retiring it.
        if (!fromThread && routedThread && !historyPanel(next)) select(shownId);
        // Only the linked thread's sheet names another conversation
        // (`viewChannel`). A tab its link opens is beside the conversation
        // on screen, and so is its visit; the panel acts in the thread's.
        open(panelBeside(next, shownId), fromThread);
        // Record the visit now showing the panel. Reopening the panel already
        // shown pushes none, so the opener takes over the current visit. A
        // reopen queued behind a close's return holds the retiring visit until
        // the return gives the panel its own.
        soloOpener.current =
          trigger && header && navigator && historyPanel(next)
            ? {
                trigger,
                control: header.control,
                tab,
                visits: [navigator.snapshot().entry.id],
              }
            : undefined;
        return true;
      }
      return false;
    },
    [
      panels,
      open,
      relay,
      queries,
      select,
      navigator,
      viewer,
      scope,
      setSettings,
      // The stable actions, not tabState: every tab change would otherwise
      // recreate openLink and re-render each memoized message row.
      tabState.setTabs,
      tabState.select,
      tabState.getSelected,
      tabState.leaveVisit,
      tabState.openThreadTab,
      panelTrigger,
    ],
  );
  // An agent's request to show something here opens as a link would.
  useEffect(
    () =>
      panels.handleOpenRequests(({ target, channelId, rootId }) =>
        channelId === linkContext.current.channelId
          ? openLink(target, rootId ? { rootId, fromThread: true } : {})
          : false,
      ),
    [panels, openLink],
  );
  const hasChannelPanel =
    !composingMessage &&
    !draft &&
    (settings || secondary.items.length > 0 || drawer.side);
  const hasPanel = companion || hasChannelPanel;
  const showingChannelPanel = tabState.paneOpen && hasChannelPanel;
  const showingPanel = companion || showingChannelPanel;
  const highlightedThread =
    showingChannelPanel && !companion
      ? tabState.tabs.find(
          (tab): tab is Extract<ConversationTab, { kind: "thread" }> =>
            tab.kind === "thread" &&
            tabPane(tab) === "side" &&
            tab.id === selectedTab &&
            tab.channelId === currentId,
        )
      : undefined;
  // A plain channel visit reads its visible selected thread along with the
  // conversation that holds focus. A link to a message or thread, passive
  // restoration and another channel’s retained tab do not.
  const readingThread =
    showingChannelPanel &&
    !companion &&
    !requestedMessage &&
    !requestedThread &&
    !membersOpen &&
    !fullscreenMedia &&
    openingFocus !== "preserve" &&
    tabState.tabs.some(
      (tab) =>
        tab.kind === "thread" &&
        tab.id === selectedTab &&
        tab.channelId === currentId,
    );
  // The companion shares its saved width with other pages; threads keep their own split.
  const split = usePanelSplit(
    scope,
    companion ? COMPANION_SPLIT.name : "channels",
    companion ? COMPANION_SPLIT.defaultWidth : undefined,
    companion ? COMPANION_SPLIT.min : undefined,
    undefined,
    BOARD_MAIN_MIN_REM,
  );
  const docked = !!showingPanel && !fullscreenMedia;
  // Session rebinding rebuilds its addressed tabs in layout effects. Keep the
  // split snapped through that commit chain, not just its first (empty) render.
  const [splitVisit, setSplitVisit] = useState<{
    currentId: string | undefined;
    queries: RelaySession;
  }>();
  const instantSplit =
    splitVisit?.currentId !== currentId || splitVisit?.queries !== queries;
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      // Resolve the restored split before allowing subsequent user motion.
      split.ref.current?.getBoundingClientRect();
      setSplitVisit({ currentId, queries });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentId, queries, split.ref]);

  // A floating dock covers the conversation, even the strip beside a card:
  // keep focus, typing, reading and assistive technology out of it.
  const conversation = useRef<HTMLElement>(null);
  const covered = useCoveredByDock(split.ref, conversation, docked);
  // A routed thread can mount behind a collapsed pane, where it cannot take
  // focus, or already be selected, so its pane does not move focus. Once its
  // tab shows, hand it focus nothing else took.
  const routedTab =
    routedThread && !membersOpen
      ? tabState.tabs.find(
          (tab) =>
            tab.kind === "thread" &&
            tab.channelId === routedThread.channelId &&
            tab.messageId === routedThread.messageId &&
            (tabPane(tab) === "main"
              ? tabState.mainSelected === tab.id
              : showingChannelPanel && !companion && selectedTab === tab.id),
        )?.id
      : undefined;
  const routedVisit = useRef<AbortSignal | string | undefined>(undefined);
  useLayoutEffect(() => {
    const visit = navigation?.signal ?? currentId;
    if (!routedTab || routedVisit.current === visit) return;
    routedVisit.current = visit;
    if (document.activeElement !== document.body) return;
    split.ref.current
      ?.querySelector<HTMLElement>(
        `[role="tab"][data-tab-value="${CSS.escape(routedTab)}"]`,
      )
      ?.focus({ preventScroll: true });
  }, [routedTab, navigation?.signal, currentId, split.ref]);
  useEffect(() => {
    // Only an explicit settings click moves focus; restoring a visit does not.
    if (
      settingsFocus ||
      settings?.focusRequest === navigator.snapshot().attempt.id
    )
      split.ref.current
        ?.querySelector<HTMLElement>(
          '[data-panel-workspace] [data-tab-value="settings"]',
        )
        ?.focus({ preventScroll: true });
  }, [settingsFocus, settings?.focusRequest, split.ref, navigator]);
  const settingsContent = (
    <ChannelSettingsPanel
      scope={scope}
      {...(current?.channelType !== "solo" ? { openMembers } : {})}
      key={settings?.id}
      setupTools={
        current &&
        handoff &&
        (!current.readOnly || current.viewerRole === "guest") &&
        current.channelType !== "dm" && (
          <ChannelLifecycleActions
            // A changed archive state or role re-reads channel permissions.
            key={`${current.id}:${!!current.archived}:${current.viewerRole}`}
            channel={current}
            session={queries}
            noun={lifecycleNoun(current)}
            choose={(action, trigger) =>
              handoff.openLifecycle(current, action, trigger)
            }
          />
        )
      }
      channel={current}
      details={queries.channelDetails}
      lifecycle={queries.channelLifecycle}
      membership={membership}
      session={queries}
      canOpenLink={canOpenLink}
      onOpenLink={(url) => openLink(url, { pane: "side" })}
      close={closeSettings}
    >
      {diagnosticsAvailable && (
        <>
          <UnreadOptions session={queries} channelId={current?.id} />
          <LiveStatus
            live={queries.live}
            channelId={current?.id}
            partialRoster={list.coverage === "partial"}
            diagnostics
          />
          <p>
            {list.coverage === "partial" ? "Partial roster" : "Roster"} ·{" "}
            {channels.length} channels
          </p>
          <Button
            type="button"
            onClick={() => queries.channels.refreshList?.()}
          >
            Refresh channels
          </Button>
          {preferences.error && (
            <p>Saved groups and stars: {preferences.error}</p>
          )}
          {preferences.status !== "unsupported" && (
            <Button
              type="button"
              disabled={preferences.status === "loading"}
              onClick={preferences.reload}
            >
              Refresh groups and stars
            </Button>
          )}
          {current && (
            <Button
              type="button"
              onClick={() => queries.channels.refresh?.(current.id)}
            >
              Refresh messages
            </Button>
          )}
          {queries.outbox ? (
            <OutboxStatus
              outbox={queries.outbox}
              profiling={queries.profiling}
              memberAdditions={queries.memberAdditions}
              pins={queries}
            />
          ) : (
            <RelayTimings profiling={queries.profiling} />
          )}
        </>
      )}
    </ChannelSettingsPanel>
  );
  // Unarchive's confirmation returns focus to its trigger, which restoring
  // removes; the restored composer takes focus, as after Join.
  const unarchive = (channel: ChannelSummary, trigger: HTMLElement) =>
    handoff?.openLifecycle(channel, "unarchive", trigger, navigation?.signal, {
      close() {
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
      },
      depart() {
        if (showing.current === channel.id)
          setComposerFocus((value) => value + 1);
      },
    });
  // Lands where Leave does: the sidebar's neighbor, else the empty route.
  const backToChannels = (id: string) => {
    if (handoff?.openSuccessor.current) handoff.openSuccessor.current(id);
    else openEmptyChannels(navigator, scope);
  };
  // Neutral: an admin's removal, Leave on another device and someone else's
  // Delete all drop the channel from the roster alike.
  const removedTitle =
    removed && `You’re no longer a member of ${removed.label}`;
  const stateNotice = removedTitle ? (
    <ChannelStateNotice title={removedTitle}>
      <Button
        ref={backTrigger}
        type="button"
        size="sm"
        onClick={() => backToChannels(removed.id)}
      >
        Back to channels
      </Button>
    </ChannelStateNotice>
  ) : undefined;
  // A focused composer that archiving removes hands focus to the history.
  const focusArchivedHistory = useCallback(() => {
    const history = historyContainer.current;
    if (
      !currentId ||
      !queries.channels.get?.(currentId)?.archived ||
      !history?.isConnected ||
      history.closest("[inert]")
    )
      return;
    (
      history.querySelector<HTMLElement>("[data-message-scroller]") ?? history
    ).focus({ preventScroll: true });
  }, [currentId, queries.channels]);
  // Whether the composer below renders.
  const composing =
    !!current &&
    !current.archived &&
    current.viewerRole !== "guest" &&
    (!current.readOnly || !!current.cached);
  // Lost membership unmounts the composer, and the header and history with
  // it unless the channel stays open as a preview this visit already
  // resolved. Focus in them falls to the body. The history pane holds it
  // while access is rechecked, until the notice shows and places it.
  useLayoutEffect(() => {
    const shown = shownChannel.current;
    shownChannel.current = currentId;
    const focused = paneFocus.current;
    const history = historyContainer.current;
    if (
      // Writable still: nothing was lost.
      composing ||
      !shown ||
      shown !== requestedChannel ||
      !focused ||
      focused.isConnected ||
      !history?.isConnected ||
      history.closest("[inert]")
    )
      return;
    const active = document.activeElement;
    if (
      (active && active !== document.body) ||
      queries.channels.list().channels.some(({ id }) => id === shown)
    )
      return;
    paneFocus.current = history;
    focusAfterLoss.current = shown;
    history.focus({ preventScroll: true });
  }, [currentId, requestedChannel, queries.channels, composing]);
  // A private channel's notice offers the only way on; a public preview's
  // history is readable again. Focus that moved elsewhere meanwhile stays.
  const removedId = removed?.id;
  // The joined channel's answer still stands: the loss's own check is pending.
  const unchecked = resolved === removed?.access;
  useLayoutEffect(() => {
    const lost = focusAfterLoss.current;
    if (!lost) return;
    // No notice will place it: another channel is open, the loss is the
    // viewer's own, or the channel is back without one. A later loss must
    // not inherit it.
    if (lost !== requestedChannel || ownLoss || (current && !removedId)) {
      focusAfterLoss.current = undefined;
      return;
    }
    // Access is still settling: a preview this visit resolved is reloading.
    // Once the loss is checked, a channel still not open has nothing to read:
    // the relay answers for a private one too, without refusing.
    if (lost !== removedId || (!current && previewAvailable && unchecked))
      return;
    focusAfterLoss.current = undefined;
    const history = historyContainer.current;
    const active = document.activeElement;
    if (active && active !== document.body && active !== history) return;
    (current
      ? (history?.querySelector<HTMLElement>("[data-message-scroller]") ??
        history)
      : backTrigger.current
    )?.focus({ preventScroll: true });
  }, [
    removedId,
    current,
    requestedChannel,
    ownLoss,
    previewAvailable,
    unchecked,
  ]);
  const channelNotice =
    !!current &&
    (current.archived ||
      (current.readOnly &&
        (!current.cached || current.viewerRole === "guest")));
  const archivedMessage =
    current?.readOnly && !current.cached && current.viewerRole !== "guest"
      ? "This channel is archived and read-only."
      : "This channel is archived. It's read-only and hidden from your sidebar.";
  useChannelHistoryFocus(
    historyContainer,
    navigation,
    current?.viewerRole === "guest" &&
      !current.cached &&
      !membersOpen &&
      !fullscreenMedia,
    contentReadyChannel === currentId,
  );
  // The channel menu's panels, from its items or the selected row's buttons.
  const openMenuPanel = (
    panel: RegisteredPanel,
    trigger: HTMLElement | null,
  ) => {
    const connection = relay.snapshot();
    const channel = queries.channels
      .list()
      .channels.find((item) => item.id === currentId);
    if (
      connection.status !== "ready" ||
      connection.cached ||
      connection.session !== queries ||
      !drawerContext ||
      drawerContext.channelId !== channel?.id ||
      !channel ||
      channel.cached ||
      (channel.readOnly && channel.viewerRole !== "guest") ||
      !viewerMember(channel, queries.viewer) ||
      !panels.snapshot().includes(panel) ||
      !panel.channelMenu?.eligible(channel, queries)
    )
      return;
    drawer.close();
    const opening = {
      panel,
      channelId: channel.id,
      target: channel.id,
      channelContext: drawerContext,
    };
    if (openInView(opening, opening, trigger)) return;
    panelTrigger.current = trigger;
    open(opening, true);
  };
  const latestOpenMenuPanel = useRef(openMenuPanel);
  latestOpenMenuPanel.current = openMenuPanel;
  const rowButtons = handoff?.rowButtons;
  // The selected channel's row shows its eligible panels' row buttons.
  useLayoutEffect(() => {
    if (!rowButtons || !currentId || cached) return;
    const buttonPanels = available.filter(
      (panel) => panel.channelMenu?.rowButton,
    );
    if (!buttonPanels.length) return;
    return rowButtons.publish({
      channelId: currentId,
      buttons: (channel) =>
        channel.id !== currentId ||
        channel.cached ||
        (channel.readOnly && channel.viewerRole !== "guest") ||
        !viewerMember(channel, queries.viewer)
          ? []
          : buttonPanels.flatMap((panel) => {
              const menu = panel.channelMenu;
              return menu?.rowButton &&
                menu.eligible(channel, queries) &&
                (menu.rowButton.eligible?.(channel, queries) ?? true)
                ? [
                    {
                      key: panel.key,
                      text: menu.rowButton.text,
                      label: menu.label,
                      activate: (trigger: HTMLElement | null) =>
                        latestOpenMenuPanel.current(panel, trigger),
                    },
                  ]
                : [];
            }),
    });
  }, [rowButtons, currentId, cached, available, queries]);
  // The conversation: full width for Solo, or the first main-pane tab.
  // The header title opens the same menu on right-click as the `…` button.
  const channelHeaderMenu = (
    trigger: RefObject<HTMLButtonElement | null>,
    children?: ReactNode,
  ) => (
    <ChannelHeaderMenu
      trigger={trigger}
      startChat={
        navigator && current && canStartLinkedChat(queries) ? (
          <StartLinkedChat
            session={queries}
            navigation={navigator}
            channelId={current.id}
          />
        ) : undefined
      }
      key={`channel-actions:${currentId ?? "empty"}`}
      channel={current}
      session={queries}
      origin={navigation?.signal}
      finishConversion={
        current && conversions.has(current.id)
          ? () =>
              setConversion({
                channelId: current.id,
                navigation,
                trigger: settingsTrigger.current,
              })
          : undefined
      }
      openDetails={() => {
        drawer.close();
        requestSettingsFocus((value) => value + 1);
        setSettings({ channelId: currentId });
      }}
      menuPanels={
        current && !cached
          ? available.filter((panel) =>
              panel.channelMenu?.eligible(current, queries),
            )
          : []
      }
      openMenuPanel={(panel) => openMenuPanel(panel, trigger.current)}
    >
      {children}
    </ChannelHeaderMenu>
  );
  const body = (
    <div className={styles.conversationBody}>
      {/* The pill mounts with its text, so announce changes in the existing status. */}
      <ChannelStateRegion>
        {stateNotice ??
          (current?.archived && !solo && (
            <span className="sr-only">{archivedMessage}</span>
          ))}
      </ChannelStateRegion>
      <MessageManagementStatus />
      <section
        data-channel-history
        aria-label={
          solo && current ? `Chat ${current.name}` : "Channel history"
        }
        tabIndex={-1}
        ref={historyContainer}
        className={`relative flex min-h-0 flex-col${current ? " flex-1" : ""}`}
      >
        {current ? (
          <ChannelBody
            onContentReady={setContentReadyChannel}
            offerMessageLinks={
              solo || secondary.selectedMain === "conversation"
            }
            viewer={viewer}
            key={current.id}
            cached={cached}
            // The composer below mounts TypingIndicator for members of a live channel.
            // While a page is offered the thread, the visit isn't the
            // timeline's to restore or settle.
            navigation={
              !inlineLinkNavigation &&
              heldThread !== navigation &&
              (!requestedMessage ||
                exact?.inTimeline ||
                (contextTarget &&
                  !detailReply &&
                  navigation?.target.kind === "conversation" &&
                  navigation.target.detail))
                ? navigation
                : undefined
            }
            holding={contextHolding}
            inlineTarget={contextTarget}
            openThreadRootId={
              highlightedThread ? rootOfTab(highlightedThread) : undefined
            }
            onOpenThread={openThread}
            revealMessageId={
              sent?.channelId === current.id ? sent.id : undefined
            }
          />
        ) : removed ? null : (
          <div
            className={styles.empty}
            data-buzz-launch-pending={
              resolving && !navigation?.signal.aborted ? "required" : undefined
            }
          >
            {resolving
              ? "Checking conversation access…"
              : "Select a channel to read it."}
            <ComposerRecoveryNotice recovery={queries.recovery} />
          </div>
        )}
        {current && !composing && (
          // No composer here: the recovery line sits above the join notice,
          // in the gap the history leaves above it.
          <div
            className="pointer-events-none absolute inset-x-0 z-10 flex justify-center"
            style={{
              bottom: channelNotice
                ? `calc(${joinNoticeHeight}px - var(--space-3))`
                : 0,
            }}
          >
            <ComposerRecoveryNotice recovery={queries.recovery} floating />
          </div>
        )}
        {current && channelNotice && (
          <ChannelJoinNotice
            key={`join:${current.id}`}
            ready={contentReadyChannel === current.id}
            showArchivedWhileLoading={!solo}
            channelId={current.id}
            archived={!!current.archived}
            archivedMessage={!solo ? archivedMessage : undefined}
            place={solo ? "chat" : "channel"}
            guest={current.viewerRole === "guest"}
            joinRole={current.joinRole}
            lifecycle={queries.channelLifecycle}
            joinable={
              !current.archived &&
              (current.channelType === "stream" ||
                current.channelType === "forum" ||
                (current.channelType === "solo" &&
                  current.joinRole === "guest"))
            }
            onJoin={() => setJoiningChannel(current.id)}
            onHeightChange={setJoinNoticeHeight}
          >
            {current.archived && !solo && handoff && (
              <ChannelUnarchiveButton
                channel={current}
                session={queries}
                unarchive={(trigger) => unarchive(current, trigger)}
              />
            )}
          </ChannelJoinNotice>
        )}
      </section>
      {!cached && (
        <LiveStatus
          live={queries.live}
          recovery={queries.recovery}
          channelId={current?.id}
          partialRoster={list.coverage === "partial"}
          // Recovery removes the focused retry control. Hand focus on
          // explicitly; previews have no composer, so use their history.
          onRecovered={
            current
              ? () => {
                  if (channelNotice) {
                    const history = historyContainer.current;
                    const target =
                      history?.querySelector<HTMLElement>(
                        "[data-message-scroller]",
                      ) ?? history;
                    target?.focus({ preventScroll: true });
                  } else {
                    setComposerFocus((value) => value + 1);
                  }
                }
              : undefined
          }
        />
      )}
      {current &&
        !current.archived &&
        current.viewerRole !== "guest" &&
        (!current.readOnly || current.cached) && (
          <ConversationComposer
            key={`composer:${current.id}`}
            onFocusedRemoval={focusArchivedHistory}
            // Another main tab covers it while it stays mounted.
            shown={secondary.selectedMain === "conversation"}
            autoFocus={
              // Remote unarchive restores controls within the reader's current visit.
              !(continuingVisit && committedVisit.current?.archived) &&
              // Conversion remounts the body, but isn't a new conversation opening.
              // Its dialog hands off focus after closing and releasing modality.
              !(
                continuingVisit &&
                committedVisit.current?.channelType === "solo" &&
                current.channelType !== "solo"
              ) &&
              !current.readOnly &&
              (openingFocus === "composer"
                ? composerOwnsOpening && !navigation?.interrupted
                : openingFocus !== "preserve" &&
                  !requestedMessage &&
                  !requestedThread &&
                  !routedThread)
            }
            trailingTool={
              solo ? (
                <WorkspaceControl session={queries} channelId={current.id} />
              ) : undefined
            }
            workspace={
              filed && fresh
                ? {
                    preferences: queries.sidebarPreferences,
                    choose: (id) =>
                      void filed
                        .file(id || undefined)
                        .catch((reason: unknown) =>
                          notify(
                            reason instanceof Error
                              ? reason.message
                              : String(reason),
                            "error",
                          ),
                        ),
                  }
                : undefined
            }
            onSend={onComposerSend}
            onCommand={handleCommand}
            focusRequest={pendingComposerFocus ?? 0}
          />
        )}
      {inlineThread && current && (
        <InlineThreadSheet
          key={
            resolvedInline.current?.root === inlineThread
              ? resolvedInline.current.key
              : inlineThread
          }
          session={queries}
          channelId={inlineChannelId ?? current.id}
          channel={linkedInlineThread ? inlineView?.channel : current}
          linked={
            linkedInlineThread && inlineChannelId
              ? {
                  scope,
                  extensions,
                  // Its links open as a thread tab's do, beside the thread.
                  openLink: (url, origin) =>
                    openLink(url, {
                      ...origin,
                      channelId: inlineChannelId,
                      fromThread: true,
                    }),
                  canOpenLink,
                }
              : undefined
          }
          parent={(linkedInlineThread && inlineView?.parent) || undefined}
          rootId={inlineThread}
          messageId={addressed?.inlineMessage}
          linkNavigation={inlineLinkNavigation}
          // Drawn behind the person's choice, it leaves focus where they put it.
          revealsFocus={!inlineBehindChoice}
          composerOpening={
            openingFocus === "composer" &&
            inlineThread === requestedInline &&
            !inlineBehindChoice
              ? navigation
              : undefined
          }
          // A layer over the thread grows the thread to fit it.
          tall={
            !!layerTarget &&
            layerTarget.rootId === inlineThread &&
            (layerTarget.channelId ?? currentId) === inlineChannelId
          }
          seen={seen}
          close={() => closeInline(inlineThread)}
          moveToTab={() => moveInlineToTab(inlineThread)}
          onResolvedRoot={(root) => resolveInlineRoot(inlineThread, root)}
        />
      )}
      {current && <LayerReader channelId={current.id} />}
      {heldThread && routedThread?.navigation === heldThread && (
        <ThreadLinkOffer
          key={heldThread.openingId}
          session={queries}
          confirmed={!!confirmedChannel("thread", current, viewer)}
          channelId={routedThread.channelId}
          messageId={routedThread.messageId}
          threadRootId={routedThread.rootId}
          navigation={heldThread}
          onSettled={releaseThread}
        />
      )}
    </div>
  );
  const pinsPanel = available.find(
    (panel) => panel.key === "buzz.channels/pins",
  );
  const openPinnedMessagesNow = (channelId: string, trigger: HTMLElement) => {
    const connection = relay.snapshot();
    if (
      !pinsPanel ||
      !drawerContext ||
      channelId !== drawerContext.channelId ||
      connection.status !== "ready" ||
      connection.scope !== drawerContext.scope ||
      connection.session !== queries ||
      !panels.snapshot().includes(pinsPanel) ||
      !mounted.current ||
      destination.current.navigation?.signal.aborted
    )
      return;
    panelTrigger.current = trigger;
    open(
      {
        panel: pinsPanel,
        channelId,
        target: channelId,
        channelContext: drawerContext,
      },
      true,
      "side",
    );
  };
  // A memoized callback keeps the render scope that made it alive, and that
  // scope holds the render's other memoized callbacks. Remade on its own
  // deps, this one chained every earlier render's scope together, and with
  // them each closed tab's portal host and its listeners. One stable callback
  // reading the latest render keeps a single scope instead.
  const openPinnedMessagesRef = useRef(openPinnedMessagesNow);
  useInsertionEffect(() => {
    openPinnedMessagesRef.current = openPinnedMessagesNow;
  });
  const openPinnedMessages = useCallback(
    (channelId: string, trigger: HTMLElement) =>
      openPinnedMessagesRef.current(channelId, trigger),
    [],
  );
  const pinnedMessages = useMemo(
    () =>
      pinsPanel && drawerContext
        ? { channelId: drawerContext.channelId, open: openPinnedMessages }
        : undefined,
    [drawerContext, openPinnedMessages, pinsPanel],
  );
  const workspace = (
    <div
      data-channel-workspace={currentId ?? ""}
      data-reading-thread={readingThread ? "" : undefined}
      data-companion={companion ? "" : undefined}
      // Entering a channel shows its own dock without animating the split, so
      // its new timeline measures its final width and reuses saved geometry.
      data-instant-split={instantSplit ? "" : undefined}
      ref={split.ref}
      style={split.style}
      className={`${styles.board} ${panelStyles.splitMotion}`}
    >
      {current && membersOpen && (
        <ChannelMembersDialog
          key={current.id}
          session={queries}
          channelId={current.id}
          communities={communities}
          // Routed Members is a navigation visit; without a navigator it is local.
          visit={!!navigator}
          close={() => setMembersOpen(false)}
          trigger={
            membersTrigger.current?.isConnected
              ? membersTrigger
              : membersHeaderTrigger
          }
          {...(agents ? { agents } : {})}
          {...memberLinks}
        />
      )}
      <Panel
        as="article"
        flat
        ref={conversation}
        aria-label="Conversation"
        data-overlay-boundary=""
        data-solo-focus-pane={solo ? "" : undefined}
        inert={covered}
        aria-hidden={covered || undefined}
        onFocus={(event) => {
          paneFocus.current = event.target;
        }}
        onBlur={(event) => {
          // A removed element or an unfocused window leaves no new target.
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            paneFocus.current = undefined;
        }}
      >
        <div
          className={`${styles.conversation}${solo ? ` ${styles.soloConversation}` : ""}`}
          style={
            {
              "--channel-preview-inset": channelNotice
                ? `calc(${joinNoticeHeight}px + var(--space-3))`
                : "0px",
            } as React.CSSProperties
          }
          data-attachment-drop-zone=""
        >
          {composingMessage ? (
            <LiveNewMessage
              intent={messageDraft?.intent}
              workspace={messageDraft?.workspace}
              starred={messageDraft?.starred}
              host={{ relay, panels, navigation: navigator }}
              session={queries}
              scope={scope}
              visit={navigation}
              extensions={extensions}
              onPreparing={(pubkeys) => handoff?.prepareDm(pubkeys)}
              onOpenThread={openChannelThread}
              onStarted={(channelId, id) => {
                handoff?.clearPreparingDm();
                if (behindSettings()) return;
                setSent({ channelId, id });
                select(channelId);
              }}
            />
          ) : draft?.linked && !linkedSource ? (
            <EmptyState
              icon={<ChatCircleIcon />}
              title="Draft unavailable"
              description="This linked chat draft is unavailable. Start again from its source."
            />
          ) : draft ? (
            <SoloDraft
              key={JSON.stringify([
                draft.project,
                draft.starred,
                draft.agent,
                draft.linked,
                draft.region,
                draft.draft,
                retiredSoloDraft.generation,
              ])}
              linkedId={draft.linked}
              region={draft.region}
              draft={draft.draft}
              source={linkedSource}
              visit={navigation}
              focusRequest={
                navigation?.focus === "preserve" ||
                (retiredSoloDraft.generation > 0 &&
                  retiredSoloDraft.signal === navigation?.signal)
                  ? 0
                  : (navigation?.signal ?? 0)
              }
              agent={draft.agent}
              projectId={draft.project}
              starred={draft.starred}
              session={queries}
              scope={scope}
              extensions={extensions}
              onStarted={(channelId) => {
                if (!behindSettings()) select(channelId);
                else
                  setRetiredSoloDraft(({ generation }) => ({
                    generation: generation + 1,
                    signal: navigation?.signal,
                  }));
              }}
              onFailed={(channelId, message, retry, abandon) => {
                notify(
                  message,
                  "error",
                  retry
                    ? {
                        label: "Retry restoring message",
                        onClick: () => void retry(),
                        timeout: Infinity,
                        onDismiss: abandon,
                      }
                    : undefined,
                );
                // A failure behind Settings must not navigate away from it.
                if (
                  showing.current === channelId &&
                  navigator &&
                  !behindSettings()
                )
                  // The chat was never made: its draft takes its place.
                  void navigator.open(soloDraftTarget(scope, draft), {
                    replace: true,
                  });
              }}
            />
          ) : (
            <>
              {current && solo ? (
                <SoloHeading
                  chatMenus={chatMenus}
                  key={`${current.id}:${navigation?.entryId ?? ""}`}
                  session={queries}
                  scope={scope}
                  channel={current}
                  navigator={navigator}
                  signal={navigation?.signal}
                  {...memberLinks}
                  registerOpeners={registerSoloOpeners.main}
                  onConvert={(trigger) =>
                    setConversion({
                      channelId: current.id,
                      navigation,
                      trigger,
                    })
                  }
                  onLifecycle={(action, trigger) =>
                    chooseLifecycle(current, action, trigger)
                  }
                  onMove={(move) => trackSoloMove(current.id, move)}
                  paneToggle={
                    hasChannelPanel &&
                    !showingChannelPanel && (
                      <span className={panelStyles.paneToggle}>
                        <IconButton
                          hint="familiar"
                          ref={splitTrigger}
                          data-tab-pane-toggle=""
                          size="toolbar"
                          aria-label="Toggle tab pane"
                          title="Open tab pane"
                          aria-expanded={false}
                          icon={<SidebarRightIcon size="1rem" />}
                          onClick={() => tabState.setPaneOpen(true)}
                        />
                      </span>
                    )
                  }
                >
                  {drawer.launchers}
                </SoloHeading>
              ) : null}
              {solo ? (
                body
              ) : (
                <div className={styles.mainWorkspace}>
                  {/* A floating dock covers these tabs but keeps them mounted, so they count as hidden. */}
                  <PaneShownScope shown={!covered}>
                    <PanelWorkspace
                      main
                      tabMenu={tabMenu}
                      drag={secondary.drag.main}
                      label="Channel tabs"
                      identity={
                        current &&
                        channelHeaderMenu(
                          membersHeaderTrigger,
                          <ChannelHeaderIdentity
                            session={queries}
                            channelId={current.id}
                            name={current.name}
                            access={memberAccess(current)}
                            ref={membersHeaderTrigger}
                            aria-expanded={membersOpen}
                            onClick={(event) =>
                              openMembers(event.currentTarget)
                            }
                          />,
                        )
                      }
                      focusOnMount={false}
                      adoptSelection={preservedVisit}
                      value={secondary.selectedMain}
                      select={(id) =>
                        tabState.selectMain(
                          id === "conversation" ? undefined : id,
                        )
                      }
                      actions={
                        <>
                          {drawer.launchers}
                          {channelHeaderMenu(settingsTrigger)}
                          {current &&
                            hasChannelPanel &&
                            !showingChannelPanel && (
                              <span className={panelStyles.paneToggle}>
                                <IconButton
                                  hint="familiar"
                                  ref={splitTrigger}
                                  data-tab-pane-toggle=""
                                  size="toolbar"
                                  aria-label="Toggle tab pane"
                                  title={
                                    showingChannelPanel
                                      ? "Close tab pane"
                                      : "Open tab pane"
                                  }
                                  aria-expanded={!!showingChannelPanel}
                                  onClick={() =>
                                    tabState.setPaneOpen(!showingChannelPanel)
                                  }
                                  icon={
                                    <SidebarRightIcon
                                      size="1rem"
                                      aria-hidden="true"
                                    />
                                  }
                                />
                              </span>
                            )}
                        </>
                      }
                      items={[
                        {
                          id: "conversation",
                          label: current?.name ?? "Channels",
                          icon: <CurrentChannelIcon size="1rem" />,
                          content: (
                            <div
                              ref={channelConversation}
                              className={styles.conversation}
                            >
                              {body}
                            </div>
                          ),
                        },
                        ...secondary.mainItems,
                      ]}
                    />
                  </PaneShownScope>
                </div>
              )}
              {drawer.content}
            </>
          )}
        </div>
      </Panel>
      {conversion &&
        conversion.channelId === currentId &&
        conversion.navigation === navigation && (
          <ConvertToChannel
            session={queries}
            id={conversion.channelId}
            signal={conversion.navigation?.signal}
            close={() => setConversion(undefined)}
            onConverted={() => {
              setComposerFocus((value) => value + 1);
            }}
            finalFocus={() =>
              conversion.navigation?.signal.aborted
                ? false
                : conversion.trigger?.isConnected
                  ? conversion.trigger
                  : (settingsTrigger.current ?? false)
            }
          />
        )}
      {secondary.drag.feedback}
      {secondary.hosts}
      <p role="status" className="sr-only">
        {secondary.announcement}
      </p>
      <PanelDock
        open={docked}
        keepMounted={
          tabState.entries.length > 0 ||
          (!!hasPanel && !tabState.paneOpen) ||
          (!!hasPanel && !!fullscreenMedia)
        }
        className={styles.panelStack}
        resizeHandle={split.handle}
      >
        {hasPanel && (
          <>
            {hasChannelPanel && (settings || secondary.items.length > 0) && (
              <div
                className={styles.retainedPanel}
                hidden={!!companion && !showingChannelPanel}
              >
                <Panel as="div" flat joined>
                  <PaneShownScope shown={!companion || !!showingChannelPanel}>
                    <PanelWorkspace
                      key={currentId}
                      actions={
                        <IconButton
                          hint="familiar"
                          data-tab-pane-toggle=""
                          data-highlight-expanded="false"
                          variant="subtle"
                          size="toolbar"
                          aria-label="Toggle tab pane"
                          title="Close tab pane"
                          aria-expanded={true}
                          onClick={secondary.closePane}
                          icon={
                            <SidebarRightIcon size="1rem" aria-hidden="true" />
                          }
                        />
                      }
                      tabMenu={tabMenu}
                      drag={secondary.drag.side}
                      value={selectedTab}
                      focusOnMount={
                        !membersOpen &&
                        // A thread opened behind the person's choice leaves
                        // focus where they put it.
                        !(
                          routedThread &&
                          supersededThread.current === routedThread.navigation
                        ) &&
                        (continuingVisit || !!routedThread)
                      }
                      select={selectPanelTab}
                      items={[
                        ...(settings
                          ? [
                              {
                                id: "settings",
                                label: "Channel settings",
                                icon: <GearIcon size="1rem" />,
                                close: closeSettings,
                                content: settingsContent,
                              },
                            ]
                          : []),
                        ...secondary.items,
                      ]}
                    />
                  </PaneShownScope>
                </Panel>
              </div>
            )}
            {hasChannelPanel && drawer.side && (
              <div
                className={styles.retainedPanel}
                hidden={
                  showingSettings || (!!companion && !showingChannelPanel)
                }
              >
                {drawer.side}
              </div>
            )}
            {companion && (
              <div key="companion" className={styles.companion}>
                {companion}
              </div>
            )}
          </>
        )}
      </PanelDock>
    </div>
  );
  return (
    // The review reads thread-tab links like the workspace.
    <LinkThreadTabContext value={openLinkedThread}>
      <LayerAddressContext value={layerAddress}>
        <ConversationChannel
          session={queries}
          scope={scope}
          extensions={extensions}
          channel={current}
          navigation={navigator}
          renderDialogs
          interactions={{
            onOpenLink: openLink,
            canOpenLink,
            onOpenMediaReview: openMediaReview,
          }}
          mediaReview={
            showingMediaReview && {
              ...showingMediaReview,
              restoreFocus: mediaReviewTrigger,
              close: () => setMediaReview(undefined),
            }
          }
        >
          <OpenPinnedMessagesContext value={pinnedMessages}>
            {workspace}
          </OpenPinnedMessagesContext>
        </ConversationChannel>
      </LayerAddressContext>
      {soloMoveNotices}
    </LinkThreadTabContext>
  );
}

export function mediaReviewForDestination<
  T extends { channelId: string; entryId?: string | undefined },
>(
  review: T | undefined,
  channelId: string | undefined,
  entryId: string | undefined,
): T | undefined {
  return review &&
    review.channelId === channelId &&
    (review.entryId === undefined || review.entryId === entryId)
    ? review
    : undefined;
}

/** A DM tab shows the other participant in a 1rem slot, so it asks for the
 * relay thumbnail message rows already loaded rather than the original. */
export function ConversationIcon({
  item,
  picture,
  media,
}: {
  item: Pick<ChannelSummary, "name" | "channelType" | "private">;
  picture: string | undefined;
  media: RelaySession["media"];
}) {
  const Icon = channelIcon(item);
  return item.channelType === "dm" ? (
    <span className={tabStyles.icon}>
      <Avatar
        alt=""
        fallback={item.name}
        size="fill"
        src={avatarMedia(picture, media)}
      />
    </span>
  ) : (
    <Icon size="1rem" />
  );
}
