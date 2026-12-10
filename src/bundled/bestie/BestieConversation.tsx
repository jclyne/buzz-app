import { viewerMember } from "../../features/relay/membership";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ChannelHeaderMenu } from "../channels/ChannelHeaderMenu";
import { ChannelSettingsPanel } from "../channels/ChannelSettingsPanel";
import { ChannelMembersDialog } from "../channels/ChannelMembersDialog";
import { UnreadOptions } from "../channels/UnreadBadge";
import { diagnosticsAvailable } from "../../features/developer/mode";
import { ChannelBody } from "../channels/ChannelBody";
import { InlineThreadSheet } from "../channels/InlineThreadSheet";
import { composesIn, placeOpening } from "../channels/placement";
import { openFromTab } from "../../features/panels/opening-pane";
import {
  historyPanel,
  useConversationTabs,
} from "../channels/useConversationTabs";
import {
  rootOfTab,
  tabPane,
  panelTabId,
  entryPane,
  useChannelTabState,
  type ConversationTab,
} from "../channels/useChannelTabState";
import {
  ConversationChannel,
  ConversationComposer,
  useMediaReview,
} from "../../features/conversation/Conversation";
import { LinkThreadTabContext } from "../../features/conversation/LinkLabelContext";
import type { ConversationExtensions } from "../../features/conversation/contracts";
import type { ConversationHostServices } from "../../features/conversation/ConversationHost";
import { FixedDirectMessage } from "../../features/messages/mention-admission";
import { useComposerWrites } from "../../features/messages/composer-writes";
import { LayerReader } from "../../features/messages/LayerReader";
import {
  setReplyTarget,
  threadDraftKey,
} from "../../features/messages/reply-target";
import {
  type LayerAddress,
  LayerAddressContext,
  type OpenLayer,
} from "../../features/messages/view-layer";
import { MessageManagementStatus } from "../../features/messages/MessageManagement";
import type { Navigation } from "../../features/navigation/controller";
import type { PageNavigation } from "../../features/navigation/service";
import { targetKey } from "../../features/navigation/targets";
import { buzzLinkTarget } from "../../features/navigation/buzz-links";
import { panelOpening, type PanelOpening } from "../../features/panels/service";
import {
  profileHistoryBase,
  profilePanelKey,
  profileActivityViewKey,
} from "../../features/profiles/target";
import { ConversationPresentation } from "../../features/conversation/ConversationPresentation";
import { Panel } from "../../shared/design-system/ui/Panel";
import { COMPANION_SPLIT } from "../../features/panels/PanelFrame";
import { PanelDock } from "../../features/panels/PanelDock";
import { usePanelSplit } from "../../features/panels/usePanelSplit";
import panelStyles from "../../features/panels/Panels.module.css";
import { flushSync } from "react-dom";
import { PanelWorkspace } from "../../features/panels/PanelWorkspace";
import type { ChannelSummary } from "../../features/relay/contracts";
import type { RelaySession } from "../../features/relay/session";
import { GearIcon, SidebarRightIcon } from "../../shared/design-system/icons";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import {
  type BestieRoute,
  bestieBaseTarget,
  bestieRoute,
  bestieThreadTarget,
  bestieDetailRoute,
  bestieDetailTarget,
  bestieInlineRoute,
  bestieInlineTarget,
} from "./routes";
import { FirstAgentWelcome, useFirstAgentWelcome } from "./FirstAgentWelcome";
import styles from "./PinnedBestie.module.css";

/** Whether `element` can take focus now: mounted, under nothing inert. */
const reachable = (
  element: HTMLElement | null | undefined,
): element is HTMLElement =>
  !!element?.isConnected && !element.closest('[inert], [aria-hidden="true"]');

/** Bestie owns its pinned destination; Messages owns conversation tabs and readers. */
export function BestieConversation({
  session,
  scope,
  host,
  extensions,
  navigator,
  navigation,
  channel,
  agent,
  community,
  icon,
}: {
  session: RelaySession;
  scope: string;
  host: ConversationHostServices;
  extensions: ConversationExtensions;
  navigator: Navigation;
  navigation?: PageNavigation | undefined;
  channel: ChannelSummary;
  agent: { pubkey: string; name: string; picture?: string | undefined };
  community?: string | undefined;
  icon: ReactNode;
}) {
  const bestie = agent.name;
  const welcome = useFirstAgentWelcome(scope, agent.pubkey, channel.id);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const membersTrigger = useRef<HTMLElement | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const availablePanels = useSyncExternalStore(
    host.panels.subscribe,
    host.panels.snapshot,
  );
  const openMembers = () => {
    membersTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setMembersOpen(true);
  };
  const [sent, setSent] = useState<string>();
  const [composerFocus, focusComposer] = useState(0);
  // The open layer (details) belongs to this visit and is not addressed: a
  // new visit closes it.
  const [layer, setLayer] = useState<OpenLayer>();
  const layerAddress = useMemo<LayerAddress>(
    () => ({
      open: layer,
      show: setLayer,
      dismiss: (closed) =>
        setLayer((open) => (open === closed ? undefined : open)),
      // Panels open as tabs here.
      renderPanel: () => undefined,
    }),
    [layer],
  );
  const trigger = useRef<HTMLElement | null>(null);
  // A closed thread's return target that its own tab still covered: the
  // conversation is inert under a main-pane thread until the close commits.
  const covered = useRef<HTMLElement>(undefined);
  const main = useRef<HTMLElement>(null);
  const dismissedTo = useRef<{
    from: string;
    target: string;
    arrival?: { entryId: string; signal: AbortSignal };
  }>(undefined);
  const pending = dismissedTo.current;
  if (navigation && pending && navigation.entryId !== pending.from) {
    if (!pending.arrival && targetKey(navigation.target) === pending.target)
      pending.arrival = {
        entryId: navigation.entryId,
        signal: navigation.signal,
      };
    else if (
      pending.arrival?.entryId !== navigation.entryId ||
      pending.arrival.signal !== navigation.signal
    )
      dismissedTo.current = undefined;
  }
  const preserveNavigation =
    !!navigation && dismissedTo.current?.arrival?.signal === navigation.signal;
  const state = useChannelTabState(session, channel.id, "messages", navigator);
  const routed =
    navigation?.target.kind === "page"
      ? bestieRoute(navigation.target.route?.params)
      : undefined;
  const detail =
    navigation?.target.kind === "page"
      ? bestieDetailRoute(navigation.target.route?.params)
      : undefined;
  const inline =
    navigation?.target.kind === "page"
      ? bestieInlineRoute(navigation.target.route?.params)
      : undefined;
  const addressed = routed ?? detail ?? inline;
  const ownsCurrentVisit = useCallback(
    () =>
      !navigation ||
      (!navigation.signal.aborted &&
        navigator.snapshot().entry.id === navigation.entryId),
    [navigation, navigator],
  );
  useEffect(() => {
    if (
      !addressed ||
      addressed.channelId === channel.id ||
      navigation?.target.kind !== "page" ||
      !ownsCurrentVisit()
    )
      return;
    // Never restore a former Bestie's thread in the current DM.
    const base = bestieBaseTarget(navigation.target);
    navigator.dismiss((target) => {
      if (
        target.kind !== "page" ||
        targetKey(bestieBaseTarget(target)) !== targetKey(base)
      )
        return false;
      const route =
        bestieRoute(target.route?.params) ??
        bestieDetailRoute(target.route?.params) ??
        bestieInlineRoute(target.route?.params);
      return !!route && route.channelId !== channel.id;
    }, base);
  }, [addressed, channel.id, navigation, navigator, ownsCurrentVisit]);
  const panelIdentity = (target: string) =>
    profilePanelKey(target) || profileActivityViewKey(target)
      ? profileHistoryBase(target)
      : target;
  const dismissContent = (
    tabs: readonly ConversationTab[],
    entries: readonly PanelOpening[],
    pane: "main" | "side",
  ) => {
    if (navigation?.target.kind !== "page" || !ownsCurrentVisit()) return;
    const base = bestieBaseTarget(navigation.target);
    const remainingTabs = state.tabs.filter((tab) => !tabs.includes(tab));
    const remainingEntries = state.entries.filter(
      (entry) => !entries.includes(entry),
    );
    const selections =
      pane === "main"
        ? [state.getMainSelected(), state.getSelected()]
        : [state.getSelected(), state.getMainSelected()];
    const survivor = selections
      .map((id) => ({
        thread: remainingTabs.find((tab) => tab.id === id),
        panel: remainingEntries.find(
          (entry) => panelTabId(entry) === id && historyPanel(entry),
        ),
      }))
      .find((item) => item.thread || item.panel);
    const keptThread = survivor?.thread;
    const keptPanel = survivor?.panel;
    const fallback = keptPanel
      ? bestieDetailTarget(base, {
          channelId: keptPanel.channelId,
          detail: keptPanel.target,
          ...(keptPanel.rootId && { rootId: keptPanel.rootId }),
        })
      : keptThread?.kind === "thread"
        ? bestieThreadTarget(base, {
            channelId: keptThread.channelId,
            messageId: keptThread.messageId,
            threadRootId: rootOfTab(keptThread),
          })
        : base;
    // A surviving tab already owns its reading and typing position; returning
    // to its address after Close must not issue a new message-reveal request.
    dismissedTo.current = {
      from: navigation.entryId,
      target: targetKey(fallback),
    };
    // Predicates also retire known addresses after reload, when local tab records
    // have not been reconstructed for every earlier visit.
    navigator.dismiss((target) => {
      if (
        target.kind !== "page" ||
        targetKey(bestieBaseTarget(target)) !== targetKey(base)
      )
        return false;
      const thread = bestieRoute(target.route?.params);
      const panel = bestieDetailRoute(target.route?.params);
      return (
        !!(
          thread &&
          tabs.some(
            (tab) =>
              tab.kind === "thread" &&
              tab.channelId === thread.channelId &&
              (rootOfTab(tab) === thread.threadRootId ||
                tab.messageId === thread.messageId),
          )
        ) ||
        !!(
          panel &&
          entries.some(
            (item) =>
              item.channelId === panel.channelId &&
              panelIdentity(item.target) === panelIdentity(panel.detail),
          )
        )
      );
    }, fallback);
  };
  const visitPanel = (entry: PanelOpening) => {
    if (
      navigation?.target.kind !== "page" ||
      !ownsCurrentVisit() ||
      (detail?.detail === entry.target && detail.rootId === entry.rootId)
    )
      return;
    state.leaveVisit();
    void navigator.open(
      bestieDetailTarget(navigation.target, {
        channelId: entry.channelId,
        detail: entry.target,
        ...(entry.rootId && { rootId: entry.rootId }),
      }),
    );
  };
  const openLink = (url: string, pane?: "main" | "side") => {
    if (!session.viewer) return false;
    const target = buzzLinkTarget(url, {
      viewer: session.viewer,
      communityOrigin: scope.slice(0, -65),
    });
    if (!target || !ownsCurrentVisit()) return false;
    openFromTab(navigator, target, pane);
    return true;
  };
  const secondary = useConversationTabs({
    state,
    relay: host.relay,
    session,
    panels: host.panels,
    current: channel,
    scope,
    channels: [channel],
    profiles: new Map(),
    conversationIcon: () => icon,
    extensions,
    leadingIds: state.settings ? ["settings"] : [],
    openMembers,
    onOpenDrawer: () => state.setSettings(undefined),
    continuingVisit: true,
    navigationSignal: navigation?.signal,
    isLive: ownsCurrentVisit,
    fallbackFocus: main,
    mainPane: true,
    openLink,
    routed:
      routed?.channelId === channel.id && navigation && !preserveNavigation
        ? { channelId: channel.id, messageId: routed.messageId, navigation }
        : undefined,
    onVisitPanel: visitPanel,
    onClosePanel: (entry) =>
      dismissContent([], [entry], entryPane(state.mainEntries, entry)),
    onCloseThread: (tab, active, last, returnFocus) => {
      dismissContent([tab], [], tabPane(tab));
      if (!active || !last) return;
      // A linked thread returns to the target its link named, such as the
      // media that opened a review, rather than to an earlier thread's opener.
      const opener = returnFocus ?? trigger.current;
      if (reachable(opener)) opener.focus({ preventScroll: true });
      else if (returnFocus?.isConnected) covered.current = returnFocus;
      else focusComposer((value) => value + 1);
    },
    onCloseTabs: (tabs, entries) => dismissContent(tabs, entries, "main"),
  });
  useLayoutEffect(() => {
    const target = covered.current;
    covered.current = undefined;
    if (reachable(target)) target.focus({ preventScroll: true });
    else if (target) focusComposer((value) => value + 1);
  });
  const { readingOnly } = useComposerWrites(session, channel.id, false);
  const composes = composesIn(channel, readingOnly);
  const appliedVisit = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!navigation) return;
    // Keyed like the visit it enters, so a thread address the page resolves
    // in place to an inline one still enters the conversation.
    const visit = `${navigation.entryId}:${routed ? "thread" : detail ? "detail" : "channel"}`;
    if (
      !ownsCurrentVisit() ||
      (addressed?.channelId && addressed.channelId !== channel.id) ||
      appliedVisit.current === visit
    )
      return;
    appliedVisit.current = visit;
    setLayer(undefined);
    // A thread's address, as from a link or history, reads inline as its row
    // does. The page settles its visit before the conversation is found, so
    // the visit is replaced when it can no longer be resolved.
    if (
      routed &&
      navigation.target.kind === "page" &&
      placeOpening(
        { kind: "thread" },
        {
          hasTab: state.tabs.some(
            (tab) =>
              tab.kind === "thread" &&
              tab.channelId === channel.id &&
              rootOfTab(tab) === routed.threadRootId,
          ),
          canHold: composes,
        },
      ) === "inline"
    ) {
      const target = bestieInlineTarget(bestieBaseTarget(navigation.target), {
        channelId: channel.id,
        inline: routed.threadRootId,
        ...(routed.messageId !== routed.threadRootId && {
          inlineMessage: routed.messageId,
        }),
      });
      if (!navigation.resolve(target))
        navigator.dismiss([navigation.entryId], target);
      return;
    }
    state.enterVisit(
      visit,
      routed && {
        channelId: channel.id,
        messageId: routed.messageId,
        rootId: routed.threadRootId,
      },
      !!detail,
      detail && { channelId: channel.id, target: detail.detail },
    );
    if (detail) {
      const opening = panelOpening(
        host.panels,
        channel.id,
        detail.detail,
        detail.rootId,
      );
      if (opening && historyPanel(opening)) secondary.open(opening, true);
      else navigation.complete({ status: "failed", reason: "unavailable" });
    }
  }, [
    navigation,
    ownsCurrentVisit,
    addressed,
    channel.id,
    state.enterVisit,
    routed,
    detail,
    host.panels,
    secondary.open,
    composes,
    navigator,
    state.tabs,
  ]);
  const hasThreadTab = (rootId: string) =>
    state.tabs.some(
      (tab) =>
        tab.kind === "thread" &&
        tab.channelId === channel.id &&
        rootOfTab(tab) === rootId,
    );
  const openThread = (messageId: string, rootId: string, intent?: "reply") => {
    if (!ownsCurrentVisit()) return;
    trigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // Inline opens the thread over the composer, unless it already has a
    // tab, which is focused instead: never both.
    if (
      placeOpening(
        { kind: "thread" },
        {
          hasTab: hasThreadTab(rootId),
          // An inline thread is a page visit; without one it opens a tab.
          canHold: composes && navigation?.target.kind === "page",
        },
      ) === "inline"
    ) {
      // Reply on a row answers its thread, so a reply the thread's draft was
      // aimed at before is dropped, as a tab's reply request drops it.
      if (intent === "reply")
        setReplyTarget(
          session,
          scope,
          threadDraftKey(channel.id, rootId),
          undefined,
        );
      if (navigation?.target.kind === "page" && inline?.inline !== rootId) {
        state.leaveVisit();
        void navigator.open(
          bestieInlineTarget(bestieBaseTarget(navigation.target), {
            channelId: channel.id,
            inline: rootId,
          }),
        );
      }
      return;
    }
    state.leaveVisit();
    state.openThreadTab(channel.id, messageId, rootId, intent);
    if (navigation?.target.kind === "page")
      void navigator.open(
        bestieThreadTarget(navigation.target, {
          channelId: channel.id,
          messageId,
          threadRootId: rootId,
        }),
      );
  };
  const inlineThread =
    inline?.channelId === channel.id && composes && !hasThreadTab(inline.inline)
      ? inline.inline
      : undefined;
  /** ✕ or Escape on the inline thread, or Move to side panel: its visits
   * retire and `fallback` takes their place. */
  const dismissInline = (rootId: string, fallback?: BestieRoute) => {
    if (navigation?.target.kind !== "page" || !ownsCurrentVisit()) return;
    const base = bestieBaseTarget(navigation.target);
    navigator.dismiss(
      (target) =>
        target.kind === "page" &&
        targetKey(bestieBaseTarget(target)) === targetKey(base) &&
        bestieInlineRoute(target.route?.params)?.inline === rootId,
      fallback ? bestieThreadTarget(base, fallback) : base,
    );
  };
  /** Move to side panel, or a tab opened for the inline thread elsewhere,
   * such as an agent's: the tab is selected in place of the inline visit. */
  const handInlineToTab = (rootId: string, pane?: "side") => {
    if (navigation?.target.kind !== "page" || !ownsCurrentVisit()) return;
    state.leaveVisit();
    state.openThreadTab(channel.id, rootId, rootId, "focus", pane);
    dismissInline(rootId, {
      channelId: channel.id,
      messageId: rootId,
      threadRootId: rootId,
    });
  };
  // A thread is never inline and in a tab at once: its tab wins, shown.
  const tabbedInline =
    inline?.channelId === channel.id && hasThreadTab(inline.inline)
      ? inline.inline
      : undefined;
  useLayoutEffect(() => {
    if (tabbedInline) handInlineToTab(tabbedInline);
  });
  const media = useMediaReview();
  const split = usePanelSplit(
    scope,
    COMPANION_SPLIT.name,
    COMPANION_SPLIT.defaultWidth,
    COMPANION_SPLIT.min,
  );
  const closeSettings = () => {
    state.setSettings(undefined);
    secondary.afterClose("settings", settingsTrigger.current);
  };
  const sideItems = [
    ...(state.settings
      ? [
          {
            id: "settings",
            label: "Channel settings",
            icon: <GearIcon size="1rem" />,
            close: closeSettings,
            content: (
              <ChannelSettingsPanel
                channel={channel}
                scope={scope}
                session={session}
                openMembers={openMembers}
                close={closeSettings}
                canOpenLink={(target) => !!host.panels.resolve(target)}
                onOpenLink={(target) =>
                  secondary.openConversationLink(channel.id, target)
                }
              >
                {diagnosticsAvailable && (
                  <UnreadOptions session={session} channelId={channel.id} />
                )}
              </ChannelSettingsPanel>
            ),
          },
        ]
      : []),
    ...secondary.items,
  ];
  const paneOpen =
    state.paneOpen && (sideItems.length > 0 || !!secondary.drawer.side);
  const focusAfterClose = useRef(false);
  const closeAll = () => {
    if (!secondary.closeAllTabs()) return false;
    focusAfterClose.current = true;
    return true;
  };
  const tabMenu = {
    key: `bestie:${scope}:${channel.id}`,
    closeAll,
    closeOthers: secondary.closeOtherTabs,
  };
  useLayoutEffect(() => {
    const close = (event: Event) => {
      const workspace = main.current;
      if (
        event.defaultPrevented ||
        !ownsCurrentVisit() ||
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
  // Close All can remove both the focused content and its context menu.
  // Keep surviving controls focused; otherwise return to the main conversation.
  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    focusAfterClose.current = false;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      focused.isConnected &&
      !focused.closest('[inert], [hidden], [aria-hidden="true"], [role="menu"]')
    )
      return;
    (
      main.current?.querySelector<HTMLElement>(
        '[data-main-workspace] [role="tab"][data-tab-value="conversation"]',
      ) ?? main.current
    )?.focus({ preventScroll: true });
  });
  const toggle = (expanded: boolean) => (
    <IconButton
      ref={secondary.splitTrigger}
      size="sm"
      variant="ghost"
      aria-label="Toggle tab pane"
      title={expanded ? "Close tab pane" : "Open tab pane"}
      aria-expanded={expanded}
      icon={<SidebarRightIcon size="1rem" />}
      onClick={() =>
        expanded ? secondary.closePane() : state.setPaneOpen(true)
      }
    />
  );
  return (
    <LinkThreadTabContext value={secondary.openLinkedThread}>
      {/* Bestie is a one-to-one chat: a tag here adds no one, and people
          add to the DM itself. */}
      <FixedDirectMessage value={channel.id}>
        <ConversationChannel
          session={session}
          scope={scope}
          extensions={extensions}
          channel={channel}
          channelName={channel.name || bestie}
          active
          navigation={host.navigation}
          interactions={{
            onOpenLink: (url, origin) =>
              secondary.openConversationLink(channel.id, url, origin),
            canOpenLink: (url) => !!host.panels.resolve(url),
            onOpenMediaReview: media.open,
          }}
          mediaReview={media.review}
        >
          <section
            className={styles.work}
            aria-label={`Chat with ${bestie}`}
            ref={main}
            tabIndex={-1}
          >
            <div
              ref={split.ref}
              style={split.style}
              className={`${panelStyles.frame} ${panelStyles.splitMotion}`}
            >
              <div className={panelStyles.page}>
                <Panel flat>
                  <PanelWorkspace
                    main
                    label="Bestie conversation tabs"
                    focusOnMount={false}
                    value={secondary.selectedMain}
                    select={(id) =>
                      state.selectMain(id === "conversation" ? undefined : id)
                    }
                    tabMenu={tabMenu}
                    drag={secondary.drag.main}
                    actions={
                      <>
                        {secondary.drawer.launchers}
                        <ChannelHeaderMenu
                          channel={channel}
                          session={session}
                          origin={navigation?.signal}
                          trigger={settingsTrigger}
                          openDetails={() => {
                            secondary.drawer.close();
                            state.setSettings({ channelId: channel.id });
                          }}
                          menuPanels={
                            channel.cached
                              ? []
                              : availablePanels.filter((panel) =>
                                  panel.channelMenu?.eligible(channel, session),
                                )
                          }
                          openMenuPanel={(panel) => {
                            const connection = host.relay.snapshot();
                            const current = session.channels
                              .list()
                              .channels.find((item) => item.id === channel.id);
                            if (
                              !ownsCurrentVisit() ||
                              connection.status !== "ready" ||
                              connection.cached ||
                              connection.session !== session ||
                              !secondary.drawerContext ||
                              !current ||
                              current.cached ||
                              (current.readOnly &&
                                current.viewerRole !== "guest") ||
                              !viewerMember(current, session.viewer) ||
                              !host.panels.snapshot().includes(panel) ||
                              !panel.channelMenu?.eligible(current, session)
                            )
                              return;
                            secondary.drawer.close();
                            secondary.open(
                              {
                                panel,
                                channelId: channel.id,
                                target: channel.id,
                                channelContext: secondary.drawerContext,
                              },
                              true,
                            );
                          }}
                        />
                        {!paneOpen &&
                        (sideItems.length > 0 || secondary.drawer.side)
                          ? toggle(false)
                          : null}
                      </>
                    }
                    items={[
                      {
                        id: "conversation",
                        label: bestie,
                        icon,
                        content: (
                          <ConversationPresentation
                            value={secondary.selectedMain === "conversation"}
                          >
                            {/* The conversation and its inline thread read details
                                over their composers. Thread tabs have no layer
                                address, so their details and media open as they
                                do without one. */}
                            <LayerAddressContext value={layerAddress}>
                              <section
                                className={styles.work}
                                data-attachment-drop-zone=""
                              >
                                <MessageManagementStatus />
                                <ChannelBody
                                  intro={
                                    welcome ? (
                                      <FirstAgentWelcome
                                        name={bestie}
                                        picture={agent.picture}
                                        community={community}
                                      />
                                    ) : undefined
                                  }
                                  viewer={session.viewer}
                                  cached={!!channel.cached}
                                  revealMessageId={sent}
                                  marksRead
                                  onOpenThread={openThread}
                                />
                                <ConversationComposer
                                  label={`Message ${bestie}`}
                                  shown={
                                    secondary.selectedMain === "conversation"
                                  }
                                  focusRequest={composerFocus}
                                  onSend={setSent}
                                />
                                {inlineThread && (
                                  <InlineThreadSheet
                                    key={inlineThread}
                                    session={session}
                                    channelId={channel.id}
                                    channel={channel}
                                    rootId={inlineThread}
                                    messageId={inline?.inlineMessage}
                                    tall={layer?.rootId === inlineThread}
                                    close={() => dismissInline(inlineThread)}
                                    moveToTab={() =>
                                      handInlineToTab(inlineThread, "side")
                                    }
                                  />
                                )}
                                <LayerReader channelId={channel.id} />
                              </section>
                            </LayerAddressContext>
                          </ConversationPresentation>
                        ),
                      },
                      ...secondary.mainItems,
                    ]}
                  />
                </Panel>
              </div>
              <PanelDock
                open={paneOpen}
                keepMounted={
                  state.entries.length > 0 ||
                  (sideItems.length > 0 && !state.paneOpen) ||
                  !!secondary.drawer.side
                }
                className={panelStyles.dock}
                resizeHandle={split.handle}
              >
                {sideItems.length > 0 && (
                  <Panel flat joined>
                    <PanelWorkspace
                      label="Bestie panel tabs"
                      items={sideItems}
                      value={secondary.selectedTab}
                      select={secondary.selectPanelTab}
                      actions={toggle(true)}
                      tabMenu={tabMenu}
                      drag={secondary.drag.side}
                    />
                  </Panel>
                )}
                {secondary.drawer.side}
              </PanelDock>
            </div>
            {secondary.drawer.content}
            {membersOpen && (
              <ChannelMembersDialog
                session={session}
                channelId={channel.id}
                trigger={membersTrigger}
                close={() => setMembersOpen(false)}
                signal={navigation?.signal}
                canOpenLink={(target) => !!host.panels.resolve(target)}
                onOpenLink={(target) =>
                  secondary.openConversationLink(channel.id, target)
                }
                // Adding someone can start or open another DM: go there.
                onOpenMessage={openLink}
              />
            )}
            {secondary.drag.feedback}
            {secondary.hosts}
            <span role="status" className="sr-only">
              {secondary.announcement}
            </span>
          </section>
        </ConversationChannel>
      </FixedDirectMessage>
    </LinkThreadTabContext>
  );
}
