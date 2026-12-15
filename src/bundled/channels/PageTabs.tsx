import {
  useCallback,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { RelaySession } from "../../features/relay/session";
import type {
  ConversationExtensions,
  ConversationWorkspaceProps,
  PageTabOptions,
  PageTabsProps,
  PageTabTarget,
  WorkspaceMessageTarget,
} from "../../features/conversation/contracts";
import {
  LayerAddressContext,
  type OpenLayer,
  type LayerAddress,
} from "../../features/messages/view-layer";
import { threadPlacementPreference } from "../../features/messages/thread-preferences";
import { useComposerWrites } from "../../features/messages/composer-writes";
import {
  setReplyTarget,
  threadDraftKey,
} from "../../features/messages/reply-target";
import type { Seen } from "../../features/seen/service";
import {
  ConversationHost,
  type ConversationHostServices,
} from "../../features/conversation/ConversationHost";
import {
  buzzLinkTarget,
  isBuzzLink,
} from "../../features/navigation/buzz-links";
import { LinkThreadTabContext } from "../../features/conversation/LinkLabelContext";
import { ConfirmedChannel } from "../../features/conversation/ConfirmedChannel";
import { useChannelRoster } from "../../features/relay/react";
import { splitPartition } from "../../features/relay/partition";
import { channelIcon } from "../../features/channels/channel-icon";
import { PanelWorkspace } from "../../features/panels/PanelWorkspace";
import { PanelDock } from "../../features/panels/PanelDock";
import { PaneShownScope } from "../../features/panels/pane-shown";
import { usePanelSplit } from "../../features/panels/usePanelSplit";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import {
  DotsThreeIcon,
  SidebarRightIcon,
} from "../../shared/design-system/icons";
import {
  MenuRoot,
  MenuTrigger,
  MenuPopup,
  MenuItem,
} from "../../shared/design-system/ui/Menu";
import panelStyles from "../../features/panels/Panels.module.css";
import { useChannelLabels } from "./useChannelLabels";
import {
  tabPane,
  threadTab,
  useChannelTabState,
  type ConversationTab,
} from "./useChannelTabState";
import { useConversationTabs } from "./useConversationTabs";
import {
  useConversationFocus,
  type FocusPublisher,
} from "./useConversationFocus";
import { openFromTab } from "../../features/panels/opening-pane";
import { ConversationTab as ConversationReader } from "./ConversationTab";
import {
  panelOpening,
  type RegisteredPanel,
} from "../../features/panels/service";
import { coveringDock, useCoveredByDock } from "./useCoveredByDock";
import { Panel } from "../../shared/design-system/ui/Panel";
import styles from "./Channels.module.css";
import { BOARD_MAIN_MIN_REM } from "./panel-split";
import { WorkspaceRow } from "./WorkspaceRow";
import { HeldReplies, ReplyHold } from "../../features/messages/reply-hold";
import { ConversationActionProviders } from "../../features/conversation/Conversation";
import { InlineThreadSheet } from "./InlineThreadSheet";
import { ThreadTitlePresentationMenuItems } from "./ThreadTitlePresentationMenuItems";
import { composesIn, placeOpening } from "./placement";

export type { PageTabOptions, PageTabsProps, PageTabTarget };

// The tab each page's next plain open replaces, for as long as its tabs last.
const previews = new WeakMap<RelaySession, Map<string, string>>();

type HostProps = {
  host: ConversationHostServices;
  extensions?: ConversationExtensions | undefined;
  /** Tells other plugins which tab is in view; see `conversationFocus`. */
  focus?: FocusPublisher | undefined;
  /** Records one-time experiences, such as the inline thread intro. */
  seen?: Seen | undefined;
};

/** The thread read inline over a workspace's main composer. It belongs to
 * the mounted workspace, not to the page's visit: closing it leaves the page
 * as it was, and a new workspace `id` or target starts without it. */
type Sheet = Readonly<{
  /** The workspace and target it was opened over. */
  owner: string;
  /** Each opening draws the thread afresh; a resolved root keeps it. */
  key: number;
  channelId: string;
  rootId: string;
  messageId?: string | undefined;
}>;

export function ConversationWorkspace(
  props: ConversationWorkspaceProps & HostProps,
) {
  return (
    <ReplyHold
      id={props.id}
      held={!!props.replyHold}
      target={JSON.stringify(props.target)}
      session={props.session}
      channelId={props.target.channelId}
      composerDefault={props.composerDefault}
    >
      {props.embedded ? (
        <EmbeddedReader {...props} />
      ) : (
        <PageTabs {...props} workspace={props}>
          {() => null}
        </PageTabs>
      )}
    </ReplyHold>
  );
}

function workspaceTab(
  primaryTarget: PageTabTarget,
  primaryFocus?: number,
): ConversationTab {
  return {
    id: "conversation",
    channelId: primaryTarget.channelId,
    ...(primaryTarget.threadId
      ? {
          kind: "thread" as const,
          messageId:
            primaryTarget.messageId ??
            primaryTarget.subthreadId ??
            primaryTarget.threadId,
          rootId: primaryTarget.threadId,
        }
      : {
          kind: "conversation" as const,
          ...(primaryTarget.messageId && {
            messageId: primaryTarget.messageId,
          }),
        }),
    // A delayed workspace mount must not take focus from a sidebar name edit.
    ...(primaryTarget.messageId
      ? { revealRequest: 1 }
      : { focusRequest: primaryFocus }),
  };
}

function EmbeddedReader({
  session,
  scope,
  target,
  extensions,
  host,
  latestRequest,
  trailing,
  intro,
}: ConversationWorkspaceProps & HostProps) {
  const list = useChannelRoster(session.channels);
  const { joined } = useChannelLabels(
    list.channels.filter((c) => !c.huddle && !c.metadataPending),
    session.profiles,
    session.names,
  );
  return (
    <ConfirmedChannel
      session={session}
      view={target.threadId ? "thread" : "conversation"}
      channelId={target.channelId}
      channel={joined.find((c) => c.id === target.channelId)}
    >
      {(channel) => (
        <HeldReplies key={JSON.stringify(target)}>
          <LayerAddressContext value={undefined}>
            <ConversationHost
              session={session}
              scope={scope}
              host={host}
              channelId={channel.id}
              channelName={channel.name}
              threadId={target.threadId}
            >
              {({ canOpenLink, onOpenLink }) => (
                <ConversationReader
                  tab={workspaceTab(target)}
                  latestRequest={target.messageId ? undefined : latestRequest}
                  channel={channel}
                  session={session}
                  scope={scope}
                  extensions={extensions}
                  intro={intro}
                  trailing={trailing}
                  subthreadId={target.subthreadId}
                  active
                  visit={false}
                  navigator={host.navigation}
                  canOpenLink={canOpenLink ?? (() => false)}
                  openLink={onOpenLink}
                  openThread={(messageId, threadRootId, intent) => {
                    const relay = host.relay.snapshot();
                    if (
                      relay.status !== "ready" ||
                      relay.session !== session ||
                      !relay.viewer ||
                      !relay.origin
                    )
                      return;
                    if (intent === "reply")
                      setReplyTarget(
                        session,
                        scope,
                        threadDraftKey(channel.id, threadRootId),
                        undefined,
                      );
                    void host.navigation?.open({
                      scope: {
                        viewer: relay.viewer,
                        communityOrigin: relay.origin,
                      },
                      version: 1,
                      kind: "conversation",
                      channelId: channel.id,
                      messageId,
                      threadRootId,
                    });
                  }}
                  close={() => {}}
                />
              )}
            </ConversationHost>
          </LayerAddressContext>
        </HeldReplies>
      )}
    </ConfirmedChannel>
  );
}

/** A page's content as the first tab, with conversations it opens beside it. */
export function PageTabs({
  id,
  session,
  scope,
  label,
  icon,
  children,
  host,
  extensions,
  visits,
  navigation,
  focus,
  seen,
  workspace,
}: PageTabsProps &
  HostProps & {
    workspace?: ConversationWorkspaceProps;
  }) {
  const tabState = useChannelTabState(session, undefined, `page:${id}`);
  // Tabs read names and membership, not previews or activity, which replace
  // the list on every message in any channel.
  const list = useChannelRoster(session.channels);
  // Every joined row, as in Channels: sidebar visibility is not access.
  // As in Channels, a Huddle room's tabs show the unavailable placeholder.
  const roster = useMemo(
    () =>
      list.channels.filter(
        (channel) => !channel.huddle && !channel.metadataPending,
      ),
    [list.channels],
  );
  const { joined: channels, profiles } = useChannelLabels(
    roster,
    session.profiles,
    session.names,
  );
  const mounted = useRef(false);
  const continuing = useRef(false);
  useLayoutEffect(() => {
    mounted.current = continuing.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fallbackFocus = useRef<HTMLDivElement>(null);
  const secondary = useConversationTabs({
    state: tabState,
    relay: host.relay,
    session,
    panels: host.panels,
    current: undefined,
    scope,
    channels,
    profiles,
    extensions,
    leadingIds: [],
    continuingVisit: continuing.current,
    isLive: () => true,
    openLink(url, pane) {
      const viewer = session.viewer;
      const communityOrigin = splitPartition(scope)?.communityOrigin;
      const target =
        viewer &&
        communityOrigin &&
        isBuzzLink(url, communityOrigin) &&
        buzzLinkTarget(url, {
          viewer,
          communityOrigin,
        });
      if (!target) return false;
      openFromTab(host.navigation, target, pane);
      return true;
    },
    fallbackFocus,
    mainPane: true,
    anyMainThread: true,
    // The page stays in view; a thread reaches the main pane only when moved.
    threadPane: "side",
    visits,
    navigation: host.navigation,
    conversationIcon: (item) => {
      const Icon = channelIcon(item);
      return <Icon size="1rem" />;
    },
  });
  const viewer = session.viewer;
  // The page's own content is no conversation; its selected side tab, or a
  // conversation moved beside it, is what the owner is looking at.
  useConversationFocus(
    focus,
    navigation,
    host.navigation,
    viewer && scope.endsWith(`:${viewer}`)
      ? { viewer, communityOrigin: scope.slice(0, -(viewer.length + 1)) }
      : undefined,
    undefined,
    {
      ...tabState,
      selected: secondary.selectedTab,
      mainSelected: secondary.selectedMain,
    },
    {
      available: (tab) =>
        tab.kind === "thread"
          ? secondary.canOpenThread(tab.channelId)
          : secondary.canOpenConversation(tab.channelId),
    },
  );
  const enteredDetail = useRef<
    | {
        session: RelaySession;
        key: string;
      }
    | undefined
  >(undefined);
  const detailKey =
    workspace?.detail &&
    JSON.stringify([
      scope,
      id,
      workspace.target.channelId,
      workspace.target.threadId,
      workspace.target.messageId,
      workspace.detail.target,
      workspace.detail.rootId,
    ]);
  useLayoutEffect(() => {
    if (!workspace?.detail || !detailKey) {
      enteredDetail.current = undefined;
      return;
    }
    if (
      enteredDetail.current?.session === session &&
      enteredDetail.current.key === detailKey
    )
      return;
    const entry = panelOpening(
      host.panels,
      workspace.target.channelId,
      workspace.detail.target,
      workspace.detail.rootId,
    );
    if (!entry) return;
    enteredDetail.current = { session, key: detailKey };
    secondary.open(entry, true);
  });
  const primaryChannelId = workspace?.target.channelId;
  useLayoutEffect(() => {
    if (!primaryChannelId) return;
    return host.panels.handleOpenRequests(({ target, channelId, rootId }) => {
      const connection = host.relay.snapshot();
      if (
        !mounted.current ||
        channelId !== primaryChannelId ||
        connection.status !== "ready" ||
        connection.session !== session
      )
        return false;
      const entry = panelOpening(host.panels, channelId, target, rootId);
      if (!entry) return false;
      secondary.open(entry, true);
      return true;
    });
  }, [host.panels, host.relay, primaryChannelId, secondary.open, session]);
  // One stable opener, so a page's effects can depend on it; it reads the
  // live workspace when called.
  const opening = useRef<
    (target: PageTabTarget, options?: PageTabOptions) => boolean
  >(() => false);
  const closing = useRef<(target: PageTabTarget) => boolean>(() => false);
  // A page's own close leaves focus to the page, so the workspaces adopt the
  // selection it leaves without focusing it; an open in the same update, as
  // when Archive advances, focuses its tab as usual.
  const [closes, setCloses] = useState(0);
  const committedCloses = useRef(closes);
  useLayoutEffect(() => {
    committedCloses.current = closes;
  });
  // A thread opened at a reply keeps its tab once its root resolves.
  const tabOf = ({ channelId, threadId }: PageTabTarget) =>
    (threadId && threadTab(tabState.tabs, channelId, threadId)) ||
    tabState.tabs.find(
      (item) =>
        item.id ===
        (threadId
          ? `thread:${channelId}:${threadId}`
          : `conversation:${channelId}`),
    );
  const isOpen = (target: PageTabTarget) => !!tabOf(target);
  useLayoutEffect(() => {
    closing.current = (target) => {
      const tab = tabOf(target);
      if (!mounted.current || !tab) return false;
      tabState.setTabs((tabs) => tabs.filter((item) => item.id !== tab.id));
      setCloses(committedCloses.current + 1);
      return true;
    };
    opening.current = (
      { channelId, threadId, messageId, unreadSince },
      { keep, markRead } = {},
    ) => {
      // A thread tab shows a channel the viewer can only read; a
      // conversation tab needs one they can post in.
      if (
        !mounted.current ||
        !(threadId
          ? secondary.canOpenThread(channelId)
          : secondary.canOpenConversation(channelId))
      )
        return false;
      setCloses(committedCloses.current);
      const known = new Set(tabState.tabs.map((tab) => tab.id));
      // An open thread keeps its tab in whichever pane it was moved to, and
      // under its verified root.
      const existing = threadId ? tabOf({ channelId, threadId }) : undefined;
      // Each open at a message asks the reader to show it again; any other
      // open focuses the composer.
      if (threadId)
        secondary.openConversationThread(
          channelId,
          messageId ?? threadId,
          (existing?.kind === "thread" && existing.rootId) || threadId,
          messageId ? "reveal" : "focus",
          messageId ? undefined : unreadSince,
        );
      else {
        const tab = `conversation:${channelId}`;
        tabState.setTabs((tabs) => {
          const previous = tabs.find((item) => item.id === tab);
          const prior =
            previous?.kind === "conversation" ? previous : undefined;
          const next: ConversationTab = {
            id: tab,
            kind: "conversation",
            channelId,
            ...(messageId && { messageId }),
            revealRequest: (prior?.revealRequest ?? 0) + (messageId ? 1 : 0),
            focusRequest: (prior?.focusRequest ?? 0) + (messageId ? 0 : 1),
            ...(markRead === false && { markRead: false }),
          };
          return previous
            ? tabs.map((item) => (item === previous ? next : item))
            : [...tabs, next];
        });
        tabState.select(tab);
      }
      // A plain open replaces the tab the last one added; a kept, moved or
      // already-open tab stays.
      const page = previews.get(session) ?? new Map<string, string>();
      previews.set(session, page);
      const opened = existing?.id || tabState.getSelected();
      const preview = page.get(id);
      if (known.has(opened)) {
        if (keep && opened === preview) page.delete(id);
      } else if (!keep) {
        if (preview && known.has(preview))
          tabState.setTabs((tabs) =>
            tabs.filter((tab) => tab.id !== preview || tabPane(tab) === "main"),
          );
        page.set(id, opened);
      }
      return true;
    };
  });
  const open = useCallback(
    (target: PageTabTarget, options?: PageTabOptions) =>
      opening.current(target, options),
    [],
  );
  const close = useCallback(
    (target: PageTabTarget) => closing.current(target),
    [],
  );
  const focusPage = useRef(false);
  const closeAll = () => {
    if (!secondary.closeAllTabs()) return false;
    focusPage.current = true;
    return true;
  };
  // The page owns the close-all command while its workspace is shown, even
  // while a floating pane covers the page.
  useLayoutEffect(() => {
    const close = (event: Event) => {
      const workspace = split.ref.current;
      if (
        event.defaultPrevented ||
        !workspace?.isConnected ||
        workspace.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !workspace.getClientRects().length ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      flushSync(() => {
        if (closeAll()) event.preventDefault();
      });
    };
    window.addEventListener("buzz:close-all-tabs", close);
    return () => window.removeEventListener("buzz:close-all-tabs", close);
  });
  // Surviving content keeps focus; a removed tab or closing menu returns it
  // to the page's own tab.
  useLayoutEffect(() => {
    if (!focusPage.current) return;
    focusPage.current = false;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      focused.isConnected &&
      !focused.closest('[inert], [hidden], [aria-hidden="true"], [role="menu"]')
    )
      return;
    (
      fallbackFocus.current?.querySelector<HTMLElement>(
        '[role="tab"][data-tab-value="conversation"]',
      ) ?? fallbackFocus.current
    )?.focus({ preventScroll: true });
  });
  // An update that removes the control in use, such as a reader whose room
  // became a Huddle, returns focus to the tab that showed it.
  const focused = useRef<{ node: Element; tab: string | null | undefined }>(
    undefined,
  );
  useLayoutEffect(() => {
    const last = focused.current;
    if (
      !last ||
      last.node.isConnected ||
      document.activeElement !== document.body
    )
      return;
    focused.current = undefined;
    (
      (last.tab && document.getElementById(last.tab)) ||
      fallbackFocus.current
    )?.focus({ preventScroll: true });
  });
  const split = usePanelSplit(
    scope,
    `page:${id}`,
    undefined,
    undefined,
    undefined,
    BOARD_MAIN_MIN_REM,
  );
  const hasTabs = secondary.items.length > 0;
  const showingPanel = tabState.paneOpen && hasTabs;
  const covered = useCoveredByDock(split.ref, fallbackFocus, showingPanel);
  const [primaryFocus] = useState(() =>
    document.activeElement?.closest('input, textarea, [contenteditable="true"]')
      ? undefined
      : 1,
  );
  const primaryTarget = workspace?.target;
  const body = primaryTarget?.messageId ? undefined : workspace?.body;
  const latestRequest = primaryTarget?.messageId
    ? undefined
    : workspace?.latestRequest;
  const revealLatest = useEffectEvent(() => {
    tabState.selectMain(undefined);
    // The coverage observer may still be measuring a newly mounted workspace.
    const dock = showingPanel ? coveringDock(split.ref.current) : undefined;
    if (!dock) return;
    if (dock.contains(document.activeElement)) secondary.closePane();
    else tabState.setPaneOpen(false);
  });
  useLayoutEffect(() => {
    if (latestRequest && !latestRequest.aborted) revealLatest();
  }, [latestRequest]);
  const primaryChannel =
    primaryTarget &&
    channels.find((channel) => channel.id === primaryTarget.channelId);
  const canOpenPrimary =
    !!primaryChannel && secondary.canOpenConversation(primaryChannel.id);
  const { readingOnly } = useComposerWrites(
    session,
    primaryChannel?.id,
    primaryChannel?.channelType === "solo",
  );
  // As in Channels, an inline thread takes the place of a composer on
  // screen; a Solo chat's threads open beside it.
  const holdsSheet =
    !!workspace &&
    !!primaryChannel &&
    primaryChannel.channelType !== "solo" &&
    composesIn(primaryChannel, readingOnly) &&
    secondary.canOpenConversation(primaryChannel.id);
  const sheetOwner = JSON.stringify([scope, id, primaryTarget]);
  const [sheetState, setSheet] = useState<Sheet>();
  const sheetKey = useRef(0);
  const [asideCloses, setAsideCloses] = useState(0);
  const sheetTrigger = useRef<HTMLElement | null>(null);
  const hasThreadTab = (channelId: string, rootId: string) =>
    !!threadTab(tabState.tabs, channelId, rootId);
  // A thread is never inline and in a tab at once: its tab wins.
  const sheet =
    sheetState?.owner === sheetOwner &&
    holdsSheet &&
    !hasThreadTab(sheetState.channelId, sheetState.rootId)
      ? sheetState
      : undefined;
  useLayoutEffect(() => {
    if (sheetState && !sheet) setSheet(undefined);
  });
  /** Whether a thread opened in the workspace reads inline over its main
   * composer, as the thread setting places one opened in Channels. */
  const inlineHere = (channelId: string, rootId: string) =>
    placeOpening(
      { kind: "thread" },
      {
        hasTab: hasThreadTab(channelId, rootId),
        // As in Channels, another Solo chat's thread opens in a tab.
        canHold:
          holdsSheet &&
          secondary.selectedMain === "conversation" &&
          !covered &&
          secondary.canOpenThread(channelId) &&
          channels.find((channel) => channel.id === channelId)?.channelType !==
            "solo",
      },
    ) === "inline";
  const showSheet = (
    channelId: string,
    rootId: string,
    messageId: string | undefined,
    intent?: "reply",
  ) => {
    // A floating aside paints over the sheet, so it closes; focus can't go
    // back into it after.
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    sheetTrigger.current = active?.closest('[data-workspace-aside="floating"]')
      ? null
      : active;
    setAsideCloses((count) => count + 1);
    // Reply on a row answers its thread, so a reply the thread's draft was
    // aimed at before is dropped, as a tab's reply request drops it.
    if (intent === "reply")
      setReplyTarget(
        session,
        scope,
        threadDraftKey(channelId, rootId),
        undefined,
      );
    sheetLeavesFocus.current = false;
    setSheet({
      owner: sheetOwner,
      key: ++sheetKey.current,
      channelId,
      rootId,
      ...(messageId && messageId !== rootId && { messageId }),
    });
  };
  // A message opened without its thread's root reads as the root until the
  // thread finds the real one. The message stays the one revealed; a tab
  // that already shows the real thread takes it over, as in Channels.
  const resolveSheetRoot = (key: number, rootId: string) => {
    const open = sheetState;
    if (!open || open.key !== key || open.rootId === rootId) return;
    const messageId = open.messageId ?? open.rootId;
    if (hasThreadTab(open.channelId, rootId)) {
      setSheet(undefined);
      opening.current(
        { channelId: open.channelId, threadId: rootId, messageId },
        { keep: true },
      );
      return;
    }
    setSheet({ ...open, rootId, messageId });
  };
  const closeSheet = () => {
    setSheet(undefined);
    // Focus goes back to what opened the sheet, unless it has moved on.
    const trigger = sheetTrigger.current;
    sheetTrigger.current = null;
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (
        trigger?.isConnected &&
        (!focused || focused === document.body || !focused.isConnected)
      )
        trigger.focus({ preventScroll: true });
    });
  };
  const openingMessage = useRef<(target: WorkspaceMessageTarget) => boolean>(
    () => false,
  );
  useLayoutEffect(() => {
    openingMessage.current = ({ channelId, messageId, threadRootId }) => {
      if (!mounted.current || !workspace) return false;
      const rootId = threadRootId ?? messageId;
      if (inlineHere(channelId, rootId)) {
        showSheet(channelId, rootId, messageId);
        return true;
      }
      // Beside the page: a reply in its thread's tab, a message whose
      // thread already has a tab in that tab, any other message at its place
      // in a conversation tab, or in its thread's when the viewer can only
      // read that conversation.
      const threadId =
        threadRootId ?? (hasThreadTab(channelId, rootId) ? rootId : undefined);
      return (
        opening.current(
          threadId
            ? { channelId, threadId, messageId }
            : { channelId, messageId },
        ) ||
        (!threadId &&
          opening.current({ channelId, threadId: messageId, messageId }))
      );
    };
  });
  const [layerState, setLayer] = useState<{
    owner: string;
    open: OpenLayer;
    panel?: RegisteredPanel;
  }>();
  const layer =
    body &&
    layerState?.owner === sheetOwner &&
    (layerState.open.target === undefined ||
      (layerState.panel &&
        host.panels.resolve(layerState.open.target) === layerState.panel &&
        !secondary.hasPanelTab({
          channelId: layerState.open.channelId,
          target: layerState.open.target,
          panel: layerState.panel,
        }))) &&
    !sheet &&
    primaryChannel &&
    secondary.canOpenConversation(primaryChannel.id)
      ? layerState.open
      : undefined;
  useLayoutEffect(() => {
    if (layerState && !layer) setLayer(undefined);
  }, [layerState, layer]);
  const showLayer = (
    open: OpenLayer,
    panel = open.target === undefined
      ? undefined
      : host.panels.resolve(open.target),
  ) => {
    if (open.target !== undefined && !panel) return;
    setAsideCloses((count) => count + 1);
    setLayer({ owner: sheetOwner, open, ...(panel && { panel }) });
  };
  const openPanel = useRef<(target: string) => boolean>(() => false);
  useLayoutEffect(() => {
    openPanel.current = (target) => {
      const connection = host.relay.snapshot();
      if (
        !mounted.current ||
        connection.status !== "ready" ||
        connection.session !== session ||
        !workspace ||
        !primaryChannel ||
        !secondary.canOpenConversation(primaryChannel.id) ||
        covered ||
        threadPlacementPreference() === "main"
      )
        return false;
      const entry = panelOpening(
        host.panels,
        primaryChannel.id,
        target,
        primaryTarget?.threadId,
      );
      if (!entry) return false;
      if (
        placeOpening(
          { kind: "panel", panel: entry.panel },
          {
            hasTab: secondary.hasPanelTab(entry),
            canHold:
              !!body && !sheet && secondary.selectedMain === "conversation",
          },
        ) === "inline"
      ) {
        showLayer(
          {
            channelId: primaryChannel.id,
            rootId: primaryTarget?.threadId,
            target,
          },
          entry.panel,
        );
      } else {
        setLayer(undefined);
        secondary.open(entry, true);
      }
      return true;
    };
  });
  const address: LayerAddress = {
    open: layer,
    show: showLayer,
    dismiss: (current) =>
      setLayer((old) => (old?.open === current ? undefined : old)),
    renderPanel: (current) => {
      const entry = panelOpening(
        host.panels,
        current.channelId,
        current.target,
        current.rootId,
      );
      if (!entry || entry.panel !== layerState?.panel) return;
      const close = () => address.dismiss(current);
      const content = secondary.renderLayerPanel(entry, {
        close,
        navigate: (target) => openPanel.current(target),
      });
      if (!content) return;
      return {
        title: entry.panel.title,
        content,
        openingTrigger: null,
        moveToSidePanel: () => {
          close();
          secondary.open(entry, true);
        },
      };
    },
  };
  const closingMessage = useRef(() => {});
  const sheetLeavesFocus = useRef(false);
  useLayoutEffect(() => {
    // The page moves focus to what it reveals, so the sheet leaves focus
    // where the page puts it instead of returning it to its opener.
    closingMessage.current = () => {
      if (!mounted.current || !sheetState) return;
      sheetTrigger.current = null;
      sheetLeavesFocus.current = true;
      setSheet(undefined);
    };
  });
  useImperativeHandle(
    workspace?.ref,
    () => ({
      openPanel: (target: string) => openPanel.current(target),
      openMessage: (target) => openingMessage.current(target),
      closeMessage: () => closingMessage.current(),
    }),
    [],
  );
  const sheetView =
    sheet && primaryChannel
      ? secondary.inlineThread(sheet.channelId, sheet.rootId, sheet.messageId)
      : undefined;
  const linkedSheet = !!sheet && sheet.channelId !== primaryChannel?.id;
  const primaryTab = primaryTarget && workspaceTab(primaryTarget, primaryFocus);
  // As in a plain channel visit, the page reads its visible selected side tab
  // while focus stays anywhere on the page, such as the row that opened it.
  // A conversation moved to the main pane still reads only by its own focus.
  const readingTab =
    showingPanel &&
    secondary.selectedMain === "conversation" &&
    !!secondary.selectedTab;
  const tabMenu = {
    key: JSON.stringify([scope, id]),
    closeAll,
  };
  const paneToggle = (
    onClick: () => void,
    ref?: typeof secondary.splitTrigger,
  ) => (
    <IconButton
      hint="familiar"
      ref={ref}
      data-tab-pane-toggle=""
      size="toolbar"
      aria-label="Toggle tab pane"
      title={showingPanel ? "Close tab pane" : "Open tab pane"}
      aria-expanded={showingPanel}
      onClick={onClick}
      icon={<SidebarRightIcon size="1rem" aria-hidden="true" />}
    />
  );
  return (
    <ConversationActionProviders
      session={session}
      scope={scope}
      navigation={host.navigation}
      extensions={extensions}
      renderDialogs
    >
      <LinkThreadTabContext value={secondary.openLinkedThread}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Focus within records the control in use, restored if an update removes it. */}
        <div
          className={styles.root}
          onFocus={({ target }) => {
            const panel = target.closest('[role="tabpanel"]');
            focused.current = {
              node: target,
              // A portalled dialog sits outside its tab's panel; it belongs to
              // the tab focus came from.
              tab: panel
                ? panel.getAttribute("aria-labelledby")
                : focused.current?.tab,
            };
          }}
        >
          <div
            ref={split.ref}
            style={split.style}
            data-reading-thread={readingTab ? "" : undefined}
            className={`${styles.board} ${panelStyles.splitMotion}`}
          >
            <div
              ref={fallbackFocus}
              tabIndex={-1}
              className={styles.conversation}
              inert={covered}
              aria-hidden={covered || undefined}
            >
              {/* Each region is its own card on the window's tint. */}
              <Panel as="div" flat joined>
                <PaneShownScope shown={!covered}>
                  <PanelWorkspace
                    main
                    tabMenu={tabMenu}
                    drag={secondary.drag.main}
                    label={`${label} tabs`}
                    focusOnMount={false}
                    adoptSelection={closes}
                    value={secondary.selectedMain}
                    select={(tab) =>
                      tabState.selectMain(
                        tab === "conversation" ? undefined : tab,
                      )
                    }
                    actions={
                      hasTabs &&
                      !showingPanel && (
                        <span className={panelStyles.paneToggle}>
                          {paneToggle(
                            () => tabState.setPaneOpen(true),
                            secondary.splitTrigger,
                          )}
                        </span>
                      )
                    }
                    items={[
                      {
                        id: "conversation",
                        label,
                        icon,
                        toolbar: (workspace?.headerActions ||
                          !!workspace?.actions?.length ||
                          (!!workspace && canOpenPrimary)) && (
                          <>
                            {workspace?.headerActions}
                            {(!!workspace?.actions?.length ||
                              (!!workspace && canOpenPrimary)) && (
                              <MenuRoot>
                                <MenuTrigger
                                  render={
                                    <IconButton
                                      hint="familiar"
                                      size="sm"
                                      aria-label="Conversation actions"
                                      title="Conversation actions"
                                      icon={
                                        <DotsThreeIcon
                                          size="1rem"
                                          aria-hidden="true"
                                        />
                                      }
                                    />
                                  }
                                />
                                <MenuPopup align="end">
                                  {workspace?.actions?.map((action) => (
                                    <MenuItem
                                      key={action.label}
                                      onClick={() => action.run()}
                                    >
                                      {action.label}
                                    </MenuItem>
                                  ))}
                                  {canOpenPrimary && primaryChannel && (
                                    <ThreadTitlePresentationMenuItems
                                      scope={scope}
                                      channelId={primaryChannel.id}
                                      separator={!!workspace?.actions?.length}
                                    />
                                  )}
                                </MenuPopup>
                              </MenuRoot>
                            )}
                          </>
                        ),
                        actions: workspace?.actions,
                        content: workspace ? (
                          <WorkspaceRow
                            aside={workspace.aside}
                            width={workspace.asideWidth}
                            open={workspace.asideOpen}
                            onOpenChange={workspace.onAsideOpenChange}
                            onFloatingChange={workspace.onAsideFloatingChange}
                            closeFloating={asideCloses}
                          >
                            {primaryTab &&
                            primaryChannel &&
                            secondary.canOpenConversation(primaryChannel.id) ? (
                              <HeldReplies key={JSON.stringify(primaryTarget)}>
                                <LayerAddressContext
                                  value={body ? address : undefined}
                                >
                                  <ConversationReader
                                    body={body}
                                    tab={primaryTab}
                                    intro={workspace.intro}
                                    trailing={workspace.trailing}
                                    subthreadId={primaryTarget?.subthreadId}
                                    latestRequest={latestRequest}
                                    active={
                                      secondary.selectedMain ===
                                        "conversation" && !covered
                                    }
                                    channel={primaryChannel}
                                    session={session}
                                    scope={scope}
                                    extensions={extensions}
                                    navigator={host.navigation}
                                    openLink={(url, origin) =>
                                      secondary.openConversationLink(
                                        primaryChannel.id,
                                        url,
                                        origin,
                                      )
                                    }
                                    canOpenLink={secondary.canOpenLink}
                                    openThread={(messageId, rootId, intent) =>
                                      inlineHere(primaryChannel.id, rootId)
                                        ? showSheet(
                                            primaryChannel.id,
                                            rootId,
                                            messageId,
                                            intent,
                                          )
                                        : secondary.openConversationThread(
                                            primaryChannel.id,
                                            messageId,
                                            rootId,
                                            intent,
                                          )
                                    }
                                    close={() => {}}
                                    sheet={
                                      sheet && (
                                        <InlineThreadSheet
                                          key={sheet.key}
                                          session={session}
                                          channelId={sheet.channelId}
                                          channel={
                                            linkedSheet
                                              ? sheetView?.channel
                                              : primaryChannel
                                          }
                                          linked={
                                            linkedSheet
                                              ? {
                                                  scope,
                                                  extensions,
                                                  // Its links open as a thread
                                                  // tab's do, beside the page.
                                                  openLink: (url, origin) =>
                                                    secondary.openConversationLink(
                                                      sheet.channelId,
                                                      url,
                                                      origin,
                                                    ),
                                                  canOpenLink:
                                                    secondary.canOpenLink,
                                                }
                                              : undefined
                                          }
                                          parent={
                                            (linkedSheet &&
                                              sheetView?.parent) ||
                                            undefined
                                          }
                                          rootId={sheet.rootId}
                                          messageId={sheet.messageId}
                                          tall={false}
                                          seen={seen}
                                          close={closeSheet}
                                          leavesFocus={() =>
                                            sheetLeavesFocus.current
                                          }
                                          moveToTab={() => {
                                            setSheet(undefined);
                                            opening.current(
                                              {
                                                channelId: sheet.channelId,
                                                threadId: sheet.rootId,
                                                ...(sheet.messageId && {
                                                  messageId: sheet.messageId,
                                                }),
                                              },
                                              { keep: true },
                                            );
                                          }}
                                          onResolvedRoot={(rootId) =>
                                            resolveSheetRoot(sheet.key, rootId)
                                          }
                                        />
                                      )
                                    }
                                  />
                                </LayerAddressContext>
                              </HeldReplies>
                            ) : (
                              <p role="status" className={styles.empty}>
                                This conversation is no longer available.
                              </p>
                            )}
                          </WorkspaceRow>
                        ) : (
                          children(open, close, isOpen)
                        ),
                      },
                      ...secondary.mainItems,
                    ]}
                  />
                </PaneShownScope>
              </Panel>
            </div>
            {secondary.drag.feedback}
            {secondary.hosts}
            <p role="status" className="sr-only">
              {secondary.announcement}
            </p>
            <PanelDock
              open={showingPanel}
              keepMounted={
                tabState.entries.length > 0 || (hasTabs && !tabState.paneOpen)
              }
              className={styles.panelStack}
              resizeHandle={split.handle}
            >
              {hasTabs && (
                <div className={styles.retainedPanel}>
                  {/* A reveal near a timeline's end must not scroll the pane
                      under its header. */}
                  <Panel as="div" flat joined clip>
                    <PanelWorkspace
                      drag={secondary.drag.side}
                      actions={paneToggle(secondary.closePane)}
                      tabMenu={tabMenu}
                      value={secondary.selectedTab}
                      select={secondary.selectPanelTab}
                      items={secondary.items}
                      focusOnMount={continuing.current}
                      adoptSelection={closes}
                    />
                  </Panel>
                </div>
              )}
            </PanelDock>
          </div>
        </div>
      </LinkThreadTabContext>
    </ConversationActionProviders>
  );
}
