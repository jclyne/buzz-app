import { FullPageSurface } from "../shared/design-system/ui/FullPageSurface";
import { navigationOwner } from "./shell/presentation";
import { resolveSidebarContext } from "../features/sidebar/contracts";
// FOUNDATION: Startup, navigation, contributed pages, and built-in Settings.
import { AgentAvatarArtworkProvider } from "../features/agents/AgentAvatarArtworkProvider";
import { Welcome } from "../features/identity/Welcome";
import { NewMenu } from "./shell/NewMenu";
import { PrimarySidebar } from "./shell/PrimarySidebar";
import { sidebarTarget } from "../features/channel-navigation/routes";
import { ChannelNavigationProvider } from "../features/channel-navigation/ChannelNavigationState";
import { AgentsContext } from "../features/agents/react";
import { ToastProvider } from "../shared/design-system/ui/Toast";
import { AlertDialog } from "../shared/design-system/ui/AlertDialog";
import { Button } from "../shared/design-system/ui/Button";
import { EmptyState } from "../shared/design-system/ui/EmptyState";
import { LoadingRegion } from "../shared/design-system/ui/LoadingRegion";
import { TypingDots } from "../shared/design-system/ui/TypingDots";
import {
  CloudOffIcon,
  LinkBreakIcon,
  LockIcon,
  WarningCircleIcon,
} from "../shared/design-system/icons";
import { ModalWindowDragProvider } from "../shared/design-system/ui/ModalWindowDrag";
import { modalWindowDragHandlers } from "./shell/title-bar";
import { isTauri } from "@tauri-apps/api/core";
import { PairingPrompt } from "../features/credential-pairing/PairingPrompt";
import { Dialog } from "../shared/design-system/ui/Dialog";
import { UpdateNotice } from "../features/updates/UpdateNotice";
import { UpdateAction } from "../features/updates/UpdateAction";
import { PluginUpdateAction, PluginUpdates } from "./PluginUpdates";
import { RejectedLinkNotice } from "../features/navigation/RejectedLinkNotice";
import { ExternalAuthorizationDialog } from "../features/agents/ExternalAuthorizationDialog";
import { MediaMenuDownloadNotice } from "../features/messages/MediaDownloadAction";
import { ReportMessageProvider } from "../features/messages/ReportMessageDialog";
import { CreationReview } from "../bundled/agents/CreationReview";
import { UpdateReview } from "../bundled/agents/UpdateReview";
import { TeamUpdateReview } from "../bundled/agents/TeamUpdateReview";
import { AppOverlays } from "../features/pages/AppOverlays";
import { QuickViews } from "../features/pages/QuickViews";
import { InterruptedNotice } from "../features/agents/InterruptedNotice";
import { ShellNotices } from "../features/notices/ShellNotices";
import { MissedAlertsNotice } from "../features/notifications/MissedAlertsNotice";
import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { PageNavigation } from "../features/navigation/service";
import { registerAppShortcuts } from "./shortcuts";
import { installComposerClickFocus } from "./focus-navigation";
import type { AppServices } from "./services";
import { Settings } from "./Settings";
import { SettingsSidebar } from "./SettingsSidebar";
import { pendingManaged } from "../plugins/managed";
import { RecoveryScreen } from "./RecoveryScreen";
import { PageView } from "../features/pages/PageView";
import {
  pluginPageRoute,
  pluginPageTab,
  type PluginPageTab,
  useAppNavigation,
  type PendingSettingsDeparture,
} from "./navigation";
import { registerNavigationShortcuts } from "./shortcuts";
import { AppShell } from "./shell/AppShell";
import {
  LaunchWindowControls,
  LoadingWindowHeader,
} from "./shell/LaunchWindowControls";
import { pagePresentation, shellPresentation } from "./shell/presentation";
import { usePanelLauncher } from "./shell/usePanelLauncher";
import { PanelLaunchers } from "./shell/PanelLaunchers";
import { ShellBackdrops } from "../features/backdrops/ShellBackdrops";
import { PanelCard } from "../features/panels/PanelCard";
import { targetKey } from "../features/navigation/targets";
import { communityDestination } from "../features/communities/destination";
import {
  joinOpening,
  type JoinForm,
} from "../features/communities/invite-intent";
import { CommunityLanding } from "../features/communities/CommunityLanding";
import {
  activeModal,
  behindActiveOverlay,
} from "../shared/design-system/overlayLayer";
import { LegacyCommunityImport } from "../features/communities/LegacyCommunityImport";
import {
  LaunchSignIn,
  SignInEnding,
} from "../features/federated-identity/LaunchSignIn";
import { launchVisible, setLaunchReady, subscribeLaunch } from "./launch";
import { usePluginNavigation } from "./shell/plugin-navigation";
import type { RegisteredPage } from "../features/pages/service";
import { AgentCompletionNotifications } from "../features/notifications/AgentCompletionNotifications";

export function App({ services }: { services: AppServices }) {
  const identity = services.identity;
  const launching = useSyncExternalStore(subscribeLaunch, launchVisible);
  useEffect(() => {
    if (!identity) return;
    const update = () => {
      const status = identity.snapshot().status;
      if (status === "missing" || status === "error") setLaunchReady(true);
      else if (status === "loading") setLaunchReady(false);
    };
    update();
    return identity.subscribe(update);
  }, [identity]);
  return (
    <AgentAvatarArtworkProvider>
      <ModalWindowDragProvider
        value={isTauri() ? modalWindowDragHandlers : undefined}
      >
        <LaunchWindowControls />
        {services.identity ? (
          <Welcome
            identity={services.identity}
            communities={services.communities}
            invites={services.invites}
            federatedIdentity={services.firstRunFederatedIdentity}
          >
            <LaunchSignIn identity={services.federatedIdentity}>
              <ConnectedApp services={services} />
              {!launching && (
                <LegacyCommunityImport communities={services.communities} />
              )}
            </LaunchSignIn>
          </Welcome>
        ) : (
          <ConnectedApp services={services} />
        )}
      </ModalWindowDragProvider>
    </AgentAvatarArtworkProvider>
  );
}

const ARIA_MODAL_SELECTOR = '[aria-modal="true"]';
const UNAVAILABLE_SELECTOR = '[hidden], [inert], [aria-hidden="true"]';
const COMPANION_UNAVAILABLE_SELECTOR =
  '[hidden], [inert], [aria-hidden="true"], [data-closing]';

function isNativeModalDialog(element: Element): boolean {
  if (element.tagName !== "DIALOG") return false;
  try {
    return element.matches(":modal");
  } catch {
    return false;
  }
}

function isOpenModal(element: Element): boolean {
  return (
    isNativeModalDialog(element) ||
    (element.matches(ARIA_MODAL_SELECTOR) &&
      (element.tagName !== "DIALOG" || element.hasAttribute("open")))
  );
}

/** True when any open modal (native `:modal` or ARIA, light DOM or open shadow root) covers the page. */
function hasOpenModal(root: Document | ShadowRoot): boolean {
  const start = root instanceof Document ? root.body : root;
  if (!start) return false;
  const stack: Element[] =
    start instanceof Element ? [start] : [...start.children];
  while (stack.length) {
    const element = stack.pop();
    if (!element || element.matches(UNAVAILABLE_SELECTOR)) continue;
    if (isOpenModal(element)) return true;
    if (element.shadowRoot && hasOpenModal(element.shadowRoot)) return true;
    for (
      let child = element.firstElementChild;
      child;
      child = child.nextElementSibling
    )
      stack.push(child);
  }
  return false;
}

function isOverlayPositioned(element: Element): boolean {
  const position =
    element.ownerDocument.defaultView?.getComputedStyle(element).position;
  return position === "absolute" || position === "fixed";
}

/** True when an open companion panel has focus or floats over the page. */
function hasBlockingCompanion(
  doc: Document,
  panel: HTMLElement | null,
): boolean {
  if (!panel?.isConnected || panel.closest(COMPANION_UNAVAILABLE_SELECTOR))
    return false;
  const container = panel.closest<HTMLElement>("[data-panel-dock]") ?? panel;
  if (container.closest(COMPANION_UNAVAILABLE_SELECTOR)) return false;
  const active = doc.activeElement;
  if (active && container.contains(active)) return true;
  return (
    isOverlayPositioned(container) ||
    (container !== panel && isOverlayPositioned(panel))
  );
}

/** Settings sections open in the selected community's scope, as the sidebar does. */
function selectedSettingsScope(services: AppServices) {
  const client = services.communities.snapshot();
  return client.viewer && client.selected
    ? {
        viewer: client.viewer,
        communityOrigin: communityDestination(client.selected).url,
      }
    : null;
}

function ConnectedApp({ services }: { services: AppServices }) {
  return (
    <ToastProvider
      portalContainer={document.getElementById("buzz-toast-root") ?? undefined}
    >
      <AgentCompletionNotifications services={services} />
      <AgentsContext.Provider value={services.agents}>
        <PluginUpdates
          plugins={services.plugins}
          relay={services.relay}
          installRequests={services.pluginInstallRequests}
          navigation={services.navigation}
        >
          <ReportMessageProvider relay={services.relay}>
            <ConnectedAppContent services={services} />
          </ReportMessageProvider>
        </PluginUpdates>
      </AgentsContext.Provider>
    </ToastProvider>
  );
}

type Route = ReturnType<typeof useAppNavigation>;
/** Only this subtree follows the page's request, not the whole shell. */
function Presented({
  store,
  resolve,
  children,
}: {
  store: Route["presented"];
  resolve: Route["requestFor"];
  children: (request: PageNavigation | undefined) => ReactNode;
}) {
  const presentation = useSyncExternalStore(
    store.subscribe,
    store.get,
    store.get,
  );
  return children(resolve(presentation));
}

const noPages: readonly RegisteredPage[] = [];

function ConnectedAppContent({ services }: { services: AppServices }) {
  const { plugins } = services;
  const [workspaceElement, setWorkspaceElement] =
    useState<HTMLDivElement | null>(null);
  const startup = useSyncExternalStore(plugins.subscribe, plugins.startup);
  const { configuration } = useSyncExternalStore(
    plugins.subscribe,
    plugins.snapshot,
  );
  const pluginRecommendations = pendingManaged(
    configuration.status === "ready" ? configuration.managed : undefined,
  ).length;
  const launching = useSyncExternalStore(subscribeLaunch, launchVisible);
  // Unsaved edits turn a Settings dismissal into a discard prompt.
  const [settingsUnsaved, setSettingsUnsaved] = useState(false);
  const [confirmSettingsDiscard, setConfirmSettingsDiscard] = useState(false);
  const [departure, setDeparture] = useState<PendingSettingsDeparture | null>(
    null,
  );
  const route = useAppNavigation(services, departure);
  const settingsTraversal = useRef<((proceed: boolean) => void) | undefined>(
    undefined,
  );
  const discardSettings = useRef(false);
  const settingsEditorScope = useRef<string | undefined>(undefined);
  // The join dialog cannot be closed while it writes; Back cannot leave it
  // either. A finished join clears this before it navigates.
  const [joinWriting, setJoinWriting] = useState(false);
  const joinWrites = useRef(false);
  const reportJoinWriting = (writing: boolean) => {
    joinWrites.current = writing;
    setJoinWriting(writing);
  };
  // One departure guard slot: the join dialog's writes, then Settings drafts.
  useLayoutEffect(() => {
    if (!settingsUnsaved && !joinWriting) return;
    return services.navigationHost.guardDeparture((next, decide) => {
      if (joinWrites.current) {
        decide(false);
        return true;
      }
      if (!settingsUnsaved) return false;
      if (discardSettings.current) {
        discardSettings.current = false;
        return false;
      }
      const current = services.navigation.snapshot().entry.target;
      // Settings sections share the mounted editors. A different scope
      // or leaving the dialog would unmount them.
      if (
        next.kind === "settings" &&
        current.kind === "settings" &&
        next.section !== "plugins" &&
        JSON.stringify(next.scope) === JSON.stringify(current.scope)
      )
        return false;
      settingsTraversal.current = decide;
      setConfirmSettingsDiscard(true);
      return true;
    });
  }, [services, settingsUnsaved, joinWriting]);
  const keepSettings = () => {
    settingsTraversal.current?.(false);
    settingsTraversal.current = undefined;
    setConfirmSettingsDiscard(false);
  };
  const launcher = usePanelLauncher(services.panels, startup === "ready");
  const client = useSyncExternalStore(
    services.communities.subscribe,
    services.communities.snapshot,
  );
  // The join dialog is presentation over the current visit, for the viewer it
  // was opened for only; its code and one-use connect live in memory.
  const joinVisit = route.state.entry.target;
  const join = joinVisit.join;
  const joinState = useSyncExternalStore(services.invites.subscribe, () =>
    services.invites.state(joinVisit, client.viewer),
  );
  // Over Settings, the join waits for Settings to take focus: Settings opens
  // only after launch, and a modal hides every surface already open when it
  // takes the top layer, including a join restored with it.
  const [settingsFocused, setSettingsFocused] = useState(false);
  const joinShown =
    !!join &&
    join.viewer === client.viewer &&
    (route.target.kind !== "settings" ||
      route.target.section === "plugins" ||
      settingsFocused);
  // The opening's form as last edited (address, code, profile) survives Back
  // and Forward; an emptied address still shows the dialog.
  const joinForm = joinShown
    ? joinOpening(joinState, join.community)
    : undefined;
  const invite = joinForm
    ? {
        ...joinForm,
        submitted: joinState?.connect === true,
        requestId: route.state.entry.id,
      }
    : undefined;
  // Join a community from the picker: a visit with no address chosen yet.
  const addresslessJoin =
    joinShown && !joinForm ? route.state.entry.id : undefined;
  const joinReports = {
    onWritingChange: reportJoinWriting,
    onFormChange: (form: JoinForm) => services.invites.edit(joinVisit, form),
  };
  // A failed link waiting for Retry has no visit of its own: a join visit
  // would replace it, so Join a community opens in place there.
  const joinViewer = client.viewer;
  const startJoin =
    joinViewer && !(route.state.ingress && route.state.retryable)
      ? () => services.invites.start(joinViewer)
      : undefined;
  // Connecting is an opening instruction: it runs once, after the dialog's own
  // mount started it, never again on Forward or a later presentation.
  useEffect(() => {
    if (invite?.submitted) services.invites.consume(joinVisit);
  }, [invite?.submitted, joinVisit, services.invites]);
  const closeJoin = () => services.invites.close(joinVisit);
  const connection = useSyncExternalStore(
    services.relay.subscribe,
    services.relay.snapshot,
  );
  const restoring = client.status === "loading" || !!connection.restoring;
  const settings = route.target.kind === "settings";
  const pluginsPage =
    route.target.kind === "settings" && route.target.section === "plugins";
  const settingsModal = settings && !pluginsPage;
  const activePluginTab = pluginPageTab(route.target);
  const openPluginsRoute = useCallback(
    (tab: PluginPageTab, pluginId?: string, category?: string | null) => {
      const tabRoute = pluginPageRoute(tab, category);
      // Category Back matches the exact All target. An omitted scope differs
      // from both a selected community and explicit Personal space (null).
      const current = services.navigation.snapshot().entry.target;
      const scope =
        category !== undefined && current.kind === "settings"
          ? current.scope
          : selectedSettingsScope(services);
      void services.navigation.open(
        {
          version: 1,
          kind: "settings",
          section: "plugins",
          ...(tabRoute && { route: tabRoute }),
          ...(pluginId && { pluginId }),
          ...(scope !== undefined && { scope }),
        },
        { dismiss: category === null },
      );
    },
    [services],
  );
  const explorePlugins = useCallback(
    () => openPluginsRoute("all"),
    [openPluginsRoute],
  );
  // Settings must take focus again each time it opens.
  if (settingsFocused && (!settingsModal || launching))
    setSettingsFocused(false);
  // Someone without a community starts by joining one. Having had one this
  // run keeps the shell; Personal space with memberships is unchanged.
  const [hadCommunity, setHadCommunity] = useState(false);
  if (!hadCommunity && client.memberships.length > 0) setHadCommunity(true);
  const firstRun =
    !settings &&
    !hadCommunity &&
    startup !== "recovery" &&
    client.status === "ready" &&
    client.relayAvailable &&
    client.memberships.length === 0;
  // The prompt is stale once Settings ends another way or nothing is left to
  // discard, such as when a pending save is sent behind it.
  if (confirmSettingsDiscard && (!settings || !settingsUnsaved)) {
    settingsTraversal.current = undefined;
    setConfirmSettingsDiscard(false);
  }
  const workspace = route.workspace;
  const settingsFocus = useRef<HTMLElement | null>(null);
  const settingsOpeningFocus = useRef<HTMLElement | null>(null);
  const parkedFocus = useRef<{ key: string; element: HTMLElement }>(undefined);
  const parkedKey = workspace.parked?.key;
  const wasSettings = useRef(false);
  const wasPluginsPage = useRef(false);
  const workspaceEntry = useRef<string | undefined>(undefined);
  const settingsReturnEntry = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const entryId = route.state.entry.id;
    if (!settings) {
      if (
        wasSettings.current &&
        parkedKey &&
        entryId === settingsReturnEntry.current &&
        settingsOpeningFocus.current
      )
        parkedFocus.current = {
          key: parkedKey,
          element: settingsOpeningFocus.current,
        };
      workspaceEntry.current = entryId;
    } else if (!wasSettings.current) {
      settingsReturnEntry.current = workspaceEntry.current;
      settingsOpeningFocus.current = settingsFocus.current;
    }
    const returningFromPlugins =
      wasPluginsPage.current &&
      !settings &&
      !parkedKey &&
      entryId === settingsReturnEntry.current;
    wasPluginsPage.current = pluginsPage;
    wasSettings.current = settings;
    if (!returningFromPlugins) return;
    const previous = settingsOpeningFocus.current;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      if (previous?.checkVisibility?.())
        previous.focus({ preventScroll: true });
      if (document.activeElement === document.body)
        document.getElementById("main-content")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [settings, pluginsPage, parkedKey, route.state.entry.id]);
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (
        !wasSettings.current &&
        event.target instanceof HTMLElement &&
        !event.target.closest('[role="menu"], [role="dialog"]')
      )
        settingsFocus.current = event.target;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);
  const retryFocus = useRef<string | undefined>(undefined);
  /** The visit whose Try again already failed once, for honest feedback. */
  const [retriedEntry, setRetriedEntry] = useState<string>();
  // A passive effect runs after the destination's own mount focus, so this
  // only fills in when focus would otherwise be left on the body.
  useEffect(() => {
    if (!retryFocus.current) return;
    if (retryFocus.current === route.state.attempt.id && !settings && restoring)
      return;
    if (
      retryFocus.current === route.state.attempt.id &&
      document.activeElement === document.body
    )
      document
        .getElementById(settings ? "settings-content" : "main-content")
        ?.focus({ preventScroll: true });
    retryFocus.current = undefined;
  }, [restoring, settings, route.state.attempt]);
  useEffect(() => {
    if (
      departure &&
      (departure.attempt !== route.state.attempt ||
        departure.viewer !== client.viewer ||
        (client.selected !== null && client.selected !== departure.communityId))
    )
      setDeparture(null);
  }, [client.selected, client.viewer, departure, route.state.attempt]);
  const terminal =
    startup === "recovery" ||
    route.state.status === "failed" ||
    (!route.state.ingress && !!route.failure);
  const launchReady =
    settings ||
    terminal ||
    firstRun ||
    (!restoring && startup !== "loading" && !route.waiting);
  useEffect(
    () => setLaunchReady(launchReady, terminal),
    [launchReady, terminal],
  );
  // In the app with a community, the launch screen gone: the one moment the
  // notifications service may send its automatic permission request.
  const entered =
    !launching && !!client.viewer && client.memberships.length > 0;
  useEffect(() => {
    if (!entered) return;
    services.notifications.setEntered(true);
    return () => services.notifications.setEntered(false);
  }, [entered, services]);
  const select = route.select;
  const pageVisibleRef = useRef(false);
  const mountedPagesRef = useRef(0);
  const companionOpenRef = useRef(false);
  const onPagePresentedChange = useCallback((presented: boolean) => {
    mountedPagesRef.current += presented ? 1 : -1;
  }, []);
  useEffect(
    () =>
      registerAppShortcuts(
        services.shortcuts,
        services.appearance,
        () => {
          void services.navigation.open({ version: 1, kind: "settings" });
        },
        true,
        () => {
          if (
            pageVisibleRef.current &&
            mountedPagesRef.current > 0 &&
            !hasOpenModal(document) &&
            !(
              companionOpenRef.current &&
              hasBlockingCompanion(document, launcher.panelRef.current)
            ) &&
            services.navigationHost.reload()
          )
            return;
          services.communities.reload();
        },
        services.shortcutBindings,
        services.commands,
      ),
    [services, launcher.panelRef],
  );
  // macOS Buzz → Check for Updates… checks and shows the result in Settings.
  // Behind a modal it does nothing, unless that modal is a navigation visit
  // such as Settings itself.
  useEffect(() => {
    const check = () => {
      const modal = activeModal(document);
      if (
        modal &&
        (!modal.matches("[data-navigation-visit]") ||
          behindActiveOverlay(modal))
      )
        return;
      // A departure guard can keep the current page; then nothing is checked.
      void services.navigation
        .open({
          version: 1,
          kind: "settings",
          section: "updates",
          scope: selectedSettingsScope(services),
        })
        .then((result) => {
          if (result.status === "opened")
            void services.updates.checkForUpdate();
        });
    };
    window.addEventListener("buzz:check-for-updates", check);
    return () => window.removeEventListener("buzz:check-for-updates", check);
  }, [services]);
  useEffect(
    () => registerNavigationShortcuts(services.shortcuts, services.navigation),
    [services],
  );
  useEffect(installComposerClickFocus, []);
  // A direct Plugins visit has no conversation page retained underneath it.
  const sidebarOwner = pluginsPage
    ? "buzz.channels/channels"
    : navigationOwner(route.pages, workspace.selected);
  useLayoutEffect(() => {
    if (parkedKey) return;
    const restore = parkedFocus.current;
    parkedFocus.current = undefined;
    if (!restore || restore.key !== workspace.key) return;
    const frame = requestAnimationFrame(() => {
      // The shell can focus its temporary page panel during the return.
      const active = document.activeElement;
      if (
        restore.element.isConnected &&
        (active === document.body ||
          active?.id === "main-content" ||
          active?.id === `shell-page-${sidebarOwner}`)
      )
        restore.element.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [parkedKey, sidebarOwner, workspace.key]);
  const workspacePages = [
    ...(workspace.parked && workspace.parked.key !== workspace.key
      ? [
          {
            page: workspace.parked.page,
            key: workspace.parked.key,
            retained: workspace.parked.request,
            fromSettings: workspace.parked.fromSettings,
            current: false,
          },
        ]
      : []),
    ...(workspace.page
      ? [
          {
            page: workspace.page,
            key: workspace.key,
            retained: workspace.restoring?.request,
            fromSettings: workspace.restoring?.fromSettings,
            current: true,
          },
        ]
      : []),
  ];
  const openSettingsSection = useCallback(
    (section: string, pluginId?: string) => {
      void services.navigation.open({
        version: 1,
        kind: "settings",
        section,
        ...(pluginId ? { pluginId } : {}),
        scope: selectedSettingsScope(services),
      });
    },
    [services],
  );
  const pluginNavigation = usePluginNavigation({
    plugins,
    pages: startup === "ready" ? route.pages : noPages,
    selected: workspace.selected,
    onSelect: select,
    explorePlugins:
      startup === "ready" || startup === "recovery"
        ? explorePlugins
        : undefined,
    exploringPlugins: pluginsPage,
  });
  const presentation = workspace.page
    ? pagePresentation(workspace.page)
    : shellPresentation.settings;
  const selectedPanel = launcher.selected;
  const companion = selectedPanel && (
    <PanelCard
      key={launcher.openingId}
      ref={launcher.panelRef}
      panel={selectedPanel}
      target={launcher.target ?? ""}
      close={launcher.close}
    />
  );
  // A page that presents its own failure in place stays on screen.
  const failedPage = route.state.status === "failed" && !route.state.presented;
  // Navigation suspends covered/revoked visits; the shell additionally gates
  // states navigation cannot see (launch, bootstrap, first-run, recovery,
  // loading/failure cards, PageBoundary errors, open DOM modals, and focused
  // or covering companion panels).
  const pageVisible =
    !launching &&
    !restoring &&
    !firstRun &&
    !settings &&
    !joinShown &&
    startup === "ready" &&
    !route.waiting &&
    !((!route.state.ingress && !!route.failure) || failedPage) &&
    !!workspace.page;
  useLayoutEffect(() => {
    pageVisibleRef.current = pageVisible;
    companionOpenRef.current = !!selectedPanel;
  }, [pageVisible, selectedPanel]);
  // A kept timeout keeps only a page that is drawn. If the deadline passed
  // while the host drew its loading state instead, report it as the host's own
  // failure, so its card and Retry show. Loading that starts later over a kept
  // page stays a loading state.
  const drawsLoading =
    route.waiting || (!settings && (startup === "loading" || restoring));
  const keptTimeout =
    route.state.status === "failed" &&
    route.state.presented &&
    route.state.reason === "timeout"
      ? route.state.attempt
      : undefined;
  // By attempt id: a late address update replaces the attempt object, not it.
  const decidedTimeout = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!keptTimeout || decidedTimeout.current === keptTimeout.id) return;
    decidedTimeout.current = keptTimeout.id;
    if (drawsLoading)
      services.navigationHost.complete(keptTimeout, {
        status: "failed",
        reason: "timeout",
      });
  }, [services, keptTimeout, drawsLoading]);
  const companionPageKey = workspace.parked?.page.companion
    ? workspace.parked.key
    : workspace.page?.companion &&
        (settings
          ? !!workspace.request
          : !route.failure && !route.waiting && !failedPage)
      ? workspace.key
      : undefined;
  // A registration lookup does not admit the target's parameters and scope.
  const pageSidebarReady =
    startup === "ready" &&
    (settings
      ? !!workspace.request
      : !route.failure && !route.waiting && !failedPage);
  // A page with its own sidebar follows each request; the primary sidebar
  // follows only the open conversation, so AppShell keeps its sidebar subtree
  // when a thread opens or closes there.
  const ownSidebar =
    !pluginsPage && workspace.page?.sidebar && pageSidebarReady
      ? { target: workspace.target, resolve: route.workspaceRequestFor }
      : undefined;
  const conversationKey = targetKey(sidebarTarget(workspace.target));
  // biome-ignore lint/correctness/useExhaustiveDependencies: A change within the open conversation keeps the sidebar's target.
  const conversationTarget = useMemo(
    () => sidebarTarget(workspace.target),
    [conversationKey],
  );
  const sidebarContexts = useSyncExternalStore(
    services.sidebarSections.contextSubscribe,
    services.sidebarSections.contextSnapshot,
  );
  const sidebarAvailable =
    pluginsPage ||
    !!workspace.page?.sidebar ||
    !!resolveSidebarContext(sidebarContexts, conversationTarget, sidebarOwner);
  const sidebar = useCallback(
    (pageNavigation: ReactNode, creationAction: ReactNode) => {
      const common = {
        registry: services.sidebarSections,
        owner: sidebarOwner,
        scope: connection.scope ?? "disconnected",
        children: pageNavigation,
        creationAction,
      };
      return ownSidebar ? (
        <Presented store={route.presented} resolve={ownSidebar.resolve}>
          {(request) => (
            <PrimarySidebar
              {...common}
              target={ownSidebar.target}
              replacement={
                workspace.page
                  ? {
                      page: workspace.page,
                      registry: services.pages,
                      resetIdentity: request,
                    }
                  : undefined
              }
            />
          )}
        </Presented>
      ) : (
        <PrimarySidebar
          {...common}
          target={conversationTarget}
          pendingReplacement={!pluginsPage && !!workspace.page?.sidebar}
        />
      );
    },
    [
      ownSidebar,
      pluginsPage,
      workspace.page,
      route.presented,
      conversationTarget,
      sidebarOwner,
      connection.scope,
      services,
    ],
  );
  // Keep the parser launch surface through local bootstrap, not network refresh.
  if (!settings && restoring)
    return document.getElementById("buzz-launch") ? null : (
      <div className="buzz-launch" role="status" aria-label="Opening Buzz">
        <LoadingWindowHeader />
        <picture>
          <source
            media="(prefers-reduced-motion: reduce)"
            srcSet="/buzz-mark.svg"
          />
          <img src="/buzz-loading-mark.svg" alt="Buzz" width="72" height="72" />
        </picture>
      </div>
    );
  const selectCommunity = (id: string | null) => {
    joinWrites.current = false;
    const { entry, ingress, retryable } = services.navigation.snapshot();
    const joined = id === null ? undefined : communityDestination(id).url;
    const recovering = ingress && retryable;
    services.communities.select(id);
    // The joined community's page replaces the finished join's visit, so
    // Back returns to the view beneath the dialog. Replacing is synchronous;
    // a native Back would land after the page opened.
    if (!recovering)
      select(
        "buzz.channels/channels",
        entry.target.join ? { replace: true } : undefined,
      );
    // Then no other visit may present that community's join again.
    services.invites.complete(entry.target, joined);
  };
  if (firstRun)
    return (
      <CommunityLanding
        communities={services.communities}
        federatedIdentity={services.federatedIdentity}
        invite={invite}
        onInviteClose={closeJoin}
        joinReports={joinReports}
        settingsCards={services.settingsCards}
        onJoined={selectCommunity}
        onCreate={() =>
          void services.navigation.open({
            version: 1,
            kind: "settings",
            section: "block.builderlab/login",
            route: { version: 1, params: "create-community" },
          })
        }
        onIdentity={() =>
          void services.navigation.open({
            version: 1,
            kind: "settings",
            section: "identity",
          })
        }
      />
    );
  // As for pages, a timed-out reopen of the shown section keeps its editor.
  const settingsUnavailable =
    (!route.state.ingress && !!route.failure) || failedPage;
  const settingsBlocked = settingsUnavailable || route.waiting;
  const settingsScope =
    route.target.kind === "settings"
      ? JSON.stringify(route.target.scope)
      : undefined;
  // Preserve Settings' completion/focus state across admitted scope changes.
  // A blocked destination may retain only its own scope's dirty editor.
  if (settings && !settingsBlocked) settingsEditorScope.current = settingsScope;
  const failureReason = route.state.reason ?? route.failure;
  const failureKind =
    failureReason === "denied"
      ? "denied"
      : failureReason === "invalid-target" ||
          (route.state.ingress && !route.state.retryable)
        ? "link"
        : route.offline
          ? "offline"
          : "unavailable";
  // Only a timed-out or unavailable visit reopens by itself, and only while
  // the connection is still being retried.
  const keepTrying =
    route.reconnecting &&
    !route.state.ingress &&
    (failureReason === "timeout" || failureReason === "unavailable");
  const retryButton = (variant: "primary" | "quiet") => (
    <Button
      type="button"
      variant={variant}
      onClick={(event) => {
        const focused = event.currentTarget === document.activeElement;
        const before = services.navigation.snapshot().attempt.id;
        setRetriedEntry(route.state.entry.id);
        // Reopening against a refused connection would fail again at once.
        if (services.relay.snapshot().status === "error")
          services.relay.tryAgain();
        route.retry();
        // Retry can remove this control and briefly unmount the
        // shell; hand focus to main only once it has fallen away.
        const after = services.navigation.snapshot().attempt.id;
        retryFocus.current = focused && after !== before ? after : undefined;
      }}
    >
      Try again
    </Button>
  );
  // The way out must lead elsewhere: Messages itself may be what failed. A
  // link or access failure, or a conversation, still leaves for Messages'
  // own default. Without one, the app's navigation remains the way out, as
  // the Settings dialog's own sections and Close are for a section.
  const leaveForMessages =
    !settings &&
    (failureKind === "link" ||
      failureKind === "denied" ||
      route.target.kind === "conversation" ||
      (route.selected !== "buzz.channels/channels" &&
        route.selected !== "home")) &&
    route.pages.some((page) => page.key === "buzz.channels/channels");
  const messagesButton = (variant: "primary" | "quiet") =>
    leaveForMessages ? (
      <Button
        type="button"
        variant={variant}
        onClick={() => select("buzz.channels/channels")}
      >
        Go to Messages
      </Button>
    ) : null;
  // A link or access failure returns to where the person came from; opened
  // cold, Messages is the nearest useful place. A rejected incoming link
  // never became a visit: it overlays the page still underneath, so
  // reopening that page is going back, and history Back would skip it.
  const leaveFailure =
    route.state.ingress || route.state.canGoBack ? (
      <Button
        type="button"
        variant="primary"
        onClick={() =>
          route.state.ingress
            ? void services.navigation.open(route.state.entry.target)
            : services.navigation.back()
        }
      >
        Go back
      </Button>
    ) : (
      messagesButton("primary")
    );
  const destinationFailure = (
    <div role="alert" className="page-status">
      {failureKind === "denied" ? (
        <EmptyState
          icon={<LockIcon />}
          title="You don’t have access to this"
          description="It belongs to another account or a community you haven’t joined."
          action={leaveFailure}
        />
      ) : failureKind === "link" ? (
        <EmptyState
          icon={<LinkBreakIcon />}
          title="This link doesn’t work"
          description="It may be incomplete or out of date. Ask whoever shared it for a new link."
          action={leaveFailure}
        />
      ) : failureKind === "offline" ? (
        <EmptyState
          icon={<CloudOffIcon />}
          title="Can’t connect"
          description={
            retriedEntry === route.state.entry.id
              ? keepTrying
                ? "Still can’t connect. We’ll keep trying."
                : "Still can’t connect. Check your connection, then try again."
              : keepTrying
                ? "Check your connection. We’ll keep trying."
                : "Check your connection, then try again."
          }
          action={
            <>
              {retryButton("primary")}
              {messagesButton("quiet")}
            </>
          }
        />
      ) : route.turnedOff ? (
        // Its details' Enable owns every restriction and admin gate.
        <EmptyState
          icon={<WarningCircleIcon />}
          title={`${route.turnedOff.name} is turned off`}
          description={`Turn it on in Manage plugins to open this ${settings ? "section" : "page"}.`}
          action={
            <>
              <Button
                type="button"
                variant="primary"
                onClick={() =>
                  openSettingsSection("plugins", route.turnedOff?.id)
                }
              >
                Manage plugins
              </Button>
              {messagesButton("quiet")}
            </>
          }
        />
      ) : route.failure || failureReason === "not-found" ? (
        <EmptyState
          icon={<WarningCircleIcon />}
          title="This page isn’t available"
          description="It may have been removed, or you may need to update Buzz."
          action={
            <>
              {messagesButton("primary")}
              {retryButton(leaveForMessages ? "quiet" : "primary")}
            </>
          }
        />
      ) : (
        <EmptyState
          icon={<WarningCircleIcon />}
          title="This page isn’t available"
          description="It didn’t load this time. Try again in a moment."
          action={
            <>
              {retryButton("primary")}
              {messagesButton("quiet")}
            </>
          }
        />
      )}
    </div>
  );
  const opening = (
    <div className="page-status">
      <LoadingRegion
        pending
        label={
          <span className="page-status-label">
            <TypingDots />
            Loading…
          </span>
        }
      >
        {null}
      </LoadingRegion>
    </div>
  );
  const settingsContent = (
    <div id="settings-content" className="h-full" tabIndex={-1}>
      {settingsUnavailable
        ? destinationFailure
        : route.waiting
          ? opening
          : null}
      {(!settingsBlocked ||
        (settingsUnsaved && settingsEditorScope.current === settingsScope)) && (
        <div
          className="h-full"
          hidden={settingsBlocked}
          inert={settingsBlocked}
        >
          <Presented store={route.presented} resolve={route.requestFor}>
            {(request) => (
              <Settings
                agents={services.agents}
                decisions={services.decisions}
                speech={services.speech}
                plugins={plugins}
                cards={services.settingsCards}
                adminAccess={services.adminAccess}
                communities={services.communities}
                identity={services.identity}
                federatedIdentity={services.federatedIdentity}
                builderlabIdentity={services.firstRunFederatedIdentity}
                appearance={services.appearance}
                shortcuts={services.shortcuts}
                shortcutBindings={services.shortcutBindings}
                notifications={services.notifications}
                shadowReports={services.shadowReports}
                updates={services.updates}
                installSchedule={services.installSchedule}
                navigation={request}
                installRequests={
                  pluginsPage ? services.pluginInstallRequests : undefined
                }
                pluginsPage={pluginsPage}
                activePluginTab={activePluginTab}
                onPluginTabChange={openPluginsRoute}
                onInstalledRoute={(id) => openPluginsRoute("installed", id)}
                onPluginCategory={(category) =>
                  openPluginsRoute("all", undefined, category)
                }
                navigationPane
                onDeparturePending={(pending) => {
                  const client = services.communities.snapshot();
                  const attempt = route.state.attempt;
                  if (pending && client.viewer && client.selected)
                    setDeparture({
                      attempt,
                      viewer: client.viewer,
                      communityId: client.selected,
                    });
                  else if (!pending)
                    setDeparture((current) =>
                      current?.attempt === attempt ? null : current,
                    );
                }}
                onSection={openSettingsSection}
                onPluginImportClosed={() => route.dismissPluginImport(request)}
                onPluginDetailsClosed={() =>
                  route.dismissPluginDetails(request)
                }
                onProvider={route.setSettingsProvider}
                onUnsavedChange={setSettingsUnsaved}
              />
            )}
          </Presented>
        </div>
      )}
    </div>
  );
  return (
    <>
      <SignInEnding identity={services.federatedIdentity} />
      {isTauri() && (
        <PairingPrompt
          communities={client.memberships.map((membership) => membership.id)}
          active={client.selected}
        />
      )}
      <ChannelNavigationProvider relay={services.relay}>
        <AppShell
          sidebarAvailable={sidebarAvailable}
          creationInSidebar={!workspace.page?.sidebar}
          creationAction={(open, onOpenChange, triggerContainer) => (
            <NewMenu
              triggerContainer={triggerContainer}
              open={open}
              onOpenChange={onOpenChange}
              relay={services.relay}
              navigator={services.navigation}
              agents={services.agents}
              commands={services.commands}
            />
          )}
          workspaceRef={setWorkspaceElement}
          sidebar={sidebar}
          navigation={services.navigation}
          navigationToolbar={services.navigationToolbar}
          onCommunitySelect={selectCommunity}
          // A scoped Settings target selects its community on the way.
          onOpenTarget={(target) => void services.navigation.open(target)}
          communities={services.communities}
          communityUnreads={services.communityUnreads}
          federatedIdentity={services.federatedIdentity}
          invite={invite}
          joinVisit={addresslessJoin}
          onJoin={startJoin}
          joinReports={joinReports}
          onInviteClose={closeJoin}
          settingsCards={services.settingsCards}
          accountActions={services.accountActions}
          appearance={services.appearance}
          pluginRecommendations={pluginRecommendations}
          searchServices={services}
          launchers={
            <>
              <UpdateAction updates={services.updates} />
              <PluginUpdateAction />
              <PanelLaunchers
                panels={launcher.available}
                covered={pluginsPage && !!companionPageKey}
                selected={selectedPanel}
                launch={launcher.launch}
              />
            </>
          }
          backdrop={<ShellBackdrops backdrops={services.backdrops} />}
          companion={companionPageKey ? undefined : companion}
          pages={startup === "ready" ? route.pages : []}
          pluginPins={pluginNavigation.pins}
          allPlugins={pluginNavigation.allPlugins}
          selected={pluginsPage ? "plugins" : workspace.selected}
          settingsOpen={settingsModal}
          navigationAttempt={
            pluginsPage ? route.state.attempt.id : workspace.attempt
          }
          onSelect={select}
          tone={presentation.tone}
          workspace={
            pluginsPage ||
            (startup === "ready" && workspace.page?.layout === "workspace")
          }
        >
          <UpdateNotice updates={services.updates} />
          <RejectedLinkNotice links={services.rejectedLinks} />
          <ExternalAuthorizationDialog
            connection={services.externalApps}
            agents={services.agents}
            communities={services.communities}
            relay={services.relay}
          />
          <InterruptedNotice agents={services.agents} />
          <MissedAlertsNotice
            notifications={services.notifications}
            onOpenSettings={() => openSettingsSection("notifications")}
          />
          <ShellNotices notices={services.notices} plugins={plugins} />
          <MediaMenuDownloadNotice />
          <CreationReview agents={services.agents} />
          <UpdateReview agents={services.agents} />
          <TeamUpdateReview agents={services.agents} />
          <AppOverlays pages={services.pages} />
          <QuickViews pages={services.pages} />
          {pluginsPage && (
            <FullPageSurface
              aria-label="Plugins"
              data-manage-plugins-page=""
              style={{ height: "100%" }}
            >
              {settingsContent}
            </FullPageSurface>
          )}
          {!settings && startup === "recovery" ? (
            <RecoveryScreen plugins={plugins} />
          ) : !settings &&
            ((!route.state.ingress && route.failure) || failedPage) ? (
            destinationFailure
          ) : !settings && route.waiting ? (
            opening
          ) : startup === "loading" || restoring ? (
            settings ? null : (
              opening
            )
          ) : (
            workspacePages.map(
              ({ page, key, retained, fromSettings, current }) => (
                <Presented
                  key={key}
                  store={route.presented}
                  resolve={
                    current ? route.workspaceRequestFor : () => undefined
                  }
                >
                  {(request) => {
                    const hidden = !!retained && !request;
                    // Continue the Settings cover during readmission. Suspending
                    // the workspace here would restart its exact-message reveal.
                    const covered = pluginsPage || (hidden && fromSettings);
                    const view = (
                      <PageView
                        page={page}
                        navigation={request ?? retained}
                        onPresentedChange={
                          current && !hidden && !pluginsPage
                            ? onPagePresentedChange
                            : undefined
                        }
                        companion={
                          key === companionPageKey ? companion : undefined
                        }
                        companionOpening={
                          key === companionPageKey
                            ? launcher.opening
                            : undefined
                        }
                      />
                    );
                    return (
                      <Activity
                        mode={hidden && !covered ? "hidden" : "visible"}
                      >
                        <div
                          className={covered ? undefined : "contents"}
                          hidden={covered}
                          inert={covered}
                        >
                          {view}
                        </div>
                      </Activity>
                    );
                  }}
                </Presented>
              ),
            )
          )}
        </AppShell>
        <Dialog
          // The inert launch surface would swallow the modal's initial focus.
          open={settingsModal && !launching}
          title="Settings"
          visit
          closeLabel="Close Settings"
          size="expanded"
          container={workspaceElement}
          navigation={{
            label: "Settings sections",
            content: (
              <SettingsSidebar
                cards={services.settingsCards}
                communities={services.communities}
                recommendations={pluginRecommendations}
                {...(route.target.kind === "settings" && route.target.section
                  ? { selected: route.target.section }
                  : {})}
                onSection={openSettingsSection}
              />
            ),
          }}
          onOpenChange={(open) => {
            // A join dialog over Settings holds it while the join writes,
            // as it holds Back and its own Close.
            if (open || joinWrites.current) return;
            if (settingsUnsaved) setConfirmSettingsDiscard(true);
            else route.leaveSettings();
          }}
          initialFocus={() => {
            // Settings has hidden the page beneath it; a join may now open.
            setSettingsFocused(true);
            // A destination that already focused a setting keeps it.
            const active = document.activeElement;
            return active instanceof HTMLElement &&
              document.getElementById("settings-content")?.contains(active)
              ? active
              : true;
          }}
          finalFocus={() => {
            // Only a return to the visit Settings covered restores the prior
            // focus; a destination opened from Settings starts at main.
            const returning =
              services.navigation.snapshot().entry.id ===
              settingsReturnEntry.current;
            const previous = parkedKey
              ? settingsOpeningFocus.current
              : settingsFocus.current;
            if (
              returning &&
              previous?.isConnected &&
              previous !== document.body
            ) {
              if (!parkedKey || previous.checkVisibility?.()) return previous;
            }
            return document.getElementById("main-content") ?? false;
          }}
        >
          {settingsModal && settingsContent}
          {confirmSettingsDiscard && settings && settingsUnsaved && (
            <AlertDialog
              title="Discard changes?"
              description="You have unsaved changes in Settings."
              onClose={keepSettings}
              actions={
                <>
                  <Button onClick={keepSettings}>Keep editing</Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      setConfirmSettingsDiscard(false);
                      const decide = settingsTraversal.current;
                      settingsTraversal.current = undefined;
                      if (decide) decide(true);
                      else {
                        discardSettings.current = true;
                        route.leaveSettings();
                      }
                    }}
                  >
                    Discard changes
                  </Button>
                </>
              }
            />
          )}
        </Dialog>
      </ChannelNavigationProvider>
    </>
  );
}
