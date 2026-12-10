import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import type { RelayData } from "../../features/relay/service";
import type { RelaySession } from "../../features/relay/session";
import type { ChannelSummary, Profile } from "../../features/relay/contracts";
import { ByteLru } from "../../features/relay/budget";
import type { ConversationExtensions } from "../../features/conversation/contracts";
import { MAX_MARKDOWN_LENGTH } from "../../features/relay/message-content";
import {
  parseGfm,
  type MarkdownNode,
} from "../../features/markdown/parse-cache";
import {
  panelBeside,
  panelOpening,
  panelSide,
  type PanelOpening,
  type Panels,
} from "../../features/panels/service";
import { useTabDrag } from "../../features/panels/useTabDrag";
import { PanelMediaCard } from "./PanelMediaCard";
import { PanelSubviewHost } from "../../features/panels/PanelSubview";
import { PanelView } from "../../features/panels/PanelView";
import panelStyles from "../../features/panels/Panels.module.css";
import type { MessageLinkOrigin } from "../../features/messages/MessageRow";
import {
  ConfirmedChannel,
  confirmedChannel,
} from "../../features/conversation/ConfirmedChannel";
import {
  BrowserIcon,
  SidebarBottomIcon,
  ThreadIcon,
  InfoIcon,
} from "../../shared/design-system/icons";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import {
  canonicalBuzzLink,
  parseBuzzLink,
} from "../../features/navigation/buzz-links";
import { splitPartition } from "../../features/relay/partition";
import { useIdentityNames } from "../../features/identity-names/react";
import {
  gfmPlainText,
  PREVIEW_SOURCE_LIMIT,
} from "../../features/markdown/plain-text";
import { dmLabel } from "../inbox/dm-label";
import { ConversationTab } from "./ConversationTab";
import { TabSlot, useTabNodes } from "./TabHosts";
import { createPortal, flushSync } from "react-dom";
import type { PageNavigation } from "../../features/navigation/service";
import type { Navigation } from "../../features/navigation/controller";
import { useChannelPanels } from "./useChannelPanels";
import { placeOpening } from "./placement";
import { threadInChannel } from "./inline-address";
import { focusDock } from "./useCoveredByDock";
import {
  entryPane,
  panelContentTarget,
  profileContentPanel,
  panelTabId,
  rootOfTab,
  selectedTabId,
  tabPane,
  type ConversationTab as Tab,
  type TabPane,
  type useChannelTabState,
} from "./useChannelTabState";
import tabStyles from "./ChannelTabs.module.css";

function threadTabLabelSource(content: string) {
  const end = /[\uD800-\uDBFF]/.test(content.charAt(PREVIEW_SOURCE_LIMIT - 1))
    ? PREVIEW_SOURCE_LIMIT - 1
    : PREVIEW_SOURCE_LIMIT;
  const prefix = content.slice(0, end);
  if (content.length <= PREVIEW_SOURCE_LIMIT || !prefix.includes("]("))
    return { content: prefix, truncated: content.length > end };

  const bounded = content.slice(0, MAX_MARKDOWN_LENGTH);
  const parsed = parseGfm(bounded);
  if (parsed.tooDeep) return { content: prefix, truncated: true };
  // Micromark omits a leading BOM from AST offsets.
  const sourceOffset = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  const pending: { node: MarkdownNode; formattingEnd: number }[] = [
    { node: parsed.tree as unknown as MarkdownNode, formattingEnd: 0 },
  ];
  let sourceEnd: number | undefined;
  while (pending.length) {
    const current = pending.pop();
    if (!current) continue;
    const { node, formattingEnd } = current;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (
      (node.type === "link" || node.type === "linkReference") &&
      typeof start === "number" &&
      typeof end === "number"
    ) {
      const linkStart = start + sourceOffset;
      const linkEnd = end + sourceOffset;
      if (
        linkStart < PREVIEW_SOURCE_LIMIT &&
        linkEnd > PREVIEW_SOURCE_LIMIT &&
        linkEnd <= bounded.length
      ) {
        sourceEnd = Math.max(linkEnd, formattingEnd);
        break;
      }
    }
    const nextFormattingEnd =
      (node.type === "emphasis" ||
        node.type === "strong" ||
        node.type === "delete") &&
      typeof end === "number"
        ? Math.max(formattingEnd, end + sourceOffset)
        : formattingEnd;
    for (let index = (node.children?.length ?? 0) - 1; index >= 0; index--) {
      const child = node.children?.[index];
      if (child)
        pending.push({ node: child, formattingEnd: nextFormattingEnd });
    }
  }
  return sourceEnd === undefined
    ? { content: prefix, truncated: true }
    : {
        content: content.slice(0, sourceEnd),
        truncated: sourceEnd < content.length,
      };
}

// Long roots with an early link can miss the parse cache's entry budget;
// reuse their generated label when either pane rerenders the tab.
const threadTabLabelCache = new ByteLru<string>(500, 1024 * 1024);

function threadTabLabelText(content: string) {
  const cached = threadTabLabelCache.get(content);
  if (cached !== undefined) return cached;
  const source = threadTabLabelSource(content);
  const text = gfmPlainText(source.content, {
    limit: 80,
    truncated: source.truncated,
  });
  threadTabLabelCache.set(content, text, 100 + content.length + text.length);
  return text;
}

/** A thread across tab IDs, which a reopened thread reuses. */
const threadKey = (channelId: string, rootId: string) =>
  JSON.stringify([channelId, rootId]);

/** The content-tab families whose visits follow explicit dismissal. */
export const historyPanel = (entry: PanelOpening) =>
  !entry.channelContext &&
  (entry.panel.addressable === true ||
    profileContentPanel(entry) ||
    entry.panel.key === "buzz.github/object");

/** Shared secondary workspace. Pages retain their main reader and route semantics. */
/** `next` as it reopens `found`, the open tab of its target. A tab retained
 * for its channel stays retained when a link reopens it, and a channel tool
 * that reopens a link's tab takes it over. A link from another conversation
 * selects the retained tab unchanged. */
const reopening = (
  found: PanelOpening | undefined,
  next: PanelOpening,
): PanelOpening => {
  const kept = !next.channelContext ? found?.channelContext : undefined;
  if (!found || !kept) return next;
  return found.channelId === next.channelId
    ? { ...next, channelContext: kept }
    : found;
};
const sameContext = (a: PanelOpening, b: PanelOpening) =>
  a.channelId === b.channelId &&
  a.rootId === b.rootId &&
  a.beside === b.beside &&
  a.channelContext === b.channelContext;

export function useConversationTabs({
  state: tabState,
  relay,
  session: queries,
  panels,
  current,
  scope,
  channels,
  profiles,
  conversationIcon,
  extensions,
  leadingIds,
  continuingVisit,
  navigationSignal,
  isLive,
  openLink,
  fallbackFocus,
  eligible,
  threadId,
  onOpenDrawer,
  openMembers,
  mainPane = false,
  anyMainThread = false,
  threadPane,
  hostPanes,
  visits = true,
  navigation,
  routed,
  onCloseThread,
  moveThreadInline,
  onRetryNavigation,
  conversationToolbar,
  onVisitPanel,
  onClosePanel,
  onCloseTabs,
  openInView,
  inlinePanelKey,
  closeInlinePanel,
}: {
  state: ReturnType<typeof useChannelTabState>;
  relay: RelayData;
  session: RelaySession;
  panels: Panels;
  current: ChannelSummary | undefined;
  scope: string;
  /** Every joined channel, labelled. A tab resolves its conversation here, so
   * the rows a sidebar leaves out (archived, hidden) belong too. */
  channels: readonly ChannelSummary[];
  /** The channels' labelled participants, for DM captions. */
  profiles: ReadonlyMap<string, Profile>;
  conversationIcon(channel: ChannelSummary): ReactNode;
  /** Header actions for a conversation tab, owned by the page; `open` shows
   * the conversation in its channel. */
  conversationToolbar?:
    | ((channel: ChannelSummary, open?: () => void) => ReactNode)
    | undefined;
  extensions?: ConversationExtensions | undefined;
  leadingIds: string[];
  continuingVisit: boolean;
  navigationSignal?: AbortSignal | undefined;
  isLive(): boolean;
  /** `pane` is the pane of the tab the link was chosen in. */
  openLink(url: string, pane?: TabPane, returnFocus?: HTMLElement): boolean;
  /** Opens a panel as a dialog on the view its link was in, when its
   * placement says so; false when it opens as a tab instead. */
  openInView?:
    | ((
        opening: PanelOpening,
        view: Readonly<{ channelId: string; rootId?: string | undefined }>,
      ) => boolean)
    | undefined;
  inlinePanelKey?: string | undefined;
  closeInlinePanel?: () => void;
  fallbackFocus?: RefObject<HTMLElement | null>;
  eligible?(entry: PanelOpening): boolean;
  threadId?: string | undefined;
  onOpenDrawer?(): void;
  openMembers?(): void;
  /** This page hosts thread tabs in its main pane too. */
  mainPane?: boolean | undefined;
  /** Any thread may use the main pane, not only the current conversation's. */
  anyMainThread?: boolean | undefined;
  /** Where new thread tabs open; by default, per the thread placement setting. */
  threadPane?: TabPane | undefined;
  /** Panes whose thread content renders now; by default both. A page withholds
   * a pane's threads while something covers them; they mount afresh after. */
  hostPanes?: readonly TabPane[] | undefined;
  /** Showing a tab visits its conversation; a page may only reveal it. */
  visits?: boolean | undefined;
  /** Opens another conversation's tab where it lives, from the tab's menu. */
  navigation?: Pick<Navigation, "open"> | undefined;
  /** The route's thread request, handed only to the tab that matches it. */
  routed?:
    | { channelId: string; messageId: string; navigation: PageNavigation }
    | undefined;
  /** `returnFocus` is the return target the thread's link named, as a media
   * review's comment does; a page that returns focus itself prefers it. */
  onCloseThread?(
    tab: Extract<Tab, { kind: "thread" }>,
    active: boolean,
    last: boolean,
    returnFocus?: HTMLElement,
  ): void;
  /** Move inline: the thread's tab closes and the thread reads inline over
   * its conversation. `can` says whether this page can hold it there now. */
  moveThreadInline?:
    | {
        can(tab: Extract<Tab, { kind: "thread" }>): boolean;
        run(tab: Extract<Tab, { kind: "thread" }>): void;
      }
    | undefined;
  onRetryNavigation?(): void;
  onVisitPanel?(entry: PanelOpening): void;
  onClosePanel?(entry: PanelOpening, remaining: PanelOpening[]): void;
  /** One history transaction after the batch's local selection is committed. */
  onCloseTabs?(
    tabs: readonly Tab[],
    entries: readonly PanelOpening[],
    keep?: string,
  ): void;
}) {
  const currentId = current?.id;
  const viewer = queries.viewer;
  const { entries, setEntries } = tabState;
  const panelHistory = useRef({ onVisitPanel, onClosePanel });
  panelHistory.current = { onVisitPanel, onClosePanel };
  const available = useSyncExternalStore(
    panels.subscribe,
    panels.snapshot,
    panels.snapshot,
  );
  // Rows read this while rendering; it changes only with the available panels.
  // biome-ignore lint/correctness/useExhaustiveDependencies: panels.resolve reads the availability `available` subscribes to.
  const canOpenLink = useCallback(
    (target: string) => !!panels.resolve(target),
    [panels, available],
  );
  const splitTrigger = useRef<HTMLButtonElement>(null);
  const focusSplit = useRef(false);
  // An opener under a floating pane is inert until the close commits, so its
  // target resolves then. A pane that still covers it keeps focus instead.
  const focusUncovered =
    useRef<() => HTMLElement | null | undefined>(undefined);
  // The opening control remounts in the main header when the pane closes,
  // under a dock that stays open, such as the companion.
  useLayoutEffect(() => {
    const resolve = focusUncovered.current;
    focusUncovered.current = undefined;
    const uncovered = resolve?.();
    if (resolve && !uncovered?.isConnected) focusSplit.current = true;
    const target = focusSplit.current
      ? (splitTrigger.current ?? fallbackFocus?.current)
      : uncovered;
    focusSplit.current = false;
    const cover = target?.closest("[inert]");
    if (cover) focusDock(cover.parentElement);
    else target?.focus({ preventScroll: true });
  });
  const panelTrigger = useRef<HTMLElement | null>(null);
  const closingInlineTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (inlinePanelKey) return;
    const trigger = closingInlineTrigger.current;
    closingInlineTrigger.current = null;
    if (
      trigger &&
      !trigger.isConnected &&
      document.activeElement === document.body
    )
      fallbackFocus?.current?.focus({ preventScroll: true });
  }, [inlinePanelKey, fallbackFocus]);
  // The return target each linked thread's latest link named, as a media
  // review's comment does (LinkThreadTabContext), while that thread's tab
  // stays open; no target when that link named none. Keyed by threadKey, it
  // follows the thread's verified root. `order` ranks links by when they were
  // followed, so the latest one wins when two tabs merge. A link's root is a
  // hint: `messageId` names the linked message and `displaced` holds the
  // target that thread had before, for a hint that named the wrong thread.
  type LinkedReturn = { order: number; target: HTMLElement | undefined };
  const linkedReturn = useRef(
    new Map<
      string,
      LinkedReturn & { messageId?: string; displaced?: LinkedReturn }
    >(),
  );
  const linkOrder = useRef(0);
  const mounted = useRef(false);
  const visit = useMemo(() => ({ queries, currentId }), [queries, currentId]);
  const liveVisit = useRef(visit);
  useLayoutEffect(() => {
    mounted.current = true;
    liveVisit.current = visit;
    return () => {
      mounted.current = false;
    };
  }, [visit]);
  // Editing local tabs remains available while the retained Messages session reconnects.
  const currentVisit = () => mounted.current && liveVisit.current === visit;
  const active = () => {
    const connection = relay.snapshot();
    return (
      currentVisit() &&
      isLive() &&
      connection.status === "ready" &&
      connection.session === queries
    );
  };
  type Opening = PanelOpening;
  // Only pages with a main tab strip place panel tabs there.
  const { mainEntries } = tabState;
  const inMain = useCallback(
    (entry: Opening) => mainPane && entryPane(mainEntries, entry) === "main",
    [mainPane, mainEntries],
  );
  const opened = entries.find(
    (entry) => panelTabId(entry) === tabState.selected && !inMain(entry),
  );
  const entryList = useRef<Opening[]>(entries);
  const opening = useRef<Opening | undefined>(opened);
  const renderedChannel = useRef({ currentId, queries });
  if (
    renderedChannel.current.currentId !== currentId ||
    renderedChannel.current.queries !== queries
  ) {
    renderedChannel.current = { currentId, queries };
    entryList.current = entries;
    opening.current = opened;
  }
  const selectOpening = useCallback(
    (next: Opening | undefined, pane?: TabPane) => {
      if (next && (pane ? pane === "main" : inMain(next))) {
        tabState.selectMain(panelTabId(next));
        return;
      }
      opening.current = next;
      tabState.select(next ? panelTabId(next) : "thread");
    },
    [inMain, tabState.select, tabState.selectMain],
  );
  const open = useCallback(
    (next: Opening | undefined, append = false, pane?: TabPane) => {
      const found = next
        ? entryList.current.find(
            (entry) =>
              entry.panel === next.panel && entry.target === next.target,
          )
        : undefined;
      const wanted = next && reopening(found, next);
      const existing =
        found && (append || found.channelContext || found.panel.keepOpen)
          ? found
          : undefined;
      // A link from another conversation retargets the open tab's context.
      const retarget =
        existing && wanted && !sameContext(existing, wanted)
          ? wanted
          : undefined;
      const selected = retarget || existing || wanted;
      // Timeline actions replace transient details, never retained channel tools.
      const retained = append
        ? entryList.current
        : entryList.current.filter(
            (entry) =>
              entry === existing ||
              ((entry.channelContext || entry.panel.keepOpen) &&
                (!selected || panelTabId(entry) !== panelTabId(selected))),
          );
      const updated = retarget
        ? retained.map((entry) => (entry === existing ? retarget : entry))
        : selected && !existing
          ? [...retained, selected]
          : retained;
      entryList.current = updated;
      if (selected && historyPanel(selected))
        panelHistory.current.onVisitPanel?.(selected);
      setEntries(updated);
      if (selected && pane) tabState.moveEntry(panelTabId(selected), pane);
      selectOpening(selected, pane);
    },
    [selectOpening, setEntries, tabState.moveEntry],
  );
  const panelTabs = entries.filter(
    (entry) =>
      available.includes(entry.panel) &&
      (!eligible || eligible(entry)) &&
      (!entry.channelContext ||
        (current &&
          !current.cached &&
          (!current.readOnly || current.viewerRole === "guest") &&
          (!current.archived ||
            entry.panel.channelMenu?.eligible(current, queries)) &&
          current.id === entry.channelId)),
  );
  const sidePanelTabs = panelTabs.filter((entry) => !inMain(entry));
  const mainPanelTabs = panelTabs.filter(inMain);
  const panel = opened && panelTabs.includes(opened) ? opened.panel : undefined;
  useEffect(() => {
    if (entries.length !== panelTabs.length) {
      entryList.current = panelTabs;
      setEntries(panelTabs);
    }
    if (opened && !panel) selectOpening(undefined);
  }, [entries.length, panelTabs, opened, panel, setEntries, selectOpening]);
  const panelActive = (entry: Opening) => {
    if (inMain(entry))
      return (
        active() &&
        tabState.mainSelected === panelTabId(entry) &&
        panels.snapshot().includes(entry.panel)
      );
    return !!(
      active() &&
      opened &&
      panel &&
      opening.current === entry &&
      panels.snapshot().includes(panel)
    );
  };
  const panelContext = (entry: Opening) => ({
    channelId: entry.channelId,
    ...(entry.rootId && { rootId: entry.rootId }),
    canOpen: canOpenLink,
    open: (target: string) => {
      if (!panelActive(entry)) return false;
      const next = panels.resolve(target);
      if (!next) return false;
      const existing = entryList.current.find(
        (item) => item.panel === next && item.target === target,
      );
      // An open tab takes this panel's context, as a link's does in `open`.
      const wanted = reopening(existing, { ...entry, panel: next, target });
      const replacement =
        existing && sameContext(existing, wanted) ? existing : wanted;
      if (historyPanel(replacement))
        panelHistory.current.onVisitPanel?.(replacement);
      entryList.current = entryList.current
        .map((item) =>
          item === entry || item === existing ? replacement : item,
        )
        .filter((item, index, all) => all.indexOf(item) === index);
      setEntries(entryList.current);
      // An app-like replacement takes its place in the main pane.
      if (inMain(entry) && movableEntry(replacement))
        tabState.moveEntry(panelTabId(replacement), "main");
      else selectOpening(replacement);
      return true;
    },
    push: (target: string) => {
      if (!panelActive(entry)) return false;
      const next = panelOpening(panels, entry.channelId, target, entry.rootId);
      if (!next) return false;
      // A child's tab is beside the conversation its parent's is.
      open(panelBeside(next, panelSide(entry)), true);
      return true;
    },
  });
  const tabId = panelTabId;
  const closeTab = (entry: Opening) => {
    if (!currentVisit() || !entryList.current.includes(entry)) return;
    const main = inMain(entry);
    const remaining = entryList.current.filter((item) => item !== entry);
    entryList.current = remaining;
    setEntries(remaining);
    if (!main) {
      afterClose(tabId(entry), panelTrigger.current);
      panelHistory.current.onClosePanel?.(entry, remaining);
      return;
    }
    // The conversation remains; the neighbouring main tab takes over.
    const order = mainTabIds();
    const index = order.indexOf(tabId(entry));
    const rest = order.filter((id) => id !== tabId(entry));
    if (tabState.mainSelected === tabId(entry))
      tabState.selectMain(rest[Math.min(index, rest.length - 1)]);
    panelHistory.current.onClosePanel?.(entry, remaining);
  };
  const drawerContext = useMemo(
    () =>
      current &&
      !current.cached &&
      (!current.readOnly || current.viewerRole === "guest") &&
      viewer
        ? {
            scope,
            viewer,
            channelId: current.id,
            channelName: current.name,
            ...(threadId && { threadId }),
            relayUrl: scope
              .slice(0, -(viewer.length + 1))
              .replace(/^https:/, "wss:")
              .replace(/^http:/, "ws:"),
          }
        : undefined,
    [scope, viewer, current, threadId],
  );
  const mainThread = (channelId: string) =>
    mainPane && (anyMainThread || channelId === currentId);
  const sideTabs = tabState.tabs.filter((tab) => tabPane(tab) === "side");
  const mainTabs = mainPane
    ? tabState.tabs.filter((tab) => tabPane(tab) === "main")
    : [];
  const rootTabIds = [
    ...leadingIds,
    ...sideTabs.map((tab) => tab.id),
    ...sidePanelTabs.map(tabId),
  ];
  const mainTabIds = () => [
    ...mainTabs.map((tab) => tab.id),
    ...mainPanelTabs.map(tabId),
  ];
  // App-like panels keep their page wherever they go, so they may move panes.
  // A flat solo chat shows no main tab strip.
  const movableEntry = (entry: Opening) =>
    mainPane &&
    current?.channelType !== "solo" &&
    !!entry.panel.keepOpen &&
    !entry.channelContext;
  const placeEntry = (id: string, pane: TabPane) => {
    flushSync(() => tabState.moveEntry(id, pane));
    // Whichever panel tab the side pane now shows is its active one.
    const shown = tabState.getSelected();
    opening.current = panelTabs.find((entry) => tabId(entry) === shown);
    document
      .querySelector<HTMLElement>(
        `[role="tab"][data-tab-value="${CSS.escape(id)}"]`,
      )
      ?.focus({ preventScroll: true });
    setAnnouncement(`Moved to the ${pane} pane.`);
  };
  const selectedTab = selectedTabId(tabState.selected, rootTabIds);
  // A tab-placed channel launcher keeps one retained tab per channel.
  const channelTab = (panel: Opening["panel"], channelId: string) =>
    panelTabs.find(
      (entry) =>
        entry.panel === panel &&
        !!entry.channelContext &&
        entry.channelId === channelId,
    );
  const drawer = useChannelPanels(
    panels,
    drawerContext,
    () => {
      onOpenDrawer?.();
      tabState.setPaneOpen(true);
    },
    {
      paneOpen: tabState.paneOpen,
      pressed: (panel, context) => {
        if (inlinePanelKey === panel.key) return true;
        const entry = channelTab(panel, context.channelId);
        return !!entry && tabState.paneOpen && selectedTab === tabId(entry);
      },
      toggle: (panel, context, target) => {
        if (!currentVisit()) return;
        if (
          context.channelId === current?.id &&
          inlinePanelKey === panel.key &&
          closeInlinePanel
        ) {
          closingInlineTrigger.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          closeInlinePanel();
          return;
        }
        const entry = channelTab(panel, context.channelId);
        if (entry && tabState.paneOpen && selectedTab === tabId(entry)) {
          closeTab(entry);
          return;
        }
        panelTrigger.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const opening: Opening = {
          panel,
          channelId: context.channelId,
          target,
          channelContext: context,
        };
        if (!entry && openInView?.(opening, opening)) return;
        tabState.setPaneOpen(true);
        // One tab per channel: a new target replaces the launcher's tab in place.
        if (entry && entry.target !== target)
          entryList.current = entryList.current
            .filter(
              (item) =>
                item === entry ||
                item.panel !== panel ||
                item.target !== target,
            )
            .map((item) => (item === entry ? opening : item));
        open(opening, true);
      },
    },
    {
      canOpen: canOpenLink,
      // Called only after render, once the link handler below exists.
      open: (target, pane) =>
        !!drawerContext &&
        openConversationLink(drawerContext.channelId, target, undefined, pane),
    },
    openMembers,
    {
      opening: tabState.sideDrawer,
      set: tabState.setSideDrawer,
      fallbackFocus,
    },
  );
  // The pane's page-local side panel, so a tab opened from outside the page
  // knows the pane is in use; it ends with this mount.
  const sidePanel = !!drawer.side;
  const { setSidePanel } = tabState;
  useLayoutEffect(() => {
    setSidePanel(sidePanel);
    return () => setSidePanel(false);
  }, [setSidePanel, sidePanel]);
  const selectPanelTab = (id: string, visit = true) => {
    opening.current = panelTabs.find((entry) => tabId(entry) === id);
    if (visit && opening.current && historyPanel(opening.current))
      panelHistory.current.onVisitPanel?.(opening.current);
    tabState.select(id);
  };
  const afterClose = (id: string, trigger?: HTMLElement | null) => {
    if (id !== selectedTab) return;
    const index = rootTabIds.indexOf(id);
    const remaining = rootTabIds.filter((tab) => tab !== id);
    selectPanelTab(
      remaining[Math.min(index, remaining.length - 1)] ?? "",
      false,
    );
    if (!remaining.length) {
      const resolve = () =>
        trigger?.isConnected ? trigger : fallbackFocus?.current;
      const target = resolve();
      if (target?.closest("[inert]")) focusUncovered.current = resolve;
      else if (target) target.focus({ preventScroll: true });
      else focusSplit.current = true;
    }
  };
  /** `inline`: the thread moves inline instead of closing. */
  const closeConversationTab = (id: string, inline = false) => {
    const closing = tabState.tabs.find((tab) => tab.id === id);
    const wasActive =
      closing && tabPane(closing) === "main"
        ? tabState.mainSelected === id
        : tabState.paneOpen && selectedTab === id;
    tabState.setTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    // The return target a linked thread's link named, such as the media that
    // opened a review.
    const linked =
      closing?.kind === "thread"
        ? linkedReturn.current.get(
            threadKey(closing.channelId, rootOfTab(closing)),
          )?.target
        : undefined;
    // Once its pane empties, the page's own focus return (to the opener) is
    // the last word; until then focus stays with the remaining tabs.
    const notify = (last: boolean) => {
      if (closing?.kind !== "thread") return;
      if (inline && moveThreadInline) moveThreadInline.run(closing);
      else onCloseThread?.(closing, !!wasActive, last, linked);
    };
    if (closing && tabPane(closing) === "main") {
      // The conversation remains; neighbours keep their order.
      const order = mainTabIds();
      const index = order.indexOf(id);
      const remaining = order.filter((tabId) => tabId !== id);
      if (tabState.mainSelected === id)
        tabState.selectMain(remaining[Math.min(index, remaining.length - 1)]);
      notify(!remaining.length);
      return;
    }
    // A linked thread returns focus to that target as the side pane empties.
    // In the main pane the page decides, with the target it is handed.
    const returnTarget = () =>
      linked?.isConnected &&
      !linked.closest('[inert], [hidden], [aria-hidden="true"]')
        ? linked
        : undefined;
    const trigger = returnTarget();
    afterClose(id, trigger);
    if (rootTabIds.length === 1 && !trigger) {
      // A floating pane covers the target until this close commits, so it is
      // checked again then. One in an unselected tab stays rejected.
      if (linked) focusUncovered.current = returnTarget;
      else focusSplit.current = true;
    }
    notify(rootTabIds.length === 1);
  };
  const [announcement, setAnnouncement] = useState("");
  // Place the tab and focus it where it landed in the same task. Reinserting
  // the tab's element blurs it, and a frame-deferred refocus would take focus
  // back from wherever the user has since moved it.
  const placeTab = (id: string, pane: TabPane, index: number) => {
    flushSync(() => tabState.moveTab(id, pane, index));
    document
      .querySelector<HTMLElement>(
        `[role="tab"][data-tab-value="${CSS.escape(id)}"]`,
      )
      ?.focus({ preventScroll: true });
  };
  // One keyboard gesture both reorders and crosses panes at an edge.
  const moveBy = (tab: Tab, delta: -1 | 1) => {
    if (!currentVisit() || tab.kind !== "thread") return;
    const pane = tabPane(tab);
    const order = pane === "main" ? mainTabs : sideTabs;
    const index = order.indexOf(tab);
    const crossing =
      mainThread(tab.channelId) &&
      ((pane === "main" && delta === 1 && index === order.length - 1) ||
        (pane === "side" && delta === -1 && index === 0));
    let target: TabPane = pane;
    let position = index + delta;
    if (crossing) {
      target = pane === "main" ? "side" : "main";
      position = target === "side" ? 0 : mainTabs.length;
    } else if (position < 0 || position >= order.length) return;
    placeTab(tab.id, target, position);
    setAnnouncement(
      crossing
        ? `Moved to the ${target === "main" ? "main" : "side"} pane.`
        : `Moved to position ${position + 1} of ${order.length}.`,
    );
  };
  const drag = useTabDrag({
    visit,
    navigationSignal,
    movable: new Set([
      ...tabState.tabs
        .filter((tab) => tab.kind === "thread")
        .map((tab) => tab.id),
      ...panelTabs.filter(movableEntry).map(tabId),
    ]),
    order: new Set(tabState.tabs.map((tab) => tab.id)),
    closedSideIndex:
      mainPane &&
      (!tabState.paneOpen || (rootTabIds.length === 0 && !drawer.side))
        ? sideTabs.length
        : undefined,
    canMove: (id, pane) => {
      const entry = panelTabs.find((item) => tabId(item) === id);
      // Panel tabs only cross panes; they keep their order within one.
      if (entry)
        return (
          currentVisit() &&
          movableEntry(entry) &&
          inMain(entry) !== (pane === "main")
        );
      const tab = tabState.tabs.find((item) => item.id === id);
      return (
        currentVisit() &&
        tab?.kind === "thread" &&
        (pane === "side" || mainThread(tab.channelId))
      );
    },
    move: (id, pane, index) => {
      if (!currentVisit()) return;
      // Panel tabs follow the pane's threads in their opening order.
      const entry = panelTabs.find((item) => tabId(item) === id);
      if (entry) {
        if (inMain(entry) !== (pane === "main")) placeEntry(id, pane);
        return;
      }
      const moving = tabState.tabs.find((tab) => tab.id === id);
      const order = tabState.tabs.filter((tab) => tabPane(tab) === pane);
      if (moving && tabPane(moving) === pane && order.indexOf(moving) === index)
        return;
      placeTab(id, pane, index);
      setAnnouncement(`Moved to position ${index + 1} in the ${pane} pane.`);
    },
  });
  const openConversationThread = (
    channelId: string,
    messageId: string,
    rootId: string,
    intent?: "reply" | "reveal" | "focus",
    unreadSince?: number,
  ) => {
    if (!currentVisit()) return;
    // Flat sessions keep their side-only host; channels support both panes.
    tabState.openThreadTab(
      channelId,
      messageId,
      rootId,
      intent,
      threadPane ?? (mainPane ? undefined : "side"),
      unreadSince,
    );
    if (
      opening.current &&
      panelTabId(opening.current) !== tabState.getSelected()
    )
      opening.current = undefined;
  };
  const openConversationLink = (
    channelId: string,
    url: string,
    origin?: MessageLinkOrigin,
    /** The pane of the tab the link is in. */
    pane?: TabPane,
  ) => {
    const connection = relay.snapshot();
    if (
      !active() ||
      connection.status !== "ready" ||
      connection.session !== queries
    )
      return false;
    const communityOrigin = splitPartition(scope)?.communityOrigin;
    const parsed = parseBuzzLink(url, communityOrigin);
    if (
      parsed?.format === "legacy" &&
      !parsed.messageId &&
      queries.channels
        .list()
        .channels.some(
          (item) => item.id === parsed.channelId && item.channelType === "solo",
        )
    )
      return openLink(url, pane, origin?.returnFocus);
    // Panels see an HTTPS `/open/` link as its `buzz://` form, so one that
    // claims web pages can't take over a link Buzz shows as its own.
    const next = panelOpening(
      panels,
      channelId,
      canonicalBuzzLink(url, communityOrigin) ?? url,
      origin?.rootId,
    );
    if (
      next &&
      origin?.view &&
      openInView?.(next, { channelId, rootId: origin.view.rootId })
    )
      return true;
    if (next) {
      panelTrigger.current =
        origin?.returnFocus ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      open(next, true);
      return true;
    }
    return openLink(url, pane, origin?.returnFocus);
  };

  const nodes = useTabNodes(
    tabState.tabs.filter((tab) => tab.kind === "thread").map((tab) => tab.id),
  );
  // Threads and opted-in panels mount when shown, then stay for the visit.
  const visitTabs = useRef<{ shown: Set<string>; entered: Map<string, Tab> }>(
    undefined,
  );
  if (!continuingVisit || !visitTabs.current)
    visitTabs.current = {
      shown: new Set(),
      entered: new Map(tabState.tabs.map((tab) => [tab.id, tab])),
    };
  const visitTab = visitTabs.current;
  // A closed tab's lifetime ends; reopening it starts its requests afresh.
  const openIds = new Set([
    ...tabState.tabs.map((tab) => tab.id),
    ...panelTabs.map(tabId),
  ]);
  for (const id of visitTab.entered.keys())
    if (!openIds.has(id)) visitTab.entered.delete(id);
  for (const id of visitTab.shown)
    if (!openIds.has(id)) visitTab.shown.delete(id);
  // So does a linked thread's return target, however its tab closed.
  for (const key of linkedReturn.current.keys())
    if (
      !tabState.tabs.some(
        (tab) =>
          tab.kind === "thread" &&
          threadKey(tab.channelId, rootOfTab(tab)) === key,
      )
    )
      linkedReturn.current.delete(key);
  // The channel a tab is a view of. The currently resolved channel can be a
  // verified public/archived preview absent from the joined sidebar list.
  function listedChannel(tab: Pick<Tab, "kind" | "channelId">) {
    return tab.kind === "thread" && current?.id === tab.channelId
      ? current
      : channels.find((item) => item.id === tab.channelId);
  }
  // The same channel once its tab can show it, as the tab's body decides.
  function tabChannel(tab: Pick<Tab, "kind" | "channelId">) {
    return confirmedChannel(tab.kind, listedChannel(tab), queries.viewer);
  }
  // Message rows are memoized: links read one stable opener that consults the
  // live workspace when chosen. Only current-channel threads use the main pane.
  const linkedThread = useRef<
    (
      channelId: string,
      messageId: string,
      rootId: string,
      returnFocus?: HTMLElement,
    ) => boolean
  >(() => false);
  useLayoutEffect(() => {
    linkedThread.current = (channelId, messageId, rootId, returnFocus) => {
      // Under Inline, Open link opens it as a click does: the link's
      // destination places the thread, as it does every link.
      if (
        !currentVisit() ||
        !tabChannel({ kind: "thread", channelId }) ||
        placeOpening({ kind: "thread" }, { hasTab: false, canHold: true }) ===
          "inline"
      )
        return false;
      tabState.openThreadTab(
        channelId,
        messageId,
        rootId,
        "reveal",
        threadPane ?? (mainThread(channelId) ? undefined : "side"),
      );
      // Only this thread's target changes; other open threads keep theirs.
      const key = threadKey(channelId, rootId);
      const previous = linkedReturn.current.get(key);
      linkedReturn.current.set(key, {
        order: ++linkOrder.current,
        target: returnFocus,
        messageId,
        ...(previous && {
          displaced: { order: previous.order, target: previous.target },
        }),
      });
      if (
        opening.current &&
        panelTabId(opening.current) !== tabState.getSelected()
      )
        opening.current = undefined;
      return true;
    };
  });
  const openLinkedThread = useCallback(
    (
      channelId: string,
      messageId: string,
      rootId: string,
      returnFocus?: HTMLElement,
    ) => linkedThread.current(channelId, messageId, rootId, returnFocus),
    [],
  );
  // Several open threads stay distinguishable by their original message.
  function threadLabel(tab: Extract<Tab, { kind: "thread" }>, name?: string) {
    if (tab.name) return tab.name;
    const rootId = rootOfTab(tab);
    const root = queries.channels
      .window(tab.channelId)
      .rows.find((row) => row.id === rootId);
    const text = threadTabLabelText(root?.content ?? "");
    return text || (name ? `Thread · ${name}` : "Thread");
  }
  // The current conversation's own threads are already in its channel. A
  // thread's channel opens at its root with the thread closed: nothing is
  // read over the channel, and the tab stays beside the conversation it is
  // in, where Back returns to it.
  function openInChannel(tab: Tab, target: ChannelSummary | undefined) {
    if (!target || !navigation || !viewer || tab.channelId === currentId)
      return;
    const visitScope = {
      viewer,
      communityOrigin: scope.slice(0, -(viewer.length + 1)),
    };
    return () =>
      void navigation.open(
        tab.kind === "thread"
          ? threadInChannel(visitScope, tab.channelId, rootOfTab(tab))
          : {
              version: 1,
              kind: "conversation",
              scope: visitScope,
              channelId: tab.channelId,
              ...(tab.messageId && { messageId: tab.messageId }),
            },
      );
  }
  // A thread names its conversation as Inbox rows do, bounding a group DM's
  // names where its tab lists them all; the name opens it there. A one-to-one
  // DM keeps its name here, where no sender beside it already says it.
  const resolveName = useIdentityNames(queries.names);
  function parentOf(tab: Tab, target: ChannelSummary) {
    const open = openInChannel(tab, target);
    return (
      open && {
        label:
          target.channelType === "dm"
            ? `DM · ${dmLabel(target.participants, profiles, resolveName, target.name)}`
            : `#${target.name}`,
        open,
      }
    );
  }
  // The thread read inline over the conversation is a view of its channel as
  // a thread's tab is: the same channel, and the same way to it.
  function inlineThread(channelId: string, rootId: string, messageId?: string) {
    const tab = {
      id: `thread:${channelId}:${rootId}`,
      kind: "thread" as const,
      channelId,
      messageId: messageId ?? rootId,
      rootId,
    };
    const channel = listedChannel(tab);
    const confirmed = tabChannel(tab);
    return {
      /** The channel as it is listed, confirmed or not. */
      channel,
      /** Where the thread lives, when that is not the conversation shown. */
      parent: confirmed && parentOf(tab, confirmed),
    };
  }
  function tabItem(tab: Tab) {
    const target = tabChannel(tab);
    const openChannel = openInChannel(tab, target);
    const moveInline =
      tab.kind === "thread" && target && moveThreadInline?.can(tab)
        ? () => closeConversationTab(tab.id, true)
        : undefined;
    const actions = [
      ...(moveInline ? [{ label: "Move inline", run: moveInline }] : []),
      ...(openChannel
        ? [
            {
              label:
                target?.channelType === "dm" ? "Open in DM" : "Open in channel",
              run: openChannel,
            },
          ]
        : []),
    ];
    return {
      id: tab.id,
      label:
        tab.kind === "thread"
          ? threadLabel(tab, target?.name)
          : (target?.name ?? "Unavailable conversation"),
      icon:
        tab.kind === "thread" ? (
          <ThreadIcon size="1rem" />
        ) : target ? (
          conversationIcon(target)
        ) : (
          <BrowserIcon size="1rem" />
        ),
      close: () => closeConversationTab(tab.id),
      ...(tab.kind === "conversation" &&
        target && { toolbar: conversationToolbar?.(target, openChannel) }),
      // The way back from Move to side panel, where it was.
      ...(moveInline && {
        toolbar: (
          <IconButton
            hint="familiar"
            size="toolbar"
            aria-label="Move inline"
            title="Move inline"
            icon={<SidebarBottomIcon size="1rem" aria-hidden="true" />}
            onClick={moveInline}
          />
        ),
      }),
      ...(tab.kind === "thread" && {
        attentionRequest: tab.attentionRequest,
        move: (delta: -1 | 1) => moveBy(tab, delta),
        rename: (name: string) => tabState.renameTab(tab.id, name),
      }),
      ...(actions.length && { actions }),
      content: (
        <ConfirmedChannel
          session={queries}
          view={tab.kind}
          channelId={tab.channelId}
          channel={listedChannel(tab)}
        >
          {(channel) =>
            tab.kind === "thread" && nodes.get(tab.id) ? (
              <TabSlot node={nodes.get(tab.id) as HTMLDivElement} />
            ) : (
              <ConversationTab
                focusOnMount={continuingVisit}
                active={tabState.paneOpen && selectedTab === tab.id}
                visit={visits}
                tab={tab}
                channel={channel}
                session={queries}
                scope={scope}
                extensions={extensions}
                openLink={(url, origin) =>
                  openConversationLink(channel.id, url, origin, tabPane(tab))
                }
                canOpenLink={canOpenLink}
                openThread={(id, root, intent) =>
                  openConversationThread(channel.id, id, root, intent)
                }
                close={() => closeConversationTab(tab.id)}
                parent={parentOf(tab, channel)}
              />
            )
          }
        </ConfirmedChannel>
      ),
    };
  }

  function panelItem(entry: Opening) {
    const main = inMain(entry);
    const id = tabId(entry);
    if (
      main
        ? tabState.mainSelected === id
        : tabState.paneOpen && selectedTab === id
    )
      visitTab.shown.add(id);
    return {
      id,
      instance: entry,
      label: entry.panel.title,
      ...(entry.channelContext && {
        icon: entry.panel.tabIcon ? (
          <entry.panel.tabIcon />
        ) : (
          <InfoIcon size="1rem" />
        ),
      }),
      close: () => closeTab(entry),
      // Panel tabs cross panes at the edge between them, never reorder.
      ...(movableEntry(entry) && {
        move: (delta: -1 | 1) => {
          if (currentVisit() && delta === (main ? 1 : -1))
            placeEntry(tabId(entry), main ? "side" : "main");
        },
      }),
      content:
        !entry.panel.deferUntilShown || visitTab.shown.has(id) ? (
          <PanelMediaCard
            session={queries}
            scope={scope}
            channelId={entry.channelId}
            channelName={
              entry.channelContext?.channelName ??
              // A tab beside this conversation that acts in another.
              (entry.beside
                ? listedChannel({ kind: "thread", channelId: entry.channelId })
                : current
              )?.name ??
              ""
            }
            extensions={extensions}
            isActive={() =>
              panelActive(entry) && (inMain(entry) || tabState.paneOpen)
            }
            pane={main ? "main" : "side"}
            panel={entry.panel}
            contentKey={panelContentTarget(entry)}
            opening={entry}
            target={entry.target}
            context={panelContext(entry)}
            channelContext={entry.channelContext}
            close={() => closeTab(entry)}
          />
        ) : null,
    };
  }

  // Close all tabs and Close other tabs: one store update for both panes,
  // including hidden tabs. False when the visit ended or nothing would
  // change: nothing to close and the kept tab already selected.
  const closeTabsExcept = (keep?: string) => {
    const closing = tabState.tabs.filter((tab) => tab.id !== keep);
    const closingEntries = tabState.entries.filter(
      (entry) => panelTabId(entry) !== keep,
    );
    const kept = tabState.tabs.find((tab) => tab.id === keep);
    const keptEntry = tabState.entries.find(
      (entry) => panelTabId(entry) === keep,
    );
    const unselected =
      (kept && tabPane(kept) === "main") || (keptEntry && inMain(keptEntry))
        ? tabState.mainSelected !== keep
        : (!!kept ||
            tabState.entries.some((entry) => panelTabId(entry) === keep) ||
            (!!tabState.settings && keep === "settings")) &&
          !(tabState.paneOpen && selectedTab === keep);
    if (
      !currentVisit() ||
      navigationSignal?.aborted ||
      !(
        closing.length ||
        tabState.entries.some((entry) => panelTabId(entry) !== keep) ||
        (tabState.settings && keep !== "settings") ||
        tabState.thread ||
        unselected
      )
    )
      return false;
    const addressed = closing.find(
      (tab) =>
        tab.kind === "thread" &&
        routed?.channelId === tab.channelId &&
        routed.messageId === tab.messageId,
    );
    entryList.current = entryList.current.filter(
      (entry) => panelTabId(entry) === keep,
    );
    opening.current = entryList.current[0];
    tabState.closeTabs(keep);
    if (onCloseTabs) onCloseTabs(closing, closingEntries, keep);
    else if (addressed?.kind === "thread")
      onCloseThread?.(addressed, false, true);
    return true;
  };

  /** Whether a tab already shows `entry`'s target. */
  const hasPanelTab = (entry: Opening) =>
    entryList.current.some(
      (item) => item.panel === entry.panel && item.target === entry.target,
    );
  /** A panel read as a dialog over a view. Its own `open` and `push` go
   * through `navigate`, which replaces the dialog with a visit of its own. */
  const renderLayerPanel = (
    entry: Opening,
    { navigate, close }: { navigate(target: string): boolean; close(): void },
  ) =>
    available.includes(entry.panel) ? (
      <PanelSubviewHost close={close}>
        {/* The card bounds the content so it scrolls, as in a panel tab. */}
        <div className={panelStyles.card}>
          <div className={panelStyles.content}>
            <PanelView
              panel={entry.panel}
              target={entry.target}
              channelContext={entry.channelContext}
              context={{
                channelId: entry.channelId,
                ...(entry.rootId && { rootId: entry.rootId }),
                canOpen: canOpenLink,
                open: (target: string) => active() && navigate(target),
                push: (target: string) => active() && navigate(target),
              }}
              close={close}
            />
          </div>
        </div>
      </PanelSubviewHost>
    ) : undefined;

  return {
    hasPanelTab,
    renderLayerPanel,
    open,
    opened,
    panel,
    panelTabs,
    selectOpening,
    selectPanelTab,
    afterClose,
    closePane: () => {
      if (!currentVisit()) return;
      focusSplit.current = true;
      tabState.setPaneOpen(false);
    },
    closeTab,
    closeAllTabs: () => closeTabsExcept(),
    closeOtherTabs: (id: string) => closeTabsExcept(id),
    selectedTab,
    drawer,
    drawerContext,
    splitTrigger,
    panelTrigger,
    canOpenLink,
    openConversationLink,
    openConversationThread,
    openLinkedThread,
    inlineThread,
    /** Whether a tab for this conversation could show it. */
    canOpenConversation: (channelId: string) =>
      !!tabChannel({ kind: "conversation", channelId }),
    /** Whether a tab for a thread of this conversation could show it. A
     * thread needs only a channel the viewer may read, so this also holds
     * for an archived channel and for a Guest. */
    canOpenThread: (channelId: string) =>
      !!tabChannel({ kind: "thread", channelId }),
    announcement,
    drag,
    mainItems: [...mainTabs.map(tabItem), ...mainPanelTabs.map(panelItem)],
    selectedMain:
      mainTabIds().find((id) => id === tabState.mainSelected) ?? "conversation",
    // Thread content renders here once and is attached to whichever pane holds it.
    hosts: tabState.tabs.flatMap((tab) => {
      if (tab.kind !== "thread") return [];
      if (hostPanes && !hostPanes.includes(tabPane(tab))) return [];
      const node = nodes.get(tab.id);
      const target = tabChannel(tab);
      if (!node || !target) return [];
      const active =
        tabPane(tab) === "main"
          ? tabState.mainSelected === tab.id
          : tabState.paneOpen && selectedTab === tab.id;
      if (active) visitTab.shown.add(tab.id);
      else if (!visitTab.shown.has(tab.id)) return [];
      const route =
        routed?.channelId === tab.channelId &&
        routed.messageId === tab.messageId
          ? routed.navigation
          : undefined;
      return [
        createPortal(
          // biome-ignore lint/a11y/noStaticElementInteractions: Escape from the hosted thread closes its tab, as in the tab host.
          <div
            className={tabStyles.tabSlot}
            onKeyDown={(event) => {
              if (
                event.key === "Escape" &&
                // Shift+Escape is Mark all as read, not a dismissal.
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229 &&
                !event.defaultPrevented &&
                event.currentTarget.contains(event.target as Node)
              ) {
                event.stopPropagation();
                closeConversationTab(tab.id);
              }
            }}
          >
            <ConversationTab
              focusOnMount={continuingVisit}
              restored={visitTab.entered.get(tab.id)}
              active={active}
              visit={visits}
              tab={tab}
              channel={target}
              session={queries}
              scope={scope}
              extensions={extensions}
              navigation={route}
              onRetryNavigation={onRetryNavigation}
              onResolvedRoot={(rootId) => {
                // A link at a reply hints that reply as its root. The return
                // target follows the verified root. In a tab it merges with,
                // the link followed most recently keeps its target.
                const hinted = threadKey(tab.channelId, rootOfTab(tab));
                const verified = threadKey(tab.channelId, rootId);
                const targets = linkedReturn.current;
                const moving = targets.get(hinted);
                if (hinted !== verified && moving) {
                  if (moving.order > (targets.get(verified)?.order ?? 0))
                    targets.set(verified, {
                      order: moving.order,
                      target: moving.target,
                    });
                  targets.delete(hinted);
                }
                tabState.resolveThreadRoot(tab.id, rootId);
              }}
              onDifferentThread={(requested, kept) => {
                // A link's root hint named this thread, but its message is in
                // another. The link's return target leaves with the
                // provisional tab that resolves it, and this thread takes
                // back the target it had before.
                const hinted = threadKey(tab.channelId, rootOfTab(tab));
                const provisional = threadKey(tab.channelId, requested);
                const targets = linkedReturn.current;
                const moving = targets.get(hinted);
                if (moving?.messageId === requested) {
                  if (moving.order > (targets.get(provisional)?.order ?? 0))
                    targets.set(provisional, {
                      order: moving.order,
                      target: moving.target,
                    });
                  if (moving.displaced) targets.set(hinted, moving.displaced);
                  else targets.delete(hinted);
                }
                tabState.divertThread(tab.id, requested, kept);
              }}
              openLink={(url, origin) =>
                openConversationLink(target.id, url, origin, tabPane(tab))
              }
              canOpenLink={canOpenLink}
              openThread={(id, root, intent) =>
                openConversationThread(target.id, id, root, intent)
              }
              close={() => closeConversationTab(tab.id)}
              parent={parentOf(tab, target)}
            />
          </div>,
          node,
          tab.id,
        ),
      ];
    }),
    items: [...sideTabs.map(tabItem), ...sidePanelTabs.map(panelItem)],
  };
}
