import { viewerMember } from "../relay/membership";
import {
  ArrowsInIcon,
  ArrowsOutIcon,
  BellMinusIcon,
  BellPlusIcon,
  EnvelopeIcon,
  EnvelopeOpenIcon,
  PencilSimpleIcon,
  PinIcon,
  PinOffIcon,
  TrashIcon,
} from "../../shared/design-system/icons";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type MouseEvent,
} from "react";
import { Button } from "../../shared/design-system/ui/Button";
import { AlertDialog } from "../../shared/design-system/ui/AlertDialog";
import { MenuItem, MenuIcon } from "../../shared/design-system/ui/Menu";
import { useConversationPresentation } from "../conversation/ConversationPresentation";
import { useAgentOwnerEvidence } from "../profiles/useAgentOwnerEvidence";
import type { ChannelMessage } from "../relay/contracts";
import { useListedChannel } from "../relay/listed-channel";
import { headReadPending } from "../relay/live-recovery";
import type { RelaySession } from "../relay/session";
import type { MessageAttention } from "../relay/unread";
import type { AgentOwnerAuthorization } from "../relay/messages";
import type { OutgoingEvent } from "../relay/outbox";
import { PIN_KIND, refusedPinCommand, UNPIN_KIND } from "../relay/pins";
import { RefusedPin } from "./RefusedPin";
import { followUpQueue } from "./follow-up-queue";
import { usePinnedMessages } from "./use-pins";
import { MessageEditScope, useMessageEditScope } from "./MessageEditScope";
import { useAfterMessageMenuClose } from "./MessageActionBar";
import { lastEditableMessage, useCloseAfterPaint } from "./useMessageEdit";
import { canClaimThreadTitle } from "./thread-title-line";
import { readingDocumentActive } from "./use-reading";
import styles from "./Messages.module.css";

// A channel tab and its thread can coexist, but unread state owns one visit.
const visits = new WeakMap<
  RelaySession,
  Map<
    string,
    {
      count: number;
      ready: Promise<void>;
      show: () => () => void;
      dispose: () => void;
    }
  >
>();
function enterVisit(session: RelaySession, channelId: string) {
  let channels = visits.get(session);
  if (!channels) {
    channels = new Map();
    visits.set(session, channels);
  }
  let visit = channels.get(channelId);
  if (!visit) {
    // The row sees the channel only while a timeline shows its loaded
    // messages: leaving before then, or while offline, keeps it unread.
    let shown = 0;
    const update = () =>
      session.unread.setChannelActive(
        channelId,
        shown > 0 && readingDocumentActive(),
      );
    const ready = session.unread.enterChannel(channelId, false);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    visit = {
      count: 0,
      ready,
      show() {
        shown++;
        update();
        return () => {
          shown--;
          update();
        };
      },
      dispose() {
        window.removeEventListener("focus", update);
        window.removeEventListener("blur", update);
        document.removeEventListener("visibilitychange", update);
      },
    };
    channels.set(channelId, visit);
  }
  visit.count++;
  return {
    ready: visit.ready,
    leave() {
      if (--visit.count === 0) {
        channels.delete(channelId);
        visit.dispose();
        session.unread.leaveChannel(channelId);
      }
    },
  };
}

const emptyOperations: readonly OutgoingEvent[] = Object.freeze([]);
const empty = () => emptyOperations;
const noop = () => () => {};
type Deletion = {
  row: ChannelMessage;
  authorization?: AgentOwnerAuthorization | undefined;
  done?: ((focus: boolean) => void) | undefined;
  focus?: (() => HTMLElement | null) | undefined;
};
const Management = createContext<
  | {
      remove(
        row: ChannelMessage,
        done?: (focus: boolean) => void,
        focus?: () => HTMLElement | null,
        authorization?: AgentOwnerAuthorization,
      ): void;
      report(error: string | undefined): void;
      operations: readonly OutgoingEvent[];
      session: RelaySession;
      channelId?: string | undefined;
    }
  | undefined
>(undefined);
type MessageVisit = Readonly<{
  session: RelaySession;
  channelId: string | undefined;
  token: object;
  /** Unset when the window showed no verified page: the first one defines them. */
  entryMessageIds: ReadonlySet<string> | undefined;
  entryHistoryComplete: boolean;
  entryReadRevision: number;
  entryAttention: ReadonlyMap<string, Pick<MessageAttention, "unread"> | null>;
  active: boolean;
  ready: boolean;
  failed: boolean;
  /** The timeline shows this visit's loaded messages: the row may see them
   * until the returned function says it no longer does. */
  show: () => (() => void) | undefined;
}>;
const MessageVisitContext = createContext<MessageVisit | undefined>(undefined);

/** The channel visit that owns automatic reading and its entry reconciliation. */
export function useMessageVisit(
  session: RelaySession,
  channelId: string,
): MessageVisit | null | undefined {
  const visit = useContext(MessageVisitContext);
  if (!visit) return undefined;
  return visit.session === session && visit.channelId === channelId
    ? visit
    : null;
}

export function useMessageDeletion() {
  const management = useContext(Management);
  const editor = useMessageEditScope();
  return management
    ? (row: ChannelMessage, done?: (focus: boolean) => void) =>
        management.remove(row, done, () => editor?.focusTarget() ?? null)
    : undefined;
}

/**
 * Selected-message keys act as the message menu does, read when the key is
 * pressed. Delete covers your own messages; the menu also deletes for agent
 * owners, which needs ownership evidence a key cannot wait for.
 */
export function useMessageKeyActions(session: RelaySession) {
  const management = useContext(Management);
  const editor = useMessageEditScope();
  return useMemo(() => {
    if (!management) return undefined;
    const joined = (row: ChannelMessage) => joinedChannel(row, session);
    return {
      canDelete(row: ChannelMessage) {
        const channel = joined(row);
        return (
          !!channel &&
          !channel.readOnly &&
          !channel.archived &&
          !!session.viewer &&
          row.authorId === session.viewer &&
          !!session.outbox?.supports(5)
        );
      },
      remove(row: ChannelMessage) {
        management.remove(row, undefined, () => editor?.focusTarget() ?? null);
      },
      canMarkUnread(row: ChannelMessage) {
        if (!canMarkMessageUnread(row, session)) return false;
        return !session.unread.attention(row.channelId, row.id).unread;
      },
      markUnread(row: ChannelMessage) {
        management.report(undefined);
        void session.unread
          .markUnreadLocal({
            kind: "message",
            channelId: row.channelId,
            messageId: row.id,
          })
          .catch((cause) =>
            management.report(
              cause instanceof Error
                ? cause.message
                : "Could not update unread state. Try again.",
            ),
          );
      },
    };
  }, [management, editor, session]);
}

/** Your own messages and coordination between agents are never unread, so
 * they have no read state. A workflow you own posts as you but isn't you, so
 * its output keeps read state like anyone else's, and so does your relay of
 * your agent's message when unread counts it as that agent's mention. */
const readable = (row: ChannelMessage, session: RelaySession) =>
  row.audience !== "agents" &&
  (row.authorId !== session.viewer ||
    !!row.workflowOwnerId ||
    (!!row.relayedFrom?.verified &&
      session.unread.attention(row.channelId, row.id).status === "eligible"));

/** The listed channel of a delivered message the viewer can manage there. */
function joinedChannel(row: ChannelMessage, session: RelaySession) {
  const channel = session.channels
    .list()
    .channels.find((item) => item.id === row.channelId);
  return channel &&
    !channel.cached &&
    (!channel.readOnly || channel.viewerRole === "guest") &&
    !row.membership &&
    !row.diff &&
    (!row.delivery || ["accepted", "seen"].includes(row.delivery))
    ? channel
    : undefined;
}

/** Whether the viewer can mark `row` unread, whatever its read state now:
 * someone else's delivered message in a channel they have joined. */
export const canMarkMessageUnread = (
  row: ChannelMessage,
  session: RelaySession,
) => readable(row, session) && !!joinedChannel(row, session);

/** A failed or unconfirmed send is still this device's outbox intent. */
const unsent = (row: ChannelMessage) =>
  row.delivery === "failed" || row.delivery === "unknown";

/** An unconfirmed send may be discarded here only when no caller still owns its
 * recovery: a Solo follow-up's queue releases it once its record is gone. */
const discardable = (
  session: RelaySession,
  row: ChannelMessage,
  item: OutgoingEvent | undefined,
) =>
  item?.event.id === row.id &&
  item.delivery === row.delivery &&
  (row.delivery === "failed" ||
    !item.recovery ||
    followUpQueue(session).discardable(item));

/** Recovery stays outside virtualized rows; each conversation has one edit destination. */
export function MessageManagement({
  session,
  channelId,
  active = true,
  children,
}: {
  session: RelaySession;
  channelId?: string | undefined;
  active?: boolean | undefined;
  children: ReactNode;
}) {
  const presented = useConversationPresentation();
  const [selection, setSelection] = useState<Deletion>();
  if (!presented && selection) setSelection(undefined);
  const operations = useSyncExternalStore(
    session.outbox?.subscribe ?? noop,
    session.outbox?.snapshot ?? empty,
  );
  const deletable = useListedChannel(
    session.channels,
    selection?.row.channelId,
    (channel) =>
      !!channel &&
      !channel.cached &&
      (!channel.readOnly ||
        (channel.viewerRole === "guest" && !!selection?.authorization)),
  );
  const available =
    !selection ||
    ((!channelId || channelId === selection.row.channelId) &&
      (unsent(selection.row) || deletable));
  useEffect(() => {
    if (!available) setSelection(undefined);
  }, [available]);
  const visitChannelId = useListedChannel(
    session.channels,
    channelId,
    (channel) =>
      active &&
      channel &&
      !channel.cached &&
      session.viewer &&
      viewerMember(channel, session.viewer)
        ? channel.id
        : undefined,
  );
  // The timeline may mount only after loading or an inline seek completes.
  // Entry membership and provisional read evidence belong to this visit, not
  // to that later render or the first complete read snapshot.
  const captureVisit = () => {
    const window = channelId ? session.channels.window(channelId) : undefined;
    const rows = window?.rows ?? [];
    // An older page can mark the window verified while the catch-up head read
    // is still queued or in flight: those rows are not yet the head.
    const headPending = !!channelId && headReadPending(session.live, channelId);
    const entryAttention = new Map<
      string,
      Pick<MessageAttention, "unread"> | null
    >();
    if (channelId)
      for (const row of rows) {
        const attention = session.unread.attention(channelId, row.id);
        entryAttention.set(
          row.id,
          attention.status === "unknown" || attention.pending
            ? null
            : { unread: attention.unread },
        );
      }
    return {
      session,
      channelId,
      visitChannelId,
      // A window first opened this session or evicted since has no rows yet,
      // and one restored from disk, or whose stream dropped, shows rows its
      // head read has not verified. Either set would rule out every message
      // that arrived while the channel was not being followed.
      entryMessageIds:
        window?.status === "ready" &&
        window.freshness === "verified" &&
        !headPending
          ? new Set(rows.map((row) => row.id))
          : undefined,
      entryHistoryComplete:
        window?.status === "ready" &&
        window.freshness === "verified" &&
        !window.refreshing &&
        !headPending &&
        !window.loadingOlder &&
        !window.hasMore &&
        !window.historyLimited,
      entryReadRevision: session.unread.revision(),
      entryAttention,
    };
  };
  const [notice, setNotice] = useState<{
    visit: ReturnType<typeof captureVisit>;
    error?: string | undefined;
    entryReady: boolean;
    entryFailed: boolean;
  }>(() => ({
    visit: captureVisit(),
    entryReady: false,
    entryFailed: false,
  }));
  const { visit } = notice;
  const currentVisit =
    visit.session === session &&
    visit.channelId === channelId &&
    visit.visitChannelId === visitChannelId;
  if (!currentVisit)
    setNotice({
      visit: captureVisit(),
      error: undefined,
      entryReady: false,
      entryFailed: false,
    });
  // Captured reporters cannot overwrite errors from a later visit, even to
  // the same channel. Reset during render so stale alerts never reach children.
  // Consumers include every message row; a new value would re-render them all.
  const management = useMemo(
    () => ({
      session,
      channelId,
      operations,
      report: (error: string | undefined) =>
        setNotice((current) =>
          current.visit === visit ? { ...current, error } : current,
        ),
      remove(
        row: ChannelMessage,
        done?: (focus: boolean) => void,
        focus?: () => HTMLElement | null,
        authorization?: AgentOwnerAuthorization,
      ) {
        setSelection({ row, done, focus, authorization });
      },
    }),
    [session, channelId, operations, visit],
  );
  const messageVisit = useMemo(
    () => ({
      session: visit.session,
      channelId: visit.channelId,
      token: visit,
      entryMessageIds: visit.entryMessageIds,
      entryHistoryComplete: visit.entryHistoryComplete,
      entryReadRevision: visit.entryReadRevision,
      entryAttention: visit.entryAttention,
      active: !!visit.visitChannelId,
      ready: notice.visit === visit && notice.entryReady,
      failed: notice.visit === visit && notice.entryFailed,
      show: () =>
        visit.visitChannelId
          ? visits.get(visit.session)?.get(visit.visitChannelId)?.show()
          : undefined,
    }),
    [visit, notice.visit, notice.entryReady, notice.entryFailed],
  );
  useEffect(() => {
    const { session, visitChannelId } = visit;
    let active = true;
    const presence = visitChannelId
      ? enterVisit(session, visitChannelId)
      : undefined;
    if (presence)
      void presence.ready.then(
        () => {
          if (active)
            setNotice((current) =>
              current.visit === visit
                ? { ...current, entryReady: true }
                : current,
            );
        },
        (cause) => {
          if (active)
            setNotice((current) =>
              current.visit === visit
                ? {
                    ...current,
                    entryReady: true,
                    entryFailed: true,
                    error:
                      cause instanceof Error
                        ? cause.message
                        : "Could not restore unread state.",
                  }
                : current,
            );
        },
      );
    else
      setNotice((current) =>
        current.visit === visit
          ? { ...current, entryReady: true, entryFailed: false }
          : current,
      );
    return () => {
      active = false;
      presence?.leave();
    };
  }, [visit]);
  return (
    <Management.Provider value={management}>
      <MessageVisitContext.Provider value={messageVisit}>
        <MessageEditScope>{children}</MessageEditScope>
      </MessageVisitContext.Provider>
      {currentVisit && notice.error && <p role="alert">{notice.error}</p>}
      {presented && selection && available && (
        <DeleteMessageDialog
          key={selection.row.id}
          session={session}
          selection={selection}
          operations={operations}
          dispatched={(dialog) =>
            // The row hides now; MessageManagementStatus owns a failed delete.
            selection.done?.(
              document.activeElement === document.body ||
                !!selection.focus?.()?.contains(document.activeElement) ||
                !!dialog?.contains(document.activeElement),
            )
          }
          close={() => setSelection(undefined)}
        />
      )}
    </Management.Provider>
  );
}

/** Personal read/follow actions need current membership, not writing access. */
function useManagedMessage(row: ChannelMessage, session: RelaySession) {
  const management = useContext(Management);
  const joined = useListedChannel(
    session.channels,
    row.channelId,
    (channel) =>
      !!channel &&
      !channel.cached &&
      (!channel.readOnly || channel.viewerRole === "guest"),
  );
  return management &&
    joined &&
    !row.membership &&
    !row.diff &&
    (!row.delivery || ["accepted", "seen"].includes(row.delivery))
    ? management
    : undefined;
}

export function MessageReadStateItem({
  row,
  session,
}: {
  row: ChannelMessage;
  session: RelaySession;
}) {
  const management = useManagedMessage(row, session);
  const target = {
    kind: "message" as const,
    channelId: row.channelId,
    messageId: row.id,
  };
  useSyncExternalStore(
    (listener) => session.unread.subscribe(target, listener),
    () => session.unread.snapshot(target),
  );
  if (!management || !readable(row, session)) return null;
  const { unread } = session.unread.attention(row.channelId, row.id);
  return (
    <MenuItem
      onClick={() => {
        management.report(undefined);
        void (
          unread
            ? session.unread.markMessageRead(row.channelId, row.id)
            : session.unread.markUnreadLocal(target)
        ).catch((cause) =>
          management.report(
            cause instanceof Error
              ? cause.message
              : "Could not update unread state. Try again.",
          ),
        );
      }}
    >
      <MenuIcon>{unread ? <EnvelopeOpenIcon /> : <EnvelopeIcon />}</MenuIcon>
      {unread ? "Mark as read" : "Mark as unread"}
    </MenuItem>
  );
}

/** A message's management items for one group of its menu: follow, then pin,
 * in `more`; edit and delete in `edit`. */
export function MessageManagementItems({
  group,
  ...props
}: {
  row: ChannelMessage;
  session: RelaySession;
  group: "more" | "edit";
  canShowTitle?: boolean;
}) {
  if (unsent(props.row))
    return group === "edit" ? <UnsentMessageItems {...props} /> : null;
  return group === "more" ? (
    <>
      <FollowThreadItem {...props} />
      <PinMessageItem {...props} />
    </>
  ) : (
    <EditMessageItems {...props} />
  );
}

/** Removing an unsent message discards it from this device, so it is the only
 * item and channel state does not gate it. An unconfirmed send may have reached
 * the relay; a caller that owns its recovery confirms it instead. */
function UnsentMessageItems({
  row,
  session,
}: {
  row: ChannelMessage;
  session: RelaySession;
}) {
  const management = useContext(Management);
  const editor = useMessageEditScope();
  const afterClose = useAfterMessageMenuClose();
  if (
    !management ||
    row.authorId !== session.viewer ||
    row.membership ||
    row.diff ||
    (row.delivery === "unknown" &&
      !discardable(
        session,
        row,
        management.operations.find((item) => item.event.id === row.id),
      ))
  )
    return null;
  const remove = () =>
    management.remove(row, undefined, () => editor?.focusTarget() ?? null);
  return (
    <MenuItem onClick={() => (afterClose ? afterClose(remove) : remove())}>
      <MenuIcon>
        <TrashIcon size={14} />
      </MenuIcon>
      {row.delivery === "unknown"
        ? "Remove from this device"
        : "Delete message"}
    </MenuItem>
  );
}

function FollowThreadItem({
  row,
  session,
}: {
  row: ChannelMessage;
  session: RelaySession;
}) {
  const management = useManagedMessage(row, session);
  const dm = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => channel?.channelType === "dm",
  );
  const threadRootId = row.threadRootId ?? row.id;
  const following = useSyncExternalStore(session.unread.subscribeSync, () =>
    session.unread.following(row.channelId, threadRootId),
  );
  if (!management || dm) return null;
  return (
    <MenuItem
      onClick={() => {
        management.report(undefined);
        session.unread
          .follow(row.channelId, threadRootId, !following)
          .catch((cause: unknown) =>
            management.report(
              cause instanceof Error
                ? cause.message
                : "Could not save thread follow. Try again.",
            ),
          );
      }}
    >
      <MenuIcon>{following ? <BellMinusIcon /> : <BellPlusIcon />}</MenuIcon>
      {following ? "Unfollow thread" : "Follow thread"}
    </MenuItem>
  );
}

function PinMessageItem({
  row,
  session,
}: {
  row: ChannelMessage;
  session: RelaySession;
}) {
  const management = useManagedMessage(row, session);
  const archived = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => !!channel?.archived,
  );
  const dm = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => channel?.channelType === "dm",
  );
  const writable = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => !!channel && !channel.readOnly && !channel.cached,
  );
  // A Solo chat has one person, so it offers no pins.
  const solo = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => channel?.channelType === "solo",
  );
  const canPin =
    !!management &&
    writable &&
    !archived &&
    !solo &&
    !!session.outbox?.supports(PIN_KIND);
  const pins = usePinnedMessages(session, canPin ? row.channelId : undefined);
  if (!management || !canPin || pins.status !== "ready") return null;
  return (
    <MenuItem
      disabled={management.operations.some(
        (item) =>
          ["sending", "accepted"].includes(item.delivery) &&
          [PIN_KIND, UNPIN_KIND].includes(item.event.kind) &&
          item.event.tags.some(([name, id]) => name === "e" && id === row.id),
      )}
      onClick={() => {
        management.report(undefined);
        try {
          session.messages.pin(row.channelId, row.id, !pins.set.has(row.id));
        } catch (cause) {
          management.report(
            cause instanceof Error
              ? cause.message
              : "Could not update the pin. Try again.",
          );
        }
      }}
    >
      <MenuIcon>{pins.set.has(row.id) ? <PinOffIcon /> : <PinIcon />}</MenuIcon>
      {`${pins.set.has(row.id) ? "Unpin from" : "Pin to"} ${dm ? "DM" : "channel"}`}
    </MenuItem>
  );
}

function EditMessageItems({
  canShowTitle,
  row,
  session,
}: {
  canShowTitle?: boolean;
  row: ChannelMessage;
  session: RelaySession;
}) {
  const management = useManagedMessage(row, session);
  const editor = useMessageEditScope();
  const afterClose = useAfterMessageMenuClose();
  const archived = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => !!channel?.archived,
  );
  const writable = useListedChannel(
    session.channels,
    row.channelId,
    (channel) => !!channel && !channel.readOnly && !channel.cached,
  );
  const ownership = useAgentOwnerEvidence(
    session,
    management && !archived && row.authorId !== session.viewer
      ? row.authorId
      : undefined,
  );
  if (!management) return null;
  const busy = management.operations.some(
    (item) =>
      ["sending", "accepted"].includes(item.delivery) &&
      [5, 40003].includes(item.event.kind) &&
      item.event.tags.some(([name, id]) => name === "e" && id === row.id),
  );
  const own = row.authorId === session.viewer && !archived;
  const editable = writable && own && lastEditableMessage(session, [row]);
  const canEdit = editable && editor?.current;
  const authorization =
    row.authorId !== session.viewer &&
    session.viewer &&
    ownership.status === "ready" &&
    ownership.owner === session.viewer
      ? { agentId: row.authorId, ownerId: session.viewer }
      : undefined;
  const canToggleTitle =
    editable &&
    (row.signerId ?? row.authorId) === session.viewer &&
    !row.threadRootId &&
    !row.messageData &&
    (row.threadTitle || (canShowTitle && canClaimThreadTitle(row)));
  const canDelete =
    ((writable && own) || !!authorization) && session.outbox?.supports(5);
  const act = (action: () => void) =>
    afterClose ? afterClose(action) : action();
  return (
    <>
      {canToggleTitle && (
        <MenuItem
          disabled={busy}
          onClick={() => {
            management.report(undefined);
            session.messages
              .setThreadTitle(row, !row.threadTitle)
              .catch((cause: unknown) =>
                management.report(
                  cause instanceof Error
                    ? cause.message
                    : "Could not update the thread title. Try again.",
                ),
              );
          }}
        >
          <MenuIcon>
            {row.threadTitle ? <ArrowsOutIcon /> : <ArrowsInIcon />}
          </MenuIcon>
          {row.threadTitle
            ? "Show in full for everyone"
            : "Minimize for everyone"}
        </MenuItem>
      )}
      {canEdit && (
        <MenuItem
          disabled={
            busy ||
            management.operations.some(
              (item) =>
                item.event.kind === 5 &&
                item.event.tags.some(
                  ([name, id]) => name === "e" && id === row.id,
                ),
            )
          }
          onClick={() => act(() => editor.current?.(row))}
        >
          <MenuIcon>
            <PencilSimpleIcon size={14} />
          </MenuIcon>
          Edit message
        </MenuItem>
      )}
      {canDelete && (
        <MenuItem
          disabled={
            busy ||
            management.operations.some(
              (item) =>
                item.event.kind === 40003 &&
                item.event.tags.some(
                  ([name, id]) => name === "e" && id === row.id,
                ),
            )
          }
          onClick={() =>
            act(() =>
              management.remove(
                row,
                undefined,
                () => editor?.focusTarget() ?? null,
                authorization,
              ),
            )
          }
        >
          <MenuIcon>
            <TrashIcon size={14} />
          </MenuIcon>
          Delete message
        </MenuItem>
      )}
    </>
  );
}

function DeleteMessageDialog({
  session,
  selection,
  operations,
  dispatched,
  close,
}: {
  session: RelaySession;
  selection: Deletion;
  operations: readonly OutgoingEvent[];
  dispatched(dialog: Element | null): void;
  close(): void;
}) {
  const { row, authorization } = selection;
  const [operationId, setOperationId] = useState(
    () =>
      operations.find(
        (item) =>
          item.event.kind === 5 &&
          item.event.tags.some(([name, id]) => name === "e" && id === row.id),
      )?.event.id,
  );
  const cancelAction = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string>();
  // Deleting an unsent message discards only its outbox intent. An unconfirmed
  // one may already be on the relay; discarding it never retracts that copy.
  const local = unsent(row);
  const unconfirmed = row.delivery === "unknown";
  const [discarding, setDiscarding] = useState(false);
  const operation = operations.find((item) => item.event.id === operationId);
  const pending = operation?.delivery === "sending" || discarding;
  const retryable =
    operation?.delivery === "failed" || operation?.delivery === "unknown";
  // The row hides optimistically; MessageManagementStatus owns failures.
  useCloseAfterPaint(!!operationId && !retryable, close);
  const run = async (event: MouseEvent<HTMLButtonElement>) => {
    const dialog = event.currentTarget.closest('[role="alertdialog"]');
    setError(undefined);
    try {
      if (
        !local &&
        !session.channels
          .list()
          .channels.some(
            (channel) =>
              channel.id === row.channelId &&
              !channel.archived &&
              !channel.cached &&
              (!channel.readOnly ||
                (channel.viewerRole === "guest" && !!authorization)),
          )
      )
        throw new Error(
          "This conversation is no longer available for changes.",
        );
      if (local) {
        // dismiss() leaves a send that is retrying alone, without an error.
        const item = session.outbox
          ?.snapshot()
          .find((item) => item.event.id === row.id);
        if (!session.outbox || !discardable(session, row, item))
          throw new Error(
            "This message’s delivery changed. Cancel to see its current status.",
          );
        setDiscarding(true);
        await (unconfirmed && item?.recovery
          ? followUpQueue(session).discard(row.id)
          : session.outbox.dismiss(row.id));
        close();
      } else if (operationId) {
        session.outbox?.retry(operationId);
        dispatched(dialog);
      } else {
        const id = session.messages.remove([row.id], authorization);
        setOperationId(id);
        dispatched(dialog);
      }
    } catch (cause) {
      setDiscarding(false);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not delete this message. Try again.",
      );
    }
  };
  return (
    <AlertDialog
      title={
        unconfirmed ? "Remove message from this device?" : "Delete message?"
      }
      initialFocus={cancelAction}
      description={
        unconfirmed
          ? "Buzz couldn’t confirm whether this message was delivered. Removing it stops this device from sending it. If it was delivered, it stays in the conversation. This cannot be undone."
          : local
            ? "This message wasn’t sent. Deleting it removes it from this device. This cannot be undone."
            : "This requests removal of this message from Buzz’s relay. People may still have copies. This cannot be undone."
      }
      pending={pending}
      finalFocus={() =>
        operationId || discarding ? (selection.focus?.() ?? true) : true
      }
      onClose={close}
      actions={
        <>
          <Button ref={cancelAction} disabled={pending} onClick={close}>
            {operationId ? "Close" : "Cancel"}
          </Button>
          <Button variant="destructive" disabled={pending} onClick={run}>
            {pending
              ? unconfirmed
                ? "Removing…"
                : "Deleting…"
              : retryable
                ? "Retry"
                : unconfirmed
                  ? "Remove"
                  : "Delete"}
          </Button>
        </>
      }
    >
      {(error || retryable) && (
        <p role="alert">
          {error ??
            operation?.error ??
            "Delivery could not be confirmed. Retry sends the same operation."}
        </p>
      )}
    </AlertDialog>
  );
}

/** Recovery survives a removed row, closed dialog, navigation and restored outbox. */
export function MessageManagementStatus() {
  const management = useContext(Management);
  const [error, setError] = useState<string>();
  if (!management) return null;
  const { session, channelId, operations } = management;
  const pending = operations.filter(
    (item) =>
      (item.event.kind === 40003 ||
        item.event.kind === PIN_KIND ||
        item.event.kind === UNPIN_KIND ||
        (item.event.kind === 5 &&
          item.event.tags.some(
            ([name, kind]) =>
              name === "k" && ["9", "40002"].includes(kind ?? ""),
          ))) &&
      item.event.tags.some(([name, id]) => name === "h" && id === channelId) &&
      ["failed", "unknown"].includes(item.delivery),
  );
  return (
    <>
      {pending.map((item) => (
        <div
          key={item.event.id}
          className={styles.messageActionNotice}
          role="status"
        >
          <p>
            {item.event.kind === 40003
              ? "Message edit"
              : item.event.kind === PIN_KIND
                ? "Pin"
                : item.event.kind === UNPIN_KIND
                  ? "Unpin"
                  : "Message deletion"}
            : {item.error ?? "Delivery could not be confirmed."}
          </p>
          {item.event.kind === 40003 && <p>{item.event.content}</p>}
          {refusedPinCommand(item) ? (
            <p>
              <RefusedPin source={session} item={item} />
            </p>
          ) : (
            <>
              {item.delivery === "unknown" && (
                <p>
                  This may already have reached the conversation. Retry sends
                  the same operation; dismissing does not undo it.
                </p>
              )}
              <RetryMessageUpdate session={session} event={item.event} />
            </>
          )}
          <Button
            onClick={async () => {
              try {
                await session.outbox?.dismiss(item.event.id);
                setError(undefined);
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "Could not dismiss the operation.",
                );
              }
            }}
          >
            {item.delivery === "failed"
              ? "Discard failed update"
              : "Dismiss unconfirmed update"}
          </Button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function RetryMessageUpdate({
  session,
  event,
}: {
  session: RelaySession;
  event: OutgoingEvent["event"];
}) {
  const eligible = useSyncExternalStore(
    (listener) => {
      const offChannels = session.channels.subscribeList(listener);
      const offProfiles = session.profiles.subscribe(listener);
      return () => {
        offChannels();
        offProfiles();
      };
    },
    () => session.messages.canRetry(event),
  );
  return (
    <Button
      disabled={!eligible}
      onClick={() => session.outbox?.retry(event.id)}
    >
      Retry message update
    </Button>
  );
}
