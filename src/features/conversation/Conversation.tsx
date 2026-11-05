import { hostComposerProvenance } from "../messages/mention-draft";
import { ActivityIndicatorPresentation } from "./typing-presentation";
import { conversationKindOf } from "./conversation-kind";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { ChannelSummary } from "../relay/contracts";
import {
  ChannelTimeline,
  type ChannelTimelineProps,
} from "../messages/ChannelTimeline";
import {
  MessageComposer,
  type MessageComposerProps,
} from "../messages/MessageComposer";
import {
  MessageManagement,
  MessageManagementStatus,
} from "../messages/MessageManagement";
import { MediaReviewViewer } from "../messages/MediaReviewViewer";
import { ForwardMessageProvider } from "../messages/ForwardMessage";
import { ThreadPanel, type ThreadPanelProps } from "../messages/ThreadPanel";
import type { Navigation } from "../navigation/controller";
import { ComposerScopeProvider } from "../messages/composer-overlay";
import { useListedChannel } from "../relay/listed-channel";
import type { ConversationKind } from "./contracts";
import { ownSolo } from "../solo/labels";
import { useSoloHasPeople } from "../solo/people";
import {
  ConversationHost,
  type ConversationHostServices,
  type ConversationInteractions,
} from "./ConversationHost";

/** Everything a reader or composer needs from its channel, supplied once,
 * including the Solo policy, so no view can open a chat under other rules. */
type Conversation = Pick<
  ThreadPanelProps,
  "session" | "scope" | "channelId" | "channelName" | "extensions"
> &
  ConversationInteractions & {
    soloConversation: boolean;
    ownSoloConversation: boolean;
    /** For details policies, from the same relay-confirmed channel; unset
     * until its type is known. */
    conversationKind: ConversationKind | undefined;
  };
type Shared = keyof Conversation;
/** Pages supply only their own policy, and may relabel the channel. */
type Own<P> = Omit<P, Shared> &
  Partial<Pick<P, Extract<keyof P, "channelName">>>;

/** A page's open review; the scope supplies its conversation. */
export type MediaReview = Pick<
  ComponentProps<typeof MediaReviewViewer>,
  | "messageId"
  | "attachment"
  | "initialAttachments"
  | "initialTime"
  | "hasComments"
  | "restoreFocus"
  | "close"
>;

/** A fullscreen review that opens over its page and returns focus to its
 * opener. */
export function useMediaReview() {
  const [media, setMedia] =
    useState<Omit<MediaReview, "restoreFocus" | "close">>();
  const trigger = useRef<HTMLElement | null>(null);
  // Stable, so memoized rows reading it do not re-render with the page.
  const open = useCallback<ConversationInteractions["onOpenMediaReview"]>(
    (
      messageId,
      attachment,
      initialTime,
      hasComments = false,
      initialAttachments,
    ) => {
      trigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setMedia({
        messageId,
        attachment,
        initialTime,
        hasComments,
        initialAttachments,
      });
    },
    [],
  );
  const review: MediaReview | undefined = media && {
    ...media,
    restoreFocus: trigger,
    close: () => setMedia(undefined),
  };
  return { open, review };
}

const Context = createContext<Conversation | undefined>(undefined);
export function useConversation() {
  const value = useContext(Context);
  if (!value)
    throw new Error("Conversation readers need a ConversationChannel");
  return value;
}

type ChannelProps = Pick<Conversation, "session" | "scope" | "extensions"> & {
  /** Absent while a page has no selected channel; readers need one. */
  channel?:
    | {
        id: string;
        name: string;
        channelType?: ChannelSummary["channelType"] | undefined;
        /** Decides whether this is the viewer's own Solo chat; see ownSolo. */
        creator?: ChannelSummary["creator"] | undefined;
      }
    | undefined;
  /** Presentation name, when the page labels the channel differently. */
  channelName?: string | undefined;
  /** Whether the channel visit marks it read; see MessageManagement. */
  active?: boolean | undefined;
  children: ReactNode;
} & (
    | {
        interactions: ConversationInteractions;
        /** Enables conversation-level message actions such as forwarding. */
        navigation?: Navigation | undefined;
        /** True for the page-level workspace that renders action dialogs. */
        renderDialogs?: boolean | undefined;
        /** The page owns when a review opens and retires. */
        mediaReview?: MediaReview | undefined;
        host?: undefined;
      }
    | {
        /** Pages without their own placement use the shared dialog host. */
        host: ConversationHostServices;
        /** Overlays belong to one thread; recovery spans the channel. */
        threadId?: string | undefined;
        navigation?: undefined;
        renderDialogs?: undefined;
        interactions?: undefined;
        mediaReview?: undefined;
      }
  );

/** Shared message-action providers for every conversation surface. Add new
 * conversation-scoped menu action providers here so Channels, Activity, Bestie
 * and embedded conversations stay in parity. */
export function ConversationActionProviders({
  session,
  scope,
  navigation,
  extensions,
  renderDialogs = false,
  children,
}: Pick<Conversation, "session" | "scope" | "extensions"> & {
  navigation?: Navigation | undefined;
  renderDialogs?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <ForwardMessageProvider
      session={session}
      scope={scope}
      navigation={navigation}
      extensions={extensions}
      renderDialog={renderDialogs}
    >
      {children}
    </ForwardMessageProvider>
  );
}

/** One channel's editing recovery, visit and interactions for every reader in it. */
export function ConversationChannel(props: ChannelProps) {
  const { session, scope, extensions, channel, active, children } = props;
  const navigation = props.host ? props.host.navigation : props.navigation;
  const channelName = props.channelName ?? channel?.name ?? "";
  // While the channel is open the profile cache keeps room for its whole roster
  // on top of its base; leaving gives the room back after a short hold. A
  // retained tab in the background and a preview that does not visit the
  // channel hold none.
  const members = useListedChannel(
    session.channels,
    channel?.id,
    (listed) => listed?.members?.length ?? 0,
  );
  const held = active === false ? 0 : members;
  const { profiles } = session;
  // A layout effect runs before every passive effect in the commit, so a child
  // such as the mention menu reads the grown limit when the roster arrives.
  useLayoutEffect(
    () => (held ? profiles.reserve?.(held) : undefined),
    [profiles, held],
  );
  // One stable element, so selecting a channel never remounts the page below.
  const provide = (
    interactions: ConversationInteractions,
    review = props.mediaReview,
  ) => (
    <Provider
      session={session}
      scope={scope}
      extensions={extensions}
      channel={channel}
      channelName={channelName}
      interactions={interactions}
      shown={active !== false}
    >
      <ConversationActionProviders
        session={session}
        scope={scope}
        navigation={navigation}
        extensions={extensions}
        renderDialogs={props.renderDialogs}
      >
        {children}
      </ConversationActionProviders>
      {review && <ConversationMediaReview {...review} />}
    </Provider>
  );
  return (
    <MessageManagement
      session={session}
      channelId={channel?.id}
      active={active}
    >
      {props.host ? (
        <>
          {/* Dialog-hosted pages have no layout of their own for recovery. */}
          <MessageManagementStatus />
          {channel && (
            <ConversationHost
              key={props.threadId}
              host={props.host}
              session={session}
              scope={scope}
              channelId={channel.id}
              channelName={channelName}
              threadId={props.threadId}
            >
              {provide}
            </ConversationHost>
          )}
        </>
      ) : (
        provide(props.interactions)
      )}
    </MessageManagement>
  );
}

/** Rows are memoized; the environment changes only with its parts. */
function Provider({
  children,
  session,
  scope,
  extensions,
  channel,
  channelName,
  interactions: { onOpenLink, canOpenLink, onOpenMediaReview },
  shown,
}: Pick<ChannelProps, "session" | "scope" | "extensions" | "channel"> & {
  channelName: string;
  interactions: ConversationInteractions;
  /** Whether the conversation is on screen, for the dialogs its rows open. */
  shown: boolean;
  children: ReactNode;
}) {
  const id = channel?.id;
  const soloConversation = channel?.channelType === "solo";
  const conversationKind = conversationKindOf(channel?.channelType);
  const ownSoloConversation = ownSolo(channel, session.viewer);
  const value = useMemo(
    () =>
      id
        ? {
            session,
            scope,
            extensions,
            channelId: id,
            channelName,
            soloConversation,
            ownSoloConversation,
            conversationKind,
            onOpenLink,
            canOpenLink,
            onOpenMediaReview,
          }
        : undefined,
    [
      session,
      scope,
      extensions,
      id,
      channelName,
      soloConversation,
      ownSoloConversation,
      conversationKind,
      onOpenLink,
      canOpenLink,
      onOpenMediaReview,
    ],
  );
  return (
    <Context.Provider value={value}>
      {/* The conversation's own view; a thread view starts its own. */}
      <ComposerScopeProvider shown={shown}>
        <ActivityIndicatorPresentation>
          {children}
        </ActivityIndicatorPresentation>
      </ComposerScopeProvider>
    </Context.Provider>
  );
}

function ConversationMediaReview(props: MediaReview) {
  const {
    session,
    scope,
    channelId,
    channelName,
    extensions,
    onOpenLink,
    canOpenLink,
  } = useConversation();
  return (
    <MediaReviewViewer
      session={session}
      scope={scope}
      channelId={channelId}
      channelName={channelName}
      extensions={extensions}
      onOpenLink={onOpenLink}
      canOpenLink={canOpenLink}
      {...props}
    />
  );
}

export function ConversationThread(props: Own<ThreadPanelProps>) {
  return <ThreadPanel {...useConversation()} {...props} />;
}

export function ConversationTimeline(
  props: Own<Omit<ChannelTimelineProps, "queries">>,
) {
  const {
    session,
    soloConversation,
    ownSoloConversation: _,
    ...shared
  } = useConversation();
  // Solo agents answer at top level: show existing threads, start none.
  return (
    <ChannelTimeline
      queries={session}
      viewer={session.viewer}
      startsThreads={!soloConversation}
      {...shared}
      {...props}
    />
  );
}

export function ConversationComposer(props: Own<MessageComposerProps>) {
  const {
    onOpenMediaReview: _,
    conversationKind: _kind,
    ...shared
  } = useConversation();
  // Alone, a Solo chat addresses agents; shared, it is a conversation.
  const withPeople = useSoloHasPeople(
    shared.session,
    shared.channelId,
    shared.soloConversation,
  );
  return (
    <MessageComposer
      evidenceOwner={hostComposerProvenance}
      {...shared}
      {...(shared.soloConversation
        ? {
            label: withPeople
              ? "Message this conversation"
              : "Message your agents",
          }
        : {})}
      chatPresentation={shared.ownSoloConversation}
      requireMention={shared.soloConversation}
      {...props}
    />
  );
}
