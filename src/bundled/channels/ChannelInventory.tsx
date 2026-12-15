import {
  newMessageTarget,
  starredMessageTarget,
  workspaceMessageTarget,
} from "../../features/channel-navigation/new-message-route";
import { WorkspaceNewMenu } from "./WorkspaceNewMenu";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { SoloRegionCard, visibleSoloRegions } from "./SoloRegions";
import type { ChatIcon, ChatMenu } from "../../features/conversation/service";
import type { ContributionReader } from "../../features/conversation/contracts";
import { SoloChatMenuItems } from "./SoloChatMenu";
import { MoveToSubmenu } from "./MoveToSubmenu";
import { SoloChatName } from "./SoloChatName";
import { ChannelMembersDialog } from "./ChannelMembersDialog";
import { ConvertToChannel } from "../../features/solo/ConvertToChannel";
import { useChatConversions } from "../../features/solo/conversion";
import { canEditLifetime } from "../../features/solo/Lifetime";
import { TeamSidebarSections, TeamSidebarSection } from "./TeamSidebarSource";
import type { WorkspaceSidebarComposition } from "./sidebar-environment";
import { revealCreatedChannel } from "../../features/channel-navigation/created-channel";
import {
  newMessage,
  openEmptyChannels,
  resumeSoloDraftTarget,
  soloDraft,
  soloDraftTarget,
  type SoloDraft,
} from "../../features/channel-navigation/routes";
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
  type ReactElement,
  type ReactNode,
  type ComponentProps,
  type Ref,
  type RefObject,
} from "react";
import { ChannelLifecycleMenu } from "./ChannelLifecycleMenu";
import { lifecycleNoun } from "./ChannelLifecycleDialog";
import type { ChannelLifecycleAction } from "../../features/relay/channel-lifecycle-protocol";
import { useSoloNavigation } from "../../features/channel-navigation/solo-navigation-react";
import {
  prepareSoloMove,
  type RegisteredCreateAction,
  soloNavigationFor,
} from "../../features/channel-navigation/solo-navigation";
import { eligibleSolo } from "../../features/solo/labels";
import { WorkspaceSettings } from "../../features/solo/WorkspaceSettings";
import {
  resetNewChatProject,
  soloDraftInput,
} from "../../features/solo/SoloDraft";
import {
  hasSoloDraft,
  useSoloDraftProjects,
  useStarredSoloDraft,
} from "../../features/solo/draft-projects";
import { SpringLoadedNavigationItem } from "../../features/channel-navigation/SpringLoadedNavigationItem";
import { SidebarCardDisplayContext } from "./SidebarCardDisplay";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { Tooltip } from "../../shared/design-system/ui/Tooltip";
import {
  DEFAULT_ACTIVE_WINDOW_SECONDS,
  SIDEBAR_PAGES_SECTION,
  workspaceSectionOrder,
  type SidebarFilterMode,
} from "../../features/relay/sidebar-preferences";
import type { RelayData } from "../../features/relay/service";
import type { Agents } from "../../features/agents/service";
import type { RelaySession } from "../../features/relay/session";
import { useChannelRoster } from "../../features/relay/react";
import { useMentionArchives } from "../../features/messages/use-mention-archives";
import type { Navigation } from "../../features/navigation/controller";
import type { OpenTarget } from "../../features/navigation/targets";
import {
  soloRegionCardToken,
  type RegisteredSidebarCard,
  type SidebarSections,
} from "../../features/channel-navigation/sidebar-sections-service";
import {
  applySidebarRowSortModifiers,
  pluginRowSectionKey,
  sidebarRow,
  sidebarRowMenuItems,
  sidebarRowMenuLayout,
  sidebarRowSortModifiers,
  sidebarRowSortModes,
  sortSidebarRows,
  type SidebarRowMenuGroup,
  type SidebarRowMenuLayoutNode,
  type SidebarRows,
  type RegisteredSidebarRows,
} from "../../features/channel-navigation/sidebar-rows-service";
import { useSidebarRowUnread } from "../../features/channel-navigation/useSidebarRowUnread";
import {
  defaultSidebarSort,
  sidebarSortNeedsActivity,
  type SidebarSortMode,
} from "../../features/relay/sidebar-sort";
import type { UnreadSnapshot } from "../../features/relay/unread";
import type { SidebarFrame } from "../../features/channel-navigation/SidebarFrame";
import { Button } from "../../shared/design-system/ui/Button";
import {
  ContextMenuRoot,
  ContextMenuTrigger,
  createMenuHandle,
  MenuIcon,
  MenuItem,
  MenuPopup,
  MenuRoot,
  MenuSubmenu,
  MenuSubmenuPopup,
  MenuSubmenuTrigger,
} from "../../shared/design-system/ui/Menu";
import type { ChannelSummary } from "../../features/relay/contracts";
import { useChannelRowMenu } from "./useChannelRowMenu";
import {
  ToastNotice,
  useToastNotification,
} from "../../shared/design-system/ui/Toast";
import { MarkAllReadItem } from "../../features/communities/CommunityPickerItem";
import { useRecoveryOwns } from "../../features/relay/RecoveryNotice";
import { ComposerRecoveryNotice } from "../../features/messages/ComposerRecoveryNotice";
import { rosterRecovering } from "../../features/relay/live-recovery";
import { clientMetrics } from "../../features/developer/client-metrics";
import {
  BellIcon,
  BellSlashIcon,
  PlusIcon,
  XIcon,
} from "../../shared/design-system/icons";
import { ChannelReadMenuItem } from "./ChannelReadMenuItem";
import { ChannelCopyLinkMenuItem } from "./ChannelCopyLinkMenuItem";
import {
  ChannelSidebarItem,
  useContributedSidebarRow,
} from "./ChannelSidebarItem";
import { TeamRowControlMenuItems } from "../../features/channel-navigation/RegionChannelGroup";
import { evaluateSidebarRowRender } from "../../features/channel-navigation/SidebarRowRenderer";
import { ChannelSidebarRows } from "../../features/channel-navigation/ChannelSidebarRows";
import { activeChannelRows } from "../../features/channel-navigation/active-channel-rows";
import { type UnreadDmPreview, unreadPreviews } from "./SidebarUnread";
import {
  ChannelSidebarDnd,
  DraggableChannel,
  DroppableSidebarSection,
} from "../../features/channel-navigation/ChannelSidebarDnd";
import { channelIcon } from "../../features/channels/channel-icon";
import { SidebarGroupIcon } from "./SidebarGroupIcon";
import { NewWorkspace } from "../../features/solo/NewWorkspace";
import { useSidebarStartup } from "./useSidebarStartup";
import { useChannelLabels } from "./useChannelLabels";
import { useHiddenDms } from "./useHiddenDms";
import { resurfaceHiddenDms } from "../../features/relay/dm-resurfacing";
import { useSidebarPreferences } from "./useSidebarPreferences";
import { useSidebarView } from "./useSidebarView";
import { useSidebarFilters } from "./useSidebarFilters";
import {
  sidebarSections,
  contributedSidebarSectionKey,
  sidebarHome,
  sidebarDropRowKinds,
  orderContributedSidebarSections,
  placeContributedSidebarCards,
  mergeSidebarOrder,
  recentAt,
} from "./sidebar-sections";
import { activityTranscript } from "./working-agents";
import {
  SidebarCard,
  useHiddenSidebarCardKeys,
  type SidebarCardConversationHost,
} from "../../features/channel-navigation/SidebarCard";
import { useSidebarCardClaims } from "../../features/channel-navigation/useSidebarCardClaims";
import { DEFAULT_SIZE, useSidebarCardWindow } from "./SidebarCardResize";
import { useUnreadState } from "./UnreadBadge";
import {
  ContributionBoundary,
  contributionKey,
} from "../../features/conversation/ContributionBoundary";
import {
  CreateChannelDialog,
  type CreateChannelInput,
} from "./CreateChannelDialog";
import { writeView } from "../../shared/view-state";
import { useChannelReadAction } from "./useChannelReadAction";
import {
  type ChannelMenuSurface,
  useChannelNavigation,
} from "../../features/channel-navigation/ChannelNavigationState";
import { splitPartition } from "../../features/relay/partition";
import styles from "./Channels.module.css";
import { dmIdentity } from "../../features/identity-names/participant-order";
import {
  setSidebarSortModifier,
  useSidebarSortModifiers,
} from "./SidebarSortModifiers";
import {
  unreadsFirst,
  useSidebarUnreadsFirst,
  useWaitingChannels,
} from "./SidebarUnreadsFirst";
import { useBestieConversation } from "../../app/shell/bestie-context";

// Opening a DM quiets its row before read dwell; messages remain unread.
function conversationUnread(snapshot: UnreadSnapshot) {
  return snapshot.manual !== "none" || (snapshot.observedCount ?? 0) > 0;
}

/** The sidebar entry selected by a destination, excluding nested message state. */
function sidebarEntryLocation(target: OpenTarget) {
  return target.kind === "conversation"
    ? `conversation:${target.channelId}`
    : target.kind === "page"
      ? `page:${target.pluginId}/${target.pageId}:${JSON.stringify(target.route?.params ?? null)}`
      : target.kind;
}

/** The card an unsent draft lists under. */
const draftSection = (draft?: Pick<SoloDraft, "project" | "starred">) =>
  draft?.starred
    ? "starred"
    : draft?.project
      ? `group:${draft.project}`
      : "solo";

type Inventory = {
  sidebar: ReturnType<typeof useSidebarView>;
  workspaceComposition: WorkspaceSidebarComposition;
  dmPreviews: ReadonlyMap<string, UnreadDmPreview>;
  frame: Pick<ComponentProps<typeof SidebarFrame>, "busy" | "launchPending">;
  before: ReactNode;
  team(children: ReactNode): ReactNode;
  content: ReactNode;
  after: ReactNode;
  dialogs: ReactNode;
};

const noSubscription = () => () => {};
const emptyCreateActions: readonly RegisteredCreateAction[] = [];
const noCreateActions = () => emptyCreateActions;
const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, index) => key === b[index]);
const emptyContributions: readonly RegisteredSidebarCard[] = [];
const noSidebarSections = () => emptyContributions;
const emptyRowContributions: readonly RegisteredSidebarRows[] = [];
const noSidebarRows = () => emptyRowContributions;
const noPendingPlugins = () => true;
const noSections: ReturnType<typeof sidebarSections> = [];
/** A card's key in saved sort and filter choices. */
const preferenceGroup = (key: string) =>
  key.startsWith("group:") ? `section:${key.slice(6)}` : key;
/** Saved per-card choices, keyed like the cards. */
function sectionPreferences<T>(saved: Readonly<Record<string, T>> | undefined) {
  return Object.fromEntries(
    Object.entries(saved ?? {}).map(([key, value]) => [
      key.startsWith("section:") ? `group:${key.slice(8)}` : key,
      value,
    ]),
  );
}
const emptySidebarSections: SidebarSections = {
  version: 1,
  snapshot: noSidebarSections,
  subscribe: noSubscription,
  register: () => {},
};

/** Channel data, actions and notices; the primary sidebar owns their framing. */
/** Where focus goes when a conversation's row is gone from its card: the
 * card's last row still showing, which sat above it, or its heading when the
 * card is collapsed or shows none. Undefined once the card itself is gone. */
function cardFocusFallback(
  list: HTMLElement | null | undefined,
  sectionKey: string,
) {
  const card = list?.querySelector<HTMLElement>(
    `[data-sidebar-section="${CSS.escape(sectionKey)}"]:not([inert] *)`,
  );
  if (!card) return;
  return (
    activeChannelRows(card)
      .filter((row) => row.getClientRects().length)
      .at(-1) ??
    card.querySelector<HTMLElement>(
      ":is([data-sidebar-subnav-back], details > summary, button[aria-expanded]:not([aria-haspopup]))",
    ) ??
    undefined
  );
}

/** Release a row held in view once focus or a pointer goes anywhere but that
 * row or the menus and dialogs it opened, which portal outside it. */
function useReleaseOnLeave(channelId: string | undefined, release: () => void) {
  const latest = useRef(release);
  latest.current = release;
  useEffect(() => {
    if (!channelId) return;
    const leaves = (event: Event) => {
      const target = event.target as Element | null;
      if (target?.closest?.('[role="menu"], [role="dialog"]')) return;
      const row = target?.closest?.("[data-card-row]");
      if (
        !row?.querySelector(
          `button[data-channel-id="${CSS.escape(channelId)}"]`,
        )
      )
        latest.current();
    };
    document.addEventListener("focusin", leaves);
    document.addEventListener("pointerdown", leaves);
    return () => {
      document.removeEventListener("focusin", leaves);
      document.removeEventListener("pointerdown", leaves);
    };
  }, [channelId]);
}

const STUB_RENDER_SENTINEL = <span />;
type SectionChannel = Parameters<typeof sidebarRow>[0];

function StubRowShell({
  ref,
  channelId,
  ordinary,
  hidden,
  onSelect,
}: {
  ref?: Ref<HTMLDivElement> | undefined;
  channelId: string;
  ordinary: boolean;
  hidden: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      ref={ref}
      data-card-row=""
      data-card-stub=""
      data-card-clipped=""
      data-ordinary={ordinary ? "" : undefined}
      inert
      aria-hidden="true"
      style={{ display: "none" }}
    >
      {!hidden && (
        <button
          type="button"
          data-channel-id={channelId}
          tabIndex={-1}
          onClick={() => onSelect(channelId)}
        />
      )}
    </div>
  );
}

const ContributedStubRow = memo(function ContributedStubRow({
  ref,
  session,
  channel,
  sectionKey,
  rowContributions,
  onHiddenChange,
  onSelect,
}: {
  ref?: Ref<HTMLDivElement> | undefined;
  session: RelaySession;
  channel: SectionChannel;
  sectionKey: string;
  rowContributions: readonly RegisteredSidebarRows[];
  onHiddenChange: (id: string, hidden: boolean) => () => void;
  onSelect: (id: string) => void;
}) {
  const dm = channel.channelType === "dm";
  const { ordinary } = useUnreadState(session, channel.id, dm);
  const row = useContributedSidebarRow(session, channel, sectionKey, false);
  const hidden =
    evaluateSidebarRowRender(row, rowContributions, STUB_RENDER_SENTINEL) ===
    null;
  useLayoutEffect(() => {
    return onHiddenChange(channel.id, hidden);
  }, [onHiddenChange, channel.id, hidden]);
  return (
    <StubRowShell
      ref={ref}
      channelId={channel.id}
      ordinary={ordinary}
      hidden={hidden}
      onSelect={onSelect}
    />
  );
});

const PlainStubRow = memo(function PlainStubRow({
  ref,
  session,
  channel,
  onSelect,
}: {
  ref?: Ref<HTMLDivElement> | undefined;
  session: RelaySession;
  channel: SectionChannel;
  onSelect: (id: string) => void;
}) {
  const dm = channel.channelType === "dm";
  const { ordinary } = useUnreadState(session, channel.id, dm);
  return (
    <StubRowShell
      ref={ref}
      channelId={channel.id}
      ordinary={ordinary}
      hidden={false}
      onSelect={onSelect}
    />
  );
});

const StubRow = memo(function StubRow({
  ref,
  session,
  channel,
  sectionKey,
  rowContributions,
  onHiddenChange,
  onSelect,
}: {
  ref?: Ref<HTMLDivElement>;
  "data-card-stub": "";
  session: RelaySession;
  channel: SectionChannel;
  sectionKey: string;
  rowContributions: readonly RegisteredSidebarRows[];
  onHiddenChange: (id: string, hidden: boolean) => () => void;
  onSelect: (id: string) => void;
}) {
  if (rowContributions.some((entry) => !!entry.render)) {
    return (
      <ContributedStubRow
        ref={ref}
        session={session}
        channel={channel}
        sectionKey={sectionKey}
        rowContributions={rowContributions}
        onHiddenChange={onHiddenChange}
        onSelect={onSelect}
      />
    );
  }
  return (
    <PlainStubRow
      ref={ref}
      session={session}
      channel={channel}
      onSelect={onSelect}
    />
  );
});

/** The unsent New chat draft: a row, or a tile in a card shown as icons. */
function NewChatDraftItem(
  props: Omit<
    ComponentProps<typeof SpringLoadedNavigationItem>,
    "label" | "icon" | "variant"
  >,
) {
  const tiled = useContext(SidebarCardDisplayContext) === "icons";
  const item = (
    <SpringLoadedNavigationItem
      {...props}
      label="New chat"
      variant={tiled ? "avatar" : "row"}
      icon={
        tiled ? (
          <Avatar
            alt=""
            fallback="New chat"
            fallbackContent={<PlusIcon size={20} />}
            fallbackSurface="accent"
            size="fill"
          />
        ) : (
          <PlusIcon size={16} />
        )
      }
    />
  );
  return tiled ? (
    <Tooltip content="New chat · Unsent draft" hint="dock">
      {item}
    </Tooltip>
  ) : (
    item
  );
}

function WindowedSectionRows<T extends SectionChannel>({
  session,
  sectionKey,
  rows,
  drafts,
  open,
  keepIds,
  needsYouIds,
  rowContributions,
  onHiddenChange,
  onSelect,
  renderRow,
}: {
  session: RelaySession;
  sectionKey: string;
  rows: readonly T[];
  drafts: readonly ReactElement[];
  open: boolean;
  keepIds: ReadonlySet<string>;
  needsYouIds: ReadonlySet<string>;
  rowContributions: readonly RegisteredSidebarRows[];
  onHiddenChange: (id: string, hidden: boolean) => () => void;
  onSelect: (id: string) => void;
  renderRow: (row: T) => ReactElement;
}) {
  const windowLimit = useSidebarCardWindow();
  const mayWindow = sectionKey !== "solo" && rows.length > DEFAULT_SIZE + 1;
  const fullPrefix = windowLimit === undefined ? rows.length : windowLimit + 1;
  // Keep displayed orders in state and slice with the current fullPrefix and
  // drafts.length during render: shrinking back from ALL/expanded re-stubs
  // immediately, and overlapping sorts keep the union of active prefixes full
  // until ChannelSidebarRows settles.
  const [retainedOrders, setRetainedOrders] = useState<
    readonly (readonly string[])[]
  >(() => [rows.map((row) => row.id)]);
  const handleDisplayedOrderChange = useCallback(
    (displayed: readonly string[], settled: boolean) => {
      const sameList = (a: readonly string[], b: readonly string[]) =>
        a.length === b.length && a.every((id, index) => id === b[index]);
      setRetainedOrders((previous) => {
        if (settled) {
          return previous.length === 1 &&
            previous[0] &&
            sameList(previous[0], displayed)
            ? previous
            : [displayed];
        }
        const last = previous.at(-1);
        if (last && sameList(last, displayed)) return previous;
        return [...previous, displayed];
      });
    },
    [],
  );
  const retainedSet = useMemo(() => {
    if (!mayWindow) return undefined;
    const set = new Set<string>();
    for (const order of retainedOrders) {
      const end = Math.min(order.length, drafts.length + fullPrefix);
      for (let i = drafts.length; i < end; i++) {
        const id = order[i];
        if (id !== undefined) set.add(id);
      }
    }
    return set;
  }, [mayWindow, retainedOrders, drafts.length, fullPrefix]);
  if (windowLimit === undefined || rows.length <= windowLimit + 1) {
    return (
      <ChannelSidebarRows
        open={open}
        onDisplayedOrderChange={
          mayWindow ? handleDisplayedOrderChange : undefined
        }
      >
        {[...drafts, ...rows.map(renderRow)]}
      </ChannelSidebarRows>
    );
  }
  const items: ReactElement[] = [...drafts];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    if (
      i < fullPrefix ||
      retainedSet?.has(row.id) ||
      keepIds.has(row.id) ||
      needsYouIds.has(row.id)
    ) {
      items.push(renderRow(row));
    } else {
      items.push(
        <StubRow
          key={row.id}
          data-card-stub=""
          session={session}
          channel={row}
          sectionKey={sectionKey}
          rowContributions={rowContributions}
          onHiddenChange={onHiddenChange}
          onSelect={onSelect}
        />,
      );
    }
  }
  return (
    <ChannelSidebarRows
      open={open}
      onDisplayedOrderChange={handleDisplayedOrderChange}
    >
      {items}
    </ChannelSidebarRows>
  );
}

export function ChannelInventory({
  relay,
  navigator,
  agents,
  target,
  queries,
  cached,
  chatsOnly = false,
  layoutReady = true,
  slotsReady,
  preserveSidebar = false,
  connectionError,
  scope,
  viewer,
  sidebarSections: contributedSections,
  sidebarRows: contributedRows,
  chatIcons,
  chatMenus,
  pages,
  render,
}: {
  relay: RelayData;
  navigator: Navigation;
  agents?: Agents | undefined;
  target: OpenTarget;
  queries: RelaySession;
  cached: boolean;
  chatsOnly?: boolean;
  /** Other inventories sharing this viewport must settle before restoring it. */
  layoutReady?: boolean;
  slotsReady?: ((ids: readonly string[]) => boolean) | undefined;
  preserveSidebar?: boolean;
  connectionError?: string | undefined;
  scope: string;
  viewer?: string | undefined;
  sidebarSections?: SidebarSections | undefined;
  sidebarRows?: SidebarRows | undefined;
  chatIcons?: ContributionReader<ChatIcon> | undefined;
  chatMenus?: ContributionReader<ChatMenu> | undefined;
  /** Sidebar-placed pages, shown as one orderable Plugins section. */
  pages?: ReactNode;
  render(inventory: Inventory): ReactNode;
}) {
  const registeredSections = useSyncExternalStore(
    contributedSections?.subscribe ?? noSubscription,
    contributedSections?.snapshot ?? noSidebarSections,
    contributedSections?.snapshot ?? noSidebarSections,
  );
  const regionContributions = useMemo(
    () =>
      chatsOnly
        ? registeredSections.filter((entry) => !!soloRegionCardToken(entry))
        : registeredSections,
    [chatsOnly, registeredSections],
  );
  const chatIcon = useSyncExternalStore(
    chatIcons?.subscribe ?? noSubscription,
    () => chatIcons?.snapshot()[0]?.component,
  );
  const chatMenuEntries = useSyncExternalStore(
    chatMenus?.subscribe ?? noSubscription,
    () => chatMenus?.snapshot(),
  );
  useChatConversions(queries);
  const rowContributions = useSyncExternalStore(
    contributedRows?.subscribe ?? noSubscription,
    contributedRows?.snapshot ?? noSidebarRows,
    contributedRows?.snapshot ?? noSidebarRows,
  );
  const rowSortModes = useMemo(
    () => sidebarRowSortModes(rowContributions),
    [rowContributions],
  );
  const rowSortModifiers = useMemo(
    () => sidebarRowSortModifiers(rowContributions),
    [rowContributions],
  );
  const savedSortModifiers = useSidebarSortModifiers(scope);
  const sectionSortModifiers = useCallback(
    (key: string) =>
      rowSortModifiers.filter((modifier) =>
        savedSortModifiers.isEnabled(key, modifier.id, modifier.defaultEnabled),
      ),
    [rowSortModifiers, savedSortModifiers],
  );
  const pluginsSettled = useSyncExternalStore(
    contributedRows?.subscribe ?? noSubscription,
    contributedRows?.settled ?? noPendingPlugins,
    contributedRows?.settled ?? noPendingPlugins,
  );
  const preferences = useSidebarPreferences(queries.sidebarPreferences);
  const sectionSort = useCallback(
    (key: string): SidebarSortMode => {
      const saved =
        preferences.data?.sort?.[
          key.startsWith("group:") ? `section:${key.slice(6)}` : key
        ];
      return saved &&
        (saved === "alpha" ||
          saved === "recent" ||
          rowSortModes.some((mode) => mode.id === saved))
        ? saved
        : defaultSidebarSort(key);
    },
    [preferences.data, rowSortModes],
  );
  const appliedSorts = Object.keys(preferences.data?.sort ?? {}).map((key) =>
    sectionSort(key.startsWith("section:") ? `group:${key.slice(8)}` : key),
  );
  const anySortModifierActive =
    rowSortModifiers.some((modifier) => modifier.defaultEnabled) ||
    savedSortModifiers
      .savedEnabledIds()
      .some((id) => rowSortModifiers.some((available) => available.id === id));
  const pluginSorted =
    appliedSorts.some((mode) => mode !== "alpha" && mode !== "recent") ||
    anySortModifierActive;
  // An Active filter reads each row's own activity time, so a message that
  // leaves the order unchanged can still bring an expired row back.
  const activeFiltered = Object.values(
    preferences.data?.filters ?? {},
  ).includes("active");
  // Scope roster activity tracking to channels sitting in sections whose sort
  // or Active filter actually reads lastActivityAt/activityKnown. Background
  // traffic in A-Z channels then leaves ChannelInventory and its sections idle.
  const activityChannel = useMemo<
    boolean | ((channel: ChannelSummary) => boolean)
  >(() => {
    if (pluginSorted) return true;
    const data = preferences.data;
    const stars = new Set(data?.starred);
    const groupIds = new Set(data?.sections.map((group) => group.id));
    const filters = data?.filters;
    const needsActivity = (key: string) =>
      sidebarSortNeedsActivity(sectionSort(key)) ||
      filters?.[key.startsWith("group:") ? `section:${key.slice(6)}` : key] ===
        "active";
    return (channel: ChannelSummary) => {
      if (stars.has(channel.id)) return needsActivity("starred");
      const assigned = data?.assignments[channel.id];
      const home = sidebarHome(channel);
      if (assigned && groupIds.has(assigned)) {
        return needsActivity(`group:${assigned}`) || needsActivity(home);
      }
      return needsActivity(home);
    };
  }, [pluginSorted, preferences.data, sectionSort]);
  const list = useChannelRoster(queries.channels, {
    activity: activityChannel,
    preview: pluginSorted,
    // Otherwise Recent order is the only reader of activity; most messages
    // land in a chat that already leads, so they leave the sidebar alone.
    ...(pluginSorted || activeFiltered ? {} : { rank: recentAt }),
  });
  const rosterRecovers = useRecoveryOwns(queries, (live) =>
    rosterRecovering(live.roster),
  );
  const sortModesReady =
    pluginsSettled ||
    (Object.values(preferences.data?.sort ?? {}).every(
      (mode) =>
        !mode.startsWith("plugin:") ||
        rowSortModes.some((available) => available.id === mode),
    ) &&
      savedSortModifiers
        .savedEnabledIds()
        .every((id) =>
          rowSortModifiers.some((available) => available.id === id),
        ));
  const [activityErrorDismissed, setActivityErrorDismissed] = useState(false);
  useEffect(() => {
    if (list.activityStatus !== "error") setActivityErrorDismissed(false);
  }, [list.activityStatus]);
  const handoff = useChannelNavigation();
  // Stable refs: the whole handoff changes with every navigation state, and
  // row callbacks that depend on it would rerender every sidebar row.
  const activityThread = handoff?.activityThread;
  const activityAgent = handoff?.activityAgent;
  const mute = handoff?.session === queries ? handoff.mute : undefined;
  const readAction = useChannelReadAction();
  const readWrite = readAction.state;
  const [rowFocus, setRowFocus] = useState<string>();
  /** A row just moved from the sidebar stays in its new card, past that
   * card's filter, until focus or the open conversation moves elsewhere. */
  const [moved, setMoved] = useState<{ channelId: string; key: string }>();
  const { claimedChannelIds, unclaimedId, claimConversation, clearUnclaimed } =
    useSidebarCardClaims(scope);
  /** A row whose menu or dialog is open stays in view past its card's edge,
   * so the menu never hangs off a hidden row and focus comes back to it. */
  const [actingOn, setActingOn] = useState<string>();
  const pluginHiddenRows = useRef(new Map<string, object>());
  const kitState = useSyncExternalStore(
    queries.channelKit.subscribe,
    queries.channelKit.snapshot,
  );
  const hiddenDms = useHiddenDms(scope, queries, list);
  const promotedDm = useBestieConversation(queries);
  // Promotion is presentation, not hiding. Clear an earlier local removal so
  // releasing this destination restores the ordinary DM row.
  const showDm = hiddenDms.show;
  useEffect(() => {
    if (promotedDm) showDm([promotedDm]);
  }, [promotedDm, showDm]);
  const lifecycle = queries.channelLifecycle;
  const dmVisibility = useSyncExternalStore(
    lifecycle.subscribe,
    lifecycle.snapshot,
    lifecycle.snapshot,
  );
  const visibilityRequest = useRef<AbortController | undefined>(undefined);
  // Roster commits join an in-flight refresh; only unmount or a new lifecycle
  // cancels it, so live discovery cannot restart its retry budget.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new lifecycle retires the previous refresh signal.
  useEffect(() => {
    const request = new AbortController();
    visibilityRequest.current = request;
    return () => request.abort();
  }, [lifecycle]);
  // A completed roster refresh also refreshes per-viewer visibility. One new
  // chat commits the roster several times; a recent read answers the repeats.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each roster commit is a trigger.
  useEffect(() => {
    if (list.status === "ready")
      void lifecycle.refreshVisibility(visibilityRequest.current?.signal, {
        ifStale: true,
      });
  }, [lifecycle, list.asOf, list.status]);
  // A confirmed open asks the relay to unhide its DM, so a recent read is out
  // of date.
  useEffect(
    () =>
      queries.directMessages.subscribeOpened(
        () =>
          void lifecycle.refreshVisibility(visibilityRequest.current?.signal, {
            trailing: true,
          }),
      ),
    [queries, lifecycle],
  );
  useEffect(
    () =>
      resurfaceHiddenDms(queries, viewer, visibilityRequest.current?.signal),
    [queries, viewer],
  );
  const lifecycleFocus = useRef<string | undefined>(undefined);
  const lifecycleTrigger = useRef<HTMLElement | undefined>(undefined);
  const {
    channels,
    profiles: dmProfiles,
    dmAgents,
  } = useChannelLabels(list.channels, queries.profiles, queries.names);
  const unreadDmPreviews = useMemo(
    () => unreadPreviews(channels, dmProfiles, queries.media),
    [channels, dmProfiles, queries.media],
  );
  const workingIds = useSyncExternalStore(
    queries.agentActivity.subscribeWorking,
    queries.agentActivity.workingSnapshot,
    queries.agentActivity.workingSnapshot,
  );
  const workingChannels = useMemo(
    () => new Set<string>(JSON.parse(workingIds)),
    [workingIds],
  );
  const lifecycleDialog = handoff?.lifecycleDialog;
  const composingMessage =
    target.kind === "page" &&
    target.pluginId === "buzz.channels" &&
    newMessage(target.route?.params) !== undefined;
  const preparingDm = composingMessage ? handoff?.preparingDm : undefined;
  const regions = useSoloNavigation(queries);
  const soloNavigation = soloNavigationFor(queries);
  const createActions = useSyncExternalStore(
    soloNavigation?.subscribeCreateActions ?? noSubscription,
    soloNavigation?.createActions ?? noCreateActions,
  );
  const contributions = useMemo(
    () =>
      regionContributions.filter((entry) => {
        const token = soloRegionCardToken(entry);
        if (!token) return true;
        const region = regions.regions.find(
          (item) => item.source?.identity === token.identity,
        );
        return !!region && !region.hidden && region.reason !== "disabled";
      }),
    [regionContributions, regions.regions],
  );
  const channelSectionKey = useCallback(
    (channelId: string) => {
      const data = queries.sidebarPreferences.snapshot().data;
      const sectionId = regions.managed.has(channelId)
        ? undefined
        : data?.assignments[channelId];
      const channel = queries.channels
        .list()
        .channels.find((row) => row.id === channelId);
      return data?.starred.includes(channelId)
        ? "starred"
        : sectionId
          ? `group:${sectionId}`
          : channel
            ? sidebarHome(channel)
            : "channels";
    },
    [queries, regions.managed],
  );
  const archiveConnected = useSyncExternalStore(
    queries.live.subscribe,
    () => queries.live.snapshot().status === "connected",
  );
  const archiveDemand =
    list.status === "ready" &&
    channels.some(
      (channel) =>
        channel.channelType === "dm" &&
        channel.participants?.length === 1 &&
        channel.participants[0] !== viewer &&
        !channel.metadataPending &&
        !channel.huddle,
    );
  const { archived } = useMentionArchives(
    queries,
    archiveDemand && archiveConnected && "background",
  );
  const archivedKeys = useMemo(() => new Set(archived), [archived]);
  const archivedDmUnread = useSidebarRowUnread(
    queries.unread,
    JSON.stringify(
      channels
        .filter(
          (channel) =>
            channel.channelType === "dm" &&
            channel.participants?.length === 1 &&
            archivedKeys.has(channel.participants[0] ?? ""),
        )
        .map((channel) => channel.id),
    ),
  );
  const sidebarChannels = useMemo(
    () =>
      channels.filter(
        (channel) =>
          channel.id !== promotedDm &&
          !channel.huddle &&
          !channel.metadataPending &&
          // Identity archival changes discovery, never the conversation itself.
          !(
            channel.channelType === "dm" &&
            channel.participants?.length === 1 &&
            channel.participants[0] !== viewer &&
            archivedKeys.has(channel.participants[0] ?? "") &&
            !conversationUnread(
              archivedDmUnread.get(channel.id) ??
                queries.unread.snapshot({
                  kind: "channel",
                  channelId: channel.id,
                }),
            )
          ) &&
          (channel.channelType !== "solo" ||
            (eligibleSolo(channel, viewer) &&
              !regions.excluded.has(channel.id))) &&
          (!preparingDm ||
            preparingDm.existing.has(channel.id) ||
            channel.channelType !== "dm" ||
            channel.members?.length !== preparingDm.members.size ||
            !channel.members.every((member) =>
              preparingDm.members.has(member),
            )),
      ),
    [
      channels,
      preparingDm,
      promotedDm,
      regions.excluded,
      viewer,
      archivedKeys,
      archivedDmUnread,
      queries.unread,
    ],
  );
  const currentDraft =
    target.kind === "page" && target.pluginId === "buzz.channels"
      ? soloDraft(target.route?.params)
      : undefined;
  const draftProjects = useSoloDraftProjects(
    queries,
    scope,
    preferences.data?.sections.map(({ id }) => id) ?? [],
  );
  const starredDraft = useStarredSoloDraft(queries, scope);
  const drafts = draftProjects.map((id) =>
    soloDraftTarget(scope, id ? { project: id } : {}),
  );
  if (starredDraft) drafts.push(soloDraftTarget(scope, { starred: true }));
  if (currentDraft && !currentDraft.region) {
    const index = currentDraft.linked
      ? -1
      : currentDraft.starred
        ? starredDraft
          ? draftProjects.length
          : -1
        : draftProjects.indexOf(currentDraft.project ?? "");
    if (index < 0) drafts.push(target);
    else drafts[index] = target;
  }
  const draftSections = new Set(
    draftProjects.map((id) => draftSection({ project: id })),
  );
  if (starredDraft) draftSections.add("starred");
  if (currentDraft && !currentDraft.region)
    draftSections.add(draftSection(currentDraft));
  const activeDraftSections = JSON.stringify([...draftSections]);
  const [workspaceFrames, setWorkspaceFrames] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const registerWorkspaceFrame = useCallback((key: string) => {
    setWorkspaceFrames((previous) => new Set([...previous, key]));
    return () =>
      setWorkspaceFrames((previous) => {
        if (!previous.has(key)) return previous;
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
  }, []);
  const hasPages = !!pages;
  const cards = useMemo(
    () =>
      sidebarSections(
        sidebarChannels,
        preferences.data,
        new Set([...hiddenDms.hiddenIds, ...dmVisibility.hidden]),
        chatsOnly,
        new Set<string>(JSON.parse(activeDraftSections)),
        regions.managed,
        hasPages,
      ),
    [
      hasPages,
      sidebarChannels,
      preferences.data,
      hiddenDms.hiddenIds,
      dmVisibility.hidden,
      chatsOnly,
      activeDraftSections,
      regions.managed,
    ],
  );
  // Cards default to Recent and the last 30 days, which both need activity;
  // the session reads it on its own only for saved choices. Only cards that
  // render count, and only once saved choices settle, so an all-A–Z sidebar
  // never reads activity at startup.
  const preferencesSettled =
    !!preferences.data ||
    preferences.status === "error" ||
    preferences.status === "unsupported";
  const needsActivity =
    preferencesSettled &&
    cards.some(
      ({ key }) =>
        sidebarSortNeedsActivity(sectionSort(key)) ||
        sectionSortModifiers(key).length > 0 ||
        preferences.data?.filters?.[preferenceGroup(key)] === "active",
    );
  useEffect(() => {
    if (needsActivity) return queries.channels.demandActivity?.();
  }, [needsActivity, queries.channels]);
  const startup = useSidebarStartup(
    queries,
    list,
    preferences,
    sortModesReady,
    needsActivity,
  );
  const sections = startup.ready ? cards : noSections;
  const hiddenCardKeys = useHiddenSidebarCardKeys(contributions);
  // Projection rejects duplicate ids; optimistic creates skip existing ids.
  const slotsMounted =
    slotsReady?.([
      ...sections.flatMap(({ key }) => (workspaceFrames.has(key) ? [] : [key])),
      ...contributions
        .map(({ key }) => contributedSidebarSectionKey(key))
        .filter((key) => !hiddenCardKeys.has(key)),
    ]) ?? true;
  // A target for another community has no destination in this sidebar.
  const location =
    "scope" in target &&
    target.scope &&
    (target.scope.viewer !== viewer ||
      target.scope.communityOrigin !== scope.slice(0, -(viewer.length + 1)))
      ? undefined
      : sidebarEntryLocation(target);
  const sidebar = useSidebarView(
    scope,
    layoutReady &&
      slotsMounted &&
      startup.ready &&
      list.status === "ready" &&
      (preferences.status !== "loading" || !!preferences.cached),
    location,
    preserveSidebar,
  );
  const current = channels.find(
    (channel) =>
      channel.id ===
      (target.kind === "conversation" ? target.channelId : undefined),
  );
  const shownSelected =
    preserveSidebar || composingMessage ? undefined : current?.id;
  const composesChats = !!visibleSoloRegions(
    regions.regions,
    sidebar.soloRegionOrder ?? sidebar.contributionOrder,
    (identity) =>
      identity !== undefined &&
      registeredSections.some(
        (entry) => soloRegionCardToken(entry)?.identity === identity,
      ),
  ).find((region) => region.source)?.source?.composeWorkspaces;
  // A region can compose ordinary chats. Mixed workspaces and Starred retain
  // their unified sidebar placement.
  const composedChatSections = new Set<string>();
  if (composesChats) {
    composedChatSections.add("solo");
    const mixed = new Set(
      sidebarChannels.flatMap((channel) => {
        const workspace = preferences.data?.assignments[channel.id];
        return workspace && channel.channelType !== "solo" ? [workspace] : [];
      }),
    );
    for (const { key } of sections)
      if (key.startsWith("group:") && !mixed.has(key.slice(6)))
        composedChatSections.add(key);
  }
  const selectedSection =
    target.kind === "conversation"
      ? sections.find(({ key, rows }) =>
          rows.some(
            ({ id, channelType }) =>
              id === target.channelId &&
              channelType !== "solo" &&
              (key === "starred" || !claimedChannelIds.has(id)),
          ),
        )?.key
      : undefined;
  const ordinarySelection =
    selectedSection && !composedChatSections.has(selectedSection)
      ? selectedSection
      : undefined;
  const previousLocation = useRef(sidebar.savedLocation ?? location);
  const destinationLocation =
    target.kind === "conversation" || currentDraft ? location : undefined;
  const pendingExpansion = useRef(false);
  useLayoutEffect(() => {
    if (!destinationLocation) {
      pendingExpansion.current = false;
      return;
    }
    if (destinationLocation !== previousLocation.current) {
      previousLocation.current = destinationLocation;
      pendingExpansion.current =
        !preserveSidebar && !navigator.snapshot().attempt.traversal;
    }
    if (pendingExpansion.current && ordinarySelection && !preserveSidebar) {
      pendingExpansion.current = false;
      sidebar.toggle(ordinarySelection, true);
    }
  }, [
    destinationLocation,
    navigator,
    ordinarySelection,
    preserveSidebar,
    sidebar.toggle,
  ]);
  const [chatTool, setChatTool] = useState<{
    channel: ChannelSummary;
    kind: "share" | "convert" | "settings";
    visit: AbortSignal;
  }>();
  const [renamingChat, setRenamingChat] = useState<string>();
  const renameFocus = useRef<{ id: string; from: Element | null } | undefined>(
    undefined,
  );
  const pendingChatClick = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const renamingSection = sections.find(({ rows }) =>
    rows.some(
      (channel) =>
        channel.id === renamingChat && channel.channelType === "solo",
    ),
  )?.key;
  if (renamingChat && !renamingSection) setRenamingChat(undefined);
  const renameChat = useCallback((id: string) => {
    setRenamingChat(id);
    return true;
  }, []);
  const openChatTool = (
    channel: ChannelSummary,
    kind: NonNullable<typeof chatTool>["kind"],
  ) => {
    const visit = navigator.snapshot().attempt.signal;
    requestAnimationFrame(() => {
      if (mounted.current && !visit.aborted)
        setChatTool({ channel, kind, visit });
    });
  };
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const createChannelTrigger = useRef<HTMLButtonElement>(null);
  const removedRowFocus = useRef<
    { channelId: string; target: HTMLElement } | undefined
  >(undefined);
  // Focus a mute-recovery notice asked for while a row menu was open. The menu
  // returns focus to its own row on close, so it must return here instead.
  const recoveryFocus = useRef<string | undefined>(undefined);
  const pendingCreate = useRef<ChannelSummary | undefined>(undefined);
  const [creatingSection, setCreatingSection] = useState(false);
  const createSectionTrigger = useRef<HTMLButtonElement>(null);
  // The workspace whose name is being edited in its card header.
  // One inline rename at a time. Each edit gets its own number so a late save
  // from an earlier edit cannot close a newer one.
  const [namingWorkspace, setNamingWorkspace] = useState<{
    key: string;
    edit: number;
  }>();
  const workspaceEdits = useRef(0);
  const [creatingFor, setCreatingFor] = useState<{
    channel: ChannelSummary;
    surface?: ChannelMenuSurface;
    position?: "first";
  }>();

  const createOrigin = creatingFor?.surface?.signal;
  useLayoutEffect(() => {
    if (!createOrigin) return;
    const retire = () =>
      setCreatingFor((previous) =>
        previous?.surface?.signal === createOrigin ? undefined : previous,
      );
    if (createOrigin.aborted) retire();
    else createOrigin.addEventListener("abort", retire, { once: true });
    return () => createOrigin.removeEventListener("abort", retire);
  }, [createOrigin]);

  const [initialGroup, setInitialGroup] = useState("");
  const [initialStarred, setInitialStarred] = useState(false);
  const [workspaceSettings, setWorkspaceSettings] = useState<{
    id: string;
    name: string;
    icon?: string | undefined;
    trigger: RefObject<HTMLButtonElement | null>;
  }>();
  const newChat = (placement: Pick<SoloDraft, "project" | "starred"> = {}) => {
    if (relay.snapshot().session !== queries) return;
    const current = navigator.snapshot().entry.target;
    const destination = resumeSoloDraftTarget(scope, current, placement);
    if (destination === current) {
      soloDraftInput()?.focus();
      return;
    }
    const { project } = placement;
    if (project && !hasSoloDraft(queries, scope, project))
      resetNewChatProject(scope, project);
    void navigator.open(destination);
  };
  const sectionDrafts = (key: string) =>
    drafts.flatMap((destination) => {
      if (destination.kind !== "page") return [];
      const draft = soloDraft(destination.route?.params);
      if (draftSection(draft) !== key) return [];
      const selected =
        !!currentDraft &&
        !currentDraft.region &&
        draft?.linked === currentDraft.linked &&
        draft?.project === currentDraft.project &&
        draft?.starred === currentDraft.starred;
      return [
        <NewChatDraftItem
          key={draft?.linked ?? draft?.project ?? "new-chat"}
          onSpring={() => void navigator.open(destination)}
          aria-description="Unsent draft"
          selected={selected}
          aria-current={selected ? "page" : undefined}
          onClick={() => {
            if (selected) soloDraftInput()?.focus();
            else void navigator.open(destination);
          }}
        />,
      ];
    });
  const setupNotices = useSyncExternalStore(
    queries.channelCreation.subscribe,
    queries.channelCreation.notices,
    queries.channelCreation.notices,
  );
  useEffect(() => {
    if (list.status === "ready") {
      queries.channelKit.ensure();
      void queries.unread.ensure();
    }
  }, [queries, list.status]);
  const notify = useToastNotification();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const chooseLifecycle = (
    channel: ChannelSummary,
    action: ChannelLifecycleAction,
  ) => {
    // Let the existing context menu restore focus before opening confirmation.
    requestAnimationFrame(() => {
      if (mounted.current) handoff?.openLifecycle(channel, action);
    });
  };
  useLayoutEffect(() => {
    if (!slotsMounted || !lifecycleFocus.current || lifecycleDialog) return;
    const id = lifecycleFocus.current;
    lifecycleFocus.current = undefined;
    const trigger = lifecycleTrigger.current;
    lifecycleTrigger.current = undefined;
    // The pending operation is nonmodal; keep focus where the user moved it.
    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      !document.activeElement.closest("[inert]")
    )
      return;
    if (trigger?.isConnected && !trigger.closest("[inert]")) {
      trigger.focus({ preventScroll: true });
      return;
    }
    const rows = activeChannelRows(sidebar.list.current);
    const row =
      rows.find(
        (row) => row.dataset.channelId === id && row.getClientRects().length,
      ) ??
      cardFocusFallback(sidebar.list.current, channelSectionKey(id)) ??
      rows.find((row) => row.getClientRects().length);
    (
      row ??
      sidebar.list.current
        ?.closest("aside")
        ?.querySelector<HTMLButtonElement>("button")
    )?.focus({ preventScroll: true });
  }, [channelSectionKey, lifecycleDialog, sidebar.list, slotsMounted]);
  const select = useCallback(
    (id: string) => {
      const parts = splitPartition(scope);
      if (!viewer || !parts || relay.snapshot().session !== queries) return;
      clientMetrics.channelIntent(id, window.event);
      writeView(scope, "selected-channel", id);
      void navigator.open({
        version: 1,
        kind: "conversation",
        channelId: id,
        scope: { viewer, communityOrigin: parts.communityOrigin },
      });
    },
    [navigator, relay, queries, scope, viewer],
  );
  const openActivityMessage = useCallback(
    (
      channelId: string,
      messageId: string | undefined,
      threadRootId?: string,
    ) => {
      if (!viewer || relay.snapshot().session !== queries) return;
      const trigger =
        activeChannelRows(sidebar.list.current).find(
          (row) => row.dataset.channelId === channelId,
        ) ?? null;
      const result = navigator.open({
        version: 1,
        kind: "conversation",
        channelId,
        ...(messageId ? { messageId } : {}),
        // A page may claim the thread, as it may a link to it.
        ...(messageId && threadRootId
          ? { threadRootId, messageLink: "thread" as const }
          : {}),
        scope: {
          viewer,
          communityOrigin: scope.slice(0, -(viewer.length + 1)),
        },
      });
      const { attempt } = navigator.snapshot();
      const target = attempt.entry.target;
      if (
        activityThread &&
        messageId &&
        target.kind === "conversation" &&
        target.channelId === channelId &&
        target.messageId === messageId
      ) {
        const intent = {
          channelId,
          messageId,
          trigger,
          entryId: attempt.entry.id,
          signal: attempt.signal,
        };
        activityThread.current = intent;
        void result.then(() => {
          if (activityThread.current === intent)
            activityThread.current = undefined;
        });
      }
    },
    [viewer, relay, queries, activityThread, sidebar.list, navigator, scope],
  );
  const openActivityThread = useCallback(
    (channelId: string, rootId: string) =>
      openActivityMessage(channelId, rootId, rootId),
    [openActivityMessage],
  );
  const openWorkingAgent = useCallback(
    (channelId: string, _agent: string, messageId: string | undefined) => {
      const root =
        messageId &&
        queries.channels
          .list()
          .channels.find((channel) => channel.id === channelId)?.channelType !==
          "solo" &&
        queries.channels
          .window(channelId)
          .rows.some((row) => row.id === messageId && !row.threadRootId);
      openActivityMessage(channelId, messageId, root ? messageId : undefined);
    },
    [queries, openActivityMessage],
  );
  const openAgentActivity = useCallback(
    (channelId: string, agent: string, messageId: string | undefined) => {
      if (!viewer || relay.snapshot().session !== queries) return;
      const isChat = queries.channels
        .list()
        .channels.some(
          (row) => row.id === channelId && row.channelType === "solo",
        );
      const transcript = isChat
        ? {}
        : activityTranscript(queries.channels, channelId, messageId);
      const intent = {
        channelId,
        agent,
        trigger:
          activeChannelRows(sidebar.list.current).find(
            (row) => row.dataset.channelId === channelId,
          ) ?? null,
        ...(transcript && { transcript }),
      };
      if (activityAgent) activityAgent.current = intent;
      void navigator
        .open({
          version: 1,
          kind: "conversation",
          channelId,
          scope: {
            viewer,
            communityOrigin: scope.slice(0, -(viewer.length + 1)),
          },
        })
        .then((result) => {
          if (result.status !== "opened" && activityAgent?.current === intent)
            activityAgent.current = undefined;
        });
    },
    [viewer, relay, queries, activityAgent, sidebar.list, navigator, scope],
  );
  const createChannel = async (input: CreateChannelInput) => {
    const id = await queries.channelCreation.create(input);
    if (mounted.current)
      revealCreatedChannel(relay, queries, navigator, input, id, (key) =>
        sidebar.toggle(key, true),
      );
  };
  const rowUnread = useSidebarRowUnread(
    queries.unread,
    JSON.stringify(
      sections.flatMap((section) =>
        rowSortModes.some((mode) => mode.id === sectionSort(section.key)) ||
        sectionSortModifiers(section.key).length > 0
          ? section.rows.map((channel) => channel.id)
          : [],
      ),
    ),
  );
  const sortedSections = useMemo(
    () =>
      rowSortModes.length || rowSortModifiers.length
        ? sections.map((section) => {
            const mode = rowSortModes.find(
              (candidate) => candidate.id === sectionSort(section.key),
            );
            const activeModifiers = sectionSortModifiers(section.key);
            if (!mode && !activeModifiers.length) return section;
            const candidates = section.rows.map((channel) => ({
              channel,
              data: sidebarRow(
                channel,
                pluginRowSectionKey(channel, section.key),
                rowUnread.get(channel.id) ??
                  queries.unread.snapshot({
                    kind: "channel",
                    channelId: channel.id,
                  }),
                channel.id === shownSelected,
              ),
            }));
            const primary = mode
              ? sortSidebarRows(candidates, mode, ({ data }) => data)
              : candidates;
            const sorted = applySidebarRowSortModifiers(
              primary,
              activeModifiers,
              ({ data }) => data,
            );
            return sorted === candidates
              ? section
              : { ...section, rows: sorted.map(({ channel }) => channel) };
          })
        : sections,
    [
      sections,
      rowSortModes,
      rowSortModifiers.length,
      sectionSort,
      sectionSortModifiers,
      rowUnread,
      queries.unread,
      shownSelected,
    ],
  );
  // Conversations that wait on you lead each card that shows unreads first.
  const showsUnreadsFirst = useSidebarUnreadsFirst(scope);
  const waitingChannels = useWaitingChannels(
    queries.unread,
    preferences.data?.muted,
    current?.id,
  );
  const orderedSections = useMemo(
    () =>
      sortedSections.map((section) => {
        if (!showsUnreadsFirst(section.key)) return section;
        const rows = unreadsFirst(
          section.rows,
          waitingChannels,
          (channel) => channel.id,
        );
        return rows === section.rows
          ? section
          : { ...section, rows: [...rows] };
      }),
    [sortedSections, showsUnreadsFirst, waitingChannels],
  );
  // A single row returning from a claiming plugin card reuses the same hold as
  // a freshly moved row so it stays visible in its home card past filters/caps.
  const effectiveUnclaimedId =
    unclaimedId &&
    !claimedChannelIds.has(unclaimedId) &&
    sections.some(
      (section) =>
        section.key !== "starred" &&
        section.rows.some((row) => row.id === unclaimedId),
    )
      ? unclaimedId
      : undefined;
  // Filtering keeps the open conversation, any that need you and the row being
  // acted on, so Mark read in an Unreads card keeps your place; the card's size
  // then cuts off what the filter leaves.
  const shownSections = useSidebarFilters(
    orderedSections
      .filter(({ key }) => !workspaceFrames.has(key))
      .map((section) => {
        if (composedChatSections.has(section.key))
          return { ...section, rows: [] };
        if (section.key === "starred" || claimedChannelIds.size === 0)
          return section;
        const rows = section.rows.filter(
          (channel) => !claimedChannelIds.has(channel.id),
        );
        return rows.length === section.rows.length
          ? section
          : { ...section, rows };
      }),
    sectionPreferences(preferences.data?.filters),
    current?.id,
    moved || actingOn || effectiveUnclaimedId
      ? new Set(
          [
            ...waitingChannels,
            moved?.channelId,
            actingOn,
            effectiveUnclaimedId,
          ].filter((id): id is string => !!id),
        )
      : waitingChannels,
    queries.unread,
    preferences.data?.muted,
    sectionPreferences(preferences.data?.activeWindowSeconds),
    list.activityStatus === "ready",
  );
  const movedId = moved?.channelId;
  useReleaseOnLeave(movedId, () => setMoved(undefined));
  useReleaseOnLeave(effectiveUnclaimedId, clearUnclaimed);
  useReleaseOnLeave(actingOn, () => setActingOn(undefined));
  // Opening any conversation lets the filter apply again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears on change
  useEffect(() => {
    setMoved(undefined);
    setActingOn(undefined);
    clearUnclaimed();
  }, [current?.id]);
  const focusChannelPlacement = (channelId: string) => {
    const key = channelSectionKey(channelId);
    // Solo chats show here only as favorites; elsewhere Solo owns their rows.
    if (
      key === "starred" ||
      queries.channels.list().channels.find(({ id }) => id === channelId)
        ?.channelType !== "solo"
    )
      sidebar.toggle(key, true);
    setRowFocus(channelId);
  };
  /** Keeps a moved row in its new section, past that section's filter, and
   * focuses it until focus leaves the row or the save fails. */
  const holdPlacement = (channelId: string, saving: Promise<unknown>) => {
    setMoved({ channelId, key: channelSectionKey(channelId) });
    focusChannelPlacement(channelId);
    void saving.catch(() =>
      setMoved((last) => (last?.channelId === channelId ? undefined : last)),
    );
  };
  const placementHandoff = useRef(holdPlacement);
  placementHandoff.current = holdPlacement;
  const moveChannel = (
    channelId: string,
    operation: () => Promise<unknown>,
    surface?: ChannelMenuSurface,
  ) => {
    const saving = operation(); // Publishes optimistic placement synchronously.
    if (surface) {
      surface.close();
      surface.focus();
    } else {
      closeRowMenu();
      holdPlacement(channelId, saving);
    }
    void saving.catch(() => {
      // The session exposes retry even after page/menu unmount. Restore a row
      // focus lost to rollback, but never steal focus from another control.
      if (
        !surface &&
        sidebar.list.current?.isConnected &&
        document.activeElement === document.body
      )
        focusChannelPlacement(channelId);
    });
  };
  const assignGroup = (
    channelId: string,
    sectionId?: string,
    surface?: ChannelMenuSurface,
  ) =>
    moveChannel(
      channelId,
      () => {
        const refusal = prepareSoloMove(queries, channelId);
        return refusal
          ? Promise.reject(new Error(refusal))
          : preferences.assign(channelId, sectionId);
      },
      surface,
    );
  const setChannelStar = (
    channelId: string,
    starred: boolean,
    surface?: ChannelMenuSurface,
  ) =>
    moveChannel(
      channelId,
      () => preferences.setStar(channelId, starred),
      surface,
    );
  const placementWritable =
    preferences.writable && preferences.starWritable && !!preferences.data;
  // Group drags land on the placement drop targets, so they need both writers.
  const orderWritable = placementWritable && preferences.sectionOrderWritable;
  const groupIds = workspaceSectionOrder(preferences.data);
  const topLevelGroupIds = groupIds.filter((key) => !workspaceFrames.has(key));
  // Saved order uses the same section keys as collapse and drag. A Solo-region
  // card without its own saved position inherits its legacy Solo region slot.
  const effectiveContributionOrder = useMemo(() => {
    const order = sidebar.contributionOrder;
    const aliases = new Map<string, string>();
    for (const entry of contributions) {
      const token = soloRegionCardToken(entry);
      if (!token) continue;
      const cardKey = contributedSidebarSectionKey(entry.key);
      const legacyKey = `solo-region:${token.key}`;
      if (!order.includes(cardKey) && order.includes(legacyKey))
        aliases.set(legacyKey, cardKey);
    }
    return aliases.size ? order.map((key) => aliases.get(key) ?? key) : order;
  }, [sidebar.contributionOrder, contributions]);
  const orderedContributions = orderContributedSidebarSections(
    contributions.map((entry) => ({
      key: contributedSidebarSectionKey(entry.key),
      entry,
    })),
    effectiveContributionOrder,
  ).map(({ entry }) => entry);
  const soloCards = visibleSoloRegions(
    regions.regions,
    sidebar.contributionOrder,
    (identity) =>
      identity !== undefined &&
      registeredSections.some(
        (entry) => soloRegionCardToken(entry)?.identity === identity,
      ),
  );
  // Keep hidden Solo regions in the reorderable order so moving a built-in
  // card past a sibling Solo card preserves which Solo plugin comes first.
  const allSoloCardKeys = orderContributedSidebarSections(
    regions.regions
      .filter(
        (region) =>
          region.reason !== "disabled" &&
          (!region.source ||
            !registeredSections.some(
              (entry) =>
                soloRegionCardToken(entry)?.identity ===
                region.source?.identity,
            )),
      )
      .map((region) => ({ key: `solo-region:${region.key}` })),
    sidebar.contributionOrder,
  ).map(({ key }) => key);
  const visibleCardKeys = new Set([
    ...orderedContributions
      .map(({ key }) => contributedSidebarSectionKey(key))
      .filter((key) => !hiddenCardKeys.has(key)),
    ...soloCards.map(({ key }) => `solo-region:${key}`),
  ]);
  const orderedCardKeys = orderContributedSidebarSections(
    [
      ...orderedContributions.map(({ key }) => ({
        key: contributedSidebarSectionKey(key),
      })),
      ...allSoloCardKeys.map((key) => ({ key })),
    ],
    effectiveContributionOrder,
  ).map(({ key }) => key);
  // Plugin cards and Solo regions share the existing local placement owner,
  // anchoring only to top-level built-in cards (not embedded workspaces).
  const cardIndex = placeContributedSidebarCards(
    topLevelGroupIds,
    orderedCardKeys,
    effectiveContributionOrder,
  );
  const indexOf = (key: string) =>
    cardIndex.get(key) ?? topLevelGroupIds.indexOf(key);
  const byIndex = (a: string, b: string) => indexOf(a) - indexOf(b);
  // Every top-level reorderable key, shown or not, in sidebar order.
  const sidebarOrder = [...topLevelGroupIds, ...cardIndex.keys()].sort(byIndex);
  // The cards as shown: each built-in section keeps its place, and each plugin
  // card goes in ahead of the first built-in section it sorts before.
  const pendingCards = [...cardIndex.keys()]
    .filter((key) => visibleCardKeys.has(key))
    .sort(byIndex);
  const shownOrder: string[] = [];
  for (const { key } of shownSections) {
    const at = topLevelGroupIds.indexOf(key);
    while (at >= 0 && pendingCards[0] && indexOf(pendingCards[0]) < at)
      shownOrder.push(pendingCards.shift() ?? "");
    shownOrder.push(key);
  }
  shownOrder.push(...pendingCards);
  const moveGroup = (sectionId: string, to: number) => {
    const ids = groupIds.filter((id) => id !== sectionId);
    ids.splice(to, 0, sectionId);
    void preferences.reorderSections(sectionId, ids).catch(() => {});
  };
  const cardOrder = useRef(sidebar.contributionOrder);
  cardOrder.current = sidebar.contributionOrder;
  const reorderSection = (sectionKey: string, overKey: string) => {
    const card = cardIndex.has(sectionKey);
    const order = [...sidebarOrder];
    const from = order.indexOf(sectionKey);
    const to = order.indexOf(overKey);
    if (from < 0 || to < 0) {
      if (!card) moveGroup(sectionKey, groupIds.indexOf(overKey));
      return;
    }
    order.splice(from, 1);
    order.splice(to, 0, sectionKey);
    const previous = sidebar.contributionOrder;
    const nextTopLevel = order.filter((key) => !cardIndex.has(key));
    // A built-in move whose new order already places every card identically
    // under the saved anchors needs no local card-order rewrite.
    const sameBuiltInPlacement =
      !card &&
      cardIndex.size > 0 &&
      (() => {
        const placed = placeContributedSidebarCards(
          nextTopLevel,
          orderedCardKeys,
          effectiveContributionOrder,
        );
        const at = (key: string) =>
          placed.get(key) ?? nextTopLevel.indexOf(key);
        return sameOrder(
          [...nextTopLevel, ...placed.keys()].sort((a, b) => at(a) - at(b)),
          order,
        );
      })();
    const next =
      cardIndex.size && !sameBuiltInPlacement
        ? mergeSidebarOrder(
            effectiveContributionOrder,
            order,
            topLevelGroupIds,
            sectionKey,
          )
        : undefined;
    const previousSoloOrder = sidebar.soloRegionOrder;
    if (next) {
      const priorSoloOrder = previousSoloOrder ?? [
        ...previous.filter((key) => key.startsWith("solo-region:")),
        ...allSoloCardKeys.filter((key) => !previous.includes(key)),
      ];
      const beforeSolo = sidebarOrder.filter((key) =>
        key.startsWith("solo-region:"),
      );
      const afterSolo = order.filter((key) => key.startsWith("solo-region:"));
      const nextSoloOrder =
        sectionKey.startsWith("solo-region:") &&
        !sameOrder(beforeSolo, afterSolo)
          ? next.filter((key) => key.startsWith("solo-region:"))
          : priorSoloOrder;
      sidebar.setContributionOrder(next, nextSoloOrder);
    }
    if (card) return;
    const topLevelSet = new Set(topLevelGroupIds);
    const leadingEmbedded: string[] = [];
    const afterTopLevel = new Map<string, string[]>();
    let lastTop: string | undefined;
    for (const key of groupIds) {
      if (topLevelSet.has(key)) lastTop = key;
      else if (lastTop === undefined) leadingEmbedded.push(key);
      else
        afterTopLevel.set(lastTop, [
          ...(afterTopLevel.get(lastTop) ?? []),
          key,
        ]);
    }
    const ids = [
      ...leadingEmbedded,
      ...nextTopLevel.flatMap((key) => [
        key,
        ...(afterTopLevel.get(key) ?? []),
      ]),
    ];
    if (ids.every((key, index) => key === groupIds[index])) return;
    void preferences.reorderSections(sectionKey, ids).catch(() => {
      // The sections fall back to their saved order; put the cards back
      // beside them, unless the order has changed again since.
      if (next && sameOrder(cardOrder.current, next))
        sidebar.setContributionOrder(previous, previousSoloOrder);
    });
  };
  const sectionMove = (key: string) => {
    if (!cardIndex.has(key) && !orderWritable) return undefined;
    const index = shownOrder.indexOf(key);
    const previous = shownOrder[index - 1];
    const next = shownOrder[index + 1];
    return {
      ...(previous ? { up: () => reorderSection(key, previous) } : {}),
      ...(next ? { down: () => reorderSection(key, next) } : {}),
    };
  };
  const setSectionFilter = (
    key: string,
    mode: SidebarFilterMode,
    activeWindowSeconds?: number | null,
  ) =>
    preferences.setFilter(
      preferenceGroup(key),
      mode,
      preferences.data?.sections.map((section) => section.id) ?? [],
      undefined,
      activeWindowSeconds,
    );
  const setSectionSort = (key: string, mode: SidebarSortMode) => {
    void preferences
      .setSort(
        key.startsWith("group:") ? `section:${key.slice(6)}` : key,
        mode,
        preferences.data?.sections.map((section) => section.id) ?? [],
      )
      .catch(() => {});
  };
  // Compose actual items here; menu availability is their count, not the policy
  // of any one action. Sibling actions keep their own eligibility checks.
  const rowActions = (
    channel: ChannelSummary,
    sectionKey: string,
    surface?: ChannelMenuSurface,
    options?: {
      includeRowOnly?: boolean;
      onRename?: (() => void) | undefined;
    },
  ) => {
    const actions: ReactNode[] = [];
    const includeRowOnly = !surface || options?.includeRowOnly;
    if (
      includeRowOnly &&
      (channel.channelType === "stream" || channel.channelType === "forum")
    )
      actions.push(
        <TeamRowControlMenuItems
          key="team-row-controls"
          session={queries}
          channelId={channel.id}
        />,
      );
    if (includeRowOnly && channel.channelType === "solo") {
      actions.push(
        <SoloChatMenuItems
          key="chat-tools"
          session={queries}
          channel={channel}
          includeChannelControls={false}
          onSettings={() => openChatTool(channel, "settings")}
          onShare={() => openChatTool(channel, "share")}
          onConvert={() => openChatTool(channel, "convert")}
          onRename={
            canEditLifetime(queries, channel)
              ? options && "onRename" in options
                ? options.onRename
                : () => setRenamingChat(channel.id)
              : undefined
          }
        >
          {chatMenuEntries?.map(({ key, component: Menu }) => (
            <Menu key={key} session={queries} channelId={channel.id} />
          ))}
        </SoloChatMenuItems>,
      );
    }
    if (preferences.starWritable && !regions.managed.has(channel.id))
      actions.push(
        <MoveToSubmenu
          key="move-channel"
          session={queries}
          channelId={channel.id}
          channelName={channel.name}
          // The root restores by channel identity after relocation;
          // a nested popup must not refocus its retired trigger.
          finalFocus={false}
          closeOnClick={false}
          onStar={(starred) =>
            void setChannelStar(channel.id, starred, surface)
          }
          onAssign={(sectionId) =>
            void assignGroup(channel.id, sectionId, surface)
          }
          onCreate={() => {
            if (surface) {
              surface.close(() => false);
              requestAnimationFrame(() => {
                if (
                  mounted.current &&
                  !surface.signal?.aborted &&
                  queries.sidebarPreferences.sectionCreationWritable &&
                  relay.snapshot().session === queries
                )
                  setCreatingFor({ channel, surface });
              });
            } else pendingCreate.current = channel;
          }}
        />,
      );
    const muteable =
      queries.sidebarPreferences.muteWritable && !!preferences.data;
    const readable = queries.unread.sync().capability === "frontier-sync";
    const entries: (
      | {
          group?: readonly SidebarRowMenuGroup[] | undefined;
          icon: ReactNode;
          item: ReactNode;
        }
      | {
          group?: readonly SidebarRowMenuGroup[] | undefined;
          pluginKey: string;
          icon: ReactNode;
          item: ReactNode;
        }
    )[] = [];
    if (muteable && mute) {
      const intent = mute.intents.get(channel.id);
      const muted = intent?.pending
        ? intent.muted
        : (preferences.data?.muted.includes(channel.id) ?? false);
      entries.push({
        group: [{ id: "notifications", label: "Notifications" }],
        icon: <BellIcon size={14} />,
        item: (
          <MenuItem
            key="mute"
            disabled={surface?.pending ?? readWrite?.pending ?? false}
            onClick={() => mute.change(channel.id, channel.name, !muted)}
          >
            <MenuIcon>
              {muted ? <BellIcon size={14} /> : <BellSlashIcon size={14} />}
            </MenuIcon>
            {muted ? "Unmute" : "Mute"}
          </MenuItem>
        ),
      });
    }
    for (const item of sidebarRowMenuItems(
      rowContributions,
      sidebarRow(
        channel,
        pluginRowSectionKey(channel, sectionKey),
        rowUnread.get(channel.id) ??
          queries.unread.snapshot({ kind: "channel", channelId: channel.id }),
        channel.id === shownSelected,
      ),
    )) {
      entries.push({
        group: item.group,
        pluginKey: item.key,
        icon: item.icon,
        item: (
          <ContributionBoundary
            key={item.key}
            fallback={null}
            resetIdentity={rowContributions}
          >
            <MenuItem
              disabled={surface?.pending ?? readWrite?.pending ?? false}
              onClick={() => {
                try {
                  void Promise.resolve(item.onSelect()).catch((error) =>
                    console.error(`Row menu item failed: ${item.key}`, error),
                  );
                } catch (error) {
                  console.error(`Row menu item failed: ${item.key}`, error);
                }
              }}
            >
              <MenuIcon>{item.icon}</MenuIcon>
              {item.label}
            </MenuItem>
          </ContributionBoundary>
        ),
      });
    }
    const renderLayoutNodes = (
      nodes: readonly SidebarRowMenuLayoutNode<(typeof entries)[number]>[],
    ): ReactNode[] =>
      nodes.map((node) => {
        if (node.kind === "item") return node.item.item;
        const trigger = node.members.reduceRight<ReactNode>(
          (fallback, entry) => {
            const button = (
              <MenuSubmenuTrigger>
                <MenuIcon>{entry.icon}</MenuIcon>
                {node.label}
              </MenuSubmenuTrigger>
            );
            if (!("pluginKey" in entry)) return button;
            return (
              <ContributionBoundary
                key={entry.pluginKey}
                resetIdentity={rowContributions}
                fallback={fallback}
              >
                {button}
              </ContributionBoundary>
            );
          },
          null,
        );
        return (
          <MenuSubmenu key={`group:${node.pathKey}`}>
            {trigger}
            <MenuSubmenuPopup aria-label={`${node.label} for ${channel.name}`}>
              {renderLayoutNodes(node.children)}
            </MenuSubmenuPopup>
          </MenuSubmenu>
        );
      });
    actions.push(...renderLayoutNodes(sidebarRowMenuLayout(entries)));
    if (readable)
      actions.push(
        <ChannelReadMenuItem
          key="read"
          unread={queries.unread}
          channelId={channel.id}
          pending={surface?.pending ?? readWrite?.pending ?? false}
          run={(action) =>
            surface
              ? surface.runRead(action)
              : runReadAction(channel.id, action)
          }
        />,
      );
    actions.push(
      <ChannelCopyLinkMenuItem
        key="copy-link"
        channelId={channel.id}
        communityOrigin={splitPartition(queries.scope)?.communityOrigin}
      />,
    );
    if (includeRowOnly && !channel.archived) {
      actions.push(
        <ChannelLifecycleMenu
          key="lifecycle"
          separator={false}
          noun={lifecycleNoun(channel)}
          channel={channel}
          session={queries}
          disabled={!!lifecycleDialog}
          choose={(action) => chooseLifecycle(channel, action)}
        />,
      );
    }
    if (channel.channelType === "dm") {
      actions.push(
        <MenuItem
          key="remove-message"
          onClick={() => {
            if (surface) {
              hiddenDms.hide(channel.id);
              surface.close();
              surface.focus();
              return;
            }
            const trigger = activeChannelRows(sidebar.list.current).find(
              (row) => row.dataset.channelId === channel.id,
            );
            const section = trigger?.closest("[data-sidebar-section]");
            const rows = activeChannelRows(section);
            const index = rows.indexOf(trigger as HTMLButtonElement);
            const survivingSummary = [
              ...(sidebar.list.current?.querySelectorAll<HTMLElement>(
                "[data-sidebar-section] details > summary",
              ) ?? []),
            ].find((summary) => !section?.contains(summary));
            const target =
              rows[index + 1] ??
              rows[index - 1] ??
              section?.querySelector<HTMLElement>(
                "[data-sidebar-subnav-back]",
              ) ??
              survivingSummary;
            removedRowFocus.current = target
              ? { channelId: channel.id, target }
              : undefined;
            hiddenDms.hide(channel.id);
          }}
        >
          <MenuIcon>
            <XIcon size={14} />
          </MenuIcon>
          Close conversation
        </MenuItem>,
      );
    }
    return actions;
  };
  const {
    rowMenu,
    open: openMenu,
    close: closeMenu,
  } = useChannelRowMenu(shownSections, rowActions);
  const [actionsMenuHandle] = useState(() => createMenuHandle());
  const openRowMenu = useCallback(
    (
      channel: ChannelSummary,
      sectionKey: string,
      anchor?: HTMLElement,
      triggerId?: string,
    ) => {
      readAction.reset();
      removedRowFocus.current = undefined;
      recoveryFocus.current = undefined;
      setActingOn(channel.id);
      openMenu(channel, sectionKey, anchor, triggerId);
    },
    [openMenu, readAction.reset],
  );
  const closeRowMenu = useCallback(() => {
    readAction.reset();
    closeMenu();
  }, [closeMenu, readAction.reset]);
  const currentRowMenu = useRef(rowMenu);
  // Hidden-state callbacks run in child layout effects, before parent effects.
  currentRowMenu.current = rowMenu;
  const actionsRowMenu = rowMenu?.triggerId ? rowMenu : undefined;
  const contextRowMenu = rowMenu && !rowMenu.triggerId ? rowMenu : undefined;
  const actionsChannel = actionsRowMenu
    ? shownSections
        .find((section) => section.key === actionsRowMenu.sectionKey)
        ?.rows.find((channel) => channel.id === actionsRowMenu.channelId)
    : undefined;
  const contextChannel = contextRowMenu
    ? shownSections
        .find((section) => section.key === contextRowMenu.sectionKey)
        ?.rows.find((channel) => channel.id === contextRowMenu.channelId)
    : undefined;
  const actionsMenuOpen = !!(actionsRowMenu && actionsChannel);
  const contextMenuOpen = !!(contextRowMenu && contextChannel);
  const actionsMenuContent =
    actionsRowMenu && actionsChannel ? (
      <>
        {rowActions(actionsChannel, actionsRowMenu.sectionKey)}
        {readWrite?.pending && <p role="status">Saving…</p>}
        {readWrite?.error && <p role="alert">{readWrite.error}</p>}
      </>
    ) : undefined;
  const contextMenuContent =
    contextRowMenu && contextChannel ? (
      <>
        {rowActions(contextChannel, contextRowMenu.sectionKey)}
        {readWrite?.pending && <p role="status">Saving…</p>}
        {readWrite?.error && <p role="alert">{readWrite.error}</p>}
      </>
    ) : undefined;
  const [contextMenuPresent, setContextMenuPresent] = useState<
    { channelId: string; sectionKey: string } | undefined
  >(undefined);
  if (
    contextMenuOpen &&
    contextChannel &&
    contextRowMenu &&
    (contextMenuPresent?.channelId !== contextChannel.id ||
      contextMenuPresent?.sectionKey !== contextRowMenu.sectionKey)
  ) {
    setContextMenuPresent({
      channelId: contextChannel.id,
      sectionKey: contextRowMenu.sectionKey,
    });
  }
  const openContextForTarget = useCallback(
    (target: EventTarget | null) => {
      const element =
        target instanceof Element
          ? target.closest<HTMLElement>("[data-channel-row-context]")
          : null;
      if (!element) return false;
      const channelId = element.dataset.channelRowContext;
      const sectionKey = element.dataset.channelRowSection;
      if (!channelId || !sectionKey) return false;
      const channel = shownSections
        .find((section) => section.key === sectionKey)
        ?.rows.find((candidate) => candidate.id === channelId);
      if (!channel) return false;
      openRowMenu(channel, sectionKey);
      return true;
    },
    [shownSections, openRowMenu],
  );
  const lastActionsMenu = useRef<
    { channelId: string; label: string; content: ReactNode } | undefined
  >(undefined);
  useLayoutEffect(() => {
    if (actionsChannel && actionsMenuContent !== undefined) {
      lastActionsMenu.current = {
        channelId: actionsChannel.id,
        label: `Actions for ${actionsChannel.name}`,
        content: actionsMenuContent,
      };
    }
  }, [actionsChannel, actionsMenuContent]);
  const activeActionsMenu = actionsChannel
    ? {
        channelId: actionsChannel.id,
        label: `Actions for ${actionsChannel.name}`,
        content: actionsMenuContent,
      }
    : lastActionsMenu.current;
  const activeContextMenu =
    contextChannel && contextRowMenu
      ? {
          channelId: contextChannel.id,
          label: `Actions for ${contextChannel.name}`,
          anchor: contextRowMenu.anchor,
          content: contextMenuContent,
        }
      : undefined;
  const setRowHidden = useCallback(
    (id: string, hidden: boolean) => {
      const registration = {};
      if (hidden) {
        pluginHiddenRows.current.set(id, registration);
        const menu = currentRowMenu.current;
        if (menu?.channelId === id) {
          const target = sidebar.list.current?.querySelector<HTMLElement>(
            `[data-sidebar-section="${CSS.escape(menu.sectionKey)}"] details > summary`,
          );
          removedRowFocus.current = target
            ? { channelId: id, target }
            : undefined;
          closeRowMenu();
        }
      } else pluginHiddenRows.current.delete(id);
      return () => {
        // An exiting placement must not clear the live placement's registration.
        if (pluginHiddenRows.current.get(id) === registration)
          pluginHiddenRows.current.delete(id);
      };
    },
    [closeRowMenu, sidebar.list],
  );
  const muteRecovery = handoff?.muteRecovery;
  useLayoutEffect(() => {
    if (!muteRecovery) return;
    const callbacks = {
      focus: (channelId: string) => {
        if (currentRowMenu.current) recoveryFocus.current = channelId;
        setRowFocus(channelId);
      },
      focusPlacement: (channelId: string, saving: Promise<unknown>) =>
        placementHandoff.current(channelId, saving),
      closeMenu: closeRowMenu,
    };
    muteRecovery.current = callbacks;
    return () => {
      if (muteRecovery.current === callbacks) muteRecovery.current = undefined;
    };
  }, [muteRecovery, closeRowMenu]);
  const rowMenuClosed = useCallback((channelId: string) => {
    if (pendingCreate.current?.id === channelId) {
      setCreatingFor({ channel: pendingCreate.current });
      pendingCreate.current = undefined;
    }
  }, []);
  const handleContextMenuClosed = useCallback(
    (channelId: string, sectionKey: string) => {
      setContextMenuPresent((previous) =>
        previous?.channelId === channelId && previous.sectionKey === sectionKey
          ? undefined
          : previous,
      );
      rowMenuClosed(channelId);
    },
    [rowMenuClosed],
  );
  const rowFocusState = useRef({
    channelSectionKey,
    collapsed: sidebar.collapsed,
  });
  rowFocusState.current = {
    channelSectionKey,
    collapsed: sidebar.collapsed,
  };
  const rowFocusTarget = useCallback(
    (channelId: string) => {
      const list = sidebar.list.current;
      const row = activeChannelRows(list).find(
        (candidate) => candidate.dataset.channelId === channelId,
      );
      if (row) return row;
      const { channelSectionKey: sectionFor, collapsed } =
        rowFocusState.current;
      const sectionKey = sectionFor(channelId);
      if (!collapsed.includes(sectionKey)) return;
      return list?.querySelector<HTMLElement>(
        `[data-sidebar-section="${CSS.escape(sectionKey)}"] :is(details > summary, button[aria-expanded]:not([aria-haspopup]))`,
      );
    },
    [sidebar.list],
  );
  const rowMenuFinalFocus = useCallback(
    (channelId: string) =>
      pendingCreate.current
        ? false
        : recoveryFocus.current
          ? (rowFocusTarget(recoveryFocus.current) ?? false)
          : removedRowFocus.current?.channelId === channelId
            ? removedRowFocus.current.target
            : (rowFocusTarget(channelId) ?? false),
    [rowFocusTarget],
  );
  const sidebarFocusFallback = useCallback(
    () =>
      sidebar.list.current?.querySelector<HTMLElement>(
        "[data-sidebar-subnav-back]:not([inert] *)",
      ) ??
      activeChannelRows(sidebar.list.current).find(
        (row) => row.getClientRects().length,
      ) ??
      sidebar.list.current
        ?.closest("aside")
        ?.querySelector<HTMLButtonElement>("button"),
    [sidebar.list],
  );
  useLayoutEffect(() => {
    if (!rowFocus || !slotsMounted) return;
    (rowFocusTarget(rowFocus) ?? sidebarFocusFallback())?.focus({
      preventScroll: true,
    });
    setRowFocus(undefined);
  }, [rowFocus, rowFocusTarget, sidebarFocusFallback, slotsMounted]);
  useLayoutEffect(() => {
    const intent = renameFocus.current;
    if (renamingChat || !intent || !slotsMounted) return;
    // Let the editor unmount and the disclosure finish committing before
    // restoring focus. Preserve any focus the user has moved in the meantime.
    const frame = requestAnimationFrame(() => {
      if (renameFocus.current !== intent) return;
      renameFocus.current = undefined;
      if (
        document.activeElement !== document.body &&
        document.activeElement !== intent.from
      )
        return;
      const section = channelSectionKey(intent.id);
      const summary = sidebar.collapsed.includes(section)
        ? sidebar.list.current?.querySelector<HTMLElement>(
            `[data-sidebar-section="${CSS.escape(section)}"] details > summary`,
          )
        : undefined;
      (summary ?? rowFocusTarget(intent.id) ?? sidebarFocusFallback())?.focus({
        preventScroll: true,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    renamingChat,
    slotsMounted,
    channelSectionKey,
    rowFocusTarget,
    sidebarFocusFallback,
    sidebar.collapsed,
    sidebar.list,
  ]);
  const [groupFocus, setGroupFocus] = useState<string>();
  // Group recovery removes its focused notice; return focus to the group header.
  useLayoutEffect(() => {
    if (!groupFocus || !slotsMounted) return;
    (
      sidebar.list.current?.querySelector<HTMLElement>(
        `[data-sidebar-section="${CSS.escape(groupFocus)}"] details > summary`,
      ) ??
      sidebar.list.current?.querySelector<HTMLElement>(
        "[data-sidebar-section] details > summary",
      )
    )?.focus({ preventScroll: true });
    setGroupFocus(undefined);
  }, [groupFocus, sidebar.list, slotsMounted]);
  const runReadAction = (channelId: string, action: () => Promise<unknown>) =>
    readAction.run(action, () => {
      setRowFocus(channelId);
      closeRowMenu();
    });
  const buildCardRowMenuItemsRef = useRef<
    NonNullable<SidebarCardConversationHost["menuItems"]>
  >(() => []);
  buildCardRowMenuItemsRef.current = (channel, options) => {
    if (cached || channel.cached || relay.snapshot().session !== queries)
      return [];
    if (channel.readOnly && channel.viewerRole !== "guest")
      return [
        <ChannelCopyLinkMenuItem
          key="copy-link"
          channelId={channel.id}
          communityOrigin={splitPartition(queries.scope)?.communityOrigin}
        />,
      ];
    const placement = sections.find((section) =>
      section.rows.some((row) => row.id === channel.id),
    );
    return rowActions(channel, placement?.key ?? "channels", options.surface, {
      includeRowOnly: true,
      onRename: options.onRename,
    });
  };
  const cardConversationHost = useMemo<SidebarCardConversationHost>(
    () => ({
      session: queries,
      channels,
      dmProfiles,
      dmAgents,
      workingChannels,
      chatIcon,
      pendingClick: pendingChatClick,
      onOpenThread: openActivityThread,
      onOpenMessage: openActivityMessage,
      onOpenWorkingAgent: openWorkingAgent,
      onOpenAgentActivity: openAgentActivity,
      menuItems: (channel, options) =>
        buildCardRowMenuItemsRef.current(channel, options),
      claimConversation,
    }),
    [
      queries,
      channels,
      dmProfiles,
      dmAgents,
      workingChannels,
      chatIcon,
      openActivityThread,
      openActivityMessage,
      openWorkingAgent,
      openAgentActivity,
      claimConversation,
    ],
  );
  // Publish presentation callbacks, not a second mutation owner. Header renders
  // these elements under its own MenuRoot; a portal here would lose that context.
  const menuActions = handoff?.menuActions;
  useLayoutEffect(() => {
    menuActions?.publish((channel, surface) => {
      if (cached || channel.cached || relay.snapshot().session !== queries)
        return [];
      // A not-joined preview has no sidebar row to place, mute or mark read.
      if (channel.readOnly && channel.viewerRole !== "guest")
        return [
          <ChannelCopyLinkMenuItem
            key="copy-link"
            channelId={channel.id}
            communityOrigin={splitPartition(queries.scope)?.communityOrigin}
          />,
        ];
      const placement = sections.find((section) =>
        section.rows.some((row) => row.id === channel.id),
      );
      return rowActions(channel, placement?.key ?? "channels", surface);
    });
  });
  useLayoutEffect(() => () => menuActions?.publish(undefined), [menuActions]);
  const lifecycleCallbacks = handoff?.lifecycleCallbacks;
  const openSuccessor = handoff?.openSuccessor;
  const soloNeighborsRef = handoff?.soloNeighbors;
  useLayoutEffect(() => {
    if (!soloNeighborsRef || composesChats) return;
    const neighbors = (id: string) => {
      const shown = shownSections.flatMap(({ key, rows }) =>
        sidebar.collapsed.includes(key)
          ? []
          : rows.flatMap((row) =>
              row.channelType === "solo" &&
              !pluginHiddenRows.current.has(row.id)
                ? [row.id]
                : [],
            ),
      );
      const at = shown.indexOf(id);
      return at < 0
        ? shown
        : [...shown.slice(at + 1), ...shown.slice(0, at).reverse()];
    };
    soloNeighborsRef.current = neighbors;
    return () => {
      if (soloNeighborsRef.current === neighbors)
        soloNeighborsRef.current = undefined;
    };
  }, [composesChats, shownSections, sidebar.collapsed, soloNeighborsRef]);
  // The shown rows nearest the confirmed channel and the open one: its own
  // section's, then the nearest expanded sections'. Captured while each is
  // still listed: completion, or removal while it is open, can drop it first.
  // Kept apart, so a confirmation for another channel keeps the open one's.
  const lifecycleNeighbors = useRef<
    Partial<Record<"dialog" | "open", { id: string; ids: string[] }>>
  >({});
  useLayoutEffect(() => {
    if (!lifecycleCallbacks || !openSuccessor) return;
    const capture = (key: "dialog" | "open", anchor: string | undefined) => {
      if (!anchor) {
        delete lifecycleNeighbors.current[key];
        return;
      }
      const at = shownSections.findIndex((section) =>
        section.rows.some((row) => row.id === anchor),
      );
      const placement = shownSections[at];
      if (!placement) return;
      const shown = (section: typeof placement) =>
        sidebar.collapsed.includes(section.key)
          ? []
          : section.rows
              .filter(
                (row) =>
                  row.id === anchor || !pluginHiddenRows.current.has(row.id),
              )
              .map((row) => row.id);
      const own = shown(placement);
      const index = Math.max(own.indexOf(anchor), 0);
      lifecycleNeighbors.current[key] = {
        id: anchor,
        ids: [
          ...own.slice(index + 1),
          ...own.slice(0, index).reverse(),
          ...shownSections.slice(at + 1).flatMap(shown),
          ...shownSections.slice(0, at).flatMap(shown).reverse(),
        ],
      };
    };
    capture("dialog", lifecycleDialog?.channel.id);
    capture(
      "open",
      target.kind === "conversation" ? target.channelId : undefined,
    );
    // Its neighbor takes its place, so the sidebar stays where it is.
    const successor = (id: string) => {
      const listed = shownSections
        .flatMap((section) => section.rows)
        .filter((row) => !pluginHiddenRows.current.has(row.id));
      return (
        (
          [
            lifecycleNeighbors.current.dialog,
            lifecycleNeighbors.current.open,
          ].find((captured) => captured?.id === id)?.ids ?? []
        ).find((neighbor) => listed.some((row) => row.id === neighbor)) ??
        listed.find((channel) => channel.id !== id)?.id
      );
    };
    const land = (next: string | undefined) => {
      if (next) select(next);
      else openEmptyChannels(navigator, scope);
    };
    openSuccessor.current = (id) => land(successor(id));
    lifecycleCallbacks.current = lifecycleDialog
      ? {
          close: () => {
            lifecycleFocus.current = lifecycleDialog.channel.id;
            lifecycleTrigger.current = lifecycleDialog.trigger?.isConnected
              ? lifecycleDialog.trigger
              : lifecycleDialog.focusFallback;
          },
          depart: () => {
            const id = lifecycleDialog.channel.id;
            lifecycleFocus.current = id;
            // Archive changes visibility, not access or the current destination.
            if (
              lifecycleDialog.action === "archive" ||
              lifecycleDialog.action === "unarchive"
            ) {
              lifecycleTrigger.current = lifecycleDialog.trigger?.isConnected
                ? lifecycleDialog.trigger
                : lifecycleDialog.focusFallback;
              return;
            }
            const next = successor(id);
            if (next) lifecycleFocus.current = next;
            // Confirmed access loss can already have removed current from the roster.
            if (
              (target.kind === "conversation"
                ? target.channelId
                : undefined) === id
            )
              land(next);
          },
        }
      : undefined;
  });
  useLayoutEffect(
    () => () => {
      if (lifecycleCallbacks) lifecycleCallbacks.current = undefined;
      if (openSuccessor) openSuccessor.current = undefined;
    },
    [lifecycleCallbacks, openSuccessor],
  );
  // New things start in a workspace, or in Favorites.
  const newMenu = (
    placement: Pick<SoloDraft, "project" | "starred">,
    name: string,
    menuAnchor?: RefObject<HTMLButtonElement | null>,
  ) => (
    <WorkspaceNewMenu
      key={`${scope}:${placement.project ?? "starred"}`}
      scope={scope}
      id={placement.project ?? "starred"}
      name={name}
      channelAvailable={queries.channelCreation.available}
      dmAvailable={queries.directMessages.available}
      // Contributed items need a Solo binding, which a cached or offline
      // connection lacks; the host's own items stay.
      createItems={
        placement.project && regions.binding ? createActions : undefined
      }
      menuAnchor={menuAnchor}
      choose={(action, trigger) => {
        if (relay.snapshot().session !== queries) return;
        const contributed = createActions.find((item) => item.key === action);
        if (contributed) {
          const binding = regions.binding;
          if (!binding || !placement.project) return;
          const place = {
            kind: "workspace",
            id: placement.project,
            name,
          } as const;
          const report = (error: unknown) =>
            console.error(`Create action ${contributed.key} failed`, error);
          try {
            void Promise.resolve(
              contributed.run({ binding, place, trigger }),
            ).catch(report);
          } catch (error) {
            report(error);
          }
        } else if (action === "chat") newChat(placement);
        else if (action === "channel") {
          createChannelTrigger.current = trigger;
          setInitialStarred(!!placement.starred);
          setInitialGroup(placement.project ?? "");
          setCreateChannelOpen(true);
        } else {
          const partition = splitPartition(scope);
          if (partition)
            void navigator.open(
              placement.project
                ? workspaceMessageTarget(partition, placement.project)
                : starredMessageTarget(partition),
            );
        }
      }}
    />
  );
  const workspaceNewAction: WorkspaceSidebarComposition["newAction"] = (
    workspace,
    name,
    menuAnchor,
  ) => newMenu({ project: workspace }, name, menuAnchor);
  return render({
    sidebar,
    workspaceComposition: {
      sections: composedChatSections,
      pendingChatClick,
      collapsed: sidebar.collapsed,
      toggle: sidebar.toggle,
      registerFrame: registerWorkspaceFrame,
      newAction: workspaceNewAction,
    },
    dmPreviews: unreadDmPreviews,
    frame: {
      launchPending: connectionError
        ? undefined
        : !startup.ready ||
            (!cached && (list.status === "idle" || list.status === "loading"))
          ? "required"
          : cached || startup.updating
            ? "settling"
            : undefined,
      busy: preferences.status === "loading" || startup.updating || undefined,
    },
    before: (
      <>
        <p role="status" className="sr-only">
          {moved &&
            `Moved to ${
              orderedSections.find(({ key }) => key === moved.key)?.title ??
              "its new section"
            }.`}
        </p>
        {/* The sidebar mounts the one automatic relay-recovery notice.
              Other failures need the user and keep their own message and Retry. */}
        {kitState.status === "error" && !kitState.transient && (
          <p role="alert">
            {kitState.error}{" "}
            <Button onClick={() => void queries.channelKit.refresh()}>
              Retry templates
            </Button>
          </p>
        )}
        {setupNotices.map((notice) => (
          <ToastNotice
            key={notice.id}
            title={`Channel setup couldn’t finish: ${notice.name}`}
            description={notice.error}
            tone="warning"
          >
            <Button
              size="sm"
              onClick={() => queries.channelCreation.dismissNotice(notice.id)}
            >
              Dismiss
            </Button>
          </ToastNotice>
        ))}
        {!cached && dmVisibility.status === "error" && (
          <div role="alert">
            Hidden conversations could not be refreshed.{" "}
            <Button
              onClick={() =>
                void lifecycle.refreshVisibility(
                  visibilityRequest.current?.signal,
                )
              }
            >
              Retry hidden conversations
            </Button>
          </div>
        )}
      </>
    ),
    team: (children) => (
      <ChannelSidebarDnd
        writable={placementWritable}
        onMove={(channelId, sectionKey) => {
          if (prepareSoloMove(queries, channelId)) return;
          if (sectionKey === "starred") setChannelStar(channelId, true);
          else
            assignGroup(
              channelId,
              sectionKey.startsWith("group:")
                ? sectionKey.slice("group:".length)
                : undefined,
            );
        }}
        onReorder={reorderSection}
        overlay={(id, group) => {
          if (group) {
            const section = sections.find(({ key }) => key === id);
            const contribution = section
              ? undefined
              : orderedContributions.find(
                  ({ key }) => contributedSidebarSectionKey(key) === id,
                );
            const region = soloCards.find(
              ({ key }) => `solo-region:${key}` === id,
            );
            const title =
              section?.title ?? contribution?.title ?? region?.title;
            if (!title) return null;
            const contributionIcon =
              contribution?.icon ??
              (() => {
                const token = contribution
                  ? soloRegionCardToken(contribution)
                  : undefined;
                return token
                  ? regions.regions.find(
                      (item) => item.source?.identity === token.identity,
                    )?.source?.icon
                  : undefined;
              })();
            return (
              <>
                {section?.icon ? (
                  <SidebarGroupIcon icon={section.icon} session={queries} />
                ) : contribution && contributionIcon ? (
                  <ContributionBoundary
                    key={contributionKey(contribution)}
                    fallback={null}
                  >
                    {contributionIcon}
                  </ContributionBoundary>
                ) : region?.source?.icon ? (
                  <ContributionBoundary fallback={null}>
                    {region.source.icon}
                  </ContributionBoundary>
                ) : null}
                <span className={styles.sectionTitle}>{title}</span>
              </>
            );
          }
          const channel = sidebarChannels.find((channel) => channel.id === id);
          if (!channel) return null;
          const Icon = channelIcon(channel);
          return (
            <div className={styles.channelDragOverlay}>
              <Icon size={16} />
              <span>{channel.name}</span>
            </div>
          );
        }}
      >
        <TeamSidebarSections
          order={{
            position: (key) => shownOrder.indexOf(key),
            index: indexOf,
            move: sectionMove,
          }}
          value={[
            ...shownSections.map((section) => ({
              id: section.key,
              title: section.title,
              defaultPosition: shownOrder.indexOf(section.key),
              element: (
                <TeamSidebarSection
                  render={() =>
                    section.key === SIDEBAR_PAGES_SECTION ? (
                      <DroppableSidebarSection
                        key={section.key}
                        groupIndex={topLevelGroupIds.indexOf(section.key)}
                        // A section drop target that accepts no rows.
                        accepts={[]}
                        reorderable={orderWritable}
                        move={sectionMove(section.key)}
                        sectionKey={section.key}
                        title={section.title}
                        hideMoreActions={!orderWritable}
                        open={!sidebar.collapsed.includes(section.key)}
                        onToggle={(open) => sidebar.toggle(section.key, open)}
                      >
                        {pages}
                      </DroppableSidebarSection>
                    ) : (
                      <DroppableSidebarSection
                        key={section.key}
                        groupIndex={topLevelGroupIds.indexOf(section.key)}
                        // Cards still land beside it when rows can't move:
                        // a card's place is local.
                        accepts={
                          placementWritable
                            ? sidebarDropRowKinds(section.key)
                            : []
                        }
                        reorderable={orderWritable}
                        move={sectionMove(section.key)}
                        sectionKey={section.key}
                        title={section.title}
                        icon={section.icon}
                        session={queries}
                        open={
                          !sidebar.collapsed.includes(section.key) ||
                          renamingSection === section.key
                        }
                        rename={
                          section.key.startsWith("group:") &&
                          // An open editor keeps its draft while writes are
                          // briefly unavailable; its save reports why.
                          (preferences.sectionRenameWritable ||
                            namingWorkspace?.key === section.key)
                            ? {
                                editing: namingWorkspace?.key === section.key,
                                start: () =>
                                  setNamingWorkspace({
                                    key: section.key,
                                    edit: ++workspaceEdits.current,
                                  }),
                                save: (name, openedWith) =>
                                  preferences.renameSection(
                                    section.key.slice("group:".length),
                                    name,
                                    openedWith,
                                  ),
                                stop: (focus) => {
                                  const edit = namingWorkspace?.edit;
                                  setNamingWorkspace((current) =>
                                    current?.edit === edit
                                      ? undefined
                                      : current,
                                  );
                                  if (focus)
                                    requestAnimationFrame(() =>
                                      sidebar.list.current
                                        ?.querySelector<HTMLElement>(
                                          `[data-sidebar-section="${CSS.escape(section.key)}"] [data-sidebar-subnav-back], [data-sidebar-section="${CSS.escape(section.key)}"]:not([inert] *) summary`,
                                        )
                                        ?.focus({ preventScroll: true }),
                                    );
                                },
                              }
                            : undefined
                        }
                        onToggle={(open) =>
                          sidebar.toggle(
                            section.key,
                            renamingSection === section.key
                              ? sidebar.collapsed.includes(section.key)
                              : open,
                          )
                        }
                        channelCount={
                          sections.find(({ key }) => key === section.key)?.rows
                            .length ?? section.allRows.length
                        }
                        onRemove={
                          preferences.removeSectionWritable &&
                          section.key.startsWith("group:")
                            ? async () => {
                                await preferences.removeSection(
                                  section.key.slice(6),
                                );
                                sidebar.toggle(section.key, true);
                              }
                            : undefined
                        }
                        menuActions={
                          section.key.startsWith("group:")
                            ? (dismiss, trigger) => (
                                <>
                                  <MarkAllReadItem
                                    unread={queries.unread}
                                    channelIds={
                                      new Set(
                                        (
                                          sections.find(
                                            ({ key }) => key === section.key,
                                          )?.rows ?? section.allRows
                                        ).map(({ id }) => id),
                                      )
                                    }
                                    notify={notify}
                                  />
                                  <MenuItem
                                    onClick={() => {
                                      dismiss();
                                      requestAnimationFrame(() => {
                                        if (mounted.current)
                                          setWorkspaceSettings({
                                            id: section.key.slice(6),
                                            name: section.title,
                                            icon: section.icon,
                                            trigger,
                                          });
                                      });
                                    }}
                                  >
                                    Workspace settings
                                  </MenuItem>
                                </>
                              )
                            : undefined
                        }
                        headerActions={
                          section.key.startsWith("group:") ? (
                            workspaceNewAction(
                              section.key.slice(6),
                              section.title,
                            )
                          ) : section.key === "starred" ? (
                            newMenu({ starred: true }, section.title)
                          ) : section.key === "solo" ? (
                            <IconButton
                              size="compact"
                              aria-label="New Solo chat"
                              title="New chat"
                              icon={<PlusIcon size={15} strokeWidth={2.5} />}
                              onClick={() => newChat()}
                            />
                          ) : null
                        }
                        heightScope={scope}
                        iconView={section.key !== "solo"}
                        removalFocus={() =>
                          sidebar.list.current?.querySelector<HTMLButtonElement>(
                            '[data-sidebar-section="channels"] button',
                          )
                        }
                        createChannel={
                          section.key === "channels"
                            ? {
                                available: queries.channelCreation.available,
                                open: (trigger) => {
                                  createChannelTrigger.current = trigger;
                                  setInitialStarred(false);
                                  setInitialGroup("");
                                  setCreateChannelOpen(true);
                                },
                              }
                            : undefined
                        }
                        createSection={
                          section.key === "channels"
                            ? {
                                available: preferences.sectionCreationWritable,
                                open: (trigger) => {
                                  createSectionTrigger.current = trigger;
                                  requestAnimationFrame(() => {
                                    if (mounted.current)
                                      setCreatingSection(true);
                                  });
                                },
                              }
                            : undefined
                        }
                        newMessage={
                          section.key === "dms"
                            ? () => {
                                if (
                                  viewer &&
                                  relay.snapshot().session === queries
                                )
                                  void navigator.open(
                                    newMessageTarget(
                                      {
                                        viewer,
                                        communityOrigin: scope.slice(
                                          0,
                                          -(viewer.length + 1),
                                        ),
                                      },
                                      [],
                                    ),
                                  );
                              }
                            : undefined
                        }
                        filter={
                          preferences.data
                            ? (() => {
                                const group = preferenceGroup(section.key);
                                const mode = preferences.data.filters?.[group];
                                return {
                                  unreads: mode === "unreads",
                                  days:
                                    mode === "active"
                                      ? (preferences.data.activeWindowSeconds?.[
                                          group
                                        ] ?? DEFAULT_ACTIVE_WINDOW_SECONDS) /
                                        86400
                                      : undefined,
                                  disabled: !preferences.filterWritable,
                                  change: (
                                    days: number | "unreads" | undefined,
                                  ) =>
                                    days === undefined
                                      ? setSectionFilter(section.key, "all")
                                      : days === "unreads"
                                        ? setSectionFilter(
                                            section.key,
                                            "unreads",
                                          )
                                        : setSectionFilter(
                                            section.key,
                                            "active",
                                            days * 86400,
                                          ),
                                  dismissError: () =>
                                    preferences.dismissFilterError(group),
                                };
                              })()
                            : undefined
                        }
                        hiddenChannels={{
                          rows: section.hiddenRows,
                          selected: shownSelected,
                          select,
                        }}
                        sort={
                          preferences.sortWritable
                            ? {
                                value: sectionSort(section.key),
                                modes: rowSortModes,
                                change: (mode) =>
                                  setSectionSort(section.key, mode),
                              }
                            : undefined
                        }
                        sortModifiers={
                          rowSortModifiers.length
                            ? rowSortModifiers.map((modifier) => ({
                                id: modifier.id,
                                label: modifier.label,
                                on: savedSortModifiers.isEnabled(
                                  section.key,
                                  modifier.id,
                                  modifier.defaultEnabled,
                                ),
                                set: (on) =>
                                  setSidebarSortModifier(
                                    scope,
                                    section.key,
                                    modifier.id,
                                    on,
                                  ),
                              }))
                            : undefined
                        }
                      >
                        <SectionRowContextMenu
                          sectionKey={section.key}
                          open={
                            contextMenuOpen &&
                            contextRowMenu?.sectionKey === section.key
                          }
                          activeMenu={
                            contextRowMenu?.sectionKey === section.key
                              ? activeContextMenu
                              : undefined
                          }
                          onOpenTarget={openContextForTarget}
                          onClose={closeRowMenu}
                          onClosed={handleContextMenuClosed}
                          onFinalFocus={rowMenuFinalFocus}
                        >
                          <WindowedSectionRows
                            session={queries}
                            sectionKey={section.key}
                            rows={section.rows}
                            drafts={
                              composedChatSections.has(section.key)
                                ? []
                                : sectionDrafts(section.key)
                            }
                            open={
                              !sidebar.collapsed.includes(section.key) ||
                              renamingSection === section.key
                            }
                            keepIds={
                              new Set(
                                [
                                  !preserveSidebar ? current?.id : undefined,
                                  renamingChat,
                                  movedId,
                                  effectiveUnclaimedId,
                                  actingOn,
                                  lifecycleDialog?.channel.id,
                                ].filter((id): id is string => !!id),
                              )
                            }
                            needsYouIds={waitingChannels}
                            rowContributions={rowContributions}
                            onHiddenChange={setRowHidden}
                            onSelect={select}
                            renderRow={(channel) => {
                              if (channel.id === renamingChat)
                                return (
                                  <SoloChatName
                                    key={channel.id}
                                    session={queries}
                                    id={channel.id}
                                    title={channel.name}
                                    className={styles.unifiedChatName}
                                    onAbandon={() => {
                                      const ids = section.rows.map(
                                        ({ id }) => id,
                                      );
                                      const index = ids.indexOf(channel.id);
                                      const neighbors = [
                                        ...ids.slice(index + 1),
                                        ...ids.slice(0, index).reverse(),
                                      ];
                                      const rows = activeChannelRows(
                                        sidebar.list.current,
                                      );
                                      const target = neighbors
                                        .map((id) =>
                                          rows.find(
                                            (row) =>
                                              row.dataset.channelId === id,
                                          ),
                                        )
                                        .find(Boolean);
                                      (
                                        target ??
                                        sidebar.list.current?.querySelector<HTMLElement>(
                                          `[data-sidebar-section="${CSS.escape(section.key)}"] summary`,
                                        )
                                      )?.focus({ preventScroll: true });
                                    }}
                                    close={(focus) => {
                                      renameFocus.current = focus
                                        ? {
                                            id: channel.id,
                                            from: document.activeElement,
                                          }
                                        : undefined;
                                      setRenamingChat(undefined);
                                    }}
                                  />
                                );
                              const selected =
                                !preserveSidebar && current?.id === channel.id
                                  ? current.id
                                  : undefined;
                              // Every row offers Copy link; build items only for the open
                              // menu. useChannelRowMenu closes a menu left with none.
                              const rowMenuMatches =
                                rowMenu?.channelId === channel.id &&
                                rowMenu.sectionKey === section.key;
                              const rowContextOpen =
                                (rowMenuMatches && !rowMenu.triggerId) ||
                                (contextMenuPresent?.channelId === channel.id &&
                                  contextMenuPresent.sectionKey ===
                                    section.key);
                              const rowActionsOpen =
                                rowMenuMatches && !!rowMenu.triggerId;
                              const identity =
                                channel.channelType === "dm"
                                  ? dmIdentity(channel.participants ?? [])
                                  : undefined;
                              return (
                                <ChannelSidebarItem
                                  dmAgents={dmAgents.get(channel.id)}
                                  profile={
                                    identity && "face" in identity
                                      ? dmProfiles.get(identity.face)
                                      : undefined
                                  }
                                  key={channel.id}
                                  channel={channel}
                                  chatIcon={
                                    channel.channelType === "solo"
                                      ? chatIcon
                                      : undefined
                                  }
                                  rowContributions={rowContributions}
                                  onHiddenChange={setRowHidden}
                                  session={queries}
                                  working={workingChannels.has(channel.id)}
                                  selected={
                                    composingMessage ? undefined : selected
                                  }
                                  held={
                                    movedId === channel.id ||
                                    effectiveUnclaimedId === channel.id ||
                                    actingOn === channel.id ||
                                    lifecycleDialog?.channel.id === channel.id
                                  }
                                  onSelect={select}
                                  navigation={navigator}
                                  pendingClick={pendingChatClick}
                                  onRename={
                                    channel.channelType === "solo" &&
                                    !renamingChat &&
                                    canEditLifetime(queries, channel)
                                      ? renameChat
                                      : undefined
                                  }
                                  onOpenThread={openActivityThread}
                                  onOpenMessage={openActivityMessage}
                                  onOpenWorkingAgent={openWorkingAgent}
                                  onOpenAgentActivity={openAgentActivity}
                                  menuEnabled
                                  actionsMenuHandle={actionsMenuHandle}
                                  actionsMenuOpen={rowActionsOpen}
                                  sectionKey={section.key}
                                  selectFrame={
                                    regions.managed.has(channel.id)
                                      ? undefined
                                      : DraggableChannel
                                  }
                                  onOpenMenu={openRowMenu}
                                  menuOpen={rowContextOpen}
                                />
                              );
                            }}
                          />
                        </SectionRowContextMenu>
                      </DroppableSidebarSection>
                    )
                  }
                />
              ),
            })),
            ...orderedContributions
              .filter(
                (entry) =>
                  !hiddenCardKeys.has(contributedSidebarSectionKey(entry.key)),
              )
              .map((entry) => {
                const sectionKey = contributedSidebarSectionKey(entry.key);
                const reorderable = shownOrder.length > 1;
                const isSoloRegion = !!soloRegionCardToken(entry);
                return {
                  id: sectionKey,
                  title: entry.title,
                  defaultPosition: shownOrder.indexOf(sectionKey),
                  element: isSoloRegion ? (
                    <SoloRegionCard
                      key={entry.key}
                      entry={entry}
                      session={queries}
                      scope={scope}
                      navigator={navigator}
                      target={target}
                      sidebar={sidebar}
                      pendingClick={pendingChatClick}
                      groupIndex={indexOf(sectionKey)}
                      reorderable={reorderable}
                      move={reorderable ? sectionMove(sectionKey) : undefined}
                    />
                  ) : (
                    <SidebarCard
                      key={entry.key}
                      entry={entry}
                      scope={scope}
                      registry={contributedSections ?? emptySidebarSections}
                      navigator={navigator}
                      target={target}
                      open={!sidebar.collapsed.includes(sectionKey)}
                      onToggle={(open) => sidebar.toggle(sectionKey, open)}
                      groupIndex={indexOf(sectionKey)}
                      reorderable={reorderable}
                      onRowsCommitted={sidebar.retryReveal}
                      move={reorderable ? sectionMove(sectionKey) : undefined}
                      conversationHost={cardConversationHost}
                    />
                  ),
                };
              }),
          ]}
        >
          {children}
        </TeamSidebarSections>
      </ChannelSidebarDnd>
    ),
    content: (
      <>
        {/* Pages stay reachable until their orderable section can render. */}
        {!startup.ready && pages}
        {!startup.ready && (
          <p className={styles.empty} role="status">
            Loading your sidebar…
          </p>
        )}
        {list.status === "error" && !rosterRecovers && (
          <p role="alert" className={styles.empty}>
            {list.error}
          </p>
        )}
        {rosterRecovers && (
          <ComposerRecoveryNotice recovery={queries.recovery} />
        )}
        {startup.ready && list.status === "ready" && !channels.length && (
          <p className={styles.empty}>No channels yet.</p>
        )}
      </>
    ),
    after: (
      <>
        {cached && connectionError && (
          <p className={styles.preferenceNotice} role="status">
            Offline · Showing saved conversations.
            <Button onClick={relay.tryAgain}>Retry connection</Button>
          </p>
        )}
        {preferences.sortErrors?.map(({ group, mode, error }) => (
          <div key={group} className={styles.preferenceNotice} role="alert">
            <p>
              Couldn’t save the sort order for{" "}
              {sections.find(
                ({ key }) =>
                  key ===
                  (group.startsWith("section:")
                    ? `group:${group.slice(8)}`
                    : group),
              )?.title ?? "this section"}
              . {error}
            </p>
            <button type="button" onClick={() => setSectionSort(group, mode)}>
              Retry sort
            </button>
            <button
              type="button"
              onClick={() => preferences.dismissSortError(group)}
            >
              Dismiss
            </button>
          </div>
        ))}
        {preferences.filterErrors?.map(
          ({ group, mode, activeWindowSeconds, error }) => (
            <div key={group} className={styles.preferenceNotice} role="alert">
              <p>
                Couldn’t save the filter for{" "}
                {sections.find(
                  ({ key }) =>
                    key ===
                    (group.startsWith("section:")
                      ? `group:${group.slice(8)}`
                      : group),
                )?.title ?? "this section"}
                . {error}
              </p>
              <button
                type="button"
                onClick={() =>
                  void setSectionFilter(group, mode, activeWindowSeconds).catch(
                    () => {},
                  )
                }
              >
                Retry filter
              </button>
              <button
                type="button"
                onClick={() => preferences.dismissFilterError(group)}
              >
                Dismiss
              </button>
            </div>
          ),
        )}
        {preferences.orderError && (
          <div className={styles.preferenceNotice} role="alert">
            <p>
              Couldn’t save the move for{" "}
              {sections.find(
                ({ key }) => key === preferences.orderError?.sectionId,
              )?.title ?? "this section"}
              . {preferences.orderError.error}
            </p>
            <p>
              The previous placement is shown. A partial save may already exist
              on the relay.
            </p>
            {!preferences.sectionOrderWritable && (
              <p>
                Refresh saved sidebar preferences before retrying this move.
              </p>
            )}
            <button
              type="button"
              disabled={!preferences.sectionOrderWritable}
              onClick={() => {
                const failed = preferences.orderError;
                if (!failed) return;
                void preferences
                  .reorderSections(failed.sectionId, failed.sectionIds)
                  .catch(() => {});
                setGroupFocus(failed.sectionId);
              }}
            >
              Retry move
            </button>
            <button
              type="button"
              onClick={() => {
                const failed = preferences.orderError;
                preferences.dismissOrderError();
                if (failed) setGroupFocus(failed.sectionId);
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        {preferences.moves
          ?.filter((move) => !move.pending)
          .map((move) => (
            <div key={move.id} className={styles.preferenceNotice} role="alert">
              <p>
                Couldn’t save the move for{" "}
                {channels.find(({ id }) => id === move.channelId)?.name ??
                  "this channel"}
                . {move.error}
              </p>
              <p>
                The previous placement is shown. A partial save may already
                exist on the relay.
              </p>
              {!preferences.writable && (
                <p>
                  Refresh saved sidebar preferences before retrying this move.
                </p>
              )}
              <button
                type="button"
                disabled={
                  !preferences.writable || regions.managed.has(move.channelId)
                }
                onClick={() =>
                  !prepareSoloMove(queries, move.channelId) &&
                  moveChannel(move.channelId, () =>
                    preferences.retryMove(move.channelId),
                  )
                }
              >
                Retry move
              </button>
              <button
                type="button"
                onClick={() => {
                  preferences.dismissMoveError(move.channelId);
                  focusChannelPlacement(move.channelId);
                }}
              >
                Dismiss
              </button>
            </div>
          ))}
        {!cached &&
        startup.ready &&
        preferences.data?.workspaceMigrationPending ? (
          <ToastNotice
            title="Some workspaces couldn’t load"
            description="Retry to load your previous workspaces and edit the layout."
            tone="warning"
          >
            <Button type="button" size="sm" onClick={preferences.reload}>
              Retry
            </Button>
          </ToastNotice>
        ) : !cached &&
          startup.ready &&
          preferences.status === "error" &&
          !preferences.transient ? (
          <ToastNotice
            title="Saved sidebar preferences couldn’t refresh"
            description="Your conversations are still available."
            tone="warning"
          >
            <Button type="button" size="sm" onClick={preferences.reload}>
              Retry
            </Button>
          </ToastNotice>
        ) : !cached && startup.ready && preferences.status === "unsupported" ? (
          <p className={styles.preferenceNotice} role="status">
            Saved groups and stars aren’t supported by this host yet.
          </p>
        ) : null}
        {list.activityStatus === "error" &&
          !list.activityTransient &&
          !activityErrorDismissed && (
            <ToastNotice
              title="Couldn’t refresh recent activity"
              description="Recent sorting may be out of date."
              tone="warning"
              onDismiss={() => setActivityErrorDismissed(true)}
            >
              <Button
                type="button"
                size="sm"
                onClick={() => queries.channels.refreshList?.()}
              >
                Retry
              </Button>
            </ToastNotice>
          )}
        <MenuRoot
          handle={actionsMenuHandle}
          open={actionsMenuOpen}
          triggerId={actionsMenuOpen ? actionsRowMenu.triggerId : null}
          onOpenChange={(open, details) => {
            const trigger =
              details.trigger instanceof HTMLElement ? details.trigger : null;
            if (open && trigger) {
              const sectionKey = trigger.dataset.rowActionSection;
              const channelId = trigger.dataset.rowActionChannel;
              const channel =
                sectionKey && channelId
                  ? shownSections
                      .find((section) => section.key === sectionKey)
                      ?.rows.find((candidate) => candidate.id === channelId)
                  : undefined;
              if (channel && sectionKey && trigger.id)
                openRowMenu(channel, sectionKey, trigger, trigger.id);
            } else if (!open && currentRowMenu.current?.triggerId) {
              closeRowMenu();
            }
          }}
          onOpenChangeComplete={(open) => {
            if (!open) {
              const closedId = lastActionsMenu.current?.channelId;
              lastActionsMenu.current = undefined;
              recoveryFocus.current = undefined;
              if (closedId) rowMenuClosed(closedId);
            }
          }}
        >
          <MenuPopup
            side="right"
            align="start"
            aria-label={activeActionsMenu?.label}
            finalFocus={() =>
              activeActionsMenu
                ? rowMenuFinalFocus(activeActionsMenu.channelId)
                : false
            }
          >
            {activeActionsMenu?.content}
          </MenuPopup>
        </MenuRoot>
      </>
    ),
    dialogs: (
      <>
        {chatTool?.kind === "settings" && (
          <WorkspaceSettings
            key={chatTool.channel.id}
            session={queries}
            scope={scope}
            signal={chatTool.visit}
            target={{
              kind: "chat",
              id: chatTool.channel.id,
              name: chatTool.channel.name,
            }}
            close={() => setChatTool(undefined)}
            finalFocus={() => rowMenuFinalFocus(chatTool.channel.id)}
          />
        )}
        {chatTool?.kind === "share" && (
          <ChannelMembersDialog
            key={chatTool.channel.id}
            session={queries}
            channelId={chatTool.channel.id}
            navigator={navigator}
            signal={chatTool.visit}
            trigger={{
              get current() {
                return (
                  activeChannelRows(sidebar.list.current).find(
                    (row) => row.dataset.channelId === chatTool.channel.id,
                  ) ?? null
                );
              },
            }}
            close={() => setChatTool(undefined)}
          />
        )}
        {chatTool?.kind === "convert" && (
          <ConvertToChannel
            key={chatTool.channel.id}
            session={queries}
            id={chatTool.channel.id}
            signal={chatTool.visit}
            onConverted={() => select(chatTool.channel.id)}
            close={() => setChatTool(undefined)}
            finalFocus={() => rowMenuFinalFocus(chatTool.channel.id)}
          />
        )}
        {workspaceSettings && (
          <WorkspaceSettings
            key={workspaceSettings.id}
            session={queries}
            scope={scope}
            target={{ kind: "project", ...workspaceSettings }}
            close={() => setWorkspaceSettings(undefined)}
            finalFocus={workspaceSettings.trigger}
          />
        )}
        {creatingSection && (
          <NewWorkspace
            session={queries}
            finalFocus={createSectionTrigger}
            close={() => setCreatingSection(false)}
            create={preferences.createSection}
            onCreated={(id) => sidebar.toggle(`group:${id}`, true)}
          />
        )}
        {creatingFor && !creatingFor.surface?.signal?.aborted && (
          <NewWorkspace
            session={queries}
            moveConversation
            create={(section) => {
              creatingFor.surface?.signal?.throwIfAborted();
              const refusal = prepareSoloMove(queries, creatingFor.channel.id);
              if (refusal) return Promise.reject(new Error(refusal));
              return preferences.createAndAssign(creatingFor.channel.id, {
                ...section,
                ...(creatingFor.position
                  ? { position: creatingFor.position }
                  : {}),
              });
            }}
            onCreated={(id) => {
              if (creatingFor.channel.channelType !== "solo")
                sidebar.toggle(`group:${id}`, true);
            }}
            finalFocus={() =>
              creatingFor.surface
                ? false
                : (rowFocusTarget(creatingFor.channel.id) ??
                  sidebarFocusFallback() ??
                  false)
            }
            close={() => {
              setCreatingFor(undefined);
              if (mounted.current) creatingFor.surface?.focus();
            }}
          />
        )}
        <CreateChannelDialog
          open={createChannelOpen}
          onOpenChange={setCreateChannelOpen}
          onCreate={createChannel}
          finalFocus={createChannelTrigger}
          session={queries}
          agents={agents}
          destinations={preferences.data?.sections ?? []}
          initialGroup={initialGroup}
          initialStarred={initialStarred}
          groupsReady={preferences.writable}
        />
      </>
    ),
  });
}

type SectionContextMenuState = {
  channelId: string;
  label: string;
  anchor: HTMLElement | undefined;
  content: ReactNode;
};

/** One ContextMenuRoot per sidebar section's row list, avoiding per-row roots
 * while keeping section header menus and sibling cards outside ContextMenuRootContext. */
function SectionRowContextMenu({
  sectionKey,
  open,
  activeMenu,
  onOpenTarget,
  onClose,
  onClosed,
  onFinalFocus,
  children,
}: {
  sectionKey: string;
  open: boolean;
  activeMenu: SectionContextMenuState | undefined;
  onOpenTarget: (target: EventTarget | null) => boolean;
  onClose: () => void;
  onClosed: (channelId: string, sectionKey: string) => void;
  onFinalFocus: (channelId: string) => HTMLElement | false;
  children: ReactNode;
}) {
  const isOpen = useRef(open);
  isOpen.current = open;
  const lastTarget = useRef<EventTarget | null>(null);
  const lastMenu = useRef<SectionContextMenuState | undefined>(undefined);
  const unmount = useRef({ onClose, onClosed, sectionKey });
  unmount.current = { onClose, onClosed, sectionKey };
  useLayoutEffect(() => {
    if (activeMenu && activeMenu.content !== undefined) {
      lastMenu.current = activeMenu;
    }
  }, [activeMenu]);
  useEffect(
    () => () => {
      const closedId = lastMenu.current?.channelId;
      lastMenu.current = undefined;
      if (isOpen.current) unmount.current.onClose();
      if (closedId)
        unmount.current.onClosed(closedId, unmount.current.sectionKey);
    },
    [],
  );
  const shownMenu = activeMenu ?? lastMenu.current;
  return (
    <ContextMenuRoot
      open={open}
      onOpenChange={(next) => {
        if (next) {
          const target = lastTarget.current;
          lastTarget.current = null;
          if (!isOpen.current) onOpenTarget(target);
        } else if (isOpen.current) {
          onClose();
        }
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          const closedId = lastMenu.current?.channelId;
          lastMenu.current = undefined;
          if (closedId) onClosed(closedId, sectionKey);
        }
      }}
    >
      <ContextMenuTrigger
        render={<div className="contents" />}
        onContextMenu={(event) => {
          lastTarget.current = null;
          if (!onOpenTarget(event.target)) {
            // Stop at React's root before Base UI's document contextmenu listener
            // suppresses the native menu on off-row targets (e.g. inline rename/drafts).
            event.nativeEvent.stopPropagation();
            event.preventBaseUIHandler();
          }
        }}
        onTouchStart={(event) => {
          const element =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>("[data-channel-row-context]")
              : null;
          if (!element) {
            lastTarget.current = null;
            event.preventBaseUIHandler();
            return;
          }
          lastTarget.current = event.target;
        }}
        onTouchEnd={() => {
          lastTarget.current = null;
        }}
        onTouchCancel={() => {
          lastTarget.current = null;
        }}
      >
        {children}
      </ContextMenuTrigger>
      <MenuPopup
        anchor={shownMenu?.anchor}
        aria-label={shownMenu?.label}
        finalFocus={() =>
          shownMenu ? onFinalFocus(shownMenu.channelId) : false
        }
      >
        {shownMenu?.content}
      </MenuPopup>
    </ContextMenuRoot>
  );
}
