import { ChannelHeaderIdentity, memberAccess } from "./ChannelHeaderIdentity";
import { useHeaderChannel } from "../../features/relay/listed-channel";
import {
  useVerifiedNames,
  withVerifiedNames,
} from "../../features/profiles/useVerifiedNames";
import { useProfileGeneration } from "../../features/relay/react";
import { agentUnavailable } from "../../features/agents/choices";
import { archiveHides } from "../../features/relay/identity-archives";
import { NeedsHistoryChoice } from "../../features/relay/direct-messages";
import { Button as BaseButton } from "@base-ui/react/button";
import referenceStyles from "../../shared/InlineReference.module.css";
import { SEARCH_MIN_CHARS } from "../../shared/search-debounce";
import { npubEncode } from "nostr-tools/nip19";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type RefObject,
} from "react";
import type { RelaySession } from "../../features/relay/session";
import type { Navigation } from "../../features/navigation/controller";
import type { Agents, Team } from "../../features/agents/service";
import { useAgentChoices } from "../../features/agents/use-choices";
import { AgentCommunityScope } from "../../features/agents/AgentCommunityScope";
import type { CommunityReader } from "../../features/communities/service";
import { communityPresentation } from "../../features/communities/community-icon";
import { buzzOpenUrl } from "../../features/navigation/buzz-links";
import { splitPartition } from "../../features/relay/partition";
import { useIdentityNames } from "../../features/identity-names/react";
import { usePresenceStatus } from "../../features/presence/react";
import { profileTarget } from "../../features/profiles/target";
import {
  otherVerifiedName,
  useNamePreference,
  verifiedLabel,
} from "../../features/profiles/name-preference";
import type { VerifiedProfile } from "../../features/relay/verified-profile";
import { peopleRelationships } from "../../features/profiles/relationships";
import { personKey, rankPeople } from "../../features/search/people-rank";
import {
  pickerText,
  readSearchUsage,
  recordChoice,
} from "../../features/search/usage";
import {
  matchPerson,
  matchTier,
  peopleSearch,
  normalizeName,
} from "../../features/search/person-match";
import { useSearchHighlight } from "../../features/search/use-search-highlight";
import styles from "./ChannelMembersDialog.module.css";
import { SoloOwnerAvatar, soloOwnerLabel } from "./ChatSharedMark";
import {
  authorizeMemberChange,
  type MemberChange,
} from "../../features/channel-members/administration-protocol";
import {
  canAddMembers,
  canAddToDirectMessage,
  canShareSoloChat,
} from "../../features/channel-members/members";
import { ownSolo, soloShareDisclosure } from "../../features/solo/labels";
import { soloChatLink } from "../../features/solo/share";
import {
  canonicalPublicKey,
  formatPublicKey,
  publicKeyLabels,
  typedPublicKey,
} from "../../shared/identity/public-key";
import { AlertDialog } from "../../shared/design-system/ui/AlertDialog";
import { Dialog } from "../../shared/design-system/ui/Dialog";
import { InlineHeader } from "../../shared/design-system/ui/Header";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { Button, type ButtonProps } from "../../shared/design-system/ui/Button";
import { SplitButton } from "../../shared/design-system/ui/SplitButton";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRoot,
  MenuTrigger,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
} from "../../shared/design-system/ui/Menu";
import { ChoiceRow } from "../../shared/design-system/ui/ChoiceRow";
import { Tabs } from "../../shared/design-system/ui/Tabs";
import { SearchField } from "../../shared/design-system/ui/SearchField";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { Tooltip } from "../../shared/design-system/ui/Tooltip";
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPopup,
} from "../../shared/design-system/ui/Popover";
import { NavigationItem } from "../../shared/design-system/ui/NavigationItem";
import {
  CircleNotchIcon,
  Filter2Icon,
  InfoIcon,
  UsersIcon,
} from "../../shared/design-system/icons";
import {
  MemberMenus,
  MemberRow,
  useMemberAdministration,
  memberAccessLabel,
} from "./MemberAdministration";
import type { MemberRole } from "../../features/channel-members/administration-protocol";
import { useMemberSearch } from "./useMemberSearch";
import { useMemberOwners } from "./useMemberOwners";
import { useSoloShare } from "./useSoloShare";
import {
  useReauthorizedRetry,
  useRecoverableRead,
} from "../../features/relay/RecoveryNotice";
import { ChannelGeneralAccess } from "./ChannelGeneralAccess";
import { avatarMedia } from "../../shared/avatar-source";
import { channelIcon, channelText } from "../../features/channels/channel-icon";
import { writeClipboardText } from "../../shared/clipboard";
import { messagePersonLink } from "../../features/direct-messages/message-person";

const INVITATION_GROUP_SIZE = 4;
const MEMBER_PAGE_SIZE = 50;
const accessFilterNames = (
  ["owner", "admin", "member", "guest", "writer"] as const
).map(memberAccessLabel);
const accessFilterLabel = (role: MemberRole | undefined) =>
  role === undefined || role === "unknown"
    ? undefined
    : memberAccessLabel(role);

const additionRoles = [
  {
    role: "member",
    label: "Participate",
    action: "Add to participate",
    description: "Send messages, reply, and react.",
  },
  {
    role: "guest",
    label: "View only",
    action: "Add with view-only access",
    description: "Read messages and threads.",
  },
  {
    role: "writer",
    label: "Post only",
    action: "Add with post-only access",
    description: "Send messages, reply, and react. Can't read the channel.",
  },
  {
    role: "admin",
    label: "Admin",
    action: "Add as admin",
    description: "Manage this channel and its members.",
  },
] as const;

/** Mounted rows share the same bounded presence owner as message bylines. */
function MemberAvatar({
  session,
  pubkey,
  name,
  picture,
  agent,
  descriptionId,
}: {
  session: RelaySession;
  pubkey: string;
  name: string;
  picture: string | undefined;
  agent: boolean;
  descriptionId: string;
}) {
  const presence = usePresenceStatus(session.presence, pubkey);
  return (
    <>
      <Avatar
        alt=""
        fallback={name}
        src={avatarMedia(picture, session.media)}
        size="default"
        shape={agent ? "squircle" : "circle"}
        statusBadge={presence === "unknown" ? undefined : presence}
      />
      <span className="sr-only" id={descriptionId}>
        {presence === "unknown" ? "" : `Presence: ${presence}`}
      </span>
    </>
  );
}

/** Query and loading changes must not rebuild unchanged row/menu trees. */
const MemberIdentityRow = memo(function MemberIdentityRow({
  session,
  channelId,
  place,
  pubkey,
  name,
  otherName,
  keyLabel,
  qualified,
  adding,
  picture,
  isAgent,
  profiled,
  roleLabel,
  archived,
  ownerName,
  verifiedOwner,
  onChange,
  target,
  clickable,
  ownerTarget,
  ownerClickable,
  descriptionId,
  input,
  focusedAdd,
  openProfile,
  onSendMessage,
  messagePending,
  add,
  busy,
  addDisabled,
  canAddWithRole,
  canGrantWriter,
  highlightId,
  highlighted,
  onHighlightMove,
}: {
  session: RelaySession;
  channelId: string;
  place: "chat" | "channel" | "DM";
  pubkey: string;
  name: string;
  /** The verified name `name` is not, shown beside it. */
  otherName: string | undefined;
  keyLabel: string | undefined;
  /** Another shown row has the same name; show the key so Add picks the right one. */
  qualified: boolean;
  adding: boolean;
  picture: string | undefined;
  isAgent: boolean;
  profiled: boolean;
  roleLabel: string | undefined;
  archived: boolean;
  ownerName: string;
  verifiedOwner: string | undefined;
  onChange(change: MemberChange): void;
  target: string | undefined;
  clickable: boolean;
  ownerTarget: string | undefined;
  ownerClickable: boolean;
  descriptionId: string;
  input: RefObject<HTMLElement | null>;
  focusedAdd: RefObject<{
    key: string;
    button: HTMLButtonElement;
  } | null>;
  openProfile(destination: string | undefined): boolean;
  onSendMessage: ((key: string) => Promise<void>) | undefined;
  messagePending: boolean;
  add(key: string, name: string): Promise<void>;
  busy: boolean;
  addDisabled: boolean;
  canAddWithRole: boolean;
  /** Offer writer only where the viewer may grant it in a real channel; rows offer it only to agents. */
  canGrantWriter: boolean;
  /** Set on rows the search highlight can choose. */
  highlightId?: string | undefined;
  highlighted?: boolean | undefined;
  onHighlightMove?: ((key: string, event: PointerEvent) => void) | undefined;
}) {
  const addButtonProps = {
    variant: "prominent",
    size: "xs",
    "aria-label": `Add ${name} (${keyLabel})`,
    "aria-disabled": busy || undefined,
    disabled: addDisabled,
    onBlur: (event) => {
      // Replacing a pending Add can blur without a destination. Keep its return
      // target; a deliberate move to another control retires it.
      if (
        event.relatedTarget &&
        focusedAdd.current?.button === event.currentTarget
      )
        focusedAdd.current = null;
    },
    onClick: (event) => {
      if (busy) return;
      if (document.activeElement === event.currentTarget)
        focusedAdd.current = { key: pubkey, button: event.currentTarget };
      void add(pubkey, name);
    },
    children: busy ? "Adding…" : "Add",
  } satisfies ButtonProps;
  const avatar = (
    <MemberAvatar
      session={session}
      pubkey={pubkey}
      name={name}
      picture={picture}
      agent={!!isAgent}
      descriptionId={descriptionId}
    />
  );
  const viewProfile = () => openProfile(target);
  const identity = (
    <div className={styles.profileContent}>
      {clickable && (
        <div className={styles.profileHitTarget}>
          <NavigationItem
            label=""
            icon={avatar}
            aria-label={`Open profile for ${name} (${keyLabel})${isAgent ? ", agent" : ""}${adding ? `, not in this ${place}` : roleLabel ? `, ${roleLabel}` : ""}${!adding && archived ? ", archived" : ""}`}
            aria-describedby={descriptionId}
            onClick={viewProfile}
          />
        </div>
      )}
      <div
        className={styles.staticProfile}
        data-profile-link={clickable || undefined}
      >
        {!clickable && avatar}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className={`${styles.name} min-w-0 text-body-sm`}>
              {name}
              {pubkey === session.viewer ? " (you)" : ""}
            </span>
            {otherName && (
              <span className="min-w-0 truncate text-caption text-subtle">
                {otherName}
              </span>
            )}
            {qualified && keyLabel && (
              <span className="shrink-0 text-caption text-subtle">
                {keyLabel}
              </span>
            )}
            {!adding && archived && (
              <span className="shrink-0 text-caption text-subtle">
                Archived
              </span>
            )}
          </span>
          {ownerName && (
            <span className={styles.manager}>
              {"Managed by "}
              {ownerClickable ? (
                <BaseButton
                  className={referenceStyles.link}
                  aria-label={`Open owner profile: ${ownerName}`}
                  onClick={() => openProfile(ownerTarget)}
                >
                  {ownerName}
                </BaseButton>
              ) : (
                ownerName
              )}
            </span>
          )}
        </span>
      </div>
    </div>
  );
  return (
    <MemberRow
      session={session}
      channelId={channelId}
      place={place}
      canGrantWriter={canGrantWriter && isAgent}
      pubkey={pubkey}
      name={name}
      agent={isAgent}
      profiled={profiled}
      verifiedOwner={verifiedOwner}
      onChange={onChange}
      returnFocus={input}
      onViewProfile={clickable ? viewProfile : undefined}
      onViewOwnerProfile={
        ownerClickable ? () => openProfile(ownerTarget) : undefined
      }
      onSendMessage={
        onSendMessage ? () => void onSendMessage(pubkey) : undefined
      }
      messagePending={messagePending}
      highlight={
        highlightId && onHighlightMove
          ? {
              id: highlightId,
              active: !!highlighted,
              onPointerMove: (event) => onHighlightMove(pubkey, event),
            }
          : undefined
      }
      invitationAction={
        adding ? (
          <div
            className={styles.addAction}
            data-split={canAddWithRole || undefined}
          >
            {canAddWithRole ? (
              <SplitButton
                {...addButtonProps}
                menuLabel={`Add ${name} (${keyLabel}) as`}
                menuDisabled={busy}
                menu={
                  <MenuGroup>
                    <MenuGroupLabel>Add as</MenuGroupLabel>
                    {additionRoles
                      .filter(
                        (option) =>
                          option.role !== "writer" ||
                          (canGrantWriter && isAgent),
                      )
                      .map((option) => (
                        <MenuItem
                          key={option.role}
                          onClick={() =>
                            onChange({
                              pubkey,
                              expectedRole: "absent",
                              role: option.role,
                            })
                          }
                        >
                          <ChoiceRow
                            label={option.label}
                            description={option.description}
                          />
                        </MenuItem>
                      ))}
                  </MenuGroup>
                }
              />
            ) : (
              <Button {...addButtonProps} />
            )}
          </div>
        ) : undefined
      }
    >
      {identity}
    </MemberRow>
  );
});

type MemberNavigation = {
  /** Leaves Members for a DM, or a New message draft, by link. */
  onOpenMessage?: ((link: string) => boolean) | undefined;
  canOpenLink?: ((target: string) => boolean) | undefined;
  onOpenLink?:
    | ((target: string, returnFocus?: HTMLElement) => boolean)
    | undefined;
};

/** The header entry point to a conversation's access dialog. */
export function ChannelMembersButton({
  session,
  channelId,
  canOpenLink,
  onOpenLink,
  onOpenMessage,
  presentation,
  agents,
  communities,
  navigator,
  signal,
  owner,
  label = "Access",
  conversationName,
}: {
  session: RelaySession;
  channelId: string;
  label?: string;
  conversationName?: string;
  /** Someone else's Solo chat names its owner on the Access control. */
  owner?: { name: string; picture?: string | undefined } | undefined;
  agents?: Agents | undefined;
  communities?: CommunityReader | undefined;
  navigator?: Navigation | undefined;
  signal?: AbortSignal | undefined;
  presentation?:
    | { open: boolean; onOpenChange(open: boolean): void }
    | undefined;
} & MemberNavigation) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = presentation ? presentation.open : localOpen;
  const setOpen = presentation ? presentation.onOpenChange : setLocalOpen;
  const trigger = useRef<HTMLButtonElement>(null);
  const access = useHeaderChannel(session.channels, channelId, memberAccess);
  return (
    <>
      {conversationName !== undefined ? (
        <ChannelHeaderIdentity
          ref={trigger}
          session={session}
          channelId={channelId}
          name={conversationName}
          access={access}
          detail={owner && soloOwnerLabel(owner)}
          aria-expanded={open}
          onClick={() => setOpen(true)}
        />
      ) : (
        <IconButton
          ref={trigger}
          size="sm"
          aria-label={owner ? `${label}, ${soloOwnerLabel(owner)}` : label}
          title={owner ? soloOwnerLabel(owner) : label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          icon={
            owner ? (
              <SoloOwnerAvatar owner={owner} />
            ) : (
              <UsersIcon size="1rem" aria-hidden="true" />
            )
          }
        />
      )}
      {open && (
        <ChannelMembersDialog
          key={channelId}
          session={session}
          channelId={channelId}
          canOpenLink={canOpenLink}
          onOpenLink={onOpenLink}
          onOpenMessage={onOpenMessage}
          navigator={navigator}
          communities={communities}
          signal={signal}
          {...(agents ? { agents } : {})}
          close={() => setOpen(false)}
          trigger={trigger}
        />
      )}
    </>
  );
}

/** Members are shared relay truth; only search and in-progress presentation belong to this dialog. */
const noTeams = () => () => {};
const noSnapshot = () => undefined;

/** A team of the owner's agents, added to the channel with one button. */
function TeamRow({
  team,
  names,
  busy,
  disabled,
  onAdd,
}: {
  team: Team;
  /** The members not yet in the channel. */
  names: readonly string[];
  busy: boolean;
  disabled: boolean;
  onAdd(): void;
}) {
  return (
    <li className={styles.member}>
      <div className={styles.profileContent}>
        <div className={styles.staticProfile}>
          <Avatar alt="" fallback={team.name} size="small" shape="squircle" />
          <span className="min-w-0 flex-1">
            <span className={`${styles.name} text-body-sm`}>{team.name}</span>
            <span className="block truncate text-caption text-subtle">
              {names.join(", ")}
            </span>
          </span>
        </div>
      </div>
      <span className={styles.addAction}>
        <Button
          variant="prominent"
          size="xs"
          aria-label={`Add team ${team.name}`}
          aria-disabled={busy || undefined}
          disabled={disabled}
          onClick={() => {
            if (!busy) onAdd();
          }}
        >
          {busy ? "Adding…" : "Add team"}
        </Button>
      </span>
    </li>
  );
}

/** Whether removing `control` took the focus with it. Removal emits no blur and
 * leaves the body focused, so focus anywhere else was moved there since. */
function lostFocus(control: HTMLElement) {
  return !control.isConnected && document.activeElement === document.body;
}

/** Supported props for installed plugins reusing the host member picker. */
export type ChannelMembersDialogProps = {
  session: RelaySession;
  channelId: string;
  close(): void;
  trigger: RefObject<HTMLElement | null>;
  title?: string;
  description?: string;
  /** Heading and accessible name for search results that are not members. */
  nonMemberLabel?: string;
  /** A feature may retain stricter access policy while reusing the member picker. */
  memberActions?: {
    canAdd: boolean;
    pending: boolean;
    change(change: MemberChange, signal: AbortSignal): Promise<void>;
  };
  /** Replaces host General access; null hides it. */
  accessSettings?: React.ReactNode;
  /** Copy destination. Plugin-managed pickers hide Copy link when omitted. */
  shareLink?: string;
};

/** Host navigation and visit lifetimes stay outside the plugin contract. */
type HostChannelMembersDialogProps = ChannelMembersDialogProps & {
  agents?: Agents;
  communities?: CommunityReader | undefined;
  navigator?: Navigation | undefined;
  /** The visit that opened this dialog; leaving it retires late results. */
  signal?: AbortSignal | undefined;
  /** Opened as its own navigation visit, so Back closes it; local opens are not. */
  visit?: boolean;
} & MemberNavigation;

export function ChannelMembersDialog({
  session,
  channelId,
  close,
  trigger,
  title,
  description,
  nonMemberLabel,
  memberActions,
  accessSettings,
  shareLink,
  canOpenLink,
  onOpenLink,
  onOpenMessage,
  agents,
  communities,
  navigator,
  signal,
  visit = false,
}: HostChannelMembersDialogProps) {
  const [changingMember, setChangingMember] = useState(false);
  const changeInFlight = useRef<AbortSignal | undefined>(undefined);
  const memberPending = !!memberActions?.pending || changingMember;
  const presenceId = useId();
  const openingDestination = useRef(false);
  const messagePending = useRef(false);
  const [openingMessage, setOpeningMessage] = useState(false);
  const [messageError, setMessageError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const apply = useRef<HTMLButtonElement>(null);
  const [changeError, setChangeError] = useState<{
    session: RelaySession;
    channelId: string;
    message: string;
  }>();
  const [intent, setIntent] = useState<{
    session: RelaySession;
    channelId: string;
    change: MemberChange;
    /** The list's offset when the change was chosen; the step replaces it. */
    scrollTop: number;
  }>();
  const shownIntent =
    intent?.session === session && intent.channelId === channelId
      ? intent
      : undefined;
  const selection = shownIntent?.change;
  const scrollport = useRef<HTMLElement>(null);
  const memberTabs = useRef<HTMLDivElement>(null);
  // Set when the step is left by confirming. That member's Actions are then
  // watched until its row leaves and until the change settles.
  const confirmed = useRef(false);
  const handOff = useRef<{
    button: HTMLElement;
    at: number;
    /** The members beside it in the whole list, not only the shown page. */
    next?: string | undefined;
    before?: string | undefined;
  }>(undefined);
  // Every listed member in order, across pages, for a removal's hand-off.
  const listedMembers = useRef<readonly string[]>([]);
  const keepInView = useRef<{ button: HTMLElement; scrollTop: number }>(
    undefined,
  );
  const chooseChange = useCallback(
    (change: MemberChange) => {
      if (memberPending) return;
      setChangeError(undefined);
      confirmed.current = false;
      setIntent({
        session,
        channelId,
        change,
        scrollTop: scrollport.current?.scrollTop ?? 0,
      });
    },
    [session, channelId, memberPending],
  );
  const lastShown = useRef(shownIntent);
  // Before paint: the returning list keeps its offset and focuses the
  // member's Actions. An addition's person has no member row, so it returns
  // to Search, as does another session's or channel's list.
  useLayoutEffect(() => {
    const previous = lastShown.current;
    if (shownIntent === previous) return;
    lastShown.current = shownIntent;
    if (shownIntent) {
      // Enter confirms reversible changes; removal and transfer start on Cancel.
      (shownIntent.change.role !== "remove" &&
      shownIntent.change.role !== "owner" &&
      !apply.current?.disabled
        ? apply.current
        : cancel.current
      )?.focus();
      return;
    }
    const list = scrollport.current;
    if (
      !list ||
      previous?.session !== session ||
      previous.channelId !== channelId
    ) {
      input.current?.focus();
      return;
    }
    list.scrollTop = previous.scrollTop;
    const actions = [...list.querySelectorAll<HTMLElement>("[data-member]")];
    const at = actions.findIndex(
      (item) => item.dataset.member === previous.change.pubkey,
    );
    const button = actions[at];
    (button ?? input.current)?.focus();
    if (button && confirmed.current) {
      const order = listedMembers.current;
      const index = order.indexOf(previous.change.pubkey);
      handOff.current = {
        button,
        at,
        next: index < 0 ? undefined : order[index + 1],
        before: index < 0 ? undefined : order[index - 1],
      };
      keepInView.current = { button, scrollTop: list.scrollTop };
    }
  }, [shownIntent, session, channelId]);
  // A removed row takes its focused Actions with it. Hand off to the member
  // after it, the one before, or Search. Neighbours are found by identity, so
  // a removal that empties the last page lands on the previous page's last
  // member rather than its first; index is the fallback for unlisted rows.
  useLayoutEffect(() => {
    const previous = handOff.current;
    if (!previous || previous.button.isConnected) return;
    handOff.current = undefined;
    if (!lostFocus(previous.button)) return;
    const actions = [
      ...(scrollport.current?.querySelectorAll<HTMLElement>("[data-member]") ??
        []),
    ];
    const shown = (pubkey: string | undefined) =>
      pubkey === undefined
        ? undefined
        : actions.find((item) => item.dataset.member === pubkey);
    (
      shown(previous.next) ??
      shown(previous.before) ??
      actions[previous.at] ??
      actions[previous.at - 1] ??
      input.current
    )?.focus();
  });
  const focusedAdd = useRef<{ key: string; button: HTMLButtonElement } | null>(
    null,
  );
  const expandedFocus = useRef<{
    rowId: string;
    button: HTMLButtonElement;
  } | null>(null);
  // Keyboard expansion can remove its focused control. Hand off after the rows
  // mount, without overriding a surviving button or an intentional focus move.
  useLayoutEffect(() => {
    const previous = expandedFocus.current;
    expandedFocus.current = null;
    if (previous && lostFocus(previous.button))
      document
        .getElementById(previous.rowId)
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
  });
  // A late archive list moves archived members to the Archived group, which
  // remounts a focused row. Its control leaves without a blur, so focus falls
  // to the dialog or the body. Hand off to the selected tab, group heading or Search,
  // unless focus has moved on to another control.
  const listFocus = useRef<{ control: HTMLElement; group: string }>(undefined);
  useLayoutEffect(() => {
    const previous = listFocus.current;
    const list = scrollport.current;
    if (!previous || previous.control.isConnected) return;
    listFocus.current = undefined;
    const active = document.activeElement;
    if (!list || (active && !active.contains(list))) return;
    const tab = memberTabs.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    if (tab) {
      tab.focus();
      return;
    }
    (
      document.getElementById(`${presenceId}-${previous.group}-page`) ??
      input.current
    )?.focus({ preventScroll: true });
  });
  const lifetime = useRef<AbortController>(undefined);
  const [query, setQuery] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<string>();
  const [selectedAccess, setSelectedAccess] = useState("All");
  const [directAdditions, setDirectAdditions] = useState<
    Record<string, { pending: boolean; error?: string }>
  >({});
  const directPending = useRef(new Set<string>());
  const additions = useSyncExternalStore(
    session.memberAdditions.subscribe,
    session.memberAdditions.snapshot,
    session.memberAdditions.snapshot,
  ).filter((item) => item.channelId === channelId);
  const busy = new Set([
    ...additions.filter((item) => item.pending).map((item) => item.pubkey),
    ...Object.keys(directAdditions).filter(
      (key) => directAdditions[key]?.pending,
    ),
  ]);
  // One alert per reason: a refused team add names its members together.
  // Solo agents and DM additions join directly, one at a time, so each keeps
  // its own Retry.
  const refusals = new Map<string, { error: string; keys: string[] }>();
  const refuse = (group: string, error: string, key: string) => {
    const item = refusals.get(group) ?? { error, keys: [] };
    item.keys.push(key);
    refusals.set(group, item);
  };
  // Retained host recovery stays with its owner, including uncertain receipts.
  if (!memberActions) {
    for (const item of additions)
      if (item.error) refuse(item.error, item.error, item.pubkey);
    for (const [key, item] of Object.entries(directAdditions))
      if (item.error) refuse(key, item.error, key);
  }
  const [notice, setNotice] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const copyFailure = copyStatus && copyStatus !== "Link copied";
  const [rosterReadError, setRosterReadError] = useState("");
  // The raw failure of a roster or names read, beside its message: recovery
  // owns a connectivity failure, so the dialog shows its message and Retry
  // only for the failures recovery does not retry.
  const [rosterFailure, setRosterFailure] = useState<unknown>();
  const [nameError, setNameError] = useState("");
  const [nameFailure, setNameFailure] = useState<unknown>();
  const [nameAttempt, setNameAttempt] = useState(0);
  const [rosterReading, setRosterReading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [namesSettledFor, setNamesSettledFor] = useState<{
    session: RelaySession;
    memberKey: string;
  }>();
  const [agentsBusy, setAgentsBusy] = useState(false);
  const list = useSyncExternalStore(
    session.channels.subscribeList,
    session.channels.list,
    session.channels.list,
  );
  const profiles = useSyncExternalStore(
    session.profiles.subscribe,
    session.profiles.snapshot,
    session.profiles.snapshot,
  );
  const archives = useSyncExternalStore(
    session.archives.subscribe,
    session.archives.snapshot,
    session.archives.snapshot,
  );
  const agentChoices = useAgentChoices(session, true, true);
  const communitySnapshot = useSyncExternalStore(
    communities?.subscribe ?? noTeams,
    communities?.snapshot ?? noSnapshot,
  );
  const community = useMemo(() => {
    const origin = splitPartition(session.scope)?.communityOrigin;
    if (!origin || origin === "offline") return undefined;
    try {
      return communityPresentation(origin, communitySnapshot?.memberships);
    } catch {
      // An unscoped/offline reader has no community presentation to show.
      return undefined;
    }
  }, [session.scope, communitySnapshot?.memberships]);
  const agentsSnapshot = useSyncExternalStore(
    agents?.subscribe ?? noTeams,
    agents?.snapshot ?? noSnapshot,
    agents?.snapshot ?? noSnapshot,
  );
  const resolveName = useIdentityNames(session.names);
  const channel =
    list.channels.find((item) => item.id === channelId) ??
    session.channels.get?.(channelId);
  const solo = channel?.channelType === "solo";
  const dm = channel?.channelType === "dm";
  const place = solo ? "chat" : dm ? "DM" : "channel";
  // The relay's moderation DM carries its notices; no one joins it.
  const moderationDm =
    dm &&
    !!session.relayAuthor &&
    !!channel?.members?.includes(session.relayAuthor);
  const nonMemberHeading =
    nonMemberLabel?.trim() ||
    (memberActions ? "Not yet added" : `Not in this ${place}`);
  const readOnlyAccess =
    channel?.viewerRole === "guest" ||
    (channel?.readOnly && channel.joinRole === "guest");
  const soloSharing = solo && !channel?.readOnly && !readOnlyAccess;
  const share = useSoloShare({
    session,
    navigator,
    channelId,
    enabled: soloSharing,
    signal,
    query,
    close,
  });
  // A Solo owner adds agents directly; people join through sharing.
  const canAddSoloAgents =
    ownSolo(channel, session.viewer) &&
    canShareSoloChat(session, channel) &&
    session.channelWrites.available;
  const canAddPeople = solo
    ? share.eligible
    : dm
      ? canAddToDirectMessage(session, channel)
      : canAddMembers(session, channel);
  const generalAccess =
    channel &&
    (solo ||
      channel.channelType === "stream" ||
      channel.channelType === "forum") &&
    !channel.cached &&
    !channel.archived &&
    (channel.readOnly || session.channelDetails.available);
  // Sharing verifies joined Solo rosters; read-only previews use ordinary 39002 reads.
  const rosterBusy = soloSharing
    ? share.rosterState === "loading"
    : rosterReading;
  const rosterError = soloSharing
    ? share.rosterState === "error"
      ? share.rosterError
      : ""
    : rosterReadError;
  const text = query.trim();
  // Fold the query once per render, not once per member name.
  const folded = [...normalizeName(query)];
  const nameMatches = (name: string | undefined) =>
    !!name && matchTier(name, folded, peopleSearch) !== undefined;
  // Npubs of this roster: seed the roster-local map from the shared
  // canonicalPublicKey cache on first lookup so large rosters stay cached
  // locally even after exceeding the shared cache's bound.
  const npubs = useMemo(() => new Map<string, string>(), []);
  const npubOf = (key: string) => {
    let npub = npubs.get(key);
    if (npub === undefined) {
      npub = canonicalPublicKey(key) ?? npubEncode(key);
      npubs.set(key, npub);
    }
    return npub;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new query or explicit refresh rereads stored choice/visit scores.
  const usage = useMemo(
    () => readSearchUsage(session.scope),
    [session.scope, text, refresh],
  );
  const [invitationPage, setInvitationPage] = useState({
    text,
    revealRelay: false,
    groupSizes: {} as Record<string, number>,
  });
  if (invitationPage.text !== text)
    setInvitationPage({
      text,
      revealRelay: false,
      groupSizes: {},
    });
  // biome-ignore lint/correctness/useExhaustiveDependencies: destination changes retire addition notices.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    changeInFlight.current = undefined;
    setChangingMember(false);
    setAgentsBusy(false);
    setDirectAdditions({});
    directPending.current = new Set();
    messagePending.current = false;
    setOpeningMessage(false);
    setMessageError("");
    return () => {
      controller.abort();
      lifetime.current = undefined;
    };
  }, [session, channelId]);
  // A roster refused while signed out reads again once sign-in lands.
  const reauthorized = useReauthorizedRetry(session.recovery, () =>
    setRefresh((value) => value + 1),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh explicitly retries the roster read.
  useEffect(() => {
    void session.archives.ensure();
    if (soloSharing) return;
    let current = true;
    setRosterReading(true);
    setRosterReadError("");
    setRosterFailure(undefined);
    const failed = reauthorized.begin();
    void session
      .read([{ kinds: [39002], "#d": [channelId], limit: 1 }], { fresh: true })
      .then(
        (events) => {
          if (
            current &&
            !events.some(
              (event) =>
                event.kind === 39002 &&
                event.tags.some(
                  ([tag, value]) => tag === "d" && value === channelId,
                ),
            )
          )
            setRosterReadError(
              "The member list could not be confirmed. Try again.",
            );
        },
        (error) => {
          if (!current) return;
          setRosterReadError("The member list could not load. Try again.");
          setRosterFailure(error);
          failed(error);
        },
      )
      .finally(() => {
        if (current) setRosterReading(false);
      });
    return () => {
      current = false;
    };
  }, [session, channelId, refresh, soloSharing]);
  const memberKey = useMemo(
    () => channel?.members?.join(":") ?? "",
    [channel?.members],
  );
  const largeRoster = (channel?.members?.length ?? 0) > MEMBER_PAGE_SIZE;
  // A General access change also changes who may grant writer.
  const administration = useMemberAdministration(
    session,
    channelId,
    `${memberKey}|${channel?.visibility ?? ""}`,
    !!channel && !channel.cached,
  );
  const canAdd =
    (canAddPeople || canAddSoloAgents) &&
    (!memberActions ||
      (memberActions.canAdd &&
        administration.status === "ready" &&
        administration.authority.canManage));
  if (
    administration.operation?.change.expectedRole === "absent" &&
    administration.operation.status === "pending"
  )
    busy.add(administration.operation.change.pubkey);
  const profileGeneration = useProfileGeneration(session.profiles);
  const namesBusy =
    namesSettledFor?.session !== session ||
    namesSettledFor?.memberKey !== memberKey;
  // Reopen immediately only when the session already has a resolved presentation.
  // This is a reveal latch, not a second roster/profile/permission cache.
  const [revealedFor, setRevealedFor] = useState(() =>
    channel &&
    !channel.cached &&
    channel.channelType !== "solo" &&
    (administration.status === "ready" || administration.status === "error") &&
    (channel.members ?? []).every((key) => profiles.has(key))
      ? session
      : undefined,
  );
  const rolesSettled =
    administration.status === "ready" ||
    administration.status === "error" ||
    !channel ||
    channel.cached;
  useEffect(() => {
    // The authority hook may have started a new roster's read in this effect
    // flush. Do not reveal using the previous render's settled role snapshot.
    const status = session.memberAdministration.snapshot(channelId).status;
    if (
      !rosterBusy &&
      (!namesBusy || largeRoster) &&
      rolesSettled &&
      status !== "loading"
    )
      setRevealedFor(session);
  }, [session, channelId, rosterBusy, namesBusy, largeRoster, rolesSettled]);
  const initialLoading = revealedFor !== session;
  // Opening the dialog starts these reads by itself. Each failure that is a
  // connectivity failure joins session recovery, which retries it and fills
  // the dialog in; the recovery notice is the one report, so the dialog
  // hides that failure's message and the shared Retry.
  const rosterRead = useRecoverableRead(
    session.recovery,
    {
      status: rosterReading
        ? "loading"
        : rosterFailure === undefined
          ? "ready"
          : "error",
      error: rosterFailure,
    },
    () => setRefresh((value) => value + 1),
  );
  const namesRead = useRecoverableRead(
    session.recovery,
    {
      status:
        nameFailure !== undefined ? "error" : namesBusy ? "loading" : "ready",
      error: nameFailure,
    },
    () => setNameAttempt((value) => value + 1),
  );
  const adminRead = useRecoverableRead(
    session.recovery,
    {
      status: administration.status,
      error: administration.error,
      transient: administration.transient,
    },
    () => void session.memberAdministration.refresh(channelId).catch(() => {}),
  );
  // The agent inventory and the archive list also load when the dialog opens.
  const agentsRead = useRecoverableRead(
    session.recovery,
    {
      status: agentChoices.error
        ? agentChoices.pending
          ? "loading"
          : "error"
        : agentChoices.status,
      error: agentChoices.error,
      transient: agentChoices.transient,
    },
    () => void session.agentChoices.refresh(),
  );
  const archivesRead = useRecoverableRead(
    session.recovery,
    {
      status: archives.status,
      error: archives.error,
      transient: archives.transient,
    },
    () => void session.archives.refresh(),
  );
  const agentsFailed = Boolean(agentChoices.error) && !agentsRead.quiet;
  const archivesFailed = archives.status === "error" && !archivesRead.quiet;
  const rosterShown = rosterError && !(rosterRead.quiet && !soloSharing);
  const namesShown = nameError && !namesRead.quiet;
  const known = useMemo(
    () =>
      new Map(agentChoices.identities.map((agent) => [agent.pubkey, agent])),
    [agentChoices.identities],
  );
  const search = useMemberSearch(
    session,
    query,
    canAddPeople || (largeRoster && !solo && channel?.channelType !== "dm"),
  );
  // Searched people the community verified carry their verified names.
  const searchVerified = useVerifiedNames(session, search.people, {
    key: query,
    settled: !search.loading,
  });
  const preference = useNamePreference();
  const searchPeople = useMemo(
    () =>
      withVerifiedNames(search.people, searchVerified, profiles, preference),
    [search.people, searchVerified, profiles, preference],
  );
  const searchProfiles = useMemo(
    () => new Map(searchPeople.map((person) => [person.pubkey, person])),
    [searchPeople],
  );
  const members = useMemo(
    () => new Set(channel?.members ?? []),
    [channel?.members],
  );
  const verifiedOf = (key: string): VerifiedProfile | undefined =>
    profiles.get(key)?.verified ?? searchVerified.get(key);
  const pageLabel = (verified: VerifiedProfile | undefined) =>
    verified && verifiedLabel(verified, preference);
  const otherName = (key: string) => {
    const verified = verifiedOf(key);
    return (
      verified &&
      otherVerifiedName(verifiedLabel(verified, preference), verified)
    );
  };
  const pageVerified = (key: string) =>
    profiles.get(key)?.verified ? undefined : searchVerified.get(key);
  const label = (key: string, fallback?: string) =>
    // A name verified for this search is the label where the shared profiles
    // show another, so the row reads as Command-K and mentions do.
    pageLabel(pageVerified(key)) ??
    resolveName(
      key,
      profiles.get(key)?.name ??
        searchProfiles.get(key)?.name ??
        fallback ??
        known.get(key)?.name ??
        formatPublicKey(key) ??
        "Unknown member",
    );
  // A whole key or npub, with or without `nostr:`, finds its owner.
  const typedKey = typedPublicKey(text);
  const lowerText = text.toLowerCase();
  const npubPossible = /^[0-9a-z]+$/.test(lowerText);
  const hasSpace = lowerText.includes(" ");
  // Filters every roster identity using its currently available label.
  const matches = (key: string, lowerName: string) => {
    if (!text || key === typedKey) return true;
    const sp = searchProfiles.get(key);
    if (sp) {
      if (nameMatches(sp.name) || nameMatches(sp.username)) return true;
      if (sp.profileNames?.some(nameMatches)) return true;
    }
    const verified = verifiedOf(key);
    if (
      verified &&
      (nameMatches(verified.displayName) ||
        nameMatches(verified.username) ||
        nameMatches(verified.fullName))
    )
      return true;
    if (lowerName.includes(lowerText) || key.includes(lowerText)) return true;
    if (npubPossible) return npubOf(key).includes(lowerText);
    if (hasSpace)
      return `${lowerName} ${key} ${npubOf(key)}`.includes(lowerText);
    return false;
  };
  // People to add use the shared name rule, like the relay's people page.
  const addable = (key: string, ...names: (string | undefined)[]) =>
    key === typedKey || names.some(nameMatches);
  // Label once per member: a fallback label bech32-encodes the key, too costly
  // to repeat for every member of a large roster on each render. Effects and
  // subscriptions render the dialog several times per keystroke; relabel only
  // when a member or an input of `label` changes: `profiles`, `searchVerified`,
  // `preference`, `searchProfiles`, `known` and `resolveName`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listed above.
  const memberLabels = useMemo(
    () => new Map((channel?.members ?? []).map((key) => [key, label(key)])),
    [
      channel?.members,
      profiles,
      searchProfiles,
      searchVerified,
      known,
      preference,
      resolveName,
    ],
  );
  const memberLabelsLower = useMemo(() => {
    const lowered = new Map<string, string>();
    for (const [key, value] of memberLabels)
      lowered.set(key, value.toLowerCase());
    return lowered;
  }, [memberLabels]);
  const memberLabel = (key: string) => memberLabels.get(key) ?? label(key);
  // Sort again only when a member or label actually changes, not on every
  // render (each filter keystroke or page change).
  const sortedMembersRef = useRef<
    { labels: Map<string, string>; sorted: string[] } | undefined
  >(undefined);
  const currentMembers = useMemo(() => {
    const prev = sortedMembersRef.current;
    if (prev && prev.labels.size === memberLabels.size) {
      let same = true;
      for (const [k, v] of memberLabels) {
        if (prev.labels.get(k) !== v) {
          same = false;
          break;
        }
      }
      if (same) return prev.sorted;
    }
    const collator = new Intl.Collator();
    const sorted = [...memberLabels.entries()]
      .sort(
        ([a, x], [b, y]) =>
          collator.compare(x, y) || (a < b ? -1 : a > b ? 1 : 0),
      )
      .map(([key]) => key);
    sortedMembersRef.current = { labels: memberLabels, sorted };
    return sorted;
  }, [memberLabels]);
  const roles = administration.authority.roles;
  const accessOf = (key: string) => accessFilterLabel(roles[key]);
  // Count once per roster or role change, not on every filter keystroke,
  // which would label a large roster once per access level.
  const accessGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of currentMembers) {
      const name = accessFilterLabel(roles[key]);
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return accessFilterNames
      .map((name) => ({ name, count: counts.get(name) ?? 0 }))
      .filter((group) => group.count > 0);
  }, [currentMembers, roles]);
  const accessFilter =
    query.length === 0 &&
    (administration.status === "loading" ||
      (accessGroups.length > 1 &&
        accessGroups.some((group) => group.name === selectedAccess)))
      ? selectedAccess
      : "All";
  if (
    !initialLoading &&
    administration.status !== "loading" &&
    selectedAccess !== accessFilter
  )
    setSelectedAccess(accessFilter);
  const currentGroups = useMemo(
    () =>
      ["People", "Agents"].map((name) => {
        const keys = currentMembers.filter((key) => {
          const group =
            known.has(key) || profiles.get(key)?.isAgent ? "Agents" : "People";
          return group === name;
        });
        return {
          name,
          count: keys.length,
          keys,
        };
      }),
    [currentMembers, known, profiles],
  );
  // Optional profile updates change labels, not the identities being browsed.
  // Reopening or refreshing takes a new paging order. Live roster changes
  // retain surviving identities and append new members in their current order.
  const [memberOrder, setMemberOrder] = useState({
    session,
    channelId,
    memberKey,
    refresh,
    initialLoading,
    groups: currentGroups,
  });
  const resetOrder =
    memberOrder.session !== session ||
    memberOrder.channelId !== channelId ||
    memberOrder.refresh !== refresh ||
    memberOrder.initialLoading !== initialLoading;
  const orderedGroups =
    resetOrder || !largeRoster
      ? currentGroups
      : memberOrder.memberKey !== memberKey
        ? (() => {
            const previousMembers = new Set(
              memberOrder.groups.flatMap((group) => group.keys),
            );
            return memberOrder.groups.map((group) => {
              const keys = [
                ...group.keys.filter((key) => members.has(key)),
                ...(
                  currentGroups.find((current) => current.name === group.name)
                    ?.keys ?? []
                ).filter((key) => !previousMembers.has(key)),
              ];
              return { ...group, keys, count: keys.length };
            });
          })()
        : memberOrder.groups;
  if (resetOrder || memberOrder.memberKey !== memberKey)
    setMemberOrder({
      session,
      channelId,
      memberKey,
      refresh,
      initialLoading,
      groups: orderedGroups,
    });
  const isArchived = (key: string) =>
    archiveHides(session.archives, key, session.viewer);
  const baseGroups = largeRoster ? orderedGroups : currentGroups;
  // Partition archived members once per roster/archive change rather than twice
  // per filter keystroke.
  // biome-ignore lint/correctness/useExhaustiveDependencies: archives and viewer are the inputs of archiveHides.
  const partitionedGroups = useMemo(() => {
    const archived: string[] = [];
    const active = baseGroups.map((group) => {
      const keys: string[] = [];
      for (const key of group.keys) {
        if (archiveHides(session.archives, key, session.viewer))
          archived.push(key);
        else keys.push(key);
      }
      return { name: group.name, keys };
    });
    return [...active, { name: "Archived", keys: archived }];
  }, [baseGroups, archives, session.viewer]);
  // Filters every member: redo it only when the roster, the query or an input
  // of the filters changes, not on each of the several renders effects cause
  // per keystroke. `matches` reads the query, `searchProfiles`, `profiles` and
  // `searchVerified`; `memberLabelsLower` holds each member's lowercased label;
  // `accessOf` reads `roles`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listed above.
  const groups = useMemo(
    () =>
      partitionedGroups.map((group) => ({
        name: group.name,
        count: group.keys.length,
        keys:
          !text && accessFilter === "All"
            ? group.keys
            : group.keys.filter(
                (key) =>
                  matches(
                    key,
                    memberLabelsLower.get(key) ??
                      memberLabel(key).toLowerCase(),
                  ) &&
                  (accessFilter === "All" || accessOf(key) === accessFilter),
              ),
      })),
    [
      partitionedGroups,
      query,
      searchProfiles,
      profiles,
      searchVerified,
      memberLabelsLower,
      accessFilter,
      roles,
    ],
  );
  const narrowed = text.length > 0 || accessFilter !== "All";
  const presentGroups = groups.filter((group) => group.count > 0);
  const memberGroup = presentGroups.some(
    (group) => group.name === selectedGroup,
  )
    ? selectedGroup
    : presentGroups[0]?.name;
  if (
    !initialLoading &&
    administration.status !== "loading" &&
    !agentChoices.pending &&
    selectedGroup !== memberGroup
  )
    setSelectedGroup(memberGroup);
  const showTabs = !initialLoading && presentGroups.length > 1;
  const accessChoices = rolesSettled && accessGroups.length > 1;
  const filterSummary = accessFilter;
  const filteredGroups = useMemo(
    () =>
      groups.filter(
        (group) => group.name === memberGroup && group.keys.length > 0,
      ),
    [groups, memberGroup],
  );
  const panelGroups = showTabs ? presentGroups : filteredGroups;
  const listedOrder = useMemo(
    () => filteredGroups.flatMap((group) => group.keys),
    [filteredGroups],
  );
  useLayoutEffect(() => {
    listedMembers.current = listedOrder;
  }, [listedOrder]);
  const [memberPages, setMemberPages] = useState({
    text,
    accessFilter,
    pages: {} as Record<string, number>,
  });
  let pages =
    memberPages.text === text && memberPages.accessFilter === accessFilter
      ? memberPages.pages
      : {};
  for (const group of groups) {
    const lastPage = Math.max(
      0,
      Math.ceil(group.keys.length / MEMBER_PAGE_SIZE) - 1,
    );
    if ((pages[group.name] ?? 0) > lastPage)
      pages = { ...pages, [group.name]: lastPage };
  }
  if (pages !== memberPages.pages)
    setMemberPages({ text, accessFilter, pages });
  const pendingMemberPage = useRef<string | null>(null);
  useLayoutEffect(() => {
    const group = pendingMemberPage.current;
    if (group === null) return;
    pendingMemberPage.current = null;
    const target = document.getElementById(`${presenceId}-${group}-page`);
    target?.focus({ preventScroll: true });
    if (!showTabs) {
      target?.parentElement?.scrollIntoView({ block: "start" });
      return;
    }
    const list = scrollport.current;
    if (list && target)
      list.scrollTop = Math.floor(
        list.scrollTop +
          target.getBoundingClientRect().top -
          list.getBoundingClientRect().top,
      );
  });
  const changeMemberPage = (group: string, page: number) => {
    pendingMemberPage.current = group;
    setMemberPages({
      text,
      accessFilter,
      pages: { ...pages, [group]: page },
    });
  };
  const profileKey = !largeRoster
    ? memberKey
    : groups
        .flatMap((group) => {
          const page = Math.min(
            pages[group.name] ?? 0,
            Math.ceil(group.keys.length / MEMBER_PAGE_SIZE) - 1,
          );
          return group.keys.slice(
            page * MEMBER_PAGE_SIZE,
            (page + 1) * MEMBER_PAGE_SIZE,
          );
        })
        .join(":");
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh retries missing names with the other dialog reads; a purge generation rereads.
  useEffect(() => {
    let current = true;
    setNameError("");
    setNameFailure(undefined);
    setNamesSettledFor(undefined);
    void session.profiles
      .ensure(
        profileKey ? profileKey.split(":") : [],
        largeRoster ? "background" : "foreground",
      )
      .catch((error: unknown) => {
        if (!current) return;
        setNameFailure(error);
        setNameError(
          "Some names could not load. Public keys still identify members. Try again.",
        );
      })
      .finally(() => {
        if (current) setNamesSettledFor({ session, memberKey });
      });
    return () => {
      current = false;
    };
  }, [
    session,
    memberKey,
    profileKey,
    refresh,
    nameAttempt,
    largeRoster,
    profileGeneration,
  ]);
  const relayKeys = new Set(searchPeople.map((person) => person.pubkey));
  const candidates = new Map(
    searchPeople.map((person) => [person.pubkey, person]),
  );
  // Default suggestions use this client's agents; searches also include the
  // viewer's non-client inventory after people and other community agents.
  if (text || canAdd)
    for (const agent of agentChoices.selectable.filter(
      (agent) => (!solo || canAddSoloAgents) && (!!text || agent.managed),
    )) {
      if (
        !text ||
        addable(
          agent.pubkey,
          label(agent.pubkey, agent.name),
          agent.name,
          profiles.get(agent.pubkey)?.username,
        )
      )
        candidates.set(agent.pubkey, {
          pubkey: agent.pubkey,
          name: agent.name,
          isAgent: true,
        });
    }
  const needle = text.toLowerCase();
  const relationships = useMemo(
    () =>
      peopleRelationships(
        list.channels,
        new Set(
          agentChoices.identities
            .filter((agent) => agent.managed)
            .map((agent) => agent.pubkey),
        ),
      ),
    [list.channels, agentChoices.identities],
  );
  const soloAgents = new Set(
    agentChoices.selectable.map((agent) => agent.pubkey),
  );
  const agentCandidate = (person: { pubkey: string; isAgent?: boolean }) =>
    !!(
      person.isAgent ||
      known.has(person.pubkey) ||
      profiles.get(person.pubkey)?.isAgent
    );
  const candidateGroup = (person: { pubkey: string; isAgent?: boolean }) =>
    known.get(person.pubkey)?.managed
      ? 0
      : !agentCandidate(person)
        ? 1
        : known.has(person.pubkey)
          ? 3
          : 2;
  const available = [...candidates.values()].filter(
    (person) =>
      !members.has(person.pubkey) &&
      !agentUnavailable(session, person.pubkey) &&
      // A Solo chat offers only the agents its owner can add directly.
      !(
        solo &&
        agentCandidate(person) &&
        !(canAddSoloAgents && soloAgents.has(person.pubkey))
      ),
  );
  const picked = usage.pick(
    pickerText("channel-members", needle),
    new Set(available.map((person) => personKey(person.pubkey))),
  );
  const offering =
    !initialLoading &&
    canAdd &&
    (!!text ||
      (members.size === 1 &&
        members.has(session.viewer ?? "") &&
        available.length > 0));
  const invitationGroups = [
    "Your agents",
    "People",
    "Other agents",
    "Your other agents",
  ].map((name, index) => {
    const people = available.filter(
      (person) => candidateGroup(person) === index,
    );
    const ranked = rankPeople(
      people.map((person) => {
        const dm = relationships.dm(person.pubkey);
        const own = known.get(person.pubkey);
        return {
          ...person,
          label: label(person.pubkey, person.name),
          username: person.username ?? profiles.get(person.pubkey)?.username,
          agentName: own?.managed ? own.name : undefined,
          agent: agentCandidate(person),
          relationship: relationships.rank(person.pubkey),
          usageKeys: [
            personKey(person.pubkey),
            ...(dm ? [`channel:${dm}`] : []),
          ],
        };
      }),
      needle,
      usage,
      picked,
    ).map(({ person }) => person);
    // Name ranking lists an exact-key match first but drops other relay
    // matches (for example a profile's NIP-05). Keep those after its rows.
    const rankedKeys = new Set(ranked.map((person) => person.pubkey));
    const ordered = [
      ...ranked,
      ...people.filter((person) => !rankedKeys.has(person.pubkey)),
    ];
    // A directory continuation reveals its loaded matches, including the new
    // page. Local-only rows retain the group's separate expansion limit.
    const size = Math.max(
      invitationPage.groupSizes[name] ?? INVITATION_GROUP_SIZE,
      invitationPage.revealRelay
        ? ordered.reduce(
            (last, person, index) =>
              relayKeys.has(person.pubkey) ? index + 1 : last,
            0,
          )
        : 0,
    );
    return {
      name,
      people: ordered.slice(0, size),
      more: ordered.length > size,
      next: ordered[size]?.pubkey,
    };
  });
  const visibleCandidates = !offering
    ? []
    : invitationGroups.flatMap((group) => group.people);
  const agentsByMention =
    offering &&
    solo &&
    !canAddSoloAgents &&
    [...candidates.values()].some(agentCandidate);
  const shareChannels = offering && solo && text ? share.channels : [];
  // Keep roster ownership observed while filtering; retiring the view clears
  // valid hints and forces every retained agent row through recovery renders.
  const agentKeys = [
    ...new Set([
      ...currentMembers.filter(
        (key) => known.has(key) || profiles.get(key)?.isAgent,
      ),
      ...visibleCandidates
        .filter(agentCandidate)
        .map((person) => person.pubkey),
    ]),
  ]
    .sort()
    .join(":");
  const ownership = useMemberOwners(session, agentKeys, refresh);
  const ownersRead = useRecoverableRead(session.recovery, ownership.read, () =>
    setRefresh((value) => value + 1),
  );
  const ownersFailed = ownership.failed && !ownersRead.quiet;
  let changePermitted = false;
  if (
    selection &&
    !memberPending &&
    (selection.expectedRole !== "absent" || memberActions?.canAdd !== false) &&
    (selection.expectedRole !== "absent" ||
      !agentUnavailable(session, selection.pubkey)) &&
    administration.status === "ready" &&
    administration.operation?.status !== "pending" &&
    administration.operation?.status !== "uncertain"
  ) {
    try {
      authorizeMemberChange(
        administration.authority,
        session.viewer ?? "",
        selection,
        ownership.owners.get(selection.pubkey),
        known.has(selection.pubkey) ||
          !profiles.has(selection.pubkey) ||
          !!profiles.get(selection.pubkey)?.isAgent,
      );
      changePermitted = true;
    } catch {
      // A changed roster or authority leaves the confirmation read-only.
    }
  }
  const refreshing =
    ownership.busy ||
    rosterBusy ||
    administration.status === "loading" ||
    namesBusy ||
    search.loading ||
    agentChoices.pending ||
    agentsBusy ||
    archives.status === "loading";
  const mutationPending =
    memberPending ||
    busy.size > 0 ||
    share.busy ||
    administration.operation?.status === "pending";
  const administrationError =
    administration.status !== "loading" &&
    administration.operation?.status !== "pending" &&
    ((administration.error && !adminRead.quiet) ||
      (changeError?.session === session &&
        changeError.channelId === channelId &&
        changeError.message));
  // A confirmed change's own error appears above the list and shortens it.
  // When the change settles, keep its member's Actions in view, unless focus
  // or the list has moved since the return.
  const operationStatus = memberPending
    ? "pending"
    : administration.operation?.status;
  useLayoutEffect(() => {
    const kept = keepInView.current;
    if (!kept || operationStatus === "pending") return;
    keepInView.current = undefined;
    if (
      administrationError &&
      document.activeElement === kept.button &&
      scrollport.current?.scrollTop === kept.scrollTop
    )
      kept.button.scrollIntoView({ block: "nearest" });
  }, [administrationError, operationStatus]);
  const refreshMembers = () => {
    if (refreshing || mutationPending) return;
    setChangeError(undefined);
    if (soloSharing) share.reloadRoster();
    else setRosterReading(true);
    setRefresh((value) => value + 1);
    setInvitationPage({
      text,
      revealRelay: false,
      groupSizes: {},
    });
    void session.memberAdministration.refresh(channelId).catch(() => {});
    // Native inventory retains ready data during refresh, so its snapshot alone
    // does not expose every in-flight read.
    const signal = lifetime.current?.signal;
    setAgentsBusy(true);
    void session.agentChoices.refresh().finally(() => {
      if (!signal?.aborted) setAgentsBusy(false);
    });
    void session.archives.refresh();
    search.refresh();
  };
  // Teams match by name; each adds its members in this community not here yet.
  const teamNames = new Map(
    (agentsSnapshot?.agents ?? []).map((agent) => [agent.pubkey, agent.name]),
  );
  const teams = (
    solo || dm || memberActions ? [] : (agentsSnapshot?.teams ?? [])
  ).flatMap((team) => {
    const missing = team.members.filter(
      (key) => teamNames.has(key) && !members.has(key),
    );
    return text && missing.length && matchPerson(team.name, query, peopleSearch)
      ? [{ team, missing }]
      : [];
  });
  // Names refused people in a stable order: up to three, then a count.
  const listNames = (keys: readonly string[]) => {
    const names = keys
      .map((key) => label(key, teamNames.get(key)))
      .sort((a, b) => a.localeCompare(b));
    const shown = names.slice(0, 3);
    const rest = names.length - shown.length;
    return new Intl.ListFormat(undefined, { type: "conjunction" }).format(
      rest > 0 ? [...shown, `${rest} more`] : shown,
    );
  };
  // Suffix search scans the whole roster; redo it only when the keys change.
  const candidateKeyList = [...candidates.keys()].join(":");
  const keys = useMemo(
    () =>
      publicKeyLabels([
        ...members,
        ...(candidateKeyList ? candidateKeyList.split(":") : []),
      ]),
    [members, candidateKeyList],
  );
  // A naming plugin is optional: same-named rows still need a visible difference.
  const baseShownNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of currentMembers) {
      const name = memberLabels.get(key);
      if (name !== undefined) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [currentMembers, memberLabels]);
  const shownNames = visibleCandidates.length
    ? (() => {
        const counts = new Map(baseShownNames);
        for (const person of visibleCandidates) {
          const name = label(person.pubkey, person.name);
          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
        return counts;
      })()
    : baseShownNames;
  // A confirmation can replace its Add button or retire another pending row.
  // Native replacement may fall back to the body or the dialog's focus trap.
  // Restore focus only if it was not moved to another control.
  useLayoutEffect(() => {
    const previous = focusedAdd.current;
    if (
      !previous ||
      (!memberKey.split(":").includes(previous.key) &&
        (offering || previous.button.isConnected))
    )
      return;
    const restore = () => {
      if (
        document.activeElement === previous.button ||
        document.activeElement === document.body ||
        document.activeElement === input.current?.closest('[role="dialog"]')
      )
        input.current?.focus();
    };
    restore();
    // The trap may also react after this commit. Recheck ownership next frame
    // so that a deliberate focus move still wins.
    const frame = requestAnimationFrame(() => {
      if (focusedAdd.current !== previous) return;
      focusedAdd.current = null;
      restore();
    });
    return () => cancelAnimationFrame(frame);
  }, [memberKey, offering]);
  const [dmChoice, setDmChoice] = useState<string>();
  const changeMember = useCallback(
    async (change: MemberChange, signal: AbortSignal) => {
      if (
        memberActions &&
        (memberActions.pending ||
          changeInFlight.current ||
          (change.expectedRole === "absent" && !memberActions.canAdd))
      )
        return false;
      if (memberActions) {
        changeInFlight.current = signal;
        setChangingMember(true);
      }
      setChangeError(undefined);
      try {
        if (memberActions) {
          if (change.expectedRole === "absent") {
            const state = session.memberAdministration.snapshot(channelId);
            if (state.status !== "ready")
              throw new Error("Refresh members and roles before trying again.");
            authorizeMemberChange(
              state.authority,
              session.viewer ?? "",
              change,
            );
          }
          await memberActions.change(change, signal);
        } else await session.memberAdministration.run(channelId, change);
        return !signal.aborted;
      } catch (error) {
        if (!signal.aborted)
          setChangeError({
            session,
            channelId,
            message: error instanceof Error ? error.message : String(error),
          });
        return false;
      } finally {
        if (changeInFlight.current === signal) {
          changeInFlight.current = undefined;
          if (!signal.aborted) setChangingMember(false);
        }
      }
    },
    [memberActions, session, channelId],
  );
  const add = useCallback(
    async (key: string, name: string, includeHistory?: boolean) => {
      const signal = lifetime.current?.signal;
      if (!signal || memberPending || (memberActions && !memberActions.canAdd))
        return;
      setNotice("");
      if (memberActions) {
        // Plugin writes disable Add. Hand off before the dialog trap can queue
        // a recovery that would overwrite a later deliberate focus move.
        if (document.activeElement === focusedAdd.current?.button)
          input.current?.focus();
        if (
          await changeMember(
            { pubkey: key, expectedRole: "absent", role: "member" },
            signal,
          )
        ) {
          setQuery("");
          setSelectedAccess("All");
          setNotice(`${name} added.`);
        }
        return;
      }
      // Capture this intent's text without changing the callback on each key.
      const typed = pickerText(
        "channel-members",
        input.current?.value.trim().toLowerCase() ?? "",
      );
      const pending = directPending.current;
      // A Solo owner's agents and DM additions join directly; people use
      // ordinary additions.
      const direct =
        dm ||
        (canAddSoloAgents &&
          session.agentChoices
            .snapshot()
            .selectable.some((agent) => agent.pubkey === key));
      if (direct) {
        if (pending.has(key)) return;
        pending.add(key);
        setDirectAdditions((old) => ({ ...old, [key]: { pending: true } }));
      }
      try {
        const destination = dm
          ? await session.directMessages.add(
              channelId,
              [key],
              // Only the relay knows who is an agent: it adds agents, starts
              // a new DM for a person added to a DM of one person, and asks
              // when a person would join this one.
              includeHistory ?? "ask",
              signal,
            )
          : channelId;
        if (!dm && direct)
          await session.channelWrites.addAgents(
            channelId,
            [key],
            () => !signal.aborted,
          );
        else if (!dm) await session.memberAdditions.add(channelId, key);
        if (!signal.aborted) {
          recordChoice(session.scope, typed, personKey(key));
          if (direct) {
            setDirectAdditions((old) => ({
              ...old,
              [key]: { pending: false },
            }));
            setQuery("");
            setSelectedAccess("All");
          }
          // Without history, or into a DM these people already have: go there.
          if (destination !== channelId) {
            openingDestination.current = true;
            if (
              onOpenMessage?.(
                `buzz://channel/${encodeURIComponent(destination)}`,
              )
            ) {
              close();
              return;
            }
            openingDestination.current = false;
          }
          setNotice(
            `${name}${destination !== channelId ? " is in another DM." : direct ? " added." : ` is in the ${place}.`}`,
          );
        }
      } catch (error: unknown) {
        if (error instanceof NeedsHistoryChoice && !signal.aborted) {
          // Nothing was added: they choose, then this adds with their choice.
          setDirectAdditions((old) => {
            const { [key]: _, ...rest } = old;
            return rest;
          });
          setDmChoice(key);
        } else if (direct && !signal.aborted)
          setDirectAdditions((old) => ({
            ...old,
            [key]: {
              pending: false,
              error:
                error instanceof Error
                  ? error.message
                  : dm
                    ? "Could not add them. Try again."
                    : "Could not add this agent. Try again.",
            },
          }));
        // Ordinary additions retain session-owned recovery.
      } finally {
        if (direct) pending.delete(key);
      }
    },
    [
      session,
      channelId,
      canAddSoloAgents,
      place,
      dm,
      onOpenMessage,
      close,
      memberActions,
      memberPending,
      changeMember,
    ],
  );

  // Adds a team or retries a refused group; `done` is announced only once
  // every addition lands. Failed members share one alert and Retry per reason.
  const addAll = useCallback(
    async (keys: readonly string[], done: string) => {
      const signal = lifetime.current?.signal;
      if (!signal || memberActions || memberPending) return;
      setNotice("");
      const added = await Promise.allSettled(
        keys.map((key) => session.memberAdditions.add(channelId, key)),
      );
      if (!signal.aborted && added.every((item) => item.status === "fulfilled"))
        setNotice(done);
    },
    [session, channelId, memberActions, memberPending],
  );

  // Typed text highlights the first person not in the channel, so Enter adds
  // them. Rows keep their own buttons; the highlight only marks one of them.
  const highlight = useSearchHighlight({
    query,
    keys: offering ? visibleCandidates.map((person) => person.pubkey) : [],
    onChoose: (key) => {
      if (!busy.has(key) && !rosterBusy && !rosterError)
        void add(key, label(key));
    },
  });
  const latestHighlight = useRef(highlight);
  latestHighlight.current = highlight;
  // Stable, so a highlight move does not rebuild every memoized row.
  const moveHighlight = useCallback(
    (key: string, event: PointerEvent) =>
      latestHighlight.current.rowProps(key).onPointerMove(event),
    [],
  );
  const highlightedPerson = visibleCandidates.find(
    (person) => person.pubkey === highlight.active,
  );

  const fallbackLink = soloChatLink(channelId);
  const copyLink =
    shareLink ??
    (memberActions
      ? undefined
      : (buzzOpenUrl(
          fallbackLink,
          splitPartition(session.scope)?.communityOrigin,
        ) ?? fallbackLink));
  const copy = async () => {
    if (!copyLink) return;
    try {
      await writeClipboardText(copyLink);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Couldn’t copy the link.");
    }
  };

  const searchAgents = search.people
    .filter((person) => person.isAgent)
    .map((person) => person.pubkey)
    .sort()
    .join(":");
  const openMessage = useCallback(
    async (key: string) => {
      const signal = lifetime.current?.signal;
      if (
        !signal ||
        signal.aborted ||
        messagePending.current ||
        !onOpenMessage ||
        !session.directMessages.available ||
        !session.viewer ||
        key === session.viewer ||
        known.has(key) ||
        profiles.get(key)?.isAgent ||
        searchAgents.split(":").includes(key) ||
        administration.authority.roles[key] === "bot"
      )
        return;
      messagePending.current = true;
      setOpeningMessage(true);
      setMessageError("");
      try {
        const destination = await messagePersonLink(session, key, signal);
        if (signal.aborted) return;
        // The destination owns focus; closing Members must not return it to this header.
        openingDestination.current = true;
        if (onOpenMessage(destination)) close();
        else {
          openingDestination.current = false;
          setMessageError(
            "Could not open the conversation. Try Send message again.",
          );
        }
      } catch (reason) {
        openingDestination.current = false;
        if (!signal.aborted)
          setMessageError(
            reason instanceof Error
              ? reason.message
              : "Could not open the conversation. Try Send message again.",
          );
      } finally {
        if (!signal.aborted) {
          messagePending.current = false;
          setOpeningMessage(false);
        }
      }
    },
    [
      session,
      onOpenMessage,
      close,
      profiles,
      known,
      searchAgents,
      administration.authority.roles,
    ],
  );

  const openProfile = useCallback(
    (destination: string | undefined) => {
      if (!destination || !canOpenLink?.(destination)) return false;
      openingDestination.current = true;
      if (onOpenLink?.(destination, trigger.current ?? undefined)) {
        close();
        return true;
      }
      openingDestination.current = false;
      return false;
    },
    [canOpenLink, onOpenLink, trigger, close],
  );
  const row = (
    key: string,
    name: string,
    adding: boolean,
    picture?: string,
    agent?: boolean,
  ) => {
    const role = administration.authority.roles[key];
    const isAgent = !!(agent || known.has(key) || profiles.get(key)?.isAgent);
    const owner = isAgent ? ownership.owners.get(key) : undefined;
    const target = profileTarget(key);
    const ownerTarget = owner ? profileTarget(owner) : undefined;
    return (
      <MemberIdentityRow
        key={key}
        session={session}
        channelId={channelId}
        place={place}
        pubkey={key}
        name={name}
        otherName={otherName(key)}
        keyLabel={keys.get(key)}
        qualified={(shownNames.get(name) ?? 0) > 1}
        adding={adding}
        picture={picture ?? profiles.get(key)?.picture}
        isAgent={isAgent}
        profiled={profiles.has(key)}
        archived={isArchived(key)}
        roleLabel={
          isAgent && role === "bot"
            ? "member"
            : (role ??
              (administration.status === "idle" ||
              administration.status === "loading"
                ? undefined
                : "Role unverified"))
        }
        verifiedOwner={owner}
        onChange={chooseChange}
        ownerName={
          owner
            ? `${label(owner)}${owner === session.viewer ? " (you)" : ""}`
            : ""
        }
        target={target}
        clickable={!!target && !!onOpenLink && !!canOpenLink?.(target)}
        ownerTarget={ownerTarget}
        ownerClickable={
          !!ownerTarget && !!onOpenLink && !!canOpenLink?.(ownerTarget)
        }
        descriptionId={`${presenceId}-${key}`}
        input={input}
        focusedAdd={focusedAdd}
        openProfile={openProfile}
        onSendMessage={
          !isAgent &&
          role !== "bot" &&
          key !== session.viewer &&
          session.viewer &&
          session.directMessages.available &&
          onOpenMessage
            ? openMessage
            : undefined
        }
        messagePending={openingMessage}
        add={add}
        busy={busy.has(key)}
        addDisabled={
          rosterBusy ||
          !!rosterError ||
          administration.operation?.status === "pending" ||
          administration.operation?.status === "uncertain" ||
          memberPending
        }
        canAddWithRole={
          !solo &&
          !dm &&
          session.memberAdministration.available &&
          administration.status === "ready" &&
          administration.authority.canManage &&
          administration.operation?.status !== "pending" &&
          administration.operation?.status !== "uncertain"
        }
        canGrantWriter={
          !memberActions &&
          // A writer can't join a Huddle, and people added to its room are there to join it.
          !channel?.huddle &&
          administration.status === "ready" &&
          administration.authority.canGrantWriter
        }
        highlightId={adding ? highlight.rowId(key) : undefined}
        highlighted={adding && highlight.active === key}
        onHighlightMove={adding ? moveHighlight : undefined}
      />
    );
  };
  const selectedAgent =
    selection &&
    (known.has(selection.pubkey) || profiles.get(selection.pubkey)?.isAgent);
  const removalTarget = selectedAgent ? "agent" : "member";
  const selectedPicture = selection && profiles.get(selection.pubkey)?.picture;
  const selectedName =
    selection &&
    label(selection.pubkey, candidates.get(selection.pubkey)?.name);
  const selectedAddition =
    selection?.expectedRole === "absent"
      ? additionRoles.find((option) => option.role === selection.role)
      : undefined;
  const chosen = share.chosen;
  const searchFeedback = (
    <>
      {search.loading && (
        <p role="status" className="px-control-inset text-body-sm text-subtle">
          Searching…
        </p>
      )}
      {search.error && (
        <p role="alert" className="px-control-inset text-body-sm text-danger">
          {search.error}
        </p>
      )}
      {search.more && (
        <div className="flex justify-center border-t border-standard pt-4">
          <Button
            variant="subtle"
            size="sm"
            onClick={() => {
              setInvitationPage((old) => ({
                ...old,
                revealRelay: true,
              }));
              search.next();
            }}
            disabled={search.loading}
          >
            Find more matches
          </Button>
        </div>
      )}
    </>
  );
  const shareAction = useRef<HTMLButtonElement>(null);
  const cancelShare = useRef<HTMLButtonElement>(null);
  const copyAction = copyLink ? (
    <Tooltip
      content="Copying a link does not grant access."
      disableHoverablePopup
    >
      <Button onClick={() => void copy()}>
        <span aria-live="polite">
          {copyStatus === "Link copied" ? "Link copied" : "Copy link"}
        </span>
      </Button>
    </Tooltip>
  ) : null;
  const searchField = (
    <div className={styles.memberSearch}>
      <SearchField
        inputRef={input}
        label={
          solo
            ? canAddSoloAgents
              ? "Search people, agents and channels"
              : "Search people and channels"
            : "Search people and agents"
        }
        placeholder={
          !canAdd
            ? "Search members"
            : !solo
              ? "Add people and agents"
              : !canAddSoloAgents
                ? "Add people or share to a channel"
                : canAddPeople
                  ? "Add people, agents or a channel"
                  : "Add agents"
        }
        value={query}
        // A saved share retry hides channel choices, so search stays open.
        disabled={solo && share.busy}
        onValueChange={(value) => {
          setQuery(value);
          if (value.length > 0) {
            setSelectedAccess("All");
          }
        }}
        onKeyDown={(event) => {
          highlight.keyDown(event);
        }}
        trailing={
          !initialLoading && query.length === 0 && accessChoices ? (
            <MenuRoot>
              <MenuTrigger
                render={
                  <IconButton
                    aria-label={`Filter members: ${filterSummary}`}
                    title={`Filter members: ${filterSummary}`}
                    variant={filterSummary === "All" ? "ghost" : "prominent"}
                    icon={<Filter2Icon size={16} aria-hidden="true" />}
                  />
                }
              />
              <MenuPopup align="end">
                {accessChoices && (
                  <MenuGroup>
                    <MenuGroupLabel>Access</MenuGroupLabel>
                    <MenuRadioGroup
                      value={accessFilter}
                      onValueChange={(value) => {
                        setSelectedAccess(value);
                        if (scrollport.current)
                          scrollport.current.scrollTop = 0;
                      }}
                    >
                      {[
                        { name: "All", count: members.size },
                        ...accessGroups,
                      ].map((group) => (
                        <MenuRadioItem
                          key={group.name}
                          value={group.name}
                          closeOnClick
                        >
                          {group.name === "All"
                            ? `Any access · ${group.count}`
                            : `${group.name} · ${group.count}`}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                )}
              </MenuPopup>
            </MenuRoot>
          ) : undefined
        }
        maxLength={256}
      />
      <span className="sr-only" role="status">
        {highlightedPerson
          ? `${label(highlightedPerson.pubkey, highlightedPerson.name)}. Press Enter to add.`
          : ""}
      </span>
    </div>
  );
  const accessControl =
    accessSettings !== undefined ? (
      accessSettings
    ) : generalAccess ? (
      <ChannelGeneralAccess
        key={channelId}
        capability={session.channelDetails}
        recovery={session.recovery}
        channelId={channelId}
        channel={channel}
        mayHaveGuestMembers={
          administration.status !== "ready" ||
          Object.values(administration.authority.roles).includes("guest")
        }
      />
    ) : null;
  const dialog = (
    <Dialog
      open
      // Its confirmation step is a nested surface, not part of the visit.
      visit={visit && !selection}
      dismissOnOutsideClick
      preventClose={share.busy || memberPending}
      step={
        selection
          ? { key: "confirmation", scale: 0.95 }
          : { key: "members", scale: 1.05 }
      }
      onOpenChange={(open) => {
        if (!open) {
          if (selection) setIntent(undefined);
          else if (!share.busy && !memberPending) close();
        }
      }}
      title={
        selection
          ? selection.role === "remove"
            ? `Remove ${removalTarget} from ${place}`
            : selection.role === "owner"
              ? `Transfer ownership to ${selectedName}?`
              : selection.expectedRole === "absent"
                ? "Add member?"
                : `Change access to ${memberAccessLabel(selection.role)}?`
          : (title ?? memberAccess(channel).title)
      }
      height={selection ? "content" : accessControl ? "stable-tall" : "stable"}
      bodyLayout={selection ? "flow" : "flex"}
      footerGap={
        selection && selection.role !== "remove" ? "default" : "compact"
      }
      description={
        selection ? (
          <span className="flex min-w-0 items-center gap-2">
            <Avatar
              alt=""
              fallback={selectedName ?? ""}
              src={avatarMedia(selectedPicture, session.media)}
              size="small"
              shape={selectedAgent ? "squircle" : "circle"}
            />
            <span className="min-w-0 break-words">{selectedName}</span>
          </span>
        ) : (
          description
        )
      }
      closeLabel={selection ? "Back to members" : "Close"}
      leadingActions={!selection && copyAction}
      actions={
        selection ? (
          <>
            <Button
              variant="subtle"
              ref={cancel}
              onClick={() => setIntent(undefined)}
            >
              Cancel
            </Button>
            <Button
              ref={apply}
              variant={
                selection.role === "remove" || selection.role === "owner"
                  ? "destructive"
                  : "prominent"
              }
              disabled={!changePermitted}
              onClick={() => {
                if (!changePermitted) return;
                confirmed.current = true;
                setIntent(undefined);
                const signal = lifetime.current?.signal;
                if (!signal) return;
                void changeMember(selection, signal);
              }}
            >
              {selection.role === "remove"
                ? `Remove ${removalTarget}`
                : selection.role === "owner"
                  ? "Transfer ownership"
                  : selectedAddition
                    ? selectedAddition.action
                    : selection.role === "admin"
                      ? "Set as admin"
                      : `Set to ${memberAccessLabel(selection.role).toLowerCase()}`}
            </Button>
          </>
        ) : (
          <Button
            variant="prominent"
            disabled={share.busy || memberPending}
            onClick={close}
          >
            Done
          </Button>
        )
      }
      initialFocus={solo && share.busy ? true : input}
      finalFocus={() => (openingDestination.current ? false : trigger.current)}
    >
      {selection ? (
        selection.role !== "remove" && (
          <p className="text-body-sm">
            {selection.role === "owner"
              ? `${selectedName} becomes the owner of this ${place} and you'll become an admin. They can change your role, remove you or delete the ${place}. Only an owner can make you an owner again.`
              : (selectedAddition?.description ??
                `Change access from ${memberAccessLabel(selection.expectedRole)} to ${memberAccessLabel(selection.role)}. ${selection.role === "admin" ? `Admins can manage this ${place} and its members.` : selection.role === "writer" ? `They can post in this ${place} but can't read it.` : `This changes what they can do in this ${place}.`}`)}
          </p>
        )
      ) : (
        <div className={styles.layout}>
          <div className={styles.searchControls}>{searchField}</div>
          {(administrationError ||
            rosterShown ||
            namesShown ||
            ownersFailed ||
            agentsFailed ||
            archivesFailed ||
            search.error) && (
            <div className="shrink-0">
              <Button
                variant="subtle"
                size="sm"
                aria-label="Retry member data"
                aria-busy={refreshing}
                disabled={refreshing || mutationPending}
                onClick={() => {
                  refreshMembers();
                  input.current?.focus();
                }}
              >
                Retry
              </Button>
            </div>
          )}
          {administrationError && (
            <p role="alert" className="shrink-0 text-body-sm text-danger">
              {administrationError}
            </p>
          )}
          {(refusals.size > 0 ||
            openingMessage ||
            messageError ||
            copyFailure) && (
            <div className={styles.feedback}>
              {[...refusals].map(([group, { error, keys }]) => {
                const names = listNames(keys);
                return (
                  <p
                    role="alert"
                    key={group}
                    className="text-body-sm text-danger"
                  >
                    {names}: {error}{" "}
                    <Button
                      variant="outline"
                      aria-label={`Retry adding ${names}`}
                      disabled={!canAdd || memberPending}
                      onClick={() => {
                        // Land where Add does, so the next step is the search.
                        input.current?.focus();
                        const [only] = keys;
                        void (only && keys.length === 1
                          ? add(only, label(only))
                          : addAll(keys, `${names} are in the ${place}.`));
                      }}
                    >
                      Retry
                    </Button>
                  </p>
                );
              })}
              {openingMessage && (
                <p role="status" className="text-body-sm text-subtle">
                  Opening conversation…
                </p>
              )}
              {messageError && (
                <p role="alert" className="text-body-sm text-danger">
                  {messageError}
                </p>
              )}
              {copyFailure && (
                <p role="alert" className="text-body-sm text-subtle">
                  {copyStatus}
                </p>
              )}
            </div>
          )}
          {showTabs && (
            <div className={styles.memberTabs} ref={memberTabs}>
              <Tabs
                label="Member type"
                variant="panel"
                size="sm"
                value={memberGroup ?? null}
                items={presentGroups.map((group) => ({
                  value: group.name,
                  label: `${group.name} · ${narrowed ? group.keys.length : group.count}`,
                  panelId: `${presenceId}-${group.name}-page`,
                }))}
                onValueChange={(group) => {
                  if (scrollport.current) scrollport.current.scrollTop = 0;
                  setSelectedGroup(group);
                }}
              />
            </div>
          )}
          <MemberMenus
            scrollport={scrollport}
            className={`${styles.memberList} buzz-thin-scrollbar`}
            aria-label="Member list"
            data-refreshing={refreshing}
          >
            {accessControl}
            {!memberActions &&
              !canAdd &&
              !readOnlyAccess &&
              !(solo && rosterBusy) && (
                <p className="px-control-inset text-body-sm text-subtle">
                  {moderationDm
                    ? "People can’t be added to this DM."
                    : dm && !channel?.archived
                      ? "Adding people to this DM is unavailable in this connection."
                      : channel?.archived
                        ? `Archived ${place}s cannot add members.`
                        : !session.outbox?.supports(9000)
                          ? "Adding members is unavailable in this connection."
                          : solo
                            ? "You cannot share this chat."
                            : "Join this channel to add people and agents."}
                </p>
              )}
            {rosterShown && (
              <p
                role="alert"
                className="px-control-inset text-body-sm text-danger"
              >
                {rosterError}
              </p>
            )}
            {initialLoading ? (
              !rosterShown && (
                <div
                  className={styles.loadingMembers}
                  role="status"
                  aria-label="Loading members"
                >
                  <CircleNotchIcon
                    size={24}
                    aria-hidden="true"
                    className="motion-safe:animate-spin"
                  />
                  <span className="sr-only">Loading members…</span>
                </div>
              )
            ) : (
              <>
                {panelGroups.map((group) => {
                  const pageCount = Math.ceil(
                    group.keys.length / MEMBER_PAGE_SIZE,
                  );
                  const page = Math.max(
                    0,
                    Math.min(pages[group.name] ?? 0, pageCount - 1),
                  );
                  return (
                    <section
                      key={group.name}
                      hidden={showTabs && group.name !== memberGroup}
                      role={showTabs ? "tabpanel" : undefined}
                      id={
                        showTabs
                          ? `${presenceId}-${group.name}-page`
                          : undefined
                      }
                      aria-labelledby={
                        showTabs
                          ? `${presenceId}-${group.name}-page-tab`
                          : undefined
                      }
                      aria-label={showTabs ? undefined : group.name}
                      tabIndex={showTabs ? -1 : undefined}
                    >
                      {(!showTabs || group.name === memberGroup) && (
                        <>
                          {!showTabs && (
                            <h3
                              id={`${presenceId}-${group.name}-page`}
                              tabIndex={-1}
                              className={`${styles.groupHeading} pb-2 text-caption text-subtle`}
                            >
                              {group.name} ·{" "}
                              {narrowed ? group.keys.length : group.count}
                            </h3>
                          )}
                          {group.keys.length === 0 && (
                            <p
                              className={`${query ? styles.listNote : "px-control-inset"} text-body-sm text-subtle`}
                            >
                              {query
                                ? "No members match your search."
                                : "No members match this filter."}
                            </p>
                          )}
                          {group.keys.length > 0 && (
                            <ul
                              aria-busy={refreshing}
                              onFocus={(event) => {
                                // Portaled menus bubble here too; keep only rows.
                                if (
                                  event.currentTarget.contains(event.target) &&
                                  event.target instanceof HTMLElement
                                )
                                  listFocus.current = {
                                    control: event.target,
                                    group: group.name,
                                  };
                              }}
                            >
                              {group.keys
                                .slice(
                                  page * MEMBER_PAGE_SIZE,
                                  (page + 1) * MEMBER_PAGE_SIZE,
                                )
                                .map((key) =>
                                  row(key, memberLabel(key), false),
                                )}
                            </ul>
                          )}
                          {pageCount > 1 && (
                            <nav
                              aria-label={`${group.name} member pages`}
                              className="flex items-center justify-between gap-2 px-control-inset"
                            >
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={page === 0}
                                onClick={() =>
                                  changeMemberPage(group.name, page - 1)
                                }
                              >
                                Previous
                              </Button>
                              <span
                                className="text-caption text-subtle"
                                aria-live="polite"
                              >
                                <span className="sr-only">Page </span>
                                {page + 1} of {pageCount}
                              </span>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={page + 1 === pageCount}
                                onClick={() =>
                                  changeMemberPage(group.name, page + 1)
                                }
                              >
                                Next
                              </Button>
                            </nav>
                          )}
                        </>
                      )}
                    </section>
                  );
                })}
                {!panelGroups.length &&
                  !rosterBusy &&
                  !offering &&
                  !search.loading &&
                  !search.error &&
                  !search.more && (
                    <p
                      className={`${query ? styles.listNote : "px-control-inset"} text-body-sm text-subtle`}
                    >
                      {query
                        ? "No members match your search."
                        : accessFilter !== "All"
                          ? "No members match this filter."
                          : "No members to show."}
                    </p>
                  )}
              </>
            )}
            {offering && (
              <section
                className={styles.memberGroup}
                aria-label={nonMemberHeading}
                {...highlight.listProps}
              >
                <div className="pt-2 px-control-inset">
                  <InlineHeader title={nonMemberHeading} />
                </div>
                {teams.length > 0 && (
                  <ul aria-label="Teams" aria-busy={refreshing}>
                    {teams.map(({ team, missing }) => (
                      <TeamRow
                        key={team.id}
                        team={team}
                        names={missing.map((key) =>
                          label(key, teamNames.get(key)),
                        )}
                        busy={missing.some((key) => busy.has(key))}
                        disabled={rosterBusy || !!rosterError}
                        onAdd={() =>
                          void addAll(
                            missing,
                            `${team.name} is in the channel.`,
                          )
                        }
                      />
                    ))}
                  </ul>
                )}
                {invitationGroups.map((group) =>
                  group.people.length > 0 ? (
                    <section
                      key={group.name}
                      aria-label={
                        group.name === "People"
                          ? `People not in this ${place}`
                          : group.name
                      }
                      className="pb-4"
                    >
                      <h4
                        className={`${styles.groupHeading} flex items-center gap-2 px-control-inset pb-2 text-caption text-subtle`}
                      >
                        {group.name}
                        {group.name === "Your agents" && (
                          <AgentCommunityScope
                            community={community}
                            scope="Agents"
                          />
                        )}
                        {group.name === "Your other agents" && (
                          <PopoverRoot>
                            <PopoverTrigger
                              openOnHover="preview"
                              render={
                                <IconButton
                                  aria-label="About your other agents"
                                  variant="ghost"
                                  size="xs"
                                  icon={
                                    <InfoIcon size={16} aria-hidden="true" />
                                  }
                                />
                              }
                            />
                            <PopoverPopup
                              side="top"
                              aria-label="About your other agents"
                            >
                              <p className="m-0 text-body-sm text-subtle">
                                Your agents from other devices or earlier
                                setups.
                              </p>
                            </PopoverPopup>
                          </PopoverRoot>
                        )}
                      </h4>
                      <ul aria-busy={refreshing}>
                        {group.people.map((person) =>
                          row(
                            person.pubkey,
                            label(person.pubkey, person.name),
                            true,
                            person.picture,
                            person.isAgent,
                          ),
                        )}
                      </ul>
                      {group.more && (
                        <div className="px-control-inset pt-1">
                          <Button
                            variant="subtle"
                            size="xs"
                            onClick={(event) => {
                              if (
                                event.detail === 0 &&
                                document.activeElement ===
                                  event.currentTarget &&
                                group.next
                              )
                                expandedFocus.current = {
                                  rowId: highlight.rowId(group.next),
                                  button: event.currentTarget,
                                };
                              setInvitationPage((old) => ({
                                ...old,
                                groupSizes: {
                                  ...old.groupSizes,
                                  [group.name]:
                                    Math.max(
                                      old.groupSizes[group.name] ??
                                        INVITATION_GROUP_SIZE,
                                      group.people.length,
                                    ) + INVITATION_GROUP_SIZE,
                                },
                              }));
                            }}
                          >
                            Show more
                          </Button>
                        </div>
                      )}
                    </section>
                  ) : null,
                )}
                {!search.loading && !search.error && !available.length && (
                  <p className="px-control-inset text-body-sm text-subtle">
                    {solo && canAddSoloAgents && agentChoices.pending
                      ? "Loading agents…"
                      : search.tooShort
                        ? `Type at least ${SEARCH_MIN_CHARS} characters to search people.`
                        : !solo
                          ? "No other matching people or agents."
                          : !canAddSoloAgents
                            ? "No other matching people."
                            : "No other matching people or agents."}
                  </p>
                )}
                {agentsByMention && (
                  <p className="px-control-inset text-body-sm text-subtle">
                    To add an agent, mention it in the chat.
                  </p>
                )}
                {searchFeedback}
              </section>
            )}
            {!initialLoading && !offering && searchFeedback}
            {shareChannels.length > 0 && (
              <section className={styles.memberGroup} aria-label="Channels">
                <h3
                  className={`${styles.groupHeading} px-control-inset pb-2 text-caption text-subtle`}
                >
                  Channels
                </h3>
                <ul aria-busy={refreshing}>
                  {shareChannels.map((item) => {
                    const Icon = channelIcon(item);
                    const active = share.destination === item.id;
                    const action =
                      active && share.checkRequired
                        ? "Check access and share"
                        : active && share.failed
                          ? "Retry share"
                          : "Share";
                    return (
                      <li key={item.id} className={styles.member}>
                        <div className={styles.profileContent}>
                          <div className={styles.staticProfile}>
                            <Icon size={24} aria-hidden="true" />
                            <span className={`${styles.name} text-body-sm`}>
                              {item.name}
                            </span>
                          </div>
                        </div>
                        <span className={styles.addAction}>
                          <Button
                            variant="prominent"
                            size="xs"
                            aria-label={`${action} ${channelText(item)}`}
                            loading={share.busy && active}
                            disabled={share.busy || !share.eligible}
                            onClick={(event) => {
                              shareAction.current = event.currentTarget;
                              void share.submit(item.id);
                            }}
                          >
                            {action}
                          </Button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {namesShown && (
              <p role="status" className="text-body-sm text-subtle">
                {nameError}
              </p>
            )}
            {ownersFailed && (
              <p role="status" className="text-body-sm text-subtle">
                Some agent managers or their names could not load. Try again.
              </p>
            )}
            {agentsFailed && (
              <p role="alert" className="text-body-sm text-danger">
                Some agents could not load.
              </p>
            )}
            {archivesFailed && (
              <p role="alert" className="text-body-sm text-danger">
                Archived identities could not be checked.
              </p>
            )}
            {notice && (
              <p role="status" className="sr-only">
                {notice}
              </p>
            )}
            {solo &&
              (!share.eligible && share.destination ? (
                <p role="alert">
                  Chat access changed. Close and reopen to check current access
                  before retrying.
                </p>
              ) : share.error ? (
                <p role="alert">{share.error}</p>
              ) : share.progress ? (
                <p role="status" className="text-body-sm text-subtle">
                  {share.progress}
                </p>
              ) : null)}
          </MemberMenus>
        </div>
      )}
      {share.confirmation && chosen && (
        <AlertDialog
          title="Share this chat?"
          description={
            <>
              {share.confirmation.visibility === "public"
                ? `This chat is already View only. Its link will be posted in ${channelText(chosen)}. `
                : `This changes the chat from Private to View only and posts its link in ${channelText(chosen)}. `}
              <span className="mt-3 block">{soloShareDisclosure()}</span>
            </>
          }
          pending={share.busy}
          onClose={share.cancelConfirmation}
          initialFocus={cancelShare}
          finalFocus={() =>
            shareAction.current?.isConnected
              ? shareAction.current
              : input.current
          }
          actions={
            <>
              <Button
                ref={cancelShare}
                disabled={share.busy}
                onClick={share.cancelConfirmation}
              >
                Cancel
              </Button>
              <Button
                variant="prominent"
                loading={share.busy}
                onClick={() => void share.confirm()}
              >
                Share
              </Button>
            </>
          }
        />
      )}
      {dmChoice && (
        <AlertDialog
          title={`Add ${label(dmChoice)}?`}
          description="Include history to add them to this DM with its earlier messages."
          onClose={() => setDmChoice(undefined)}
          finalFocus={input}
          actions={
            <>
              <Button onClick={() => setDmChoice(undefined)}>Cancel</Button>
              <Button
                onClick={() => {
                  setDmChoice(undefined);
                  void add(dmChoice, label(dmChoice), false);
                }}
              >
                Start a new DM
              </Button>
              <Button
                variant="prominent"
                onClick={() => {
                  setDmChoice(undefined);
                  void add(dmChoice, label(dmChoice), true);
                }}
              >
                Include history
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
  return dialog;
}
