import { usePanelTabHost } from "../../features/panels/PanelWorkspace";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ChannelSummary } from "../../features/relay/contracts";
import type { ProfileQueries } from "../../features/relay/profile-directory";
import { useProfileGeneration } from "../../features/relay/react";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";
import {
  ChannelLifecycleUnconfirmed,
  type ChannelLifecycleCapability,
} from "../../features/relay/channel-lifecycle";
import {
  authRefusal,
  PublishNotSent,
  PublishRejected,
  relayRefusal,
} from "../../features/relay/outbox";
import { managesCommunity } from "../../features/communities/roster";
import type { CommunityMembership } from "../moderation/membership";
import type { RelaySession } from "../../features/relay/session";
import { MessageMarkdown } from "../../features/messages/MessageMarkdown";
import { useReferenceDirectory } from "../../features/messages/ReferenceText";
import { channelIcon } from "../../features/channels/channel-icon";
import {
  generalAccessOptions,
  generalAccessValue,
  type GeneralAccess,
} from "../../features/channels/general-access";
import {
  GearIcon,
  CircleNotchIcon,
  CaretRightIcon,
  CheckIcon,
  CopyIcon,
  LockIcon,
  PencilSimpleIcon,
  SparklesIcon,
} from "../../shared/design-system/icons/index";
import { Button } from "../../shared/design-system/ui/Button";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { PreferenceRow } from "../../shared/design-system/ui/PreferenceRow";
import { SettingsGroup } from "../../shared/design-system/ui/SettingsGroup";
import { SwitchPreferenceRow } from "../../shared/design-system/ui/SwitchPreferenceRow";
import { Tabs } from "../../shared/design-system/ui/Tabs";
import { Panel } from "../../shared/design-system/ui/Panel";
import { PanelHeader } from "../../shared/design-system/ui/PanelHeader";
import styles from "./Channels.module.css";
import type { ChannelDetailsCapability } from "../../features/relay/channel-details";
import {
  ChannelDetailsEditor,
  type ChannelDetailsAction,
} from "./ChannelDetailsEditor";
import { channelDurationLabel } from "./ChannelDurationField";
import { writeClipboardText } from "../../shared/clipboard";
import { useCopyFeedback } from "../../shared/CopyFeedback";
import { diagnosticsAvailable } from "../../features/developer/mode";

const MAX_DATE_SECONDS = 8_640_000_000_000;
const editPencil = (
  <PencilSimpleIcon size={16} className="text-subtle" aria-hidden="true" />
);

function formatCreatedDate(unixSeconds: number): string | undefined {
  if (
    !Number.isFinite(unixSeconds) ||
    unixSeconds <= 0 ||
    unixSeconds > MAX_DATE_SECONDS
  )
    return undefined;
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return undefined;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

function channelSubtitle(channel: ChannelSummary) {
  const parts: string[] = [];
  if (
    (channel.channelType === "stream" || channel.channelType === "forum") &&
    channel.visibility
  )
    parts.push(
      generalAccessOptions[
        generalAccessValue({
          visibility: channel.visibility,
          joinRole: channel.joinRole,
        })
      ].label,
    );
  if (channel.archived) parts.push("Archived");
  const created =
    typeof channel.createdAt === "number"
      ? formatCreatedDate(channel.createdAt)
      : undefined;
  if (created) parts.push(`Created ${created}`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

export function ChannelSettingsPanel({
  channel,
  scope,
  close,
  children,
  setupTools,
  details,
  lifecycle,
  membership,
  openMembers,
  session,
  canOpenLink,
  onOpenLink,
}: {
  channel: ChannelSummary | undefined;
  scope: string;
  close(): void;
  children: ReactNode;
  setupTools?: ReactNode;
  details?: ChannelDetailsCapability;
  /** With `membership`, offers the community owner/admin auto-join switch. */
  lifecycle?: ChannelLifecycleCapability | undefined;
  membership?: CommunityMembership | undefined;
  openMembers?(trigger: HTMLButtonElement): void;
  /** Links the description like a message; without these it stays plain text. */
  session?: RelaySession | undefined;
  canOpenLink?(target: string): boolean;
  onOpenLink?(url: string): boolean;
}) {
  const tabbed = !!usePanelTabHost();
  const header = useRef<HTMLDivElement>(null);
  const descriptionEditButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (tabbed) return;
    header.current
      ?.querySelector<HTMLElement>('[role="tab"]')
      ?.focus({ preventScroll: true });
  }, [tabbed]);
  const ChannelIcon = channelIcon(channel);
  const isGroupChannel =
    channel?.channelType === "stream" || channel?.channelType === "forum";
  const editable =
    !!channel &&
    isGroupChannel &&
    !channel.readOnly &&
    !channel.cached &&
    !channel.archived;
  const renderPanel = (
    edit?: ChannelDetailsAction,
    editStatus?: ReactNode,
    loading = false,
  ) => {
    const showDescription =
      !!channel &&
      channel.channelType !== "solo" &&
      channel.channelType !== "dm" &&
      !!(channel.description || edit);
    const canEditDescription = !!edit && !edit.pending;
    const subtitle = channel ? channelSubtitle(channel) : undefined;
    const showAccess =
      !!channel?.visibility &&
      !!openMembers &&
      isGroupChannel &&
      !channel.cached &&
      !channel.archived &&
      (channel.readOnly || details?.available);
    const showDuration =
      !!channel &&
      isGroupChannel &&
      !channel.cached &&
      !channel.archived &&
      !channel.metadataPending &&
      (channel.ttlSeconds !== undefined ||
        channel.visibility !== undefined ||
        !!edit);
    // NIP-MA: the relay never auto-joins anyone into an authority's channel.
    const showAutoJoin =
      editable &&
      !channel.membershipAuthority &&
      channel.channelType === "stream" &&
      channel.visibility === "public" &&
      !!lifecycle &&
      !!membership;
    const durationValue =
      channel?.ttlSeconds !== undefined
        ? channelDurationLabel(channel.ttlSeconds)
        : "Ongoing";
    return (
      <Panel
        as="aside"
        aria-label="Channel settings"
        aria-busy={loading}
        onKeyDown={(event) => {
          // Shift+Escape is Mark all as read, not a dismissal.
          // Portalled menus and cards bubble here through React but own their Escape.
          if (
            event.key === "Escape" &&
            !event.shiftKey &&
            !event.defaultPrevented &&
            event.currentTarget.contains(event.target as Node)
          ) {
            event.stopPropagation();
            close();
          }
        }}
      >
        <div ref={header} className={styles.settingsPanel}>
          {!tabbed && (
            <PanelHeader
              title={
                <Tabs
                  variant="navigation"
                  label="Panel tabs"
                  value="settings"
                  onValueChange={() => {}}
                  items={[
                    {
                      value: "settings",
                      label: "Channel settings",
                      icon: <GearIcon size="1rem" />,
                      panelId,
                      onClose: close,
                    },
                  ]}
                />
              }
            />
          )}
          <div
            id={tabbed ? undefined : panelId}
            {...(!tabbed
              ? { role: "tabpanel", "aria-labelledby": `${panelId}-tab` }
              : {})}
            className={styles.settingsContent}
          >
            {channel && (
              <>
                <div className={styles.settingsIdentity}>
                  <span className={styles.settingsIcon}>
                    <ChannelIcon size={32} aria-hidden="true" />
                  </span>
                  <h3
                    className={`text-heading text-primary ${styles.settingsTitle}`}
                    aria-label={channel.name}
                  >
                    {edit ? (
                      <button
                        type="button"
                        className={styles.settingsTitleAction}
                        aria-label="Edit channel name"
                        disabled={edit.pending}
                        aria-busy={edit.pending}
                        aria-description={channel.name}
                        aria-haspopup="dialog"
                        onClick={(event) => edit.open(event.currentTarget)}
                      >
                        <span>
                          {channel.name}
                          {"\u2060"}
                          <span
                            className={styles.settingsTitlePencil}
                            aria-hidden="true"
                          >
                            {edit.pending ? (
                              <CircleNotchIcon
                                size={16}
                                className="motion-safe:animate-spin"
                              />
                            ) : (
                              editPencil
                            )}
                          </span>
                        </span>
                      </button>
                    ) : (
                      channel.name
                    )}
                  </h3>
                  {showDescription && (
                    <div
                      className={styles.settingsHeroDescription}
                      data-editable={edit ? "" : undefined}
                    >
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: The adjacent edit button is the keyboard path for this pointer shortcut. */}
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: Keep the description and its Markdown controls outside the edit button. */}
                      <div
                        className={styles.settingsDescription}
                        data-editable={canEditDescription || undefined}
                        onClick={
                          canEditDescription
                            ? (event) => {
                                const { currentTarget, target } = event;
                                // Links, Markdown controls, and text selection keep their own behavior.
                                if (
                                  event.defaultPrevented ||
                                  !(target instanceof Element) ||
                                  !currentTarget.contains(target) ||
                                  target.closest(
                                    'a, button, input, [role="link"], [role="button"]',
                                  ) ||
                                  currentTarget.ownerDocument.getSelection()
                                    ?.isCollapsed === false
                                )
                                  return;
                                descriptionEditButton.current?.click();
                              }
                            : undefined
                        }
                      >
                        {channel.description && session && onOpenLink ? (
                          <ChannelDescription
                            channelId={channel.id}
                            content={channel.description}
                            session={session}
                            scope={scope}
                            onOpenLink={onOpenLink}
                            canOpenLink={canOpenLink}
                          />
                        ) : channel.description ? (
                          channel.description
                        ) : (
                          <span className={styles.settingsEmptyDescription}>
                            {channel.description === undefined
                              ? "Not available"
                              : "No description"}
                          </span>
                        )}
                      </div>
                      {edit && (
                        <IconButton
                          ref={descriptionEditButton}
                          aria-label="Edit description"
                          title="Edit description"
                          variant="ghost"
                          size="sm"
                          hint="familiar"
                          aria-haspopup="dialog"
                          loading={edit.pending}
                          disabled={edit.pending}
                          icon={editPencil}
                          onClick={(event) =>
                            edit.open(event.currentTarget, "description")
                          }
                        />
                      )}
                    </div>
                  )}
                  {subtitle && (
                    <p className={styles.settingsHeroMeta}>{subtitle}</p>
                  )}
                </div>
                {(channel.members ||
                  channel.membershipAuthority ||
                  showAccess ||
                  showDuration ||
                  showAutoJoin) && (
                  <SettingsGroup>
                    {channel.members && (
                      <SettingsRow
                        label="Members"
                        value={String(channel.members.length)}
                        onOpen={openMembers}
                      />
                    )}
                    {channel.membershipAuthority && (
                      <MembershipAuthorityRow
                        pubkey={channel.membershipAuthority}
                        profiles={session?.profiles}
                      />
                    )}
                    {showAccess && channel.visibility && openMembers && (
                      <AccessRow
                        access={generalAccessValue({
                          visibility: channel.visibility,
                          joinRole: channel.joinRole,
                        })}
                        canChange={!!edit}
                        onOpen={openMembers}
                      />
                    )}
                    {showDuration && (
                      <SettingsRow
                        label="Duration"
                        value={durationValue}
                        actionLabel="Edit"
                        loading={edit?.pending}
                        onOpen={
                          edit
                            ? (trigger) => edit.open(trigger, "duration")
                            : undefined
                        }
                      />
                    )}
                    {showAutoJoin && (
                      <AutoJoinSetting
                        key={`auto-join:${channel.id}`}
                        channel={channel}
                        lifecycle={lifecycle}
                        membership={membership}
                      />
                    )}
                  </SettingsGroup>
                )}
              </>
            )}
            {editStatus}
            {setupTools}
            {channel && <ChannelIdFooter key={channel.id} id={channel.id} />}
            {diagnosticsAvailable && (
              <details className={styles.settingsDiagnostics}>
                <summary>Diagnostics</summary>
                <div className={styles.settingsTools}>{children}</div>
              </details>
            )}
          </div>
        </div>
      </Panel>
    );
  };
  return editable && details?.available ? (
    <ChannelDetailsEditor
      channel={channel}
      capability={details}
      scope={scope}
      renderSurface={renderPanel}
    />
  ) : (
    renderPanel(
      undefined,
      editable ? <p>Editing is unavailable on this connection.</p> : undefined,
    )
  );
}

/**
 * The relay enforces who may flag a channel for new members (community
 * owners/admins on an active public stream channel); this gate only decides
 * whether to show the switch. No optimistic state: the switch follows the
 * signed metadata the lifecycle owner confirms.
 */
function AutoJoinSetting({
  channel,
  lifecycle,
  membership,
}: {
  channel: ChannelSummary;
  lifecycle: ChannelLifecycleCapability;
  membership: CommunityMembership;
}) {
  const role = useSyncExternalStore(
    membership.subscribe,
    () => membership.snapshot().role,
  );
  useEffect(() => membership.ensure(), [membership]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ enabled: boolean; message: string }>();
  // Once the signed flag shows what a failed toggle wanted, the change is in
  // effect, and "Try again" would flip it back.
  if (error && !!channel.autoJoin === error.enabled) setError(undefined);
  const operation = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => operation.current?.abort(), []);
  const alert = useId();
  if (!managesCommunity(role)) return null;
  const disabled = pending || !lifecycle.available;
  const toggle = async (enabled: boolean) => {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setError(undefined);
    try {
      await lifecycle.run(
        enabled ? "auto-join-on" : "auto-join-off",
        channel.id,
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted)
        setError({
          enabled,
          message:
            // Setting the same value again is idempotent, so retrying is the check.
            error instanceof ChannelLifecycleUnconfirmed
              ? "Saved, but not confirmed yet. Try again to check."
              : // A rate limit or a write that never left this device, not a refusal.
                error instanceof PublishNotSent
                ? "Not sent. Try again."
                : (relayRefusal(error) ??
                  // A refused sign-in, which says nothing about the role.
                  authRefusal(error) ??
                  (error instanceof PublishRejected
                    ? "Only community owners and admins can change this."
                    : error instanceof Error
                      ? error.message
                      : String(error))),
        });
    } finally {
      operation.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    }
  };
  return (
    <SwitchPreferenceRow
      icon={<SparklesIcon size={16} />}
      label="Starter channel"
      description="New community members are added to this channel automatically."
      aria-label="Starter channel for new members"
      aria-describedby={error ? alert : undefined}
      checked={!!channel.autoJoin}
      disabled={disabled}
      aria-busy={pending || undefined}
      onCheckedChange={(enabled) => void toggle(enabled)}
      feedback={
        error && (
          <p id={alert} role="alert" className="text-danger">
            {error.message}
          </p>
        )
      }
    />
  );
}

/** Only a linked description reads the reference directory, so its snapshots
 * re-render this value rather than the whole panel. */
function ChannelDescription({
  channelId,
  content,
  session,
  scope,
  onOpenLink,
  canOpenLink,
}: {
  channelId: string;
  content: string;
  session: RelaySession;
  scope: string;
  onOpenLink(url: string): boolean;
  canOpenLink?: ((target: string) => boolean) | undefined;
}) {
  const directory = useReferenceDirectory(session);
  return (
    <MessageMarkdown
      row={{
        id: "channel-description",
        authorId: "",
        createdAt: 0,
        channelId,
        content,
        mentions: [],
        participants: [],
        attachments: [],
        reactions: [],
        replyCount: 0,
      }}
      directory={directory}
      session={session}
      scope={scope}
      media={session.media}
      onOpenLink={onOpenLink}
      canOpenLink={canOpenLink}
    />
  );
}

/** NIP-MA: who decides this channel's membership, by their profile name. */
function MembershipAuthorityRow({
  pubkey,
  profiles,
}: {
  pubkey: string;
  profiles: ProfileQueries | undefined;
}) {
  const generation = useProfileGeneration(profiles);
  useEffect(() => {
    void generation;
    void profiles?.ensure([pubkey], "background").catch(() => {});
  }, [profiles, pubkey, generation]);
  const subscribe = useCallback(
    (listener: () => void) =>
      profiles ? profiles.subscribe(listener, [pubkey]) : () => {},
    [profiles, pubkey],
  );
  const profile = useSyncExternalStore(subscribe, () =>
    profiles?.snapshot().get(pubkey),
  );
  const key = abbreviatedPublicKey(pubkey) ?? pubkey;
  const name = profile && !profile.nameIsFallback ? profile.name : undefined;
  // A profile name is self-chosen; the key is what people pin it by.
  return (
    <PreferenceRow
      title="Membership"
      subtitle={name ? key : undefined}
      trailing={
        <span className={styles.settingsRowValue}>
          <span>Managed by {name || key}</span>
        </span>
      }
    />
  );
}

/** Shows who can access the channel; Members changes it for people who can edit. */
function AccessRow({
  access,
  canChange,
  onOpen,
}: {
  access: GeneralAccess;
  canChange: boolean;
  onOpen(trigger: HTMLButtonElement): void;
}) {
  const { label } = generalAccessOptions[access];
  return (
    <SettingsRow
      label="Access"
      value={label}
      valueIcon={
        access === "private" ? (
          <LockIcon size={14} aria-hidden="true" />
        ) : undefined
      }
      actionLabel="Change"
      onOpen={canChange ? onOpen : undefined}
    />
  );
}

/** Displays a setting and makes the whole row actionable when it can open a dialog. */
function SettingsRow({
  label,
  value,
  valueIcon,
  actionLabel,
  loading = false,
  onOpen,
}: {
  label: string;
  value: string;
  valueIcon?: ReactNode;
  actionLabel?: string | undefined;
  loading?: boolean | undefined;
  onOpen?: ((trigger: HTMLButtonElement) => void) | undefined;
}) {
  const trailing = (
    <span className={styles.settingsRowValue}>
      {valueIcon}
      <span>{value}</span>
      {onOpen && (
        <span className={styles.settingsRowChevron} aria-hidden="true">
          {loading ? (
            <CircleNotchIcon size={14} className="motion-safe:animate-spin" />
          ) : (
            <CaretRightIcon size={16} />
          )}
        </span>
      )}
    </span>
  );
  if (!onOpen) {
    return <PreferenceRow title={label} trailing={trailing} />;
  }
  return (
    <PreferenceRow
      title={label}
      loading={loading}
      aria-label={
        actionLabel
          ? `${actionLabel} ${label.toLowerCase()}`
          : `View ${label.toLowerCase()}`
      }
      aria-description={value}
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
      trailing={trailing}
    />
  );
}

function ChannelIdFooter({ id }: { id: string }) {
  const { copied, pending, copy, status } = useCopyFeedback();
  const [failed, setFailed] = useState(false);
  async function handleCopy() {
    setFailed(false);
    if ((await copy(() => writeClipboardText(id))) === "failed") {
      setFailed(true);
    }
  }
  return (
    <div className={styles.settingsFooter}>
      <Button
        variant="ghost"
        size="row"
        shape="control"
        aria-label="Copy channel id"
        aria-description={id}
        aria-haspopup="false"
        disabled={pending}
        focusableWhenDisabled
        onClick={() => void handleCopy()}
      >
        <span className={styles.settingsFooterContent}>
          <span className={styles.settingsFooterCopy}>
            <span>Channel ID</span>
            <span className={styles.settingsFooterValue}>{id}</span>
          </span>
          <span className={styles.settingsDetailIcon} aria-hidden="true">
            {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          </span>
        </span>
      </Button>
      {status}
      {failed && (
        <div className={styles.settingsFooterError}>
          <p role="alert" className="text-danger">
            Couldn’t copy channel ID. Copy it below or try again.
          </p>
          <code className={styles.settingsFooterFallback}>{id}</code>
        </div>
      )}
    </div>
  );
}
