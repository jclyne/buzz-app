import type { ChatIcon } from "../../features/conversation/service";
import type { Navigation } from "../../features/navigation/controller";
import { UserStatusDisplay } from "../../features/user-status/StatusDisplay";
import {
  memo,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import {
  MenuTrigger,
  type MenuHandle,
} from "../../shared/design-system/ui/Menu";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import type { ChannelSummary, Profile } from "../../features/relay/contracts";
import type { RelaySession } from "../../features/relay/session";
import { useLiveChannelSummary } from "../../features/relay/react";
import {
  ClockIcon,
  DotsThreeIcon,
} from "../../shared/design-system/icons/index";
import { channelIcon } from "../../features/channels/channel-icon";
import { ChannelActivityPopover } from "./ChannelActivityPopover";
import { channelDurationLabel } from "./ChannelDurationField";
import { ChatSharedMark, soloSharedMarkId } from "./ChatSharedMark";
import { ChannelSidebarRow } from "./ChannelSidebarRow";
import { ChannelSidebarTile } from "./ChannelSidebarTile";
import { SidebarCardDisplayContext } from "./SidebarCardDisplay";
import { DmTypingBadge } from "./DmTypingBadge";
import { usePresenceStatus } from "../../features/presence/react";
import { UnreadBadge, UnreadCount, ordinaryUnread } from "./UnreadBadge";
import {
  useConfirmedMute,
  useNeedsYou,
} from "../../features/relay/useNeedsYou";
import { SoloChatTitle } from "../../features/solo/SoloChatTitle";
import { useWorkingAgents } from "./useWorkingAgents";
import { WorkingAgentsBadge } from "./WorkingAgentsBadge";
import styles from "./Channels.module.css";
import { SidebarRowRenderer } from "../../features/channel-navigation/SidebarRowRenderer";
import { TeamRowChannelGroup } from "../../features/channel-navigation/RegionChannelGroup";
import { ContributionBoundary } from "../../features/conversation/ContributionBoundary";
import {
  pluginRowSectionKey,
  sidebarRow,
  type RegisteredSidebarRows,
} from "../../features/channel-navigation/sidebar-rows-service";
import { avatarMedia } from "../../shared/avatar-source";
import { dmIdentity } from "../../features/identity-names/participant-order";
import {
  sidebarHome,
  sidebarRowKind,
  type SidebarRowKind,
} from "./sidebar-sections";

type ItemProps = {
  chatIcon?: ChatIcon["component"] | undefined;
  rowContributions?: readonly RegisteredSidebarRows[] | undefined;
  onHiddenChange?: ((id: string, hidden: boolean) => () => void) | undefined;
  channel: ChannelSummary;
  /** The agents a DM's name leaves out, listed after it. */
  dmAgents?: string | undefined;
  profile?: Profile | undefined;
  session: RelaySession;
  working: boolean;
  selected: string | undefined;
  /** Just moved here: its card keeps it in view past the edge. */
  held?: boolean | undefined;
  onSelect: (id: string) => void;
  navigation?: Navigation | undefined;
  onRename?: ((id: string) => boolean) | undefined;
  pendingClick?:
    | RefObject<ReturnType<typeof setTimeout> | undefined>
    | undefined;
  onOpenThread: (channelId: string, messageId: string, rootId: string) => void;
  onOpenMessage: (channelId: string, messageId: string) => void;
  onOpenWorkingAgent?: (
    channelId: string,
    agent: string,
    messageId: string | undefined,
  ) => void;
  onOpenAgentActivity?: (
    channelId: string,
    agent: string,
    messageId: string | undefined,
  ) => void;
  onHideDm?: (id: string) => void;
  menuEnabled?: boolean;
  sectionKey?: string | undefined;
  /** Frames the select surface alone, like the context menu. */
  selectFrame?:
    | ComponentType<{
        channelId: string;
        sectionKey: string;
        rowKind: SidebarRowKind;
        children: ReactNode;
      }>
    | undefined;
  onOpenMenu?: (
    channel: ChannelSummary,
    sectionKey: string,
    anchor?: HTMLElement,
  ) => void;
  actionsMenuHandle?: MenuHandle<unknown> | undefined;
  actionsMenuOpen?: boolean;
  menuOpen?: boolean;
};

// Keep the row mounted as activity starts and stops; only its subscriptions change.
export const ChannelSidebarItem = memo(function ChannelSidebarItem(
  props: ItemProps,
) {
  const { channel, session, working } = props;
  const muted = useConfirmedMute(session, channel.id);
  const { agents, agentProfiles, waiting } = useWorkingAgents(
    session,
    channel.id,
    working,
  );
  const solo = channel.channelType === "solo";
  // Solo is bold for any unread, as a DM is, and for anything that needs you:
  // its row has no count, so bold is the only cue the edge pill can lead to.
  const backlog = useOrdinaryUnread(
    session,
    channel.id,
    channel.channelType === "dm" || solo,
    muted,
  );
  const needs = useNeedsYou(session, channel.id);
  const ordinary = backlog || (solo && needs.waiting);
  return (
    <ChannelSidebarItemCore
      {...props}
      agents={agents}
      agentProfiles={agentProfiles}
      waiting={waiting}
      ordinary={ordinary}
      muted={muted}
    />
  );
});

/** Only the boolean the row styles on; counts and thread activity stay in the badge. */
function useOrdinaryUnread(
  session: RelaySession,
  channelId: string,
  dm: boolean,
  muted: boolean,
) {
  const target = useMemo(
    () => ({ kind: "channel" as const, channelId }),
    [channelId],
  );
  const subscribe = useCallback(
    (listener: () => void) => session.unread.subscribe(target, listener),
    [session, target],
  );
  const get = useCallback(
    () => ordinaryUnread(session.unread.snapshot(target), dm, muted),
    [session, target, dm, muted],
  );
  return useSyncExternalStore(subscribe, get, get);
}

function ChannelSidebarItemCore({
  rowContributions,
  chatIcon: ChatIconComponent,
  onHiddenChange,
  channel,
  dmAgents,
  profile,
  session,
  selected,
  held,
  onSelect,
  navigation,
  onRename,
  pendingClick,
  onOpenThread,
  onOpenMessage,
  onOpenWorkingAgent,
  onOpenAgentActivity,
  onHideDm,
  menuEnabled,
  sectionKey,
  selectFrame: SelectFrame,
  onOpenMenu,
  actionsMenuHandle,
  actionsMenuOpen = false,
  menuOpen = false,
  agents,
  agentProfiles,
  waiting,
  ordinary,
  muted,
}: ItemProps & {
  waiting: boolean;
  agents: readonly string[];
  agentProfiles: ReadonlyMap<string, Profile>;
  ordinary: boolean;
  muted: boolean;
}) {
  const dm =
    channel.channelType === "dm"
      ? dmIdentity(channel.participants ?? [])
      : undefined;
  const peer = dm && "face" in dm ? dm.face : undefined;
  const presence = usePresenceStatus(peer ? session.presence : undefined, peer);
  const menuLabel = `Actions for ${channel.name}`;
  const channelActions = sidebarHome(channel) === "channels";
  const rowActionKind =
    menuEnabled &&
    actionsMenuHandle &&
    sectionKey &&
    (channelActions || channel.channelType === "solo")
      ? channelActions
        ? ("channel" as const)
        : ("solo" as const)
      : undefined;
  // Each row keeps only a detached trigger bound to the sidebar's shared
  // MenuRoot, preserving native keyboard focus without per-row roots/popups.
  const menuAction = useMemo(
    () =>
      rowActionKind &&
      actionsMenuHandle && (
        <MenuTrigger
          handle={actionsMenuHandle}
          render={(props) => (
            <IconButton
              {...props}
              variant="bare"
              size="compact"
              aria-label={menuLabel}
              data-channel-row-action={channelActions ? "" : undefined}
              data-solo-row-action={channelActions ? undefined : ""}
              data-row-action-channel={channel.id}
              data-row-action-section={sectionKey}
              icon={<DotsThreeIcon size={15} strokeWidth={2.5} />}
            />
          )}
        />
      ),
    [
      rowActionKind,
      actionsMenuHandle,
      channelActions,
      channel.id,
      sectionKey,
      menuLabel,
    ],
  );
  const Icon = channelIcon(channel);
  const tiled = useContext(SidebarCardDisplayContext) === "icons";
  const solo = channel.channelType === "solo";
  // The row greys the agents after the name, which plain text can't, so its
  // accessible name and its tile's tooltip say so in words.
  const dmAgentsLabel =
    channel.channelType === "dm" && dmAgents
      ? `${channel.name}, with agents ${dmAgents}`
      : undefined;
  const plainRow = (
    <ChannelSidebarRow
      channel={channel}
      tile={
        tiled && (
          <ChannelSidebarTile
            channel={channel}
            profile={profile}
            presence={presence === "unknown" ? undefined : presence}
            session={session}
          />
        )
      }
      title={
        channel.channelType === "solo" ? (
          // Incoming renames animate; a rename saved here shows at once.
          <SoloChatTitle
            key={channel.id}
            channelId={channel.id}
            title={channel.name}
            details={session.channelDetails}
          />
        ) : dmAgentsLabel ? (
          <>
            <span className="sr-only">{dmAgentsLabel}</span>
            <span aria-hidden="true">
              {channel.name}
              <span className={styles.dmAgents}>, {dmAgents}</span>
            </span>
          </>
        ) : undefined
      }
      tooltip={dmAgentsLabel}
      menuAction={menuAction}
      rowActionKind={rowActionKind}
      actionMenuOpen={actionsMenuOpen}
      sharedDescription={
        channel.channelType === "solo"
          ? soloSharedMarkId(channel.id)
          : undefined
      }
      sharedAction={
        channel.channelType === "solo" && (
          <ChatSharedMark session={session} channel={channel} />
        )
      }
      working={agents.length > 0}
      ordinary={ordinary}
      muted={muted}
      dmVisualSpacing={channel.channelType === "dm"}
      icon={
        channel.channelType === "dm" ? (
          <DmTypingBadge
            session={session}
            channelId={channel.id}
            agents={agents}
          >
            {peer ? (
              <span className={styles.dmAvatar} data-dm-identity="">
                <Avatar
                  src={avatarMedia(profile?.picture, session.media)}
                  alt=""
                  fallback={channel.name}
                  size="fill"
                  shape={profile?.isAgent ? "squircle" : "circle"}
                  statusBadge={presence === "unknown" ? undefined : presence}
                />
              </span>
            ) : dm && "count" in dm ? (
              <span
                className={styles.dmCount}
                data-dm-identity=""
                data-dm-participant-count=""
                title={`${dm.count} other participants`}
                aria-hidden="true"
              >
                {dm.count}
              </span>
            ) : (
              <Icon size={16} />
            )}
          </DmTypingBadge>
        ) : ChatIconComponent ? (
          <ContributionBoundary fallback={<Icon size={16} />}>
            <ChatIconComponent
              session={session}
              channelId={channel.id}
              fallback={<Icon size={16} />}
            />
          </ContributionBoundary>
        ) : (
          <Icon size={16} />
        )
      }
      nameAccessory={
        peer && (
          <UserStatusDisplay
            session={session}
            userId={peer}
            compact
            focusable={false}
          />
        )
      }
      badge={
        <>
          <span className={styles.indicatorStack} data-channel-indicators="">
            <span className={styles.indicatorLayer}>
              {solo ? (
                // Solo is bold in a list. A tile has no text to bold, so it
                // shows a dot instead, never a count, and typing takes the
                // corner while an agent works.
                <UnreadBadge
                  session={session}
                  channelId={channel.id}
                  labelUnread="all"
                  unreadDot={tiled && agents.length === 0}
                />
              ) : tiled ? (
                <UnreadCount
                  session={session}
                  channelId={channel.id}
                  dm={channel.channelType === "dm"}
                />
              ) : (
                <UnreadBadge
                  session={session}
                  channelId={channel.id}
                  dm={channel.channelType === "dm"}
                />
              )}
            </span>
            <WorkingAgentsBadge
              agents={agents}
              profiles={agentProfiles}
              channelName={channel.name}
              waiting={waiting}
            />
          </span>
          {channel.ttlSeconds !== undefined && agents.length === 0 && (
            <TemporaryMarker ttlSeconds={channel.ttlSeconds} />
          )}
        </>
      }
      wrapSelect={(trigger) => {
        const activity = (
          <ChannelActivityPopover
            session={session}
            channelId={channel.id}
            channelName={channel.name}
            agents={agents}
            agentProfiles={agentProfiles}
            {...(onOpenWorkingAgent ? { onOpenWorkingAgent } : {})}
            {...(onOpenAgentActivity ? { onOpenAgentActivity } : {})}
            onOpenThread={(item) =>
              onOpenThread(item.channelId, item.latestMessageId, item.rootId)
            }
            onOpenMention={(item) =>
              onOpenMessage(item.channelId, item.messageId)
            }
            trigger={trigger}
          />
        );
        // Keep popup semantics on separate DOM nodes: activity owns the button,
        // the context menu wraps only its select surface.
        const select = menuEnabled ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: Delegates context-menu keys for the nested row button to the shared sidebar ContextMenuRoot.
          <div
            className={styles.rowContext}
            data-channel-row-context={sectionKey ? channel.id : undefined}
            data-channel-row-section={sectionKey}
            data-context-menu-present={menuOpen || undefined}
            onKeyDown={(event) => {
              if (
                event.key === "ContextMenu" ||
                (event.shiftKey && event.key === "F10")
              ) {
                event.preventDefault();
                if (sectionKey)
                  onOpenMenu?.(channel, sectionKey, event.currentTarget);
              }
            }}
          >
            {activity}
          </div>
        ) : (
          activity
        );
        return SelectFrame && sectionKey ? (
          <SelectFrame
            channelId={channel.id}
            sectionKey={sectionKey}
            rowKind={sidebarRowKind(channel)}
          >
            {select}
          </SelectFrame>
        ) : (
          select
        );
      }}
      selected={selected}
      held={held}
      presenceDescription={
        dm && "count" in dm
          ? `${dm.count} other participants`
          : presence === "unknown"
            ? undefined
            : `Presence: ${presence}`
      }
      onPrepare={(id) => session.channels.prepare?.(id)}
      onSelect={onSelect}
      navigation={navigation}
      onRename={onRename}
      {...(pendingClick ? { pendingClick } : {})}
      {...(onHideDm ? { onHideDm } : {})}
    />
  );
  // Part of the host row: contributions wrap or hide the group with it.
  const row =
    sectionKey &&
    (channel.channelType === "stream" || channel.channelType === "forum") ? (
      <TeamRowChannelGroup
        session={session}
        channelId={channel.id}
        tiled={tiled}
      >
        {plainRow}
      </TeamRowChannelGroup>
    ) : (
      plainRow
    );
  const rendered =
    sectionKey && rowContributions ? (
      <ContributionBoundary fallback={row} resetIdentity={rowContributions}>
        <ContributedChannelRow
          channel={channel}
          sectionKey={sectionKey}
          selected={selected === channel.id}
          session={session}
          entries={rowContributions}
          onHiddenChange={onHiddenChange}
        >
          {row}
        </ContributedChannelRow>
      </ContributionBoundary>
    ) : (
      row
    );
  return rendered;
}

export function useContributedSidebarRow(
  session: RelaySession,
  channel: ChannelSummary,
  sectionKey: string,
  selected: boolean,
) {
  const target = useMemo(
    () => ({ kind: "channel" as const, channelId: channel.id }),
    [channel.id],
  );
  const subscribe = useCallback(
    (listener: () => void) => session.unread.subscribe(target, listener),
    [session, target],
  );
  const snapshot = useCallback(
    () => session.unread.snapshot(target),
    [session, target],
  );
  const unread = useSyncExternalStore(subscribe, snapshot, snapshot);
  const live = useLiveChannelSummary(session.channels, channel);
  const pluginSection = pluginRowSectionKey(channel, sectionKey);
  return useMemo(
    () => sidebarRow(live, pluginSection, unread, selected),
    [live, pluginSection, unread, selected],
  );
}

function ContributedChannelRow({
  channel,
  sectionKey,
  selected,
  session,
  entries,
  children,
  onHiddenChange,
}: {
  channel: ChannelSummary;
  sectionKey: string;
  selected: boolean;
  session: RelaySession;
  entries: readonly RegisteredSidebarRows[];
  children: ReactElement;
  onHiddenChange?: ((id: string, hidden: boolean) => () => void) | undefined;
}) {
  const row = useContributedSidebarRow(session, channel, sectionKey, selected);
  return (
    <SidebarRowRenderer
      row={row}
      entries={entries}
      onHiddenChange={onHiddenChange}
    >
      {children}
    </SidebarRowRenderer>
  );
}

/** Quiet lifetime metadata; the working badge takes the trailing slot while agents work. */
function TemporaryMarker({ ttlSeconds }: { ttlSeconds: number }) {
  const label = `Temporary channel. Cleans up after ${channelDurationLabel(ttlSeconds)} without activity.`;
  return (
    <span
      className={styles.temporaryMarker}
      data-channel-temporary=""
      role="img"
      aria-label={label}
      title={label}
    >
      <ClockIcon size={16} />
    </span>
  );
}
