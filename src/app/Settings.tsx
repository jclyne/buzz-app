import { MobileSettings } from "../features/pairing/MobileApp";
import { builderlabPhone } from "../features/identity/builderlab-account";
import { useInstalledPluginUpdates } from "./InstalledPluginUpdates";
import { PluginRowPreviewGroup } from "../features/marketplace/PluginRowPreview";
import {
  PluginListingIcon,
  PluginListingRow,
} from "../features/marketplace/PluginListingRow";
import shelfStyles from "./PluginShelf.module.css";
import { PluginDetailHeader } from "./PluginDetailHeader";
import { Dialog } from "../shared/design-system/ui/Dialog";
import { PluginListingActions } from "../features/marketplace/PluginListingActions";
import { behindModal } from "../shared/design-system/overlayLayer";
import { PluginCategoryIcon, PluginOverview } from "./PluginOverview";
import {
  PanelHeader,
  PanelHeaderLabel,
} from "../shared/design-system/ui/PanelHeader";
import type {
  AdminAccessReader,
  AdminAccessState,
} from "../bundled/admin-access";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
  type HTMLMotionProps,
} from "motion/react";
import { SidebarNavigation } from "../shared/design-system/ui/SidebarNavigation";
import { CommunityAddress } from "./CommunityAddress";
import type { Agents } from "../features/agents/service";
import type {
  DecisionsService,
  RegisteredProvider,
} from "../features/decisions/service";
import { DecisionsSettings } from "./DecisionsSettings";
import type {
  RegisteredSpeechProvider,
  SpeechService,
} from "../features/speech/service";
import { SpeechSettings } from "./SpeechSettings";
import { Header, InlineHeader } from "../shared/design-system/ui/Header";
import { ToastNotice } from "../shared/design-system/ui/Toast";
import { Panel } from "../shared/design-system/ui/Panel";
import { NavigationItem } from "../shared/design-system/ui/NavigationItem";
import { NavigationSection } from "../shared/design-system/ui/NavigationSection";
import { Button } from "../shared/design-system/ui/Button";
import { PluginMenu } from "./PluginMenu";
import { Tooltip } from "../shared/design-system/ui/Tooltip";
import { IconButton } from "../shared/design-system/ui/IconButton";
import { CountBadge } from "../shared/design-system/ui/CountBadge";
import { Tabs } from "../shared/design-system/ui/Tabs";
import { Select } from "../shared/design-system/ui/Select";
import { SearchField } from "../shared/design-system/ui/SearchField";
import { EmptyState } from "../shared/design-system/ui/EmptyState";
import {
  Fragment,
  forwardRef,
  type RefObject,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { RecoveryScreen } from "./RecoveryScreen";
import styles from "./Settings.module.css";
import type { PluginPageTab } from "./navigation";
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
  SquaresFourIcon,
  PuzzleIcon,
  SidebarRightIcon,
} from "../shared/design-system/icons/index";
import {
  sharedPluginUpdateChecks,
  pluginUpdateAvailable,
  type PluginUpdateChecks,
} from "../plugins/update-checks";
import {
  canRetryPlugin,
  pluginEnabled,
  type PluginManager,
} from "../plugins/manager";
import { DRAFTS_AND_SENT } from "../features/messages/draft-places";
import type { Catalog, PluginInfo } from "../plugins/types";
import type { Communities, Membership } from "../features/communities/service";
import { PluginImport } from "./PluginImport";
import { PluginUpdateFailure, PluginUpdateNoticeMenu } from "./PluginUpdates";
import { AgentPluginRequests } from "./AgentPluginRequests";
import {
  ManagedPluginReview,
  ManagedPlugins,
  UrlPluginInstallReview,
  UrlPluginDetails,
} from "./ManagedPlugins";
import {
  managedBy,
  managedLabel,
  offeredManaged,
  pendingManaged,
} from "../plugins/managed";
import { PluginRows } from "./PluginShelf";
import { RecommendationCount } from "./RecommendationCount";
import {
  isUrlInstallSource,
  type PluginInstallRequest,
  type PluginInstallRequests,
} from "../plugins/installer";
import { PluginReadme } from "./PluginReadme";
import { PluginCredentials } from "./PluginCredentials";
import { isTauri } from "@tauri-apps/api/core";
import {
  type SavedCredentials,
  savedCredentials,
} from "../features/host/secrets";
import {
  accessMessage,
  isRequiredPlugin,
  listedPlugin,
  pluginToggleDisabled,
  restrictedPlugin,
} from "./plugin-rules";
import { bundledReadmes, bundledPluginLinks } from "../bundled/readmes";
import { bundledIcons } from "../bundled/icons";
import { bundledPluginScreenshots } from "../bundled/screenshots";
import type { Identity } from "../features/identity/service";
import { ProfileSettings } from "./ProfileSettings";
import { IdentitySettings } from "./IdentitySettings";
import { SecuritySettings } from "./SecuritySettings";
import type { FederatedIdentity } from "../features/federated-identity/service";
import { CommunityLocalSettings } from "./CommunityLocalSettings";

import type { Appearance } from "../shared/theme/service";
import { AppearanceSettings } from "./AppearanceSettings";
import { NotificationSettings } from "./NotificationSettings";
import type { NotificationsService } from "../features/notifications/service";
import type { ShortcutsService } from "../features/shortcuts/service";
import type { ShortcutBindings } from "../features/shortcuts/preferences";
import { ShortcutSettings } from "./ShortcutSettings";
import { DeveloperSettings } from "./DeveloperSettings";
import type { ShadowReportRegistry } from "../features/relay/activity-shadow";
import { AgentSettings } from "./AgentSettings";
import { pluginSection as replaceableSection } from "../features/agent-harness/sections";
import type { SettingsCards } from "../features/settings/service";
import { OwnedContribution } from "../plugins/OwnedContribution";
import type { Updates } from "../features/updates/updates";
import type { InstallSchedule } from "../features/updates/schedule";
import { UpdateSettings } from "../features/updates/UpdateSettings";
import { CommunityDepartureSettings } from "./CommunityDepartureSettings";
import {
  developerMode,
  mobileSection,
  settingsSections,
  type SettingsSection,
} from "./settings-sections";
import { SettingsSectionLink } from "../features/navigation/SettingsSectionLink";

import {
  pluginCategory,
  pluginCategoryDefinitions,
  pluginCategoryLabel,
  pluginCategoryIcon,
} from "./plugin-categories";
import { scrollport } from "./scrollport";

const EMPTY_PLUGIN_GROUPS: ReturnType<typeof groupPlugins> = [];

// Exit animations retain DOM briefly; retired results must stop accepting focus.
const PluginListEntry = forwardRef<HTMLDivElement, HTMLMotionProps<"div">>(
  function PluginListEntry(props, ref) {
    const present = useIsPresent();
    return (
      <motion.div {...props} ref={ref} aria-hidden={!present || undefined} />
    );
  },
);

const pluginTabs = [
  {
    value: "marketplace",
    label: "Browse",
    panelId: "plugin-results-marketplace",
  },
  {
    value: "installed",
    label: "Installed",
    panelId: "plugin-results-installed",
  },
] as const;

const nativePluginTabs = [
  { value: "all", label: "All", panelId: "plugin-results-all" },
  {
    value: "installed",
    label: "Installed",
    panelId: "plugin-results-installed",
  },
] as const;

const categoryPreviewLimit = 5;

const pluginOrders = [
  {
    label: "",
    options: [
      { value: "category", label: "By category" },
      { value: "alphabetical", label: "Alphabetical" },
    ],
  },
] as const;

/** The names of the plugins that are on and can replace `section` of the
 * agents' base instructions in the chats they manage. Safe mode pauses the
 * external ones. */
export const sectionPlugins = (
  plugins: readonly PluginInfo[],
  section: string,
  externalPaused = false,
) =>
  plugins
    .filter(
      (plugin) =>
        plugin.enabled &&
        !(externalPaused && plugin.source === "external") &&
        plugin.manifest.host?.agentPromptSections?.some(
          (id) => replaceableSection(id)?.id === section,
        ),
    )
    .map((plugin) => plugin.manifest.name);

function isEssentialsTag(tag: string) {
  return tag.trim().toLowerCase() === "essentials";
}

type PluginGroup = {
  id: string;
  label: string;
  plugins: PluginInfo[];
  categories?: PluginGroup[];
};

function groupPlugins(
  plugins: readonly PluginInfo[],
  {
    updateIds,
    prioritizeEssentials,
  }: {
    updateIds?: ReadonlySet<string>;
    prioritizeEssentials?: boolean;
  } = {},
): PluginGroup[] {
  const priority = (plugin: PluginInfo) => {
    if (isRequiredPlugin(plugin)) return 2;
    if (
      prioritizeEssentials &&
      plugin.source === "bundled" &&
      plugin.manifest.discovery?.tags?.some(isEssentialsTag)
    )
      return 1;
    return 0;
  };
  const comparePlugins = (a: PluginInfo, b: PluginInfo) =>
    priority(b) - priority(a) || a.manifest.name.localeCompare(b.manifest.name);
  const groups = new Map<string, PluginInfo[]>();
  const updates: PluginInfo[] = [];
  for (const plugin of plugins) {
    // Diagnostics are offered through agent requests in this panel.
    if (!listedPlugin(plugin)) continue;
    if (updateIds?.has(plugin.manifest.id)) {
      updates.push(plugin);
      continue;
    }
    const { id } = pluginCategory(plugin.manifest.discovery?.category);
    const entries = groups.get(id) ?? [];
    entries.push(plugin);
    groups.set(id, entries);
  }
  return [
    ...(updates.length
      ? [{ id: "updates", label: "", plugins: updates.sort(comparePlugins) }]
      : []),
    ...pluginCategoryDefinitions.flatMap((category) => {
      const entries = groups.get(category.id);
      return entries
        ? [{ ...category, plugins: entries.sort(comparePlugins) }]
        : [];
    }),
  ];
}

function PluginIcon({
  plugin,
  category = plugin.manifest.discovery?.category,
  size = 24,
}: {
  plugin: PluginInfo;
  category?: string;
  size?: number;
}) {
  const url =
    plugin.source === "bundled"
      ? bundledIcons.get(plugin.manifest.id)
      : undefined;
  const [failedUrl, setFailedUrl] = useState<string>();
  if (plugin.source === "external") {
    return (
      <span className={styles.pluginIcon}>
        <PluginListingIcon />
      </span>
    );
  }
  const branded = Boolean(url && url !== failedUrl);
  const categorized =
    !branded && pluginCategoryDefinitions.some(({ id }) => id === category);
  const FallbackIcon = categorized
    ? pluginCategoryIcon(category)
    : SquaresFourIcon;
  return (
    <span
      className={styles.pluginIcon}
      data-branded={branded || undefined}
      data-category={category}
      data-category-glyph={categorized || undefined}
      aria-hidden="true"
    >
      {url && url !== failedUrl ? (
        <img src={url} alt="" onError={() => setFailedUrl(url)} />
      ) : (
        <FallbackIcon size={size} />
      )}
    </span>
  );
}

const pluginShortcuts = [
  { label: "agents", category: "agents", icon: "buzz.agents" },
  { label: "docs", category: "docs-files", icon: "buzz.docs" },
  { label: "workflows", category: "tasks-projects", icon: "buzz.workflows" },
];

function PluginCategoryTiles({
  groups,
  onBrowse,
}: {
  groups: readonly PluginGroup[];
  onBrowse: (category: string) => void;
}) {
  if (!groups.length) return null;
  return (
    <section aria-label="Categories">
      <ul className={shelfStyles.categoryList}>
        {groups.map(({ id, label, plugins }) => {
          const Icon = pluginCategoryIcon(id);
          const previews = plugins
            .flatMap(({ manifest }) =>
              bundledPluginScreenshots(manifest.id).slice(0, 1),
            )
            .slice(0, 3);
          return (
            <li key={id}>
              <button
                type="button"
                className={`${shelfStyles.categoryRow} ${styles.pluginCategoryTile}`}
                data-category={id}
                onClick={() => onBrowse(id)}
              >
                <Icon size={20} aria-hidden="true" />
                <span className="text-body font-semibold">{label}</span>
                {previews.length > 0 && (
                  <span className={shelfStyles.rowPreviews} aria-hidden="true">
                    {previews.map(({ url }) => (
                      <span key={url} className={shelfStyles.categoryPreview}>
                        <img
                          src={url}
                          alt=""
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                        />
                      </span>
                    ))}
                  </span>
                )}
                <CaretRightIcon size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PluginIntro({
  core,
  onBrowse,
}: {
  core: readonly PluginInfo[];
  onBrowse: (category: string) => void;
}) {
  const shortcuts = pluginShortcuts.filter(({ category }) =>
    core.some(
      (plugin) =>
        listedPlugin(plugin) &&
        plugin.manifest.discovery?.category === category,
    ),
  );
  return (
    <header className={styles.pluginIntro}>
      <p className="m-0 text-label text-secondary">Buzz Plugins</p>
      <h1 className={styles.pluginHeadline}>
        Make Buzz your own{shortcuts.length === 0 && "."}
        {shortcuts.length > 0 && (
          <span className={styles.pluginShortcuts}>
            {shortcuts.map(({ label, category, icon }, index) => {
              const plugin = core.find((item) => item.manifest.id === icon);
              return (
                <span key={category} className={styles.pluginPhrase}>
                  {index === 0 && "with "}
                  <button
                    type="button"
                    className={styles.pluginShortcut}
                    onClick={() => onBrowse(category)}
                  >
                    <span className={styles.pluginShortcutIcon}>
                      {plugin ? (
                        <PluginIcon plugin={plugin} category={category} />
                      ) : (
                        <PluginCategoryIcon category={category} />
                      )}
                    </span>
                    {label}
                  </button>
                  {shortcuts.length > 1 && ","}
                </span>
              );
            })}
            <span className={styles.pluginPhrase}>and more.</span>
          </span>
        )}
      </h1>
    </header>
  );
}

const noAccessSubscription = () => () => {};
const noInstallRequest = () => undefined;
const noIdentity = () => undefined;
const noProviders: readonly RegisteredProvider[] = [];
const noDecisionProviders = () => noProviders;
const noSpeechChoices: readonly RegisteredSpeechProvider[] = [];
const noSpeechProviders = () => noSpeechChoices;
/** The plugin whose details a Manage plugins visit shows, for Back/Forward. */
const PLUGIN_DETAILS = "settings.pluginDetails";
const PLUGIN_SCROLL = "settings.pluginScroll";

function pluginActionLabel(plugin: PluginInfo, access: AdminAccessState) {
  if (plugin.enabled) return "Disable";
  if (restrictedPlugin(plugin) && access !== "allowed")
    return access === "checking" ? "Enable" : "Unavailable";
  return "Enable";
}

/** Narrow containers cover the catalog with details (Settings.module.css). */
function covered(element: Element | null) {
  return !!element && getComputedStyle(element).visibility === "hidden";
}

/** Whether any scrollport around `element` has scrolled past its start. */
function startHidden(element: Element) {
  const top = element.getBoundingClientRect().top;
  for (let port = scrollport(element); port; port = scrollport(port))
    if (top < port.getBoundingClientRect().top) return true;
  return false;
}

function PluginDetails({
  plugin,
  managed,
  failure,
  retryable,
  busy,
  plugins,
  onToggle,
  close,
  onClose,
  access,
  onCheckAccess,
  catalog,
  authorizeGit,
  reviewRequested,
  onReviewHandled,
  initialUpdateAvailable,
  updateChecks,
  holdReview,
  openUpdateSettings = false,
  inDialog = false,
  sections,
  openSection,
  credentials,
  viewer,
  revealSecret,
  onSecretRevealed,
}: {
  plugin: PluginInfo;
  managed?: ReturnType<typeof managedBy>;
  failure: string | null;
  retryable: boolean;
  busy: boolean;
  plugins: PluginManager;
  onToggle(): void;
  close: RefObject<HTMLButtonElement | null>;
  onClose(): void;
  access: AdminAccessState;
  catalog: Catalog;
  authorizeGit: Parameters<typeof PluginImport>[0]["authorizeGit"];
  onCheckAccess(): void;
  reviewRequested: boolean;
  onReviewHandled(): void;
  initialUpdateAvailable: boolean;
  updateChecks: PluginUpdateChecks;
  holdReview: (() => () => void) | undefined;
  openUpdateSettings?: boolean;
  inDialog?: boolean;
  sections: readonly SettingsSection[];
  openSection: ((section: string) => void) | undefined;
  credentials: SavedCredentials | undefined;
  /** The native identity, once ready; credentials show only for it. */
  viewer: string | undefined;
  revealSecret: string | undefined;
  onSecretRevealed(): void;
}) {
  const detailsId = useId();
  const accessId = inDialog ? `${detailsId}-access` : "plugin-detail-access";
  const metadataId = inDialog
    ? `${detailsId}-metadata`
    : "plugin-metadata-title";
  const detailBody = useRef<HTMLElement>(null);
  const secretSlots = plugin.manifest.host?.secrets ?? [];
  const accessReason = restrictedPlugin(plugin)
    ? accessMessage(plugin, access)
    : null;
  const [installedStatus, setInstalledStatus] =
    useState<HTMLSpanElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [actionTarget, setActionTarget] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!inDialog) close.current?.focus({ preventScroll: true });
  }, [close, inDialog]);
  // READMEs ship with Buzz; never attach one to an external plugin.
  const readme =
    plugin.source === "bundled" && bundledReadmes.get(plugin.manifest.id);
  const otherTags = (plugin.manifest.discovery?.tags ?? []).filter(
    (tag) => !isEssentialsTag(tag),
  );
  const core = inDialog && plugin.source === "bundled";
  const coreBadge = (
    <span className={styles.pluginInstallBadge}>
      <span className={shelfStyles.coreTitle}>Core</span>
    </span>
  );
  const localCategory =
    !core && inDialog && plugin.manifest.discovery?.category;
  const metadata = (
    <section className={styles.pluginAsideSection} aria-labelledby={metadataId}>
      <h3 id={metadataId}>Details</h3>
      <table className={styles.pluginMetadata} aria-labelledby={metadataId}>
        <tbody>
          {localCategory && (
            <tr>
              <th scope="row">Category</th>
              <td>{pluginCategoryLabel(localCategory)}</td>
            </tr>
          )}
          <tr>
            <th scope="row">Identifier</th>
            <td>
              <code>{plugin.manifest.id}</code>
            </td>
          </tr>
          <tr>
            <th scope="row">Plugin API</th>
            <td>{plugin.manifest.apiVersion}</td>
          </tr>
          {otherTags.length > 0 && (
            <tr>
              <th scope="row">Tags</th>
              <td>{otherTags.join(", ")}</td>
            </tr>
          )}
          {plugin.source === "external" && (
            <>
              <tr>
                <th scope="row">Revision</th>
                <td>
                  <code>{plugin.revision}</code>
                </td>
              </tr>
              <tr>
                <th scope="row">Signature</th>
                <td>{plugin.hasSignature ? "Signed" : "Unsigned"}</td>
              </tr>
              {plugin.publisher && (
                <tr>
                  <th scope="row">Publisher</th>
                  <td>
                    <code title={plugin.publisher}>{plugin.publisher}</code>
                  </td>
                </tr>
              )}
            </>
          )}
        </tbody>
      </table>
    </section>
  );
  const source =
    plugin.source === "external" &&
    plugin.updateSource &&
    "url" in plugin.updateSource
      ? plugin.updateSource
      : undefined;
  const sourceDetails = source && !managed && (
    <UrlPluginDetails source={source} />
  );
  const installedBadges = plugin.source === "external" && (
    <>
      <span className={styles.pluginInstallBadge}>
        <CheckCircleIcon size={14} aria-hidden="true" />
        Installed
      </span>
      {managed && (
        <span className={styles.pluginInstallBadge}>
          Managed by {managedLabel(managed)}
        </span>
      )}
      {plugin.publisher && (
        <span className={styles.pluginProvenance}>
          <span>{plugin.publisher}</span>
        </span>
      )}
      {!source && (
        <span ref={setInstalledStatus} className={styles.pluginInstallBadge} />
      )}
    </>
  );
  const managedSource =
    plugin.source === "external" && plugins.imports ? managed : undefined;
  const managedUpdate = managedSource?.entry.state === "outdated";
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const [reviewingManaged, setReviewingManaged] = useState(false);
  useEffect(() => {
    if (!managedSource || !reviewRequested) return;
    if (managedUpdate) setReviewingManaged(true);
    onReviewHandled();
  }, [managedSource, managedUpdate, reviewRequested, onReviewHandled]);
  const actions = (
    <div className={styles.pluginStatus}>
      {plugin.enabled && accessReason && (
        <span className="text-caption text-muted">
          {access === "checking" ? "Checking…" : "Unavailable"}
        </span>
      )}
      <div className={styles.pluginPrimaryActions}>
        {managedUpdate ? (
          <Button
            ref={reviewTrigger}
            size="sm"
            variant="prominent"
            disabled={busy}
            onClick={() => setReviewingManaged(true)}
          >
            Update
          </Button>
        ) : null}
        <div className="flex flex-auto gap-2">
          <div className={styles.pluginPrimaryAction}>
            {/* Channels is required and has no enable/disable control. */}
            {plugin.manifest.id === "buzz.channels" ? (
              <Button variant="outline" size="sm" disabled>
                Required
              </Button>
            ) : (
              <Tooltip
                content={
                  access === "error"
                    ? "Could not check access. Try again."
                    : accessReason
                }
                {...(accessReason ? {} : { open: false })}
                disableHoverablePopup
              >
                <Button
                  variant={
                    plugin.enabled || managedUpdate
                      ? "subtle"
                      : accessReason
                        ? "outline"
                        : "prominent"
                  }
                  size="sm"
                  disabled={pluginToggleDisabled(plugin, access, busy)}
                  loading={
                    !plugin.enabled &&
                    restrictedPlugin(plugin) &&
                    access === "checking"
                  }
                  aria-describedby={accessReason ? accessId : undefined}
                  focusableWhenDisabled
                  ref={toggle}
                  onClick={onToggle}
                >
                  {pluginActionLabel(plugin, access)}
                </Button>
              </Tooltip>
            )}
          </div>
          <PluginMenu
            plugin={plugin}
            plugins={plugins}
            busy={busy}
            openUpdateSettings={openUpdateSettings}
            onRemoved={onClose}
          />
        </div>
      </div>
      {!core && !managedSource && (
        <div ref={setActionTarget} className={styles.pluginExtraActions} />
      )}
      {accessReason && access === "error" && (
        <Button
          size="sm"
          onClick={() => {
            onCheckAccess();
            toggle.current?.focus();
          }}
        >
          Check access again
        </Button>
      )}

      {plugin.rollbackBlockedReason && (
        <span className="text-body-sm text-muted">
          {plugin.rollbackBlockedReason}
        </span>
      )}
    </div>
  );
  const readmeSection = (readme || inDialog) && (
    <section
      className={styles.pluginAsideSection}
      aria-label={readme ? `${plugin.manifest.name} README` : undefined}
    >
      <PluginReadme
        key={plugin.manifest.id}
        text={readme || ""}
        previewRem={inDialog ? 10 : 20}
        details={inDialog ? metadata : undefined}
      />
    </section>
  );
  const settingsLinks = sections.length > 0 && (
    // biome-ignore lint/a11y/useSemanticElements: This names links to Settings sections, not a fieldset of form controls.
    <p
      role="group"
      aria-label={`${plugin.manifest.name} settings`}
      className="m-0 text-body-sm text-secondary"
    >
      Settings:{" "}
      {sections.map((section, index) => (
        <Fragment key={section.id}>
          {index > 0 && ", "}
          <SettingsSectionLink section={section.id} open={openSection}>
            {section.label}
          </SettingsSectionLink>
        </Fragment>
      ))}
    </p>
  );
  return (
    <aside
      ref={detailBody}
      id={inDialog ? undefined : "plugin-details"}
      tabIndex={inDialog ? -1 : undefined}
      className={styles.pluginAside}
      aria-label={`${plugin.manifest.name} details`}
      onKeyDown={(event) => {
        if (
          inDialog ||
          event.defaultPrevented ||
          event.key !== "Escape" ||
          event.shiftKey
        )
          return;
        event.stopPropagation();
        onClose();
      }}
    >
      {core ? (
        <PluginOverview
          listing={{
            name: plugin.manifest.name,
            tagline: plugin.manifest.description ?? "",
            category: plugin.manifest.discovery?.category ?? "other",
            screenshots: bundledPluginScreenshots(plugin.manifest.id),

            ...bundledPluginLinks.get(plugin.manifest.id),
          }}
          provenance={coreBadge}
          action={actions}
        >
          {settingsLinks}
          {readmeSection}
        </PluginOverview>
      ) : (
        <>
          <div className={styles.pluginAsideHeader}>
            <PluginDetailHeader
              name={plugin.manifest.name}
              icon={
                inDialog && plugin.source === "external" ? null : (
                  <PluginIcon
                    key={plugin.manifest.id}
                    plugin={plugin}
                    size={48}
                  />
                )
              }
              description={plugin.manifest.description}
              provenance={
                plugin.source === "bundled" ? coreBadge : installedBadges
              }
            />
            {!inDialog && (
              <IconButton
                ref={close}
                aria-label="Close plugin details"
                size="sm"
                icon={<SidebarRightIcon size={16} aria-hidden="true" />}
                onClick={onClose}
              />
            )}
          </div>
          {actions}
        </>
      )}
      {managedSource && (
        <p className="m-0 text-body-sm text-muted">
          {managedUpdate
            ? `${managedSource.source} recommends a different version of this plugin.`
            : `Updates follow the recommendation from ${managedSource.source}.`}
        </p>
      )}
      {reviewingManaged && (
        <ManagedPluginReview
          plugins={plugins}
          catalog={catalog}
          busy={busy}
          source={managedSource?.source ?? ""}
          entry={managedSource?.entry}
          authorizeGit={authorizeGit}
          holdReview={holdReview}
          returnFocus={() =>
            reviewTrigger.current ?? close.current ?? detailBody.current
          }
          onClose={() => setReviewingManaged(false)}
        />
      )}
      {credentials && plugin.enabled && secretSlots.length > 0 && (
        <PluginCredentials
          key={JSON.stringify([viewer, plugin.manifest.id, plugin.revision])}
          id={plugin.manifest.id}
          revision={plugin.revision}
          slots={secretSlots}
          viewer={viewer}
          credentials={credentials}
          reveal={revealSecret}
          onRevealed={onSecretRevealed}
        />
      )}
      {sourceDetails}
      {plugin.source === "external" &&
        plugins.imports &&
        !managed &&
        !(plugin.updateSource && "url" in plugin.updateSource) && (
          <PluginImport
            key={`${plugin.revision}:${JSON.stringify(plugin.updateSource)}`}
            initialUpdateAvailable={initialUpdateAvailable}
            actionTarget={actionTarget}
            updateChecks={updateChecks}
            reviewRequested={reviewRequested}
            onReviewHandled={onReviewHandled}
            holdReview={holdReview}
            statusTarget={installedStatus}
            returnFocus={() => close.current ?? detailBody.current}
            updateId={plugin.manifest.id}
            plugins={plugins}
            catalog={catalog}
            busy={busy}
            {...(authorizeGit ? { authorizeGit } : {})}
          />
        )}
      {!core && settingsLinks}
      {accessReason && (
        <p id={accessId} className="sr-only">
          {access === "error"
            ? "Could not check access. Try again."
            : accessReason}
        </p>
      )}
      {!inDialog && readmeSection}
      {(!inDialog || !core) && metadata}
      {failure && (
        <div className={styles.pluginStatus}>
          <p className="m-0 error text-body-sm">{failure}</p>
          {retryable && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                if (plugins.retryPlugin(plugin.manifest.id))
                  (close.current ?? detailBody.current)?.focus({
                    preventScroll: true,
                  });
              }}
            >
              Retry
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}

export function Settings({
  agents,
  decisions,
  speech,
  cards,
  plugins,
  adminAccess,
  communities,
  identity,
  federatedIdentity,
  builderlabIdentity,
  appearance,
  shortcuts,
  shortcutBindings,
  notifications,
  shadowReports,
  updates,
  installSchedule,
  navigation,
  installRequests,
  onSection,
  onProvider,
  onPluginImportClosed,
  onPluginDetailsClosed,
  navigationPane = false,
  pluginsPage = false,
  activePluginTab = "installed",
  onPluginTabChange,
  onInstalledRoute,
  onPluginCategory,
  onDeparturePending,
  onUnsavedChange,
  credentials = isTauri() ? savedCredentials : undefined,
}: {
  agents?: Agents | undefined;
  decisions?: DecisionsService | undefined;
  speech?: SpeechService | undefined;
  cards: SettingsCards;
  plugins: PluginManager;
  adminAccess?: AdminAccessReader;
  communities: Communities;
  identity?: Identity | undefined;
  federatedIdentity?: FederatedIdentity | undefined;
  /** The session as the Builderlab plugin's bundled installation, for its account reads. */
  builderlabIdentity?: FederatedIdentity | undefined;
  appearance: Appearance;
  shortcuts: ShortcutsService;
  shortcutBindings: ShortcutBindings;
  notifications: NotificationsService;
  shadowReports?: ShadowReportRegistry | undefined;
  updates: Updates;
  installSchedule?: InstallSchedule | undefined;
  navigation?:
    | import("../features/navigation/service").PageNavigation
    | undefined;
  installRequests?: PluginInstallRequests | undefined;
  onSection?: (section: string) => void;
  onProvider?: ((provider?: string) => void) | undefined;
  onPluginImportClosed?: (() => void) | undefined;
  onPluginDetailsClosed?: (() => void) | undefined;
  navigationPane?: boolean;
  pluginsPage?: boolean;
  activePluginTab?: PluginPageTab;
  onPluginTabChange?: (tab: PluginPageTab) => void;
  onInstalledRoute?: (pluginId?: string) => void;
  onPluginCategory?: (category: string | null) => void;
  onDeparturePending?: (pending: boolean) => void;
  onUnsavedChange?: (unsaved: boolean) => void;
  /** Saved plugin credentials; only the desktop app has them. */
  credentials?: SavedCredentials | undefined;
}) {
  useEffect(() => cards.retainVisibility(), [cards]);
  useEffect(() => adminAccess?.ensure(), [adminAccess]);
  const installRequest = useSyncExternalStore(
    installRequests?.subscribe ?? noAccessSubscription,
    installRequests?.snapshot ?? noInstallRequest,
  );
  // Native's own identity, never the relay client's.
  const identityState = useSyncExternalStore(
    identity?.subscribe ?? noAccessSubscription,
    identity?.snapshot ?? noIdentity,
  );
  const viewer =
    identityState?.status === "ready" ? identityState.viewer : undefined;
  const linkedPlugin =
    navigation?.target.kind === "settings"
      ? navigation.target.pluginImport
      : undefined;
  const settingsMounted = useRef(false);
  useEffect(() => {
    settingsMounted.current = true;
    return () => {
      settingsMounted.current = false;
      queueMicrotask(() => {
        const waiting = installRequests?.snapshot();
        if (!settingsMounted.current && waiting)
          installRequests?.end(waiting.id);
      });
    };
  }, [installRequests]);
  const membershipAccess = useSyncExternalStore(
    adminAccess?.subscribe ?? noAccessSubscription,
    () => adminAccess?.status("buzz.moderation") ?? "unavailable",
  );
  const moderationAccess = useSyncExternalStore(
    adminAccess?.subscribe ?? noAccessSubscription,
    () => adminAccess?.status("buzz.relay-staff") ?? "unavailable",
  );
  const pluginAccess = (plugin: PluginInfo) =>
    plugin.manifest.id === "buzz.moderation"
      ? membershipAccess
      : moderationAccess;
  useEffect(() => communities.retainPresentation(), [communities]);
  const contributed = useSyncExternalStore(cards.subscribe, cards.snapshot);
  const decisionProviders = useSyncExternalStore(
    decisions?.subscribe ?? noAccessSubscription,
    decisions?.providers ?? noDecisionProviders,
  );
  const speechProviders = useSyncExternalStore(
    speech?.subscribe ?? noAccessSubscription,
    speech?.providers ?? noSpeechProviders,
  );
  const identityCards = contributed.filter((card) => card.identityRow);
  const client = useSyncExternalStore(
    communities.subscribe,
    communities.snapshot,
  );
  const selectedCommunity = client.memberships.find(
    (membership) => membership.id === client.selected,
  );
  // Local removal drops the saved membership before session disposal/purge
  // settles. Retain only this action's context so its modal can finish.
  const [departure, setDeparture] = useState<{
    community: Membership;
    viewer: string | undefined;
  } | null>(null);
  const departureCommunity =
    departure?.viewer === client.viewer
      ? (departure?.community ?? selectedCommunity)
      : selectedCommunity;
  const phone = useMemo(
    () => builderlabIdentity && builderlabPhone(builderlabIdentity, identity),
    [builderlabIdentity, identity],
  );
  const { groups, sections, defaultSection } = useMemo(
    () => settingsSections(contributed, departureCommunity),
    [contributed, departureCommunity],
  );
  const [selected, setSelected] = useState(
    pluginsPage ? "plugins" : defaultSection,
  );
  const [profileDirty, setProfileDirty] = useState(false);
  const [localDirty, setLocalDirty] = useState(false);
  const unsaved = profileDirty || localDirty;
  useLayoutEffect(() => {
    if (!unsaved) return;
    onUnsavedChange?.(true);
    return () => onUnsavedChange?.(false);
  }, [unsaved, onUnsavedChange]);
  // Sections are built on first visit rather than with every Settings open,
  // then kept mounted like the rest so switching back preserves local state.
  const [visited, setVisited] = useState<ReadonlySet<string>>(
    () => new Set([pluginsPage ? "plugins" : defaultSection]),
  );
  if (!visited.has(selected)) setVisited(new Set([...visited, selected]));
  // Sections share one scrollport, so each would open at the last one's
  // offset. Side by side, keep each section's place while Settings is open, and
  // start one not yet shown at its start. Stacked navigation scrolls with the
  // content, and the sidebar starts sections there (Dialog).
  const detailElement = useRef<HTMLDivElement>(null);
  const sectionPlaces = useRef(new Map<string, number>());
  const placedSection = useRef(selected);
  // The section a switch made from inside the content opened (effect below).
  const contentFocus = useRef<string>(undefined);
  useLayoutEffect(() => {
    const content = detailElement.current;
    // Standalone Settings scrolls its own detail; App mounts only the pane.
    if (!navigationPane || !content) return;
    // The layout can change at any time; stacked, the port leads with the nav.
    const stacked = (port: Element) => !!port.querySelector(":scope > nav");
    // Side by side, the plugin catalog scrolls in the detail instead, which the
    // pane holds to the port's height (Settings.module.css).
    const detailScrolls = selected === "plugins";
    // A restore waits for content that renders late, until the user scrolls.
    // A link starts its section at the top (contentFocus, below).
    const shown = placedSection.current;
    placedSection.current = selected;
    let pending =
      shown === selected || contentFocus.current === selected
        ? undefined
        : sectionPlaces.current.get(selected);
    const restore = () => {
      const port = scrollport(content);
      if (port && !stacked(port))
        (detailScrolls ? content : port).scrollTop = pending ?? 0;
    };
    if (shown !== selected) restore();
    const keep = ({ target }: Event) => {
      if (!(target instanceof Node) || !target.contains(content)) return;
      const port = scrollport(content);
      if (!port) return;
      const side = !stacked(port);
      const at = side && detailScrolls ? content : port;
      if (target !== at) return;
      // A clamped restore rests at the bottom edge, where the only way out is
      // up, so the user's first scroll there clears it.
      const clamped = at.scrollTop >= at.scrollHeight - at.clientHeight - 1;
      if (side && pending !== undefined && at.scrollTop < pending && clamped)
        return;
      pending = undefined;
      if (side) sectionPlaces.current.set(selected, at.scrollTop);
    };
    const grown = new ResizeObserver(() => pending !== undefined && restore());
    grown.observe(content);
    // The held detail keeps its size while the catalog grows inside it.
    if (detailScrolls && pluginSection.current)
      grown.observe(pluginSection.current);
    document.addEventListener("scroll", keep, { capture: true, passive: true });
    return () => {
      grown.disconnect();
      document.removeEventListener("scroll", keep, { capture: true });
    };
  }, [selected, navigationPane]);
  // A switch made from inside the content hides or removes the control that
  // made it, so focus moves into the section it opened. This effect must stay
  // after the scroll-place one, so a link starts its section at the top.
  useLayoutEffect(() => {
    if (selected !== contentFocus.current) return;
    contentFocus.current = undefined;
    const target =
      selected === "plugins"
        ? pluginSection.current
        : document.getElementById(
            navigationPane ? "settings-content" : "main-content",
          );
    target?.focus({ preventScroll: true });
    // Stacked navigation shares one scrollport with the content, which keeps
    // the previous section's offset; start the new one where the sidebar does.
    if (target && startHidden(target))
      target.scrollIntoView({ block: "start" });
  }, [selected, navigationPane]);
  const openSection =
    onSection &&
    ((id: string) => {
      contentFocus.current = id;
      onSection(id);
    });
  useEffect(() => {
    if (
      departure &&
      (selected !== "leave-community" ||
        departure.viewer !== client.viewer ||
        (client.selected !== null &&
          client.selected !== departure.community.id))
    )
      setDeparture(null);
  }, [client.selected, client.viewer, departure, selected]);
  const requestedSection =
    navigation?.target.kind === "settings"
      ? (navigation.target.section ?? defaultSection)
      : undefined;
  // A visit naming a part lands on it as its section mounts. That wins over
  // any scroll place Settings restores for the section, so a restore must
  // skip such a visit.
  const landing =
    navigation?.target.kind === "settings" && navigation.target.part
      ? navigation.entryId
      : undefined;
  useEffect(() => {
    if (
      requestedSection &&
      sections.some((section) => section.id === requestedSection)
    )
      setSelected(requestedSection);
    else if (!sections.some((section) => section.id === selected)) {
      setSelected(defaultSection);
      if (requestedSection === selected) onSection?.(defaultSection);
    }
  }, [defaultSection, onSection, requestedSection, selected, sections]);
  useEffect(() => {
    if (requestedSection === selected)
      navigation?.complete({ status: "opened" });
  }, [navigation, requestedSection, selected]);
  const { configuration, activation, busy, error, refreshError } =
    useSyncExternalStore(plugins.subscribe, plugins.snapshot);
  const ready = configuration.status === "ready" ? configuration : undefined;
  const catalog = ready?.catalog;
  const externalPluginsPaused = ready?.externalPluginsPaused;
  const managed = ready?.managed;
  const pendingCount = pendingManaged(managed).length;
  // Opening Settings after a failed first policy fetch retries once on open,
  // even while the Plugins section is lazily unmounted, so the recommended
  // count on Manage plugins updates without waiting for the native retry.
  const retriedManaged = useRef(false);
  const managedUnavailable =
    !!catalog && !!plugins.imports && managed?.status === "unavailable";
  useEffect(() => {
    if (!managedUnavailable || busy || retriedManaged.current) return;
    retriedManaged.current = true;
    void plugins.refreshManaged();
  }, [managedUnavailable, busy, plugins]);
  const focusedToggle = useRef<
    | {
        plugin: PluginInfo;
        button: HTMLElement;
      }
    | undefined
  >(undefined);
  const [activationAttempt, setActivationAttempt] = useState<{
    id: string;
    revision: string;
  }>();
  const attemptedPlugin = catalog?.plugins.find(
    (plugin) =>
      plugin.manifest.id === activationAttempt?.id &&
      plugin.revision === activationAttempt?.revision &&
      plugin.enabled,
  );
  const attemptedRunning =
    attemptedPlugin && activation[attemptedPlugin.manifest.id];
  const activationFailure =
    attemptedRunning?.revision === activationAttempt?.revision
      ? attemptedRunning?.error
      : null;
  // Keep a toggled row in place until the next tab selection.
  const [tabPlacements, setTabPlacements] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const togglePlugin = (plugin: PluginInfo) => {
    if (
      busy ||
      (!plugin.enabled &&
        restrictedPlugin(plugin) &&
        adminAccess?.status(plugin.manifest.id) !== "allowed")
    )
      return;
    if (
      pluginsPage &&
      plugin.source === "bundled" &&
      !isRequiredPlugin(plugin)
    ) {
      const id = plugin.manifest.id;
      setTabPlacements((prior) =>
        prior.has(id) ? prior : new Map(prior).set(id, plugin.enabled),
      );
    }
    setActivationAttempt(
      plugin.enabled
        ? undefined
        : { id: plugin.manifest.id, revision: plugin.revision },
    );
    void plugins.change(
      plugin.enabled ? "disable" : "enable",
      plugin.manifest.id,
    );
  };
  const routeParams =
    navigation?.target.kind === "settings"
      ? navigation.target.route?.params
      : undefined;
  const browseCategory =
    pluginsPage &&
    activePluginTab === "all" &&
    routeParams &&
    typeof routeParams === "object" &&
    "category" in routeParams
      ? pluginCategoryDefinitions.find((c) => c.id === routeParams.category)
      : undefined;
  const [localPluginFilter, setLocalPluginFilter] =
    useState<(typeof pluginTabs)[number]["value"]>("installed");
  const pluginFilter = pluginsPage ? activePluginTab : localPluginFilter;
  const exploringPlugins = pluginsPage && activePluginTab !== "installed";
  const browseActive = pluginFilter === "all" || pluginFilter === "marketplace";
  // biome-ignore lint/correctness/useExhaustiveDependencies: Plugin placement resets when the visible list changes.
  useLayoutEffect(() => {
    setTabPlacements((placements) =>
      placements.size ? new Map() : placements,
    );
  }, [pluginFilter]);
  useLayoutEffect(() => {
    const toggle = focusedToggle.current;
    if (!toggle || busy) return;
    focusedToggle.current = undefined;
    const changed = catalog?.plugins.find(
      ({ manifest }) => manifest.id === toggle.plugin.manifest.id,
    );
    if (
      selected === "plugins" &&
      changed &&
      changed.enabled !== toggle.plugin.enabled &&
      document.activeElement === toggle.button
    )
      document.getElementById(`plugin-results-${pluginFilter}-tab`)?.focus();
  }, [busy, catalog, pluginFilter, selected]);
  const [pluginQuery, setPluginQuery] = useState("");
  const [browseQuery, setBrowseQuery] = useState("");
  const [coreOrder, setCoreOrder] = useState<"category" | "alphabetical">(
    "category",
  );
  const coreView = pluginsPage && pluginFilter === "all";
  const [installedOrder, setInstalledOrder] = useState<
    "category" | "alphabetical"
  >("alphabetical");
  const installedView = pluginsPage && pluginFilter === "installed";

  const pluginOrder = coreView ? coreOrder : installedOrder;
  const alphabetical =
    (coreView || installedView) && pluginOrder === "alphabetical";
  const intro =
    browseCategory ??
    (installedView
      ? {
          label: "Installed",
          description: "Manage your plugins and check for updates.",
        }
      : undefined);
  const pluginSearch = useRef<HTMLElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  useLayoutEffect(() => {
    if (searchOpen) pluginSearch.current?.focus();
  }, [searchOpen]);
  const currentPluginQuery = browseActive ? browseQuery : pluginQuery;
  const searchExpanded = searchOpen || currentPluginQuery.length > 0;
  const pluginSearchField = (
    <SearchField
      inputRef={pluginSearch}
      onFocus={() => {
        if (pluginsPage) setSearchOpen(true);
      }}
      onBlur={() => setSearchOpen(false)}
      onKeyDown={(event) => {
        if (
          !pluginsPage ||
          event.key !== "Escape" ||
          currentPluginQuery ||
          event.nativeEvent.isComposing
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        setSearchOpen(false);
        requestAnimationFrame(() => searchTrigger.current?.focus());
      }}
      label="Search plugins"
      placeholder="Search plugins…"
      value={currentPluginQuery}
      onValueChange={(value) => {
        if (browseActive) setBrowseQuery(value);
        else setPluginQuery(value);
      }}
    />
  );
  const pluginSortControl = (
    <Select
      label={coreView ? "Core order" : "Installed order"}
      variant="compact"
      appearance="subtle"
      size="md"
      align="end"
      value={pluginOrder}
      groups={pluginOrders}
      onValueChange={(value) => {
        if (value === "category" || value === "alphabetical")
          (coreView ? setCoreOrder : setInstalledOrder)(value);
      }}
    />
  );
  const pluginFiltersActive = currentPluginQuery.trim() !== "";

  const reducedMotion = useReducedMotion();
  const pluginsVisited = visited.has("plugins");
  const pluginInventory = useMemo(() => {
    const installed: PluginInfo[] = [];
    const bundled: PluginInfo[] = [];
    const core: PluginInfo[] = [];
    for (const plugin of catalog?.plugins ?? []) {
      const inInstalledTab =
        (pluginsPage ? tabPlacements.get(plugin.manifest.id) : undefined) ??
        (plugin.enabled ||
          plugin.source === "external" ||
          isRequiredPlugin(plugin));
      (inInstalledTab ? installed : bundled).push(plugin);
      if (plugin.source === "bundled") {
        core.push(plugin);
      }
    }
    return { installed, bundled, core };
  }, [catalog?.plugins, pluginsPage, tabPlacements]);
  const imports = plugins.imports;
  const updateChecks = useMemo(
    () => sharedPluginUpdateChecks(imports),
    [imports],
  );
  const updateSnapshot = useSyncExternalStore(
    updateChecks.subscribe,
    updateChecks.snapshot,
  );
  const [pluginProduct, setPluginProduct] = useState<string>();
  const [productHost, setProductHost] = useState<HTMLDivElement | null>(null);
  const productContent = useRef<HTMLDivElement>(null);
  const productOpener = useRef<HTMLElement | null>(null);
  const urlLink =
    linkedPlugin && "url" in linkedPlugin ? linkedPlugin : undefined;
  const showCategories = coreView && !pluginFiltersActive && !browseCategory;
  const installedUpdates = useInstalledPluginUpdates({
    plugins,
    catalog,
    managed,
    requests: installRequests,
    active: installedView && selected === "plugins",
    busy,
    updateSnapshot,
    view:
      pluginsPage && selected === "plugins"
        ? (pluginProduct ?? pluginFilter)
        : undefined,
  });
  // Count the full inventory even while browsing All or searching Installed.
  const installedUpdateIds = useMemo(() => {
    const ids = new Set<string>();
    if (!pluginsPage || !imports) return ids;
    for (const plugin of pluginInventory.installed) {
      if (!listedPlugin(plugin)) continue;
      const id = plugin.manifest.id;
      const policy = managedBy(managed, id);
      if (
        policy
          ? policy.entry.state === "outdated"
          : pluginUpdateAvailable(updateSnapshot, plugin)
      )
        ids.add(id);
    }
    return ids;
  }, [
    pluginsPage,
    imports,
    pluginInventory.installed,
    managed,
    updateSnapshot,
  ]);
  const updateCount = installedUpdateIds.size;
  const updateSummary =
    updateCount === 1 ? "1 update" : `${updateCount} updates`;
  const updateLabel = updateCount
    ? `${updateSummary} available`
    : "No updates found";
  const coreCategories = useMemo(
    () =>
      coreView
        ? groupPlugins(pluginInventory.core, {
            prioritizeEssentials: true,
          }).sort((a, b) => b.plugins.length - a.plugins.length)
        : [],
    [coreView, pluginInventory.core],
  );
  const pluginGroups = useMemo(() => {
    if (!pluginsVisited) return EMPTY_PLUGIN_GROUPS;
    if (browseCategory) {
      const category = coreCategories.find(
        (group) => group.id === browseCategory.id,
      );
      return category
        ? [{ id: "core", label: "Core", plugins: category.plugins }]
        : EMPTY_PLUGIN_GROUPS;
    }
    const query = currentPluginQuery.trim().toLowerCase();
    if (coreView && !alphabetical && !query) return coreCategories;
    const matches = (
      coreView
        ? pluginInventory.core
        : browseActive
          ? pluginInventory.bundled
          : pluginInventory.installed
    ).filter(({ manifest }) =>
      [
        manifest.name,
        manifest.id,
        manifest.description,
        ...(coreView
          ? [
              "Core",
              "Bundled",
              pluginCategoryLabel(manifest.discovery?.category ?? "other"),
            ]
          : []),
        ...(manifest.discovery?.tags ?? []),
      ].some((value) => value?.toLowerCase().includes(query)),
    );
    if (!installedView && !alphabetical)
      return groupPlugins(matches, { prioritizeEssentials: coreView });
    const installed: PluginInfo[] = [];
    const core: PluginInfo[] = [];
    for (const plugin of matches) {
      if (!listedPlugin(plugin)) continue;
      (plugin.source === "bundled" ? core : installed).push(plugin);
    }
    const groups: PluginGroup[] = [
      { id: "installed", label: "Added by you", plugins: installed },
      { id: "core", label: installedView ? "Core" : "", plugins: core },
    ];
    for (const group of groups) {
      if (!alphabetical)
        group.categories = groupPlugins(group.plugins, {
          updateIds: installedUpdateIds,
        });
      else
        group.plugins.sort(
          (a, b) =>
            Number(installedUpdateIds.has(b.manifest.id)) -
              Number(installedUpdateIds.has(a.manifest.id)) ||
            a.manifest.name.localeCompare(b.manifest.name, undefined, {
              sensitivity: "base",
              numeric: true,
            }),
        );
    }
    return groups.filter(({ plugins }) => plugins.length);
  }, [
    installedView,
    installedUpdateIds,
    pluginsVisited,
    browseCategory,
    coreCategories,
    coreView,
    alphabetical,
    pluginInventory,
    browseActive,
    currentPluginQuery,
  ]);
  const listMotion = {
    layout: reducedMotion ? (false as const) : ("position" as const),
    layoutDependency: pluginGroups,
    initial: reducedMotion ? (false as const) : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    ...(reducedMotion ? {} : { exit: { opacity: 0 } }),
    transition: {
      duration: reducedMotion ? 0 : 0.16,
      layout: { type: "spring" as const, stiffness: 420, damping: 38 },
    },
  };
  const layoutMotion = {
    layout: listMotion.layout,
    layoutDependency: listMotion.layoutDependency,
    transition: listMotion.transition,
  };
  const [selectedPluginId, setSelectedPluginId] = useState<string>();
  const shownPluginId = useRef(selectedPluginId);
  shownPluginId.current = selectedPluginId;
  const addressedPlugin = useRef(false);
  // Set while Settings dismisses its own visit: the visit it lands on keeps
  // what is shown rather than what it last showed.
  const closingVisit = useRef(false);
  // Open in Buzz and a finished install can call back after the visit changed.
  const currentNavigation = useRef(navigation);
  useLayoutEffect(() => {
    currentNavigation.current = navigation;
  }, [navigation]);
  const requestedPluginId =
    navigation?.target.kind === "settings"
      ? navigation.target.pluginId
      : undefined;
  // A link's credential slot is shown once per visit, never on Back/Forward.
  const clearRevealSecret = useCallback(() => setRevealSecret(undefined), []);
  const [revealSecret, setRevealSecret] = useState<string>();
  const revealedVisit = useRef<string>(undefined);
  const requestedSecret =
    navigation?.target.kind === "settings"
      ? navigation.target.secretSlot
      : undefined;
  useEffect(() => {
    const visit = navigation?.entryId;
    if (!requestedSecret || !visit || revealedVisit.current === visit) return;
    revealedVisit.current = visit;
    if (!navigation.traversal) setRevealSecret(requestedSecret);
  }, [navigation, requestedSecret]);
  useEffect(() => {
    if (
      selected !== "plugins" ||
      requestedSection !== "plugins" ||
      !navigation?.entryId
    )
      return;
    const leftAddressed = addressedPlugin.current;
    const closed = closingVisit.current;
    addressedPlugin.current = !!requestedPluginId;
    closingVisit.current = false;
    if (requestedPluginId) setSelectedPluginId(requestedPluginId);
    else if (navigation.traversal && !closed) {
      const shown = navigation.position(PLUGIN_DETAILS);
      setSelectedPluginId(typeof shown === "string" ? shown : undefined);
    } else {
      // A visit records what it starts with; addressed details don't carry over.
      const shown = leftAddressed ? undefined : shownPluginId.current;
      setSelectedPluginId(shown);
      navigation.savePosition(PLUGIN_DETAILS, shown ?? null);
    }
  }, [requestedPluginId, requestedSection, navigation, selected]);
  const matchingRecommendations =
    managed?.status === "ready"
      ? managed.plugins.filter(
          (entry) =>
            offeredManaged(entry, managed.source) &&
            entry.id.toLowerCase().includes(browseQuery.trim().toLowerCase()),
        )
      : [];
  const openPluginProduct = useCallback(
    (key: string, trigger?: HTMLButtonElement | null) => {
      const element = trigger ?? document.activeElement;
      productOpener.current =
        element instanceof HTMLElement &&
        element !== document.body &&
        !element.closest('[aria-modal="true"]')
          ? element
          : null;
      setPluginProduct(key);
    },
    [],
  );
  const installedById = new Map(
    catalog?.plugins.map((plugin) => [plugin.manifest.id, plugin]),
  );
  const pluginCard = (plugin: PluginInfo) => {
    const { manifest } = plugin;
    const bundled = plugin.source === "bundled";
    const metadata: string[] = [
      pluginCategoryLabel(manifest.discovery?.category || "other"),
    ];
    if (bundled) metadata.push("Bundled", "By Buzz");
    else {
      if (plugin.publisher) metadata.push(`By ${plugin.publisher}`);
      const manager = managedLabel(managedBy(managed, manifest.id));
      if (manager) metadata.push(`Managed by ${manager}`);
    }
    return {
      metadata,
      name: manifest.name,
      description: manifest.description,
      previewMedia: bundled
        ? { screenshots: bundledPluginScreenshots(manifest.id) }
        : undefined,
      icon: <PluginIcon plugin={plugin} />,
    };
  };
  const addressedProduct =
    pluginsPage && requestedPluginId
      ? `installed:${requestedPluginId}`
      : undefined;
  const previousAddressedProduct = useRef<string | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new visit can reopen the same product.
  useLayoutEffect(() => {
    const previous = previousAddressedProduct.current;
    previousAddressedProduct.current = addressedProduct;
    if (addressedProduct) {
      openPluginProduct(addressedProduct);
    } else if (previous) {
      setPluginProduct((current) =>
        current === previous ? undefined : current,
      );
    }
  }, [addressedProduct, navigation?.entryId, openPluginProduct]);
  const closePluginProduct = () => {
    setPluginProduct(undefined);
    setReviewPluginId(undefined);
    if (pluginProduct === addressedProduct) {
      if (requestedPluginId) onPluginDetailsClosed?.();
    }
  };
  const showPluginDetails = (
    id: string | undefined,
    trigger?: HTMLButtonElement | null,
  ) => {
    if (pluginsPage && id) {
      openPluginProduct(`installed:${id}`, trigger);
      return;
    }
    setSelectedPluginId(id);
    currentNavigation.current?.savePosition(PLUGIN_DETAILS, id ?? null);
  };
  const [reviewPluginId, setReviewPluginId] = useState<string>();
  const [pluginImportActions, setPluginImportActions] =
    useState<HTMLSpanElement | null>(null);
  const pluginTrigger = useRef<HTMLButtonElement>(null);
  const restorePluginFocus = useRef(false);
  const pluginSection = useRef<HTMLElement>(null);
  const pluginTabControl = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pluginsPage || !navigation || !detailElement.current) return;
    const saved = navigation.traversal
      ? navigation.position(PLUGIN_SCROLL)
      : undefined;
    detailElement.current.scrollTop = typeof saved === "number" ? saved : 0;
  }, [pluginsPage, navigation]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Focus the destination as soon as it mounts, before its visit is presented.
  useLayoutEffect(() => {
    if (
      pluginsPage &&
      !pluginTabControl.current?.contains(document.activeElement)
    )
      pluginSection.current?.focus({ preventScroll: true });
  }, [pluginsPage, activePluginTab, browseCategory]);
  const layout = useRef<HTMLDivElement>(null);
  const setPluginLayout = useCallback(
    (element: HTMLDivElement | null) => {
      layout.current = element;
      if (pluginsPage) setProductHost(element);
    },
    [pluginsPage],
  );
  const detailsClose = useRef<HTMLButtonElement>(null);
  const detailFocusTarget = () => detailsClose.current;
  // Opening or closing details can resize the catalog column and reflow rows
  // above the chosen one. Browser scroll anchoring does not reliably hold it
  // (it can jump on close), so keep the chosen row where the user saw it.
  const heldPluginRow = useRef<{ row: Element; top: number }>(undefined);
  const holdPluginRow = (row: Element | null) => {
    heldPluginRow.current = row
      ? { row, top: row.getBoundingClientRect().top }
      : undefined;
  };
  const selectedPlugin = catalog?.plugins.find(
    (plugin) => plugin.manifest.id === selectedPluginId,
  );
  const showingDetails =
    !pluginsPage && selected === "plugins" && !!selectedPlugin;
  const visibleReturn = (target: HTMLElement | null) =>
    covered(pluginSection.current) ? (detailFocusTarget() ?? target) : target;
  useEffect(() => {
    if (selected !== "plugins") {
      setSelectedPluginId(undefined);
      addressedPlugin.current = closingVisit.current = false;
    }
  }, [selected]);
  useEffect(() => {
    const element = layout.current;
    if (!showingDetails || !element) return;
    // Resizing can hide the focused catalog control; keep focus in details.
    // A hidden control's focus falls back to a container: the page, or the
    // Settings modal that hosts this layout.
    const observer = new ResizeObserver(() => {
      const active = document.activeElement;
      const close = detailsClose.current;
      const details = close?.closest("aside");
      if (
        covered(pluginSection.current) &&
        active &&
        (active.contains(element) ||
          (element.contains(active) && !details?.contains(active)))
      )
        close?.focus({ preventScroll: true });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [showingDetails]);
  useEffect(() => {
    if (selectedPluginId && catalog && !selectedPlugin) {
      pluginSection.current?.focus();
      setSelectedPluginId(undefined);
      navigation?.savePosition(PLUGIN_DETAILS, null);
    }
  }, [catalog, navigation, selectedPlugin, selectedPluginId]);
  const closePluginImport = () => {
    // "Open in Buzz" and "Open plugin" show their plugin before this dismissal
    // lands. An install finishing after Back closes nothing.
    if (
      navigation?.target.kind === "settings" &&
      navigation.target.pluginImport &&
      navigation.entryId === currentNavigation.current?.entryId
    )
      closingVisit.current = true;
    onPluginImportClosed?.();
  };
  const pluginRow = (id: string) =>
    [
      ...(pluginSection.current?.querySelectorAll<HTMLButtonElement>(
        "button[data-plugin-id]",
      ) ?? []),
    ].find((button) => button.dataset.pluginId === id) ?? null;
  const openInstalledPlugin = (id: string) => {
    if (pluginsPage && exploringPlugins && onInstalledRoute) {
      onInstalledRoute(id);
      return;
    }
    if (!pluginsPage) setLocalPluginFilter("installed");
    pluginTrigger.current = pluginRow(id);
    setActivationAttempt(undefined);
    showPluginDetails(id, pluginTrigger.current);
  };
  const closePluginDetails = () => {
    holdPluginRow(pluginTrigger.current);
    restorePluginFocus.current = true;
    setReviewPluginId(undefined);
    showPluginDetails(undefined);
    if (requestedPluginId) {
      closingVisit.current = true;
      onPluginDetailsClosed?.();
    }
  };
  useLayoutEffect(() => {
    const held = heldPluginRow.current;
    heldPluginRow.current = undefined;
    const port = held?.row.isConnected && scrollport(held.row);
    // Whole pixels: WebKit truncates a fractional scrollTop, so a sub-pixel
    // drift left after its own anchoring would otherwise move the row by 1px.
    const shift =
      held && port
        ? Math.round(held.row.getBoundingClientRect().top - held.top)
        : 0;
    if (port && shift) port.scrollTop += shift;
  });
  useLayoutEffect(() => {
    if (!selectedPlugin && restorePluginFocus.current) {
      restorePluginFocus.current = false;
      const visible = pluginGroups.some((group) =>
        group.plugins.some(
          (plugin) =>
            plugin.manifest.id === pluginTrigger.current?.dataset.pluginId,
        ),
      );
      (visible ? pluginTrigger.current : pluginSection.current)?.focus({
        preventScroll: true,
      });
    }
  }, [selectedPlugin, pluginGroups]);
  const selectedRunning = selectedPlugin
    ? activation[selectedPlugin.manifest.id]
    : undefined;
  const selectedFailure = selectedPlugin
    ? (selectedPlugin.error ??
      (selectedRunning?.revision === selectedPlugin.revision
        ? selectedRunning.error
        : null))
    : null;
  // Only what the sidebar shows now: an inactive plugin registers no cards or
  // providers, and community sections need a selected community. A decision
  // provider's settings are under Decisions API.
  const pluginSections = (id: string) =>
    sections.filter((section) =>
      section.id === "decisions"
        ? decisionProviders.some((provider) => provider.pluginId === id)
        : section.id === "speech"
          ? speechProviders.some((provider) => provider.pluginId === id)
          : contributed.some(
              (card) => card.key === section.id && card.pluginId === id,
            ),
    );
  const updateControls = installedView && plugins.imports && (
    <div className="flex items-center gap-1 @max-sm:gap-0">
      <span role="status" className="text-caption text-secondary">
        {installedUpdates.checked && (
          <span className={styles.pluginUpdateResult}>
            <span className="@max-md:sr-only">{updateLabel}</span>
            <span aria-hidden="true" className="@md:hidden">
              {updateCount ? updateSummary : "No updates found"}
            </span>
          </span>
        )}
      </span>
      {installedUpdates.checkButton}
      <PluginUpdateNoticeMenu />
    </div>
  );
  const renderPluginGroup = (
    group: PluginGroup,
    parent?: string,
  ): ReactNode => {
    const CategoryIcon = pluginCategoryIcon(group.id);
    const key = parent ? `${parent}-${group.id}` : group.id;
    const heading = `plugin-category-${key}`;
    const updates = group.id === "installed" ? installedUpdates : undefined;
    const openCategory =
      coreView && !browseCategory && !alphabetical && onPluginCategory
        ? () => onPluginCategory(group.id)
        : undefined;
    const title = (
      <span
        className={
          updates?.checked
            ? `${styles.pluginCategoryTitle} @max-[22rem]:sr-only`
            : styles.pluginCategoryTitle
        }
      >
        <span
          className={group.id === "core" ? shelfStyles.coreTitle : undefined}
        >
          {group.label}
        </span>
        <span className={styles.pluginCount}>
          {group.plugins.length}
          <span className="sr-only">
            {group.plugins.length === 1 ? " plugin" : " plugins"}
          </span>
        </span>
      </span>
    );
    const header =
      parent && group.label ? (
        <InlineHeader
          flush={pluginsPage}
          level={4}
          id={heading}
          title={group.label}
        />
      ) : (
        group.label && (
          <InlineHeader
            flush={pluginsPage}
            size="large"
            id={heading}
            actions={updates && updateControls}
            icon={
              coreView || installedView || group.id === "core" ? undefined : (
                <CategoryIcon size={18} />
              )
            }
            title={
              openCategory ? (
                <button
                  type="button"
                  className={styles.pluginCategoryLink}
                  onClick={openCategory}
                >
                  {title}
                </button>
              ) : (
                title
              )
            }
          />
        )
      );
    if (group.categories) {
      return (
        <PluginListEntry {...listMotion} key={key}>
          <section aria-labelledby={heading}>
            {header}
            {updates?.status}
            <div className="grid gap-6">
              {group.categories.map((category) =>
                renderPluginGroup(category, group.id),
              )}
            </div>
          </section>
        </PluginListEntry>
      );
    }
    const rows =
      showCategories && openCategory
        ? group.plugins.slice(0, categoryPreviewLimit)
        : group.plugins;
    const rowMotion =
      installedUpdates.checking && (parent ?? group.id) === "installed"
        ? { ...listMotion, animate: { ...listMotion.animate, opacity: 0.5 } }
        : listMotion;
    return (
      <PluginListEntry {...listMotion} key={key}>
        <PluginRows
          labelledBy={group.label ? heading : undefined}
          layout={pluginsPage ? "plain" : "rows"}
          header={header}
          notice={updates?.status}
          footer={
            rows.length < group.plugins.length && (
              <div className="flex justify-center pt-4">
                <Button
                  aria-label={`Show more in ${group.label}`}
                  onClick={openCategory}
                >
                  Show more
                </Button>
              </div>
            )
          }
        >
          <AnimatePresence initial={false} mode="popLayout" propagate>
            {rows.map((plugin) => {
              const id = plugin.manifest.id;
              const { name, description, metadata, previewMedia, icon } =
                pluginCard(plugin);
              const active = id === selectedPluginId;
              const access = pluginAccess(plugin);
              const accessReason = restrictedPlugin(plugin)
                ? accessMessage(plugin, access)
                : null;
              const running = activation[id];
              const failure =
                plugin.error ??
                (running?.revision === plugin.revision ? running.error : null);
              const updateAvailable = installedView
                ? installedUpdateIds.has(id)
                : !!plugins.imports &&
                  !managedBy(managed, id) &&
                  pluginUpdateAvailable(updateSnapshot, plugin);
              return (
                <PluginListEntry key={id} {...rowMotion}>
                  <PluginListingRow
                    buttonProps={{
                      ref: active
                        ? (target) => {
                            if (target) pluginTrigger.current = target;
                          }
                        : undefined,
                      "data-plugin-id": id,
                      "data-enabled": plugin.enabled,
                      "aria-description": [description, metadata.join(", ")]
                        .filter(Boolean)
                        .join(" "),
                      "aria-expanded": pluginsPage
                        ? pluginProduct === `installed:${id}`
                        : active,
                      "aria-controls":
                        !pluginsPage && active ? "plugin-details" : undefined,
                    }}
                    label={`View ${name} details`}
                    onOpen={(event) => {
                      pluginTrigger.current = event.currentTarget;
                      holdPluginRow(event.currentTarget);
                      if (!active) setActivationAttempt(undefined);
                      showPluginDetails(
                        !pluginsPage && active ? undefined : id,
                        event.currentTarget,
                      );
                    }}
                    previewMedia={pluginsPage ? previewMedia : undefined}
                    fallbackIcon={icon}
                    title={name}
                    titleAccessory={
                      plugin.source === "bundled" && (
                        <CheckCircleIcon
                          size={14}
                          strokeWidth={2.5}
                          aria-hidden="true"
                        />
                      )
                    }
                    subtitle={description}
                    metadata={metadata}
                    action={
                      <>
                        {plugin.enabled && accessReason && (
                          <span className="text-caption text-muted self-center">
                            {access === "checking"
                              ? "Checking…"
                              : "Unavailable"}
                          </span>
                        )}
                        {updateAvailable ? (
                          <Tooltip
                            content={null}
                            open={false}
                            disableHoverablePopup
                          >
                            <Button
                              size="sm"
                              variant="prominent"
                              disabled={busy}
                              aria-label={`Update ${name}`}
                              onClick={(event) => {
                                setActivationAttempt(undefined);
                                holdPluginRow(event.currentTarget);
                                showPluginDetails(id, event.currentTarget);
                                setReviewPluginId(id);
                              }}
                            >
                              Update
                            </Button>
                          </Tooltip>
                        ) : isRequiredPlugin(plugin) ? (
                          <Button variant="outline" size="sm" disabled>
                            Required
                          </Button>
                        ) : (
                          <Tooltip
                            content={accessReason}
                            {...(accessReason ? {} : { open: false })}
                            disableHoverablePopup
                          >
                            <Button
                              variant={
                                plugin.enabled
                                  ? "subtle"
                                  : accessReason
                                    ? "outline"
                                    : "prominent"
                              }
                              size="sm"
                              aria-label={`${pluginActionLabel(plugin, access)} ${name}`}
                              disabled={pluginToggleDisabled(
                                plugin,
                                access,
                                busy,
                              )}
                              loading={
                                !plugin.enabled &&
                                restrictedPlugin(plugin) &&
                                access === "checking"
                              }
                              aria-describedby={
                                accessReason ? `plugin-access-${id}` : undefined
                              }
                              focusableWhenDisabled
                              onClick={(event) => {
                                if (!pluginsPage && plugin.source === "bundled")
                                  focusedToggle.current = {
                                    plugin,
                                    button: event.currentTarget,
                                  };
                                togglePlugin(plugin);
                              }}
                            >
                              {pluginActionLabel(plugin, access)}
                            </Button>
                          </Tooltip>
                        )}
                      </>
                    }
                  />
                  {accessReason && (
                    <p id={`plugin-access-${id}`} className="sr-only">
                      {accessReason}
                    </p>
                  )}
                  {failure && (
                    <p
                      className={`${styles.pluginRowError} error text-body-sm`}
                    >
                      {failure}
                    </p>
                  )}
                  <PluginUpdateFailure
                    pluginId={id}
                    className={styles.pluginRowStatus}
                    returnFocus={() =>
                      Array.from(
                        pluginSection.current?.querySelectorAll<HTMLElement>(
                          "[data-plugin-id]",
                        ) ?? [],
                      ).find((row) => row.dataset.pluginId === id)
                    }
                  />
                </PluginListEntry>
              );
            })}
          </AnimatePresence>
        </PluginRows>
      </PluginListEntry>
    );
  };
  // The current community supplies the profile shown on the identity card.
  const relay = useSyncExternalStore(
    communities.relay.subscribe,
    communities.relay.snapshot,
  );
  const authorizePluginGit = useCallback(
    async (repository: string) => {
      const connection = communities.relay.snapshot();
      return connection.status === "ready"
        ? ((await connection.session.authorizeGit?.(repository)) ?? null)
        : null;
    },
    [communities.relay],
  );
  // Keep announcements outside filtered rows and the covered narrow catalog.
  const announcement = (
    <div
      role={selected === "plugins" ? "alert" : undefined}
      className="sr-only"
    >
      {selected === "plugins" && activationFailure && attemptedPlugin
        ? `${attemptedPlugin.manifest.name}: ${activationFailure}`
        : selected === "plugins" && selectedFailure && selectedPlugin
          ? `${selectedPlugin.manifest.name}: ${selectedFailure}`
          : null}
    </div>
  );
  const renderPluginDetails = (
    plugin: PluginInfo,
    catalog: Catalog,
    close: () => void,
    inDialog = false,
  ) => {
    const id = plugin.manifest.id;
    const running = activation[id];
    return (
      <PluginDetails
        key={`${id}:${requestedPluginId ? navigation?.entryId : ""}`}
        plugin={plugin}
        credentials={credentials}
        viewer={viewer}
        revealSecret={
          requestedPluginId === plugin.manifest.id ? revealSecret : undefined
        }
        onSecretRevealed={clearRevealSecret}
        inDialog={inDialog}
        openUpdateSettings={requestedPluginId === id}
        managed={managedBy(managed, id)}
        catalog={catalog}
        initialUpdateAvailable={
          !managedBy(managed, id) &&
          pluginUpdateAvailable(updateSnapshot, plugin)
        }
        updateChecks={updateChecks}
        authorizeGit={authorizePluginGit}
        reviewRequested={reviewPluginId === id}
        onReviewHandled={() => setReviewPluginId(undefined)}
        holdReview={installRequests?.holdReview}
        failure={
          plugin.error ??
          (running?.revision === plugin.revision ? running.error : null)
        }
        retryable={canRetryPlugin(plugin, running, !!externalPluginsPaused)}
        busy={busy}
        access={pluginAccess(plugin)}
        onCheckAccess={() => adminAccess?.retry(id)}
        plugins={plugins}
        onToggle={() => togglePlugin(plugin)}
        close={detailsClose}
        onClose={close}
        sections={pluginSections(id)}
        openSection={openSection}
      />
    );
  };
  const detail = (
    <>
      {pluginsPage && visited.has("plugins") && (
        <PanelHeader
          title={
            <PanelHeaderLabel title="Plugins" icon={<PuzzleIcon size={16} />} />
          }
          actions={
            plugins.imports && catalog ? (
              <span ref={setPluginImportActions} />
            ) : undefined
          }
        />
      )}
      <div
        ref={detailElement}
        onScroll={
          pluginsPage
            ? (event) =>
                navigation?.savePosition(
                  PLUGIN_SCROLL,
                  event.currentTarget.scrollTop,
                )
            : undefined
        }
        className={`${styles.detail} buzz-settings-page`}
        data-integrated={navigationPane || undefined}
      >
        <div hidden={selected !== "notifications"}>
          {visited.has("notifications") && (
            <NotificationSettings
              notifications={notifications}
              active={selected === "notifications"}
            />
          )}
        </div>
        <div hidden={selected !== "appearance"}>
          {visited.has("appearance") && (
            <AppearanceSettings
              appearance={appearance}
              active={selected === "appearance"}
              communities={communities}
            />
          )}
        </div>
        <div hidden={selected !== "shortcuts"}>
          {visited.has("shortcuts") && (
            <ShortcutSettings
              shortcuts={shortcuts}
              bindings={shortcutBindings}
              plugins={plugins}
            />
          )}
        </div>
        <div hidden={selected !== "agents"}>
          {visited.has("agents") && (
            <AgentSettings
              agents={agents}
              active={selected === "agents"}
              sectionPlugins={(section) =>
                sectionPlugins(
                  catalog?.plugins ?? [],
                  section,
                  externalPluginsPaused,
                )
              }
              navigation={navigation}
              onProvider={onProvider}
            />
          )}
        </div>
        {decisions && (
          <div hidden={selected !== "decisions"}>
            {visited.has("decisions") && (
              <DecisionsSettings
                decisions={decisions}
                active={() => selected === "decisions"}
                onSection={openSection}
                memberships={client.memberships}
              />
            )}
          </div>
        )}
        {speech && (
          <div hidden={selected !== "speech"}>
            {visited.has("speech") && (
              <SpeechSettings
                speech={speech}
                community={relay.status === "ready" ? relay.origin : undefined}
                active={() => selected === "speech"}
                onSection={openSection}
              />
            )}
          </div>
        )}
        <div hidden={selected !== "updates"}>
          {visited.has("updates") && (
            <UpdateSettings
              updates={updates}
              schedule={installSchedule}
              agentStorage={agents?.storage}
              onSection={openSection}
              draftsListed={pluginEnabled(configuration, DRAFTS_AND_SENT)}
              active={selected === "updates"}
            />
          )}
        </div>
        {contributed.map(
          (card) =>
            selected === card.key && (
              <OwnedContribution key={card.key} entry={card} registry={cards}>
                {(entry, active) => {
                  const Card = entry.component;
                  return (
                    <Card
                      active={active}
                      navigation={navigation}
                      {...(!card.group && selectedCommunity
                        ? { community: selectedCommunity }
                        : {})}
                    />
                  );
                }}
              </OwnedContribution>
            ),
        )}
        {departureCommunity && selected === "leave-community" && (
          <CommunityDepartureSettings
            key={`${client.viewer}:${departureCommunity.id}`}
            communities={communities}
            community={departureCommunity}
            onPending={(pending) => {
              onDeparturePending?.(pending);
              setDeparture(
                pending
                  ? { community: departureCommunity, viewer: client.viewer }
                  : null,
              );
            }}
            onRemoved={() => {
              contentFocus.current = "profile";
              if (onSection) onSection("profile");
              else setSelected("profile");
            }}
          />
        )}
        <div hidden={selected !== "profile"}>
          {visited.has("profile") && (
            <ProfileSettings
              key={`${client.viewer}:${selectedCommunity?.id ?? "local"}`}
              communities={communities}
              community={selectedCommunity}
              onUnsavedChange={setProfileDirty}
            />
          )}
        </div>
        {selectedCommunity && (
          <div hidden={selected !== "local-settings"}>
            {visited.has("local-settings") && (
              <CommunityLocalSettings
                onUnsavedChange={setLocalDirty}
                key={`${client.viewer}:${selectedCommunity.id}`}
                communities={communities}
                community={selectedCommunity}
                viewer={client.viewer}
              />
            )}
          </div>
        )}
        {selected === mobileSection.id && (
          <MobileSettings
            communities={communities}
            federatedIdentity={builderlabIdentity}
            phone={phone}
          />
        )}
        {selected === "identity" && (
          <IdentitySettings
            key={client.viewer}
            viewer={client.viewer}
            identity={identity}
            federatedIdentity={federatedIdentity}
            memberships={client.memberships}
            builderlabIdentity={builderlabIdentity}
            openBuilderlab={
              openSection &&
              contributed.some((card) => card.key === "block.builderlab/login")
                ? () => openSection("block.builderlab/login")
                : undefined
            }
            profileSession={
              relay.viewer === client.viewer &&
              (relay.status === "ready" || relay.cached)
                ? relay.session
                : undefined
            }
            community={selectedCommunity}
            accountRows={
              identityCards.length
                ? identityCards.map(
                    (card) =>
                      card.identityRow && (
                        <OwnedContribution
                          key={card.key}
                          entry={card}
                          registry={cards}
                        >
                          {(entry, active) => {
                            const Row = entry.identityRow;
                            return Row ? <Row active={active} /> : null;
                          }}
                        </OwnedContribution>
                      ),
                  )
                : undefined
            }
            landing={landing}
          />
        )}
        {selected === "security" && (
          <SecuritySettings viewer={identity ? client.viewer : undefined} />
        )}
        {developerMode && (
          <div hidden={selected !== "developer"}>
            {visited.has("developer") && (
              <DeveloperSettings shadowReports={shadowReports} />
            )}
          </div>
        )}
        <div
          hidden={selected !== "plugins"}
          className={pluginsPage ? styles.pluginPage : undefined}
        >
          {visited.has("plugins") && (
            <section
              ref={pluginSection}
              tabIndex={-1}
              aria-labelledby={
                pluginsPage ? undefined : "plugin-settings-title"
              }
              aria-label={
                pluginsPage
                  ? exploringPlugins
                    ? "Explore plugins"
                    : "Installed plugins"
                  : undefined
              }
              className={pluginsPage ? styles.pluginPageContent : undefined}
            >
              {!pluginsPage && (
                <motion.div {...layoutMotion} className={styles.pluginHeading}>
                  <Header
                    id="plugin-settings-title"
                    title="Manage plugins"
                    actions={
                      plugins.imports && catalog ? (
                        <>
                          <span ref={setPluginImportActions} />
                          <PluginUpdateNoticeMenu />
                        </>
                      ) : undefined
                    }
                  />
                </motion.div>
              )}
              {catalog && (
                <AgentPluginRequests
                  plugins={plugins}
                  catalog={catalog}
                  busy={busy}
                  authorizeGit={authorizePluginGit}
                  holdReview={installRequests?.holdReview}
                  fallbackFocus={() => pluginSection.current}
                />
              )}
              {catalog &&
                pluginsPage &&
                activePluginTab === "all" &&
                !browseCategory &&
                onPluginCategory && (
                  <PluginIntro
                    core={pluginInventory.core}
                    onBrowse={onPluginCategory}
                  />
                )}
              {catalog && intro && (
                <header className={styles.pluginIntro}>
                  <h1 className={styles.pluginHeadline}>{intro.label}</h1>
                  <p className="m-0 text-pretty text-body text-secondary">
                    {intro.description}
                  </p>
                </header>
              )}
              {catalog && (
                <div className={styles.pluginToolbar}>
                  {browseCategory ? (
                    <Button
                      variant="subtle"
                      size="md"
                      onClick={() => onPluginCategory?.(null)}
                    >
                      <CaretLeftIcon size={16} aria-hidden="true" />
                      Back
                    </Button>
                  ) : pluginsPage ? (
                    <div ref={pluginTabControl} className="min-w-0">
                      <Tabs
                        variant="pills"
                        label="Plugins"
                        items={nativePluginTabs.map((tab) =>
                          tab.value === "installed" && updateCount > 0
                            ? {
                                ...tab,
                                trailing: (
                                  <CountBadge
                                    count={updateCount}
                                    label={updateLabel}
                                  />
                                ),
                              }
                            : tab,
                        )}
                        value={activePluginTab}
                        onValueChange={(tab) => onPluginTabChange?.(tab)}
                      />
                    </div>
                  ) : (
                    <Tabs
                      variant="panel"
                      label="Plugins"
                      items={pluginTabs}
                      value={localPluginFilter}
                      onValueChange={setLocalPluginFilter}
                    />
                  )}
                  {pluginsPage ? (
                    !browseCategory && (
                      <div className={styles.pluginBrowseTools}>
                        <div
                          className={styles.pluginSearchReveal}
                          data-open={searchExpanded || undefined}
                        >
                          {!searchExpanded && (
                            <IconButton
                              ref={searchTrigger}
                              aria-label="Search plugins"
                              size="sm"
                              icon={
                                <MagnifyingGlassIcon
                                  size={16}
                                  aria-hidden="true"
                                />
                              }
                              onClick={() => setSearchOpen(true)}
                            />
                          )}
                          <div
                            className={styles.pluginSearchInput}
                            inert={!searchExpanded}
                            aria-hidden={!searchExpanded}
                          >
                            {pluginSearchField}
                          </div>
                        </div>
                        {pluginSortControl}
                      </div>
                    )
                  ) : (
                    <div className={styles.pluginSearch}>
                      {pluginSearchField}
                    </div>
                  )}
                </div>
              )}
              {catalog && installRequest && installRequests && (
                <UrlInstallRequestReview
                  key={installRequest.id}
                  request={installRequest}
                  requests={installRequests}
                  plugins={plugins}
                  catalog={catalog}
                  busy={busy}
                  returnFocus={() => pluginSection.current}
                  onOpenInstalled={openInstalledPlugin}
                />
              )}
              {catalog && urlLink && (
                <UrlPluginInstallReview
                  key={`url:${navigation?.entryId}`}
                  plugins={plugins}
                  catalog={catalog}
                  busy={busy}
                  source={urlLink}
                  requester="A link"
                  holdReview={installRequests?.holdReview}
                  returnFocus={() => pluginSection.current}
                  onOpenInstalled={openInstalledPlugin}
                  onClose={closePluginImport}
                />
              )}
              {catalog ? (
                <PluginImport
                  key={
                    linkedPlugin && !("url" in linkedPlugin)
                      ? navigation?.entryId
                      : "add"
                  }
                  initialGit={
                    linkedPlugin && !("url" in linkedPlugin)
                      ? linkedPlugin
                      : undefined
                  }
                  requestSignal={navigation?.signal}
                  onClosed={closePluginImport}
                  actionTarget={pluginImportActions}
                  request={
                    installRequest && !isUrlInstallSource(installRequest.source)
                      ? { ...installRequest, source: installRequest.source }
                      : undefined
                  }
                  onRequestSettled={installRequests?.settle}
                  onRequestClaimed={installRequests?.claim}
                  onRequestConfirmed={installRequests?.confirm}
                  onRequestEnded={installRequests?.end}
                  holdReview={installRequests?.holdReview}
                  plugins={plugins}
                  catalog={catalog}
                  busy={busy}
                  authorizeGit={authorizePluginGit}
                  onOpenInstalled={openInstalledPlugin}
                  returnFocus={() =>
                    productContent.current ??
                    visibleReturn(
                      linkedPlugin || installRequest
                        ? pluginSection.current
                        : null,
                    )
                  }
                />
              ) : configuration.status === "recovery" ? (
                <RecoveryScreen plugins={plugins} />
              ) : (
                <p role="status">
                  Plugin settings are unavailable. Profile and Appearance still
                  work.
                </p>
              )}

              <div>
                <div>
                  {externalPluginsPaused && (
                    <p role="status" className="text-body-sm text-subtle">
                      External plugins are paused for this launch. Your saved
                      enabled settings are unchanged; you can still manage
                      plugins here.
                    </p>
                  )}
                  {selected === "plugins" && refreshError && (
                    <ToastNotice
                      title="Plugin settings couldn’t refresh"
                      description={`Showing the last available configuration; retrying automatically. ${refreshError}`}
                    />
                  )}
                  {selected === "plugins" && error && (
                    <ToastNotice
                      title="Plugin change wasn’t confirmed"
                      description={`Check the current settings before trying again. ${error}`}
                      onDismiss={plugins.dismissError}
                      closeLabel="Dismiss"
                    />
                  )}
                </div>
                {catalog &&
                  (pluginsPage ? nativePluginTabs : pluginTabs).map(
                    ({ value: filter, panelId }) => {
                      const catalogTab =
                        filter === "all" || filter === "marketplace";
                      return (
                        <PluginRowPreviewGroup
                          key={filter}
                          hidden={filter !== pluginFilter}
                          className={
                            filter === pluginFilter
                              ? styles.pluginCategories
                              : undefined
                          }
                          id={panelId}
                          data-home-grid={showCategories || undefined}
                          {...(browseCategory && filter === pluginFilter
                            ? {}
                            : {
                                role: "tabpanel",
                                "aria-labelledby": `${panelId}-tab`,
                              })}
                        >
                          {filter === pluginFilter &&
                            showCategories &&
                            onPluginCategory && (
                              <PluginCategoryTiles
                                groups={coreCategories}
                                onBrowse={onPluginCategory}
                              />
                            )}
                          {filter === pluginFilter && (
                            <>
                              {updateControls &&
                                !pluginGroups.some(
                                  (group) => group.id === "installed",
                                ) && (
                                  <div>
                                    <div className="flex justify-end">
                                      {updateControls}
                                    </div>
                                    {installedUpdates.status}
                                  </div>
                                )}
                              {pluginGroups.length === 0 &&
                                (browseCategory ||
                                  !catalogTab ||
                                  matchingRecommendations.length === 0) && (
                                  <EmptyState
                                    icon={<SquaresFourIcon size={24} />}
                                    title={
                                      pluginFiltersActive
                                        ? "No plugins match"
                                        : "No plugins to show"
                                    }
                                    description={
                                      pluginFiltersActive
                                        ? "Try another search."
                                        : undefined
                                    }
                                    action={
                                      pluginFiltersActive ? (
                                        <Button
                                          variant="subtle"
                                          onClick={() => {
                                            if (browseActive)
                                              setBrowseQuery("");
                                            else setPluginQuery("");
                                            pluginSearch.current?.focus();
                                          }}
                                        >
                                          Clear search
                                        </Button>
                                      ) : undefined
                                    }
                                  />
                                )}
                              <AnimatePresence initial={false} mode="popLayout">
                                {pluginGroups.map((group) =>
                                  renderPluginGroup(group),
                                )}
                              </AnimatePresence>
                            </>
                          )}
                          {filter === pluginFilter &&
                            catalogTab &&
                            !browseCategory && (
                              <ManagedPlugins
                                plugins={plugins}
                                managed={
                                  managed?.status === "ready"
                                    ? {
                                        ...managed,
                                        plugins: matchingRecommendations,
                                      }
                                    : managed
                                }
                                catalog={catalog}
                                busy={busy}
                                authorizeGit={authorizePluginGit}
                                holdReview={installRequests?.holdReview}
                              />
                            )}
                        </PluginRowPreviewGroup>
                      );
                    },
                  )}
              </div>
            </section>
          )}
        </div>
      </div>
      {showingDetails &&
        selectedPlugin &&
        catalog &&
        renderPluginDetails(selectedPlugin, catalog, closePluginDetails)}
    </>
  );
  const productId = pluginProduct?.slice(pluginProduct.indexOf(":") + 1);
  const productPlugin = productId ? installedById.get(productId) : undefined;
  const renderProduct = (body: ReactNode) => (
    <Dialog
      headerActions={
        productPlugin?.source === "bundled" ? (
          <PluginListingActions
            link={`buzz://settings?section=plugins&pluginId=${encodeURIComponent(productPlugin.manifest.id)}`}
          />
        ) : undefined
      }
      key={pluginProduct}
      open
      title="Plugin details"
      placement="inline"
      container={productHost}
      size="medium"
      chromeSpacing="padded"
      visit={pluginProduct === addressedProduct}
      initialFocus={() => {
        // WebKit can scroll a tall focus target under the sticky dialog header.
        const content = productContent.current;
        (content?.querySelector("h2") ?? content)?.focus({
          preventScroll: true,
        });
        return false;
      }}
      onOpenChange={(open) => {
        if (!open) closePluginProduct();
      }}
      onEscape={() => behindModal(productContent.current)}
      finalFocus={() =>
        productOpener.current?.isConnected
          ? productOpener.current
          : ((productId ? pluginRow(productId) : null) ?? pluginSection.current)
      }
    >
      <div ref={productContent} data-plugin-product="" tabIndex={-1}>
        {announcement}
        {body}
      </div>
    </Dialog>
  );
  const productDialog =
    pluginsPage &&
    selected === "plugins" &&
    productHost &&
    catalog &&
    productId &&
    pluginProduct &&
    renderProduct(
      productPlugin ? (
        renderPluginDetails(productPlugin, catalog, closePluginProduct, true)
      ) : (
        <p role="status">This plugin is unavailable.</p>
      ),
    );
  // The Settings modal supplies its own frame, title and section navigation.
  if (navigationPane)
    return (
      <div
        className={styles.navigationPane}
        data-plugin-page={pluginsPage || undefined}
        data-plugin-catalog={selected === "plugins" || undefined}
      >
        {!productDialog && announcement}
        <div
          ref={setPluginLayout}
          className={styles.layout}
          data-plugin-detail={showingDetails ? "" : undefined}
        >
          {detail}
          {productDialog}
        </div>
      </div>
    );
  return (
    <div className={styles.root}>
      <Panel aria-labelledby="settings-title">
        {announcement}
        <div
          ref={layout}
          className={styles.layout}
          data-plugin-detail={showingDetails ? "" : undefined}
        >
          <aside className={styles.sidebar}>
            <div className={styles.sidebarHeader}>
              <h1 id="settings-title" className="m-0 text-label">
                Settings
              </h1>
            </div>
            <nav aria-label="Settings sections" className={styles.navigation}>
              <SidebarNavigation wrapSections>
                {departureCommunity && (
                  <NavigationSection>
                    <CommunityAddress
                      communities={communities}
                      community={departureCommunity}
                    />
                  </NavigationSection>
                )}
                {groups.map((group) => (
                  <NavigationSection key={group.id} label={group.label}>
                    {group.sections.map(({ id, label, icon: Icon }) => (
                      <NavigationItem
                        label={label}
                        icon={Icon && <Icon aria-hidden="true" size={18} />}
                        selected={selected === id}
                        {...(id === "plugins" && pendingCount > 0
                          ? {
                              trailing: (
                                <RecommendationCount count={pendingCount} />
                              ),
                            }
                          : {})}
                        type="button"
                        key={id}
                        aria-current={selected === id ? "page" : undefined}
                        onClick={(event) => {
                          event.currentTarget.focus();
                          if (onSection) onSection(id);
                          else setSelected(id);
                        }}
                      />
                    ))}
                  </NavigationSection>
                ))}
              </SidebarNavigation>
            </nav>
          </aside>
          {detail}
        </div>
      </Panel>
    </div>
  );
}

function UrlInstallRequestReview({
  request,
  requests,
  ...props
}: Omit<
  Parameters<typeof UrlPluginInstallReview>[0],
  "source" | "requester" | "request" | "holdReview"
> & {
  request: PluginInstallRequest;
  requests: PluginInstallRequests;
}) {
  if (!isUrlInstallSource(request.source)) return null;
  return (
    <UrlPluginInstallReview
      {...props}
      source={request.source}
      requester={request.origin.name}
      holdReview={requests.holdReview}
      request={{ ...requests, id: request.id }}
    />
  );
}
