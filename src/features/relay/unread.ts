import {
  isValidActivityChannelId,
  type ActivityRow,
  type ActivityTarget,
} from "./activity-api";
import { cachedByteSize } from "./budget";
import { channelRowChannel, channelRowKind, viewerMember } from "./membership";
import type { ProfileQueries } from "./profile-directory";
import { workflowOwner } from "./workflow-attribution";
import { agentAudience, detailsBrief, messageAudience } from "./audience";
import {
  senderKey,
  type InboxItem,
  type InboxSender,
  type InboxSnapshot,
} from "./inbox";
import type { ChannelMessage, ChannelQueries } from "./contracts";
import type { EventData, RelayEvent } from "./events";
import {
  effectiveFrontier,
  overrideActive,
  ownValue,
  targetKey,
  type ReadTarget,
  type ReadState,
} from "./read-state-model";
import type {
  createReadState,
  ReadMutationResult,
  ReadSyncSnapshot,
} from "./read-state";
import type { ReadJournal } from "./read-state-storage";
import { markMessage } from "./read-state-retention";
import { LIVE_RESUME_LAG } from "./live";
import type { Priority, RelayReader } from "./reader";
import { foldMessages, deletionApplies, messageAuthor } from "./fold";
import { reactionTarget } from "./reaction-target";
import { compareIds, eventMs } from "./message-order";
import { threadReference } from "./thread-reference";
import {
  memoryThreadFollows,
  THREAD_FOLLOW_LIMIT,
  type ThreadFollows,
  type ThreadFollowStorage,
} from "./thread-follows";
import { freezeArray } from "../../shared/freeze-array.ts";
import {
  agentSender,
  relayedAgentPending,
  sentEvent,
  verifiedRelayedAgent,
  type QuietAgentView,
} from "./quiet-agents";

/** One active member channel evaluated by `unread.planCarryover`. */
export type CarryoverChannel = Readonly<{ id: string; dm: boolean }>;

/** Engine-owned carryover plan result:
 * - `wait`: passive wait for engine signals (`subscribeEvidence`, roster, sync)
 *   while repair or thread lookups are still running;
 * - `retry`: transient relay read failed or an empty preview needs backoff;
 * - `ready`: exact `(channelId, rootId?)` targets to send as `carry_unread`. */
export type CarryoverPlanResult =
  | Readonly<{ kind: "wait" }>
  | Readonly<{ kind: "retry" }>
  | Readonly<{ kind: "ready"; targets: readonly ActivityTarget[] }>;

/** Passive, no-fetch, no-refold unread state for one channel with observed local
 * evidence, used by debounced shadow comparison without triggering lookups or
 * message folding. */
export type ShadowChannelState = Readonly<{
  snapshot: UnreadSnapshot;
  threads: ReadonlyMap<
    string,
    Readonly<{ unread: boolean; marked: boolean; unmarkedUnread?: boolean }>
  >;
  sharedRow?: Readonly<{ observedCount: number; attentionCount: number }>;
}>;

export type UnreadSnapshot = Readonly<{
  target: ReadTarget;
  /** Latest verified content evidence, including read and self-authored
   * messages, apart from agents' messages in quiet-agent conversations. */
  latestMessage?: Readonly<{ id: string; createdAt: number }>;
  /** Channel targets: the id of the oldest unread message the channel's
   * timeline shows (a top-level post or broadcast reply), in rendered order.
   * Bounded like `observedCount`: missing history can leave a later message
   * the oldest one known. Absent when none is unread. */
  oldestUnreadId?: string;
  /** Channel targets: a repair has read every channel in unread scope since
   * evidence was last emptied or a channel entered that scope, so evidence
   * reaches past the rows channel windows loaded, up to the repair's per-batch
   * limit. Later repairs keep it. */
  sampled?: true;
  /** Channel targets without `sampled`: a repair that can set it is reading,
   * is about to start again, or has not been asked for (`ensure` starts one).
   * Absent once one ends without sampling and none is due (it failed, evidence
   * overflowed, or a dropped connection or access change abandoned it) until
   * another starts. */
  sampling?: true;
  /** null means unobserved/denied, never a fabricated zero or an exact relay total. */
  observedCount: number | null;
  attentionCount: number | null;
  coverage: "unknown" | "observed";
  freshness: "unknown" | "observed" | "stale";
  manual: "none" | "local-only" | "remote";
  /** Messages in this target that this device marked unread (device-only, never
   * sent anywhere), and how many of them count as attention. Part of the
   * snapshot's equality, so a mark alone notifies. Absent when none. */
  marked?: Readonly<{ count: number; attention: number }>;
  error?: string | undefined;
  /** Channel targets with observed evidence: what the channel's sidebar row
   * shows. Opening a channel sees everything in it (`seen:`), so the row
   * quiets while its messages and threads stay unread everywhere else. Absent
   * under explicit unread intent, which shows the whole channel again. */
  row?: Readonly<{
    observedCount: number;
    attentionCount: number;
    /** Threads with unread replies the row still shows. */
    threadCount: number;
    /** Ordinary messages the row counts because each was marked unread:
     * that intent shows even where mute quiets ordinary arrivals. */
    markedCount: number;
  }>;
}>;
/** Whether a channel's sidebar row shows unread. Opening a channel quiets
 * its row (`row`); a muted channel still shows its mentions and messages
 * marked unread, and a muted DM still shows. */

/** A Map that counts its changes, so readers can tell when it may differ. */
class RevisedMap<K, V> extends Map<K, V> {
  revision = 0;
  override set(key: K, value: V) {
    this.revision++;
    return super.set(key, value);
  }
  override delete(key: K) {
    const deleted = super.delete(key);
    if (deleted) this.revision++;
    return deleted;
  }
  override clear() {
    if (this.size) this.revision++;
    super.clear();
  }
}

export function rowUnread(
  snapshot: UnreadSnapshot,
  dm: boolean,
  muted: boolean,
) {
  const { observedCount, attentionCount } = snapshot.row ?? snapshot;
  return (
    snapshot.manual !== "none" ||
    !!snapshot.row?.markedCount ||
    ((observedCount ?? 0) > 0 && (dm || !muted || (attentionCount ?? 0) > 0))
  );
}

export type MessageAttention = Readonly<{
  status: "unknown" | "ineligible" | "eligible";
  category?: "mention" | "direct" | "thread";
  /** The event mentions the viewer, excluding trusted workflow-owner attribution. */
  mentioned?: boolean;
  rootId?: string;
  /** The event is a thread reply, even while its root is unknown. */
  reply?: true;
  /** The reply's conversation is still being looked up; it may become thread
   * attention when the lookup finishes. Or, with `category: "mention"`, the
   * viewer relayed it for an agent whose attestation may still verify, which
   * would make it that agent's counted mention. */
  pending?: boolean;
  unread: boolean;
  viewing: boolean;
  /** This device marked the message unread (`markUnreadLocal`), whatever the
   * read position says. */
  marked?: true;
  /** A channel-wide read reaches this row: the channel's read frontier, its
   * catch-up mark (`activity:`) for an ordinary top-level message, or the
   * retention floor. Each also reads every older ordinary top-level message,
   * which the row's own `msg:` or `thread:` mark does not. */
  prefixRead?: true;
}>;
export type ThreadActivityItem = Readonly<{
  channelId: string;
  rootId: string;
  latestMessageId: string;
  authorId: string;
  workflowOwnerId?: string | undefined;
  createdAt: number;
  preview: string;
  unreadCount: number;
  /** An unread reply is in a conversation of the viewer's own, rather than
   * counting only as a mention or broadcast. */
  participating?: true;
  /** The newest unread reply that mentions the viewer. */
  mention?: MentionActivityItem;
  /** How many unread replies this device marked unread (device-only), so a
   * mark alone changes the item. */
  marked?: number;
}>;
export type MentionActivityItem = Readonly<{
  channelId: string;
  messageId: string;
  authorId: string;
  workflowOwnerId?: string | undefined;
  createdAt: number;
  preview: string;
}>;
export type ThreadActivitySnapshot = Readonly<{
  channelId: string;
  /** null means activity evidence is unknown or access is denied. */
  items: readonly ThreadActivityItem[] | null;
  /** Unread top-level messages that mention the viewer, newest first. A
   * reply's mention is listed under its thread instead, and in neither while
   * its thread root is unresolved. */
  mentions?: readonly MentionActivityItem[];
  coverage: "unknown" | "observed";
  freshness: "unknown" | "observed" | "stale";
  error?: string | undefined;
}>;
export type UnreadMessageItem = Readonly<{
  id: string;
  createdAt: number;
  authorId: string;
  /** Replies only: the thread's root. */
  rootId?: string;
}>;
export type UnreadMessagesSnapshot = Readonly<{
  channelId: string;
  /** The messages `observedCount` counts, newest first. null when it is null. */
  items: readonly UnreadMessageItem[] | null;
  /** More unread messages are known than the limit returned. */
  truncated?: true;
  /** Unread messages may be missing from the list: no repair has sampled
   * every channel, evidence is stale, capacity dropped the channel's oldest
   * rows, or the channel's last repair batch filled its limit and a row it
   * left out could be unread. */
  incomplete?: true;
}>;
export type ReadingHandle = Readonly<{
  /** Qualified visible rows only. This publishes no read intent and ends with the
   * lease. `visible` decides each of this channel's rows; `measured` says the
   * row is among `messageIds`. A consumer that is re-measuring may confirm any
   * of its rows on demand instead. */
  view(
    messageIds: readonly string[],
    visible: (messageId: string, measured: boolean) => boolean,
  ): void;
  /** Only message IDs actually visible to the active consumer; no caller
   * timestamps. Resolves to the IDs this call read (or found read already),
   * leaving out any the lease declined; undefined from older hosts. */
  observe(
    messageIds: readonly string[],
  ): Promise<readonly string[] | undefined>;
  /** Bottom dwell through verified evidence; channel catch-up reads the
   * timeline's mentions and broadcasts by message, never other replies.
   * Resolves to false when the lease declined it and nothing was read: the
   * lease is no longer valid (a newer Mark as unread), the message is not
   * the live bottom, or it is a broadcast reply. Undefined from older
   * hosts. */
  catchUp(messageId: string, rootId?: string): Promise<boolean | undefined>;
  dispose(): void;
}>;
export interface UnreadCapability {
  inbox(): InboxSnapshot;
  subscribeInbox(listener: () => void): () => void;
  snapshot(target: ReadTarget): UnreadSnapshot;
  /** Same verified attention/frontier policy as badges, not a notification event source.
   * With `threadReadThrough`, a reply's thread is read only through that
   * earlier `threadReadThrough` result, as if its later thread reads had not
   * happened; individual reply marks still count. */
  attention(
    channelId: string,
    messageId: string,
    threadReadThrough?: number,
  ): MessageAttention;
  subscribe(target: ReadTarget, listener: () => void): () => void;
  activity(channelId: string): ThreadActivitySnapshot;
  subscribeActivity(channelId: string, listener: () => void): () => void;
  /** The channel's unread messages from retained evidence, at most `limit`
   * (default 200, rounded down, at most 500; below 1 lists none). Reads no
   * relay and opens no window; re-read it when the channel's `subscribe`
   * fires and after the caller's own reads. Older hosts may omit it. */
  messages?(channelId: string, limit?: number): UnreadMessagesSnapshot;
  sync(): ReadSyncSnapshot;
  subscribeSync(listener: () => void): () => void;
  ensure(): Promise<void>;
  refresh(): Promise<void>;
  retrySync(): Promise<void>;
  /** Durable local intent revision, not sync-health changes or row `seen:`
   * marks. */
  revision(): number;
  /** Access/cache/connection retirement fence. */
  generation(): number;
  /** `rootId` names the thread a reader shows, which bounds its DM reads.
   * `visit` is one reader's stay in this conversation, across its leases:
   * a message marked unread while that visit shows it stays unread until
   * the visit measures it away or `leave`s. Without it, the lease is the visit. */
  reading(channelId: string, rootId?: string, visit?: object): ReadingHandle;
  /** `visit` presents this thread in a pane, whether or not any row counts as
   * shown: the thread marked unread during it stays marked through its
   * catch-ups until `leave`. Presence reads nothing. */
  present(channelId: string, rootId: string, visit: object): void;
  /** The reader departed: a return is a new visit. */
  leave(visit: object): void;
  /** Whether the viewer follows this canonical root: an explicit choice,
   * otherwise writing or replying anywhere in its thread. */
  following(channelId: string, rootId: string): boolean;
  /** Through when every reply in a thread is read, except replies marked
   * unread: its read or catch-up mark, a channel-wide read, or the retention
   * floor. Individual reply marks do not count: they say nothing of older
   * replies. */
  threadReadThrough(channelId: string, rootId: string): number;
  /** Saves an explicit choice; resolves once it is saved and rejects,
   * unchanged, if not. Wakes `subscribeSync` listeners. */
  follow(channelId: string, rootId: string, following: boolean): Promise<void>;
  /** Explicit prefix intent, unlike individual-message visibility observations. */
  markThrough(
    target: ReadTarget,
    messageId: string,
  ): Promise<ReadMutationResult>;
  /** An Activity row's `readThrough` steps as one explicit intent, saved in
   * order. Local unread intent is cut once, at the call: a newer Mark as
   * unread on a later step's target, even one queued behind an earlier step,
   * rejects that step and stops the rest. */
  markReadThrough(
    steps: readonly Readonly<{ target: ReadTarget; messageId: string }>[],
  ): Promise<readonly ReadMutationResult[]>;
  /** `markReadThrough`'s steps, each saved when its caller runs it, so a
   * caller can check between steps and retry one. The cut is still the
   * preparing call's: running a step again cannot clear a newer Mark as
   * unread on its target. Run them in order. */
  prepareReadThrough(
    steps: readonly Readonly<{ target: ReadTarget; messageId: string }>[],
  ): readonly (() => Promise<ReadMutationResult>)[];
  /** Explicit read of these verified top-level messages in one save, as the
   * reader's catch-up reads a channel bottom: the channel catch-up mark reads
   * ordinary messages through the newest, and still-unread mentions,
   * broadcasts and marked messages are read individually. Replies stay unread. */
  markTimelineRead(
    channelId: string,
    messageIds: readonly string[],
  ): Promise<ReadMutationResult>;
  markMessageRead(
    channelId: string,
    messageId: string,
  ): Promise<ReadMutationResult>;
  /** Explicitly read exactly these captured messages, never subtrees or prefixes.
   * Only results with `undoScope: "captured-action"` and `undo` offer the full
   * receipt and saved-reminder inverse. Older handles may restore saved
   * reminders only. Synced prefixes stay monotonic.
   * A later overlapping read or local unread intent, retention change that
   * touches its inverse, or lost action validity expires the inverse; unrelated
   * writes do not. A Mark as unread on a selected ID that saves after it
   * also expires it. Older hosts may omit this capability. */
  markCapturedMessagesRead?(
    messageIds: readonly string[],
  ): Promise<ReadMutationResult>;
  /** End the channel visit. */
  leaveChannel(channelId: string): void;
  /** Start a channel visit; settles once saved read state is loaded. */
  enterChannel(channelId: string, active?: boolean): Promise<void>;
  setChannelActive(channelId: string, active: boolean): void;
  /** Explicit channel prefix through retained verified evidence, including replies. */
  markChannelRead(channelId: string): Promise<ReadMutationResult>;
  /** Capture one prefix/time cut; each invocation queues that same intent for
   * retry. A newer saved local manual mark rejects the entire save. Capture
   * needs initialized read-state storage; retry capture after readiness.
   * `rootId` names a DM thread shown alone: the cut is then its reader's.
   * Saved results may expose Undo for cleared saved journal markers. Any later
   * save that advances the journal revision, even unrelated, conservatively
   * expires it. */
  prepareChannelRead(
    channelId: string,
    rootId?: string,
  ): () => Promise<ReadMutationResult>;
  /** Capture retained verified incoming replies to a canonical root, excluding the root
   * itself. Retries keep the same message/timestamp set, never later arrivals.
   * Clears that thread's local mark, not independent root/channel/other-thread
   * marks. Newer saved local manual intent rejects the whole save. Requires
   * initialized read-state storage; does not create or retire reading leases. */
  prepareThreadRead(
    channelId: string,
    rootId: string,
  ): () => Promise<ReadMutationResult>;
  /** `markChannelRead` serialised over every accessible listed channel, or only
   * those in `channelIds`, that still shows unread evidence or a local mark.
   * Channels with nothing to clear are skipped, so an already-read community
   * costs no writes. One failing channel does not stop the rest; the first
   * failure is rethrown after the sweep. Results omit per-channel Undo handles
   * because later saves expire earlier ones. */
  markAllChannelsRead(
    channelIds?: ReadonlySet<string>,
  ): Promise<readonly ReadMutationResult[]>;
  markUnreadLocal(target: ReadTarget): Promise<ReadMutationResult>;
  clearUnreadLocal(target: ReadTarget): Promise<ReadMutationResult>;
  readonly syncedManualUnread: false;
}
/** How far before the newest event a batch already returned a repair reads
 * again (seconds): the relay accepts a created_at up to 900s from its clock, so
 * an event stored after that read can be older than the newest one it returned. */
const REPAIR_OVERLAP = LIVE_RESUME_LAG;
/** Rows one repair read asks for per batch. A read that returns this many may
 * have been cut off, and says nothing about what lay beyond the cut. */
const REPAIR_LIMIT = 500;
const MESSAGES_LIMIT = 200;
const MESSAGES_MAX = 500;
/** Retained evidence bounds. A full window drops its oldest rows down to the
 * low-water marks, so eviction runs once per quarter-window of arrivals. */
const EVIDENCE_EVENTS = 4096;
const EVIDENCE_BYTES = 8 * 1024 * 1024;
const EVIDENCE_LOW_EVENTS = 3072;
const EVIDENCE_LOW_BYTES = 6 * 1024 * 1024;
const eventBytes = (event: RelayEvent) => cachedByteSize(event);
const noMentions = Object.freeze({ content: "", mentions: Object.freeze([]) });
/** A message body as a preview shows it: a details message's brief, as the
 * chat shows it before it opens, and any other body whole. */
const previewBody = (content: string, audience: string | undefined) =>
  audience === "details" ? detailsBrief(content) : content;
/** A row's preview text: its body, or a plain description of its attachments
 * when attachment presentation left no text, so the row is never blank. */
const previewText = (message: ChannelMessage) => {
  const body = previewBody(message.content, message.audience);
  if (body.trim() || !message.attachments.length) return body;
  const count = message.attachments.length;
  const [first] = message.attachments;
  const kind = message.attachments.every((item) => item.kind === first?.kind)
    ? first?.kind
    : undefined;
  const noun =
    kind === "image" ? "image" : kind === "video" ? "video" : "attachment";
  return count === 1
    ? `${noun[0]?.toUpperCase()}${noun.slice(1)}`
    : `${count} ${noun}s`;
};
/** Only what an Inbox preview binds, so other changes to the message keep the
 * snapshot equal. */
const rowPreviewMentions = (row: ChannelMessage) => ({
  content: row.content,
  // A patch shows as raw text, so it binds no one.
  mentions: row.diff ? [] : row.mentions,
  ...(row.mentionReferences && !row.diff
    ? { mentionReferences: row.mentionReferences }
    : {}),
  ...(row.edited ? { edited: true as const } : {}),
  ...(row.attachmentSeams ? { attachmentSeams: row.attachmentSeams } : {}),
});

/** Folded Inbox preview and verified thread root for one retained message. */
export type InboxMessageProjection = Readonly<{
  rootId?: string;
  reply?: true;
  authorId: string;
  workflowOwnerId?: string | undefined;
  preview: string;
  previewMessageId: string;
  previewMentions: InboxItem["previewMentions"];
  createdAt: number;
}>;

/** Rendered message order: effective ms, then event id. */
const order = (a: RelayEvent, b: RelayEvent) =>
  eventMs(a) - eventMs(b) || compareIds(a.id, b.id);
const contentKind = (event: RelayEvent) =>
  event.kind === 9 || event.kind === 40002 || event.kind === 40008;
/** One channel's contribution to the Inbox, valid while what it was computed
 * from holds: the index generation, the channel's type and evidence count, and
 * the span of read floors that leave every evidence entry's side of it alone. */
type InboxChannel = {
  generation: number;
  type: string | undefined;
  count: number;
  floorFrom: number;
  floorBefore: number;
  items: readonly InboxItem[];
};
const sameItems = (a: readonly InboxItem[], b: readonly InboxItem[]) =>
  a.length === b.length && a.every((item, i) => item === b[i]);
const sameOverride = (
  a: ReadState["overrides"][string] | undefined,
  b: ReadState["overrides"][string] | undefined,
) =>
  a === b ||
  (!!a &&
    !!b &&
    a.set === b.set &&
    a.clear === b.clear &&
    a.baseline === b.baseline);
function changedKeys<T>(
  before: Readonly<Record<string, T>>,
  after: Readonly<Record<string, T>>,
  same: (a: T | undefined, b: T | undefined) => boolean,
  into: Set<string>,
) {
  if (before === after) return;
  for (const key of Object.keys(after))
    if (!same(Object.hasOwn(before, key) ? before[key] : undefined, after[key]))
      into.add(key);
  for (const key of Object.keys(before))
    if (!Object.hasOwn(after, key)) into.add(key);
}

/**
 * Live Inbox recompute window. Each recompute folds every channel (7-70 ms at
 * 100-1000 items), so a burst would otherwise cost that per message. 200 ms
 * caps it at 5 per second and stays at the edge of perceived-instant feedback
 * for a list nobody is typing into; read marks and user actions bypass it.
 */
const INBOX_COALESCE_MS = 200;
/** Inbox items are frozen, so a kept item's serialized form never changes. */
const inboxJsonCache = new WeakMap<object, string>();
const inboxJson = (item: object) => {
  let json = inboxJsonCache.get(item);
  if (json === undefined) {
    json = JSON.stringify(item);
    inboxJsonCache.set(item, json);
  }
  return json;
};
/** Kinds kept as evidence: messages, edits and deletions. */
const ACCEPTED_KINDS: ReadonlySet<number> = new Set([
  9, 40002, 40008, 40003, 5, 9005,
]);
const channelIds = new WeakMap<EventData, string | undefined>();
/** Verified events are frozen, and every evidence index asks for each one. */
const channelOf = (event: EventData) => {
  if (channelIds.has(event)) return channelIds.get(event);
  const tags = event.tags.filter(([name]) => name === "h");
  const channelId = tags.length === 1 ? tags[0]?.[1] : undefined;
  channelIds.set(event, channelId);
  return channelId;
};
const auxiliaryKind = (event: RelayEvent) =>
  event.kind === 40003 || event.kind === 5 || event.kind === 9005;
/** Resolve every owning channel through bounded reference-only auxiliary ancestry.
 * A missing target, cycle, or unsupported intermediary fails closed. */
function channelOwnership(find: (id: string) => RelayEvent | undefined) {
  const memo = new Map<string, ReadonlySet<string> | undefined>();
  const visiting = new Set<string>();
  function owners(event: RelayEvent): ReadonlySet<string> | undefined {
    if (memo.has(event.id)) return memo.get(event.id);
    if (visiting.has(event.id) || visiting.size >= 32) return;
    visiting.add(event.id);
    const direct = channelOf(event);
    let resolved: Set<string> | undefined;
    if (contentKind(event)) {
      if (direct) resolved = new Set([direct]);
    } else if (auxiliaryKind(event)) {
      resolved = direct ? new Set([direct]) : new Set();
      const targets = event.tags.flatMap(([name, id]) =>
        name === "e" && id ? [id] : [],
      );
      if (!direct && !targets.length) resolved = undefined;
      for (const id of targets) {
        const target = find(id);
        const inherited = target && owners(target);
        if (!inherited) {
          resolved = undefined;
          break;
        }
        for (const channel of inherited) resolved?.add(channel);
      }
      if (!resolved?.size) resolved = undefined;
    }
    visiting.delete(event.id);
    memo.set(event.id, resolved);
    return resolved;
  }
  return owners;
}
/** Shown when another device's follow choices can't be read here. */
const FOLLOWS_INCOMPLETE =
  "Some follow choices from your other devices can't be read here, so their replies may not count as unread";

/** Bounded verified evidence and one projection; no sidebar counters, sockets or implicit reads. */
export function createUnread({
  reads,
  channels,
  reader,
  viewer,
  relayAuthor,
  signingAuthority,
  workflowAuthority,
  profiles,
  quietAgents,
  notify = (listener) => listener(),
  follows = memoryThreadFollows(),
  incrementalInbox = true,
}: {
  reads: ReturnType<typeof createReadState>;
  channels: ChannelQueries;
  reader: RelayReader;
  viewer: string;
  relayAuthor?: string;
  signingAuthority?: string;
  workflowAuthority?: string | undefined;
  profiles?: ProfileQueries;
  /** Conversations plugins made quiet for agents, for this viewer. */
  quietAgents?: QuietAgentView;
  notify?: (listener: () => void) => void;
  follows?: ThreadFollowStorage;
  /** Off, every Inbox projection rebuilds all channels. */
  incrementalInbox?: boolean;
}) {
  let closed = false,
    epoch = 0;
  let requested = false;
  let repairAgain = false;
  let freshness: UnreadSnapshot["freshness"] = "unknown";
  /** A repair failed, the evidence overflowed or the stream dropped, and no
   * repair has completed since. Live traffic marks evidence observed again
   * but does not pay this. */
  let owing = false;
  let error: string | undefined;
  let refresh: Promise<void> | undefined;
  const lifetime = new AbortController();
  const events = new RevisedMap<string, RelayEvent>();
  // Per repair batch (its channel IDs): the newest created_at a complete read of
  // it returned. `events` only grows until a reset below, so a later repair needs
  // just what is newer; every path that empties or shrinks `events` clears this,
  // and the next repair of every batch reads unbounded again. A repair whose
  // read spans a reset (`resets` moved) must not answer for the cleared evidence.
  const repaired = new Map<string, number>();
  let resets = 0;
  function forget() {
    repaired.clear();
    resets++;
  }
  const known = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();
  const snapshots = new Map<string, UnreadSnapshot>();
  const dirty = new Set<string>();
  const activityListeners = new Map<string, Set<() => void>>();
  const activitySnapshots = new Map<string, ThreadActivitySnapshot>();
  const activityDirty = new Set<string>();
  const shadowDirtyListeners = new Set<
    (channelIds?: ReadonlySet<string>) => void
  >();
  const inboxListeners = new Set<() => void>();
  let inboxSnapshot: InboxSnapshot | undefined;
  let inboxDirty = true;
  // Pending coalesced recompute for live evidence; see publish().
  let inboxTimer: ReturnType<typeof setTimeout> | undefined;
  // Snapshot listeners last saw: a direct inbox() read must not hide the change.
  let inboxBase: InboxSnapshot | undefined;
  let inboxLoading = false;
  /** Each channel's last Inbox items and what they were computed from. */
  const inboxChannels = new Map<string, InboxChannel>();
  /** Channels whose inputs changed since the last projection, or every one. */
  let inboxStale: Set<string> | true = true;
  /** Counts full evidence re-indexes, which replace every channel's evidence. */
  let indexGeneration = 0;
  let inboxReads: { state: ReadState; local: Map<string, number> } | undefined;
  let shadowReads:
    | { state: ReadState; local: Map<string, number>; floor: number }
    | undefined;
  const shadowFloors = new Map<
    string,
    { floorFrom: number; floorBefore: number }
  >();
  /** The messages marked unread on this device when the Inbox snapshot was
   * made. A mark is device-only and may leave every item as it was, but an
   * overlay that shows it needs a new snapshot. */
  let inboxMarks = "";
  /** A repair read every batch since evidence was last emptied (cache clear,
   * overflow) or a channel entered repair scope. Until then, evidence can hold
   * only what channel windows and live traffic delivered. A later repair only
   * adds evidence, so this stays set while it runs. */
  let sampled = false;
  /** Channels whose last repair batch filled its limit, with the oldest
   * message that batch returned: older rows of each may be missing. */
  const capped = new Map<string, number>();
  /** Channels that lost rows to capacity since evidence was last emptied. */
  const narrowed = new Set<string>();
  const handles = new Set<() => void>();
  const views = new Map<
    () => void,
    {
      channelId: string;
      ids: ReadonlySet<string>;
      visible: (messageId: string, measured: boolean) => boolean;
    }
  >();
  /** Each open visit's channel. */
  const visiting = new Map<object, string>();
  /** Messages marked unread during a visit to their channel, and those
   * visits: only a later visit's reading ends the mark. */
  const markedDuring = new Map<string, Set<object>>();
  /** Each visit's presented thread, by its `thread:` key. */
  const presenting = new Map<object, string>();
  /** Threads marked unread while presented, and the visits presenting them:
   * those visits' catch-ups leave the thread's own reminder until they end. */
  const markedWhilePresented = new Map<string, Set<object>>();
  const shields = (local: string, visit: object) =>
    !!(
      local.startsWith("msg:")
        ? markedDuring.get(local.slice(4))
        : markedWhilePresented.get(local)
    )?.has(visit);
  function leave(visit: object) {
    visiting.delete(visit);
    presenting.delete(visit);
    for (const marks of [markedDuring, markedWhilePresented])
      for (const [id, holders] of marks)
        if (holders.delete(visit) && !holders.size) marks.delete(id);
  }
  const openChannels = new Set<string>();
  // What each channel's row has seen this session, applied before its marks
  // save: everything while a visit is open (Infinity), then that visit's cut
  // and the attention it showed.
  const seenRows = new Map<
    string,
    Readonly<{
      through: number;
      ids: ReadonlySet<string>;
      marks?: Readonly<Record<string, number>>;
    }>
  >();
  const seenKey = (channelId: string) => `seen:${channelId}`;
  /** A row receipt for one attention message. It stays on this device, as
   * `msg:` marks do. */
  const receiptKey = (id: string) => `seen:msg:${id}`;
  const visits = new Map<string, number>();
  const mutations = new Map<string, Promise<unknown>>();
  // Explicit channel reads survive unrelated roster changes, but never their
  // own revoke/regrant or a session/cache reset. Tokens cannot be revived.
  const channelReadGenerations = new Map<string, object>();
  function serialize<T>(
    channelId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const prior = mutations.get(channelId) ?? Promise.resolve();
    const next = prior.then(operation, operation);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    mutations.set(channelId, settled);
    void settled.then(() => {
      if (mutations.get(channelId) === settled) mutations.delete(channelId);
    });
    return next;
  }
  function serializeChannels<T>(
    channelIds: readonly string[],
    operation: () => Promise<T>,
  ): Promise<T> {
    const ordered = [...new Set(channelIds)].sort();
    // Keep multi-channel queue admission deterministic.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const locks = ordered.map((channelId) => {
      let acquired!: () => void;
      const started = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      const completion = serialize(channelId, async () => {
        acquired();
        await gate;
      });
      return { started, completion };
    });
    return (async () => {
      try {
        await Promise.all(locks.map(({ started }) => started));
        const result = await operation();
        release();
        await Promise.all(locks.map(({ completion }) => completion));
        return result;
      } catch (error) {
        release();
        await Promise.allSettled(locks.map(({ completion }) => completion));
        throw error;
      }
    })();
  }

  let bytes = 0;
  type ListedChannel = ReturnType<ChannelQueries["list"]>["channels"][number];
  let cachedChannelsList: readonly ListedChannel[] | undefined;
  let cachedChannelsById = new Map<string, ListedChannel>();
  const channelById = (id: string) => {
    const list = channels.list().channels;
    if (list !== cachedChannelsList) {
      cachedChannelsList = list;
      cachedChannelsById = new Map(
        list.map((channel) => [channel.id, channel]),
      );
    }
    return cachedChannelsById.get(id);
  };
  const allowed = (id: string) => {
    const channel = channelById(id);
    return !!channel && !channel.cached && viewerMember(channel, viewer);
  };
  const keyFor = (target: ReadTarget) =>
    `${target.channelId}:${targetKey(target)}`;
  /** Counted evidence, or a fetched parent/root kept only for structure. */
  const structural = (id: string) => events.get(id) ?? lookupEvents.get(id);
  /** Each held reply's verified root, by reply id, and the channel of each
   * root a held reply verified. A root can leave the evidence window or the
   * structural cache before its replies do; they, and later replies naming
   * it, keep their thread and with it the thread's read state, instead of
   * each becoming its own row. `indexEvidence` drops replies no longer held
   * or deleted, and their roots with the last of them. */
  const verifiedRoots = new Map<string, string>();
  const rootChannels = new Map<string, string>();
  /** Records a held reply's verified root, in the reply's channel. */
  function recordRoot(event: EventData, rootId: string) {
    const channel = channelOf(event);
    if (!channel || !events.has(event.id)) return;
    verifiedRoots.set(event.id, rootId);
    rootChannels.set(rootId, channel);
  }
  function root(event: EventData): string | undefined {
    const known = verifiedRoots.get(event.id);
    if (known !== undefined) return known;
    const channel = channelOf(event);
    const verified = (rootId: string) => {
      recordRoot(event, rootId);
      return rootId;
    };
    let current: EventData = event;
    const seen = new Set<string>();
    for (let depth = 0; depth < 32; depth++) {
      if (seen.has(current.id)) return;
      seen.add(current.id);
      const reference = threadReference(current);
      if (!reference)
        return current === event ? current.id : verified(current.id);
      if (channel && rootChannels.get(reference.rootId) === channel)
        return verified(reference.rootId);
      const next = structural(reference.rootId);
      if (!next || !contentKind(next) || channelOf(next) !== channel) return;
      current = next;
    }
  }
  /** Records the verified root of every held reply while its root can still
   * be walked to: before the evidence window or the structural cache drops
   * what a root walk needs. An index rebuild would do the same, but none may
   * have run since these replies arrived. */
  function verifyHeldRoots() {
    for (const event of events.values())
      if (contentKind(event) && threadReference(event)) root(event);
  }
  function pruneRoots() {
    for (const id of verifiedRoots.keys())
      if (!events.has(id) || tombstones.has(id)) verifiedRoots.delete(id);
    const held = new Set(verifiedRoots.values());
    for (const id of rootChannels.keys())
      if (!held.has(id)) rootChannels.delete(id);
  }
  type Evidence = {
    event: RelayEvent;
    channelId: string;
    rootId: string | undefined;
    /** Direct parent of a reply; undefined for top-level messages. */
    parentId: string | undefined;
    /** The reply's canonical marked root, which explicit follows key on. */
    threadRootId: string | undefined;
    mentioned: boolean;
    broadcast: boolean;
    /** Signed `audience=agents`: coordination between agents, which people
     * see quietly. It never counts or earns attention. */
    quiet: boolean;
    /** An agent's message in a conversation a plugin made quiet for agents
     * (see `quietAgentIds`). It counts only as a mention its conversation's
     * contributions still count, and explicit unread intent still shows. */
    agentQuiet: boolean;
  };
  /** Messages classified as agents' in a quiet-agent conversation, each
   * with how its conversation last treated mentions of the viewer. Kept
   * across reindexing and scope changes: quiet messages never move the read
   * frontier, so un-quieting one would light up an old message, and a mention
   * that counted keeps counting after its conversation leaves every list. */
  const quietAgentIds = new Map<string, "quiet" | "count">();
  /** Told when a message is first classified quiet, or when messages
   * arrive in a quiet-agent conversation (they may be ancestry that places
   * a reply only recency holds in a quiet thread), so recency that such a
   * message advanced steps back. */
  const quietListeners = new Set<(channelIds: readonly string[]) => void>();
  /** Channels to tell listeners about, gathered until the next microtask. */
  let quietNotice: Set<string> | undefined;
  const quietAdded = (channelIds: Iterable<string>) => {
    if (!quietListeners.size) return;
    if (!quietNotice) {
      const pending = new Set<string>();
      quietNotice = pending;
      queueMicrotask(() => {
        quietNotice = undefined;
        if (closed) return;
        for (const listener of [...quietListeners]) listener([...pending]);
      });
    }
    for (const id of channelIds) quietNotice.add(id);
  };
  /** The thread an event is in, for quiet-agent scopes: the root its
   * ancestry resolves to, or the root its own tags name while an ancestor is
   * missing. */
  const quietRoot = (event: EventData) =>
    root(event) ?? threadReference(event)?.rootId ?? event.id;
  /** Whether an agent's message is in a quiet-agent conversation now. */
  function quietAgent(event: RelayEvent, channelId: string) {
    if (quietAgentIds.has(event.id)) return true;
    if (!quietAgents?.names(channelId)) return false;
    const sent = sentEvent(event, quietRoot);
    const match = quietAgents.match(channelId, sent.rootId);
    if (!match) return false;
    if (!agentSender(sent, profiles)) return false;
    quietAgentIds.set(event.id, match.mentions);
    quietAdded([channelId]);
    return true;
  }
  let indexed = false;
  // Rows folded from the indexed events, so read marks reuse them.
  const foldedRows = new Map<string, readonly ChannelMessage[]>();
  /** A message's sender as its byline names it. A workflow keeps the key
   * that signed it, which its owner's attribution replaces. */
  function inboxSender(event: RelayEvent): InboxSender {
    const owner = workflowOwner(event, workflowAuthority);
    return owner
      ? { authorId: event.pubkey, workflowOwnerId: owner }
      : {
          authorId:
            relayedAuthor(event) ?? messageAuthor(event, signingAuthority),
        };
  }
  /** The viewer's own message, which explicit reads skip. One the viewer
   * relayed for a verified agent in a quiet-agent conversation that mentions
   * the viewer may count as that agent's mention, so it is read like
   * anyone's. */
  function ownMessage(event: RelayEvent) {
    if (event.pubkey !== viewer) return false;
    const entry = byId.get(event.id);
    return entry
      ? !agentMention(entry)
      : !(mentionsViewer(event) && relayedAuthor(event));
  }
  /** For a message its signer, the viewer or a teammate, relayed for their
   * verified agent in a quiet-agent conversation, the agent. Elsewhere a
   * relay stays its signer's message. */
  function relayedAuthor(event: RelayEvent) {
    if (!quietAgents) return undefined;
    const sent = sentEvent(event, quietRoot);
    // Classified quiet, it stays the agent's after its conversation leaves
    // every list.
    if (!quietAgentIds.has(event.id)) {
      const channelId = channelOf(event);
      if (
        !channelId ||
        !quietAgents.names(channelId) ||
        !quietAgents.match(channelId, sent.rootId)
      )
        return undefined;
    }
    return verifiedRelayedAgent(sent, profiles);
  }
  // What `foldMessages` reads of a channel, kept with the index so a fold
  // visits that channel's events alone: its rows (every retained event homed
  // there, in retention order) and, by target id, the retained overlays that
  // name an id (edits and deletions; `seq` is their retention order).
  const foldRows = new Map<string, RelayEvent[]>();
  const overlayRefs = new Map<string, { event: RelayEvent; seq: number }[]>();
  let overlaySeq = 0;
  function indexFoldInput(event: RelayEvent) {
    if (channelRowKind(event.kind)) {
      const channel = channelRowChannel(event);
      if (!channel) return;
      const rows = foldRows.get(channel) ?? [];
      rows.push(event);
      foldRows.set(channel, rows);
      return;
    }
    if (event.kind === 39005) return;
    const seq = overlaySeq++;
    const targets =
      event.kind === 7 ? [["e", reactionTarget(event)]] : event.tags;
    for (const [name, id] of targets) {
      if (name !== "e" || !id) continue;
      const list = overlayRefs.get(id) ?? [];
      list.push({ event, seq });
      overlayRefs.set(id, list);
    }
  }
  function folded(channelId: string) {
    let rows = foldedRows.get(channelId);
    if (!rows) {
      indexEvidence();
      const own = foldRows.get(channelId) ?? [];
      // The overlays of its rows, and those of the overlays (a deleted edit).
      const picked = new Map<string, { event: RelayEvent; seq: number }>();
      const take = (id: string) => {
        for (const overlay of overlayRefs.get(id) ?? [])
          picked.set(overlay.event.id, overlay);
      };
      for (const row of own) take(row.id);
      for (const { event } of [...picked.values()]) take(event.id);
      rows = foldMessages(
        channelId,
        "",
        [
          ...own,
          ...[...picked.values()]
            .sort((a, b) => a.seq - b.seq)
            .map(({ event }) => event),
        ],
        {
          includeReplies: true,
          signingAuthority,
          agentOwner: profiles?.owner && agentOwner,
        },
      );
      foldedRows.set(channelId, rows);
    }
    return rows;
  }
  const byChannel = new Map<string, Evidence[]>();
  const byId = new Map<string, Evidence>();
  const tombstones = new Set<string>();
  // Ids named by an `e` tag of any retained or fetched event: a deletion, edit
  // or reply that arrived before its target. Built with the index.
  const referenced = new Set<string>();
  // Conversation membership: the viewer's own messages, and the parents the
  // viewer has replied to, each keyed by channel. A conversation is the set of
  // replies to one parent.
  const own = new Map<string, string>();
  const joined = new Set<string>();
  // `channel:root` of every thread the viewer wrote or replied in, from
  // retained messages and lookup witnesses: the automatic follow.
  const ownThreads = new Set<string>();
  // Relay lookups for parents the sampled window cannot decide. They are kept
  // apart from counted evidence: fetched events never count, never fill the
  // window and survive its overflow reset, because whether the viewer wrote or
  // answered a message does not change with the sample. Bounded, oldest first.
  // Keyed by channel and parent, like `joined`. `evidence` is one of the
  // viewer's messages that make the viewer a member (the parent itself, or a
  // reply to it), held as a witness; `more` records that the viewer has
  // others. The viewer's own parent is preferred, and the first witness is
  // kept. Deleting the witness ends the membership, or asks again if `more`.
  // One witness per lookup keeps every positive lookup within the witness
  // bound, however many replies one batch returns.
  type Lookup = {
    channelId: string;
    done: boolean;
    failed?: boolean;
    evidence: string | undefined;
    more: boolean;
  };
  const lookups = new Map<string, Lookup>();
  const lookupEvents = new Map<string, RelayEvent>();
  const previewEvents = new Map<string, RelayEvent>();
  /** Channel homes resolved once for unattributed NIP-RS per-message receipts
   * (`msg:<id>` / `seen:msg:<id>`) whose message is outside local history. */
  const receiptHomes = new Map<string, string>();
  /** Receipt message IDs already looked up via `resolveReceipts` so absent or
   * deleted receipts are fetched at most once. */
  const checkedReceiptIds = new Set<string>();
  /** Consecutive successful empty `resolvePreviews` counts per target key. */
  const emptyPreviews = new Map<string, number>();
  /** Targets absent after `EMPTY_PREVIEW_LIMIT` consecutive successful reads. */
  const missingPreviews = new Set<string>();
  /** Cached `hasUnreadAfter` results for cut-off channels whose preview is
   * covered individually, viewer-authored, ordinary-cut covered, or missing,
   * keyed by `channelId:previewId:muted` and invalidated only when that
   * channel's own read state changes (never by unrelated channel reads). */
  const afterFrontierCache = new Map<
    string,
    { since: number; found: boolean; channelSig: string }
  >();
  /** Thread roots omitted by a successful relay ID read (e.g. deleted roots of
   * still-listed threads), distinct from failed reads. */
  const missingRoots = new Set<string>();
  /** Cached viewer-participation checks (`viewerReplies`) for fetched thread
   * previews whose root is peer-authored or deleted, keyed by `channelId:rootId`. */
  const previewMembership = new Map<string, boolean>();
  const queued = new Map<
    string,
    {
      channelId: string;
      parentId: string;
      rootId: string | undefined;
      ids: Set<string>;
      structuralOnly: boolean;
    }
  >();
  // The viewer's own deleted messages, so neither a stored lookup result nor
  // one still in flight can outlive them.
  const retracted = new Set<string>();
  // The viewer's messages behind positive lookups, kept so a deletion from
  // another client can be verified (see `event`) after the window drops them.
  // They are not counted evidence. Evicting one forgets the lookups it backs,
  // so a membership never outlives the means to observe its deletion. Callers
  // remember a lookup before witnessing it, so eviction always sees it.
  const witnesses = new RevisedMap<string, RelayEvent>();
  const conversationKey = (channelId: string, parentId: string) =>
    `${channelId}:${parentId}`;
  function witness(lookup: Lookup, event: RelayEvent) {
    // Keep the first witness: replacing it could hide the deletion of a
    // cached parent that a later lookup would reuse.
    if (lookup.evidence !== undefined && lookup.evidence !== event.id) {
      lookup.more = true;
      return;
    }
    lookup.evidence = event.id;
    witnesses.delete(event.id);
    witnesses.set(event.id, event);
    for (const [oldest] of witnesses) {
      if (witnesses.size <= 4096) break;
      witnesses.delete(oldest);
      for (const [key, other] of lookups)
        if (other.evidence === oldest) lookups.delete(key);
    }
  }
  let scheduled = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const membershipListeners = new Set<() => void>();
  const evidenceListeners = new Set<() => void>();
  const notifyEvidence = () => {
    for (const listener of [...evidenceListeners]) notify(listener);
  };
  function mentionsViewer(event: RelayEvent): boolean {
    const tagged = (name: string, value: string) =>
      event.tags.some((tag) => tag[0] === name && tag[1] === value);
    if (!tagged("p", viewer)) return false;
    // The relay also p-tags the workflow owner for attribution. Only trusted
    // kind-9 workflow output may disambiguate that tag; ordinary senders cannot
    // use workflow metadata to suppress a mention. Other recipients keep p-tag
    // semantics: workflow-mention is template provenance, not every recipient.
    if (
      event.kind === 9 &&
      relayAuthor &&
      event.pubkey === relayAuthor &&
      tagged("buzz:workflow", "true") &&
      tagged("buzz:workflow-owner", viewer)
    )
      return tagged("buzz:workflow-mention", viewer);
    return true;
  }
  function markReferenced(event: RelayEvent) {
    for (const [name, id] of event.tags)
      if (name === "e" && id) referenced.add(id.toLowerCase());
  }
  /** Indexes one counted content event: the body of one `indexEvidence` step. */
  function indexContent(event: RelayEvent) {
    const channel = channelOf(event);
    if (!channel) return;
    const rootId = root(event);
    const reference = threadReference(event);
    const parentId = reference?.parentId;
    if (event.pubkey === viewer) {
      own.set(event.id, channel);
      ownThreads.add(conversationKey(channel, reference?.rootId ?? event.id));
      if (parentId) {
        joined.add(`${channel}:${parentId}`);
        // A later reply of the viewer outlives the window that showed it.
        const lookup = lookups.get(conversationKey(channel, parentId));
        if (lookup?.done) witness(lookup, event);
      }
    }
    const rows = byChannel.get(channel) ?? [];
    const entry: Evidence = {
      event,
      channelId: channel,
      rootId: parentId ? rootId : undefined,
      parentId,
      threadRootId: reference?.rootId,
      mentioned: mentionsViewer(event),
      broadcast: event.tags.some(
        ([name, value]) => name === "broadcast" && value === "1",
      ),
      quiet: agentAudience(event),
      agentQuiet: false,
    };
    entry.agentQuiet = !entry.quiet && quietAgent(event, channel);
    rows.push(entry);
    byChannel.set(channel, rows);
    byId.set(event.id, entry);
    return channel;
  }
  /** Adds a just-stored live event to a valid index as `indexEvidence` would
   * after it, or says it cannot: only another person's content event that no
   * stored or fetched event named first qualifies. Everything it could change
   * (a tombstone, a reply's root, the viewer's own conversations and lookup
   * witnesses) comes from such a reference or from the viewer's authorship. */
  function extendIndex(event: RelayEvent) {
    if (
      !contentKind(event) ||
      event.pubkey === viewer ||
      referenced.has(event.id)
    )
      return false;
    markReferenced(event);
    const channel = indexContent(event);
    indexFoldInput(event);
    if (channel) foldedRows.delete(channel);
    return true;
  }
  function indexEvidence() {
    if (indexed) return;
    indexed = true;
    indexGeneration++;
    foldedRows.clear();
    foldRows.clear();
    overlayRefs.clear();
    overlaySeq = 0;
    byChannel.clear();
    byId.clear();
    tombstones.clear();
    referenced.clear();
    own.clear();
    joined.clear();
    ownThreads.clear();
    for (const event of events.values()) {
      markReferenced(event);
      indexFoldInput(event);
    }
    for (const event of lookupEvents.values()) markReferenced(event);
    for (const event of events.values()) {
      if (event.kind !== 5 && event.kind !== 9005) continue;
      for (const [name, id] of event.tags) {
        const target = id ? events.get(id) : undefined;
        if (
          name === "e" &&
          target &&
          deletionApplies(event, target, signingAuthority)
        )
          tombstones.add(target.id);
      }
    }
    pruneRoots();
    for (const event of events.values())
      if (contentKind(event) && !tombstones.has(event.id)) indexContent(event);
    for (const id of [...quietAgentIds.keys()])
      if (!events.has(id)) quietAgentIds.delete(id);
    for (const { channelId, evidence } of lookups.values()) {
      const event =
        evidence === undefined ? undefined : witnesses.get(evidence);
      if (event)
        ownThreads.add(
          conversationKey(
            channelId,
            threadReference(event)?.rootId ?? event.id,
          ),
        );
    }
  }
  function deleted(event: RelayEvent): boolean {
    indexEvidence();
    return tombstones.has(event.id);
  }
  /** Evidence of the target's channel: the index already resolved its channel
   * and reply root, which every selector would otherwise derive per event. */
  function inTarget({ event, rootId }: Evidence, target: ReadTarget) {
    return (
      target.kind === "channel" ||
      (target.kind === "message" && target.messageId === event.id) ||
      (target.kind === "thread" && rootId === target.rootId)
    );
  }
  const isDm = (channelId: string) =>
    channelById(channelId)?.channelType === "dm";
  // Read on first use: constructing a session touches no storage.
  let saved: ThreadFollows | undefined;
  const choices = () => (saved ??= follows.read());
  /** Read-state health, with a follow publication error that happened after
   * its tap surfaced in the same notice. Stable while neither changes. */
  let shown:
    | { reads: ReadSyncSnapshot; error?: string; out: ReadSyncSnapshot }
    | undefined;
  function sync(): ReadSyncSnapshot {
    const current = reads.snapshot();
    const health = follows.syncHealth?.();
    const failed = health?.status === "failed";
    // Missing peer choices are a warning, not a failed read sync.
    const incomplete =
      health?.complete === false &&
      (health.status === "synchronized" || health.status === "pending");
    const error =
      current.status === "error"
        ? undefined
        : failed
          ? health.error
          : incomplete
            ? FOLLOWS_INCOMPLETE
            : undefined;
    if (shown?.reads !== current || shown.error !== error)
      shown = {
        reads: current,
        ...(error ? { error } : {}),
        out: error
          ? {
              ...current,
              ...(failed ? { status: "error" as const } : {}),
              error,
            }
          : current,
      };
    return shown.out;
  }
  /** An explicit follow choice for the reply's whole thread, if any. */
  const chosen = ({ channelId, threadRootId }: Evidence) =>
    threadRootId === undefined
      ? undefined
      : choices().get(conversationKey(channelId, threadRootId));
  /** The reply is in a conversation the viewer is part of in its own channel:
   * the viewer follows its thread, or (without an explicit choice) wrote or
   * replied anywhere in that thread, wrote the parent, or also replied to the
   * same parent. Undecided parents are not members until their lookup finishes.
   * A finished lookup counts only through `ownThreads`, under the root its
   * witness names, so the reply's own root decides it and the label and the
   * effect read one set even if replies to one parent disagree on its root. */
  const conversation = (entry: Evidence) => {
    const { parentId, channelId, threadRootId } = entry;
    if (!parentId) return false;
    const explicit = chosen(entry);
    if (explicit !== undefined) return explicit;
    return (
      (threadRootId !== undefined &&
        ownThreads.has(conversationKey(channelId, threadRootId))) ||
      own.get(parentId) === channelId ||
      joined.has(conversationKey(channelId, parentId))
    );
  };
  /** A reply that lights its thread in channel activity. Also sending a reply
   * to the channel shows it in the timeline, not in the viewer's threads. */
  const activityEvidence = (entry: Evidence) =>
    entry.mentioned || conversation(entry);
  /** A quiet agent message that still counts as a mention of the viewer:
   * every contribution naming its conversation now keeps mentions quiet
   * unless one says they count. Never in a DM, which is never quiet. */
  const agentMention = (entry: Evidence) => {
    if (!entry.agentQuiet || !entry.mentioned) return false;
    const current = quietAgents?.match(
      entry.channelId,
      quietRoot(entry.event),
    )?.mentions;
    // The last setting in effect holds once its conversation leaves every
    // list, even when a list change found the index stale.
    if (current) quietAgentIds.set(entry.event.id, current);
    return (current ?? quietAgentIds.get(entry.event.id)) === "count";
  };
  /** An agent's message that stays quiet: it is not a mention that still
   * counts. */
  const quietAgentRow = (id: string) => {
    const entry = byId.get(id);
    return !!entry?.agentQuiet && !agentMention(entry);
  };
  /** The viewer wrote it: a message the viewer signed, except one relaying
   * the viewer's verified agent that counts as that agent's mention. */
  const selfAuthored = (entry: Evidence) =>
    entry.event.pubkey === viewer && !agentMention(entry);
  /** The viewer's relay of an agent's mention of the viewer, where mentions
   * count, whose agent may still verify as the viewer's: until it settles,
   * it is neither the viewer's own message nor the agent's mention. */
  const relayPending = (entry: Evidence) => {
    if (entry.event.pubkey !== viewer || !entry.mentioned) return undefined;
    const sent = sentEvent(entry.event, quietRoot);
    return quietAgents?.match(entry.channelId, sent.rootId)?.mentions ===
      "count" && relayedAgentPending(sent, profiles)
      ? sent.relayedFrom
      : undefined;
  };
  /** Top-level posts always count. A reply counts only in the viewer's own
   * conversations, or when it is a DM, mentions the viewer, or is broadcast.
   * Quiet agent messages never count, except a quiet-agent mention that
   * still counts. */
  const relevant = (entry: Evidence, dm: boolean) =>
    !entry.quiet &&
    (entry.agentQuiet
      ? agentMention(entry)
      : !entry.parentId ||
        dm ||
        entry.mentioned ||
        entry.broadcast ||
        conversation(entry));
  /** Retained evidence cannot tell whether this reply is in one of the
   * viewer's conversations, and a lookup could. */
  const unknownConversation = (entry: Evidence, dm: boolean) =>
    !entry.quiet &&
    !entry.agentQuiet &&
    !!entry.parentId &&
    !dm &&
    !entry.mentioned &&
    !conversation(entry) &&
    chosen(entry) === undefined &&
    !lookups.get(conversationKey(entry.channelId, entry.parentId))?.done;
  /** Retained evidence cannot decide whether this reply counts yet. A
   * broadcast counts either way: its lookup decides only its attention, so
   * its unread state never waits on it. */
  const undecided = (entry: Evidence, dm: boolean) =>
    !entry.broadcast && unknownConversation(entry, dm);
  /** `seen` is the row's `seen:` cut: only a channel row passes one. */
  function isUnread(
    entry: Evidence,
    state: ReadState,
    dm: boolean,
    seen = -1,
    threadReadThrough?: number,
  ) {
    const { event } = entry;
    // Coordination between agents is never unread for people, whatever
    // read state or unread intent says.
    if (selfAuthored(entry) || entry.quiet) return false;
    // Explicit per-message unread intent wins, on a quiet agent message too;
    // otherwise replies outside the viewer's conversations are not unread.
    if (reads.localUnread(`msg:${event.id}`)) return true;
    return (
      relevant(entry, dm) &&
      afterFrontier(entry, state, dm, seen, threadReadThrough)
    );
  }
  /** The read-state half of unread, before conversation relevance. With
   * `threadReadThrough`, that earlier time stands for the thread's own marks. */
  function afterFrontier(
    entry: Evidence,
    state: ReadState,
    dm: boolean,
    seen = -1,
    threadReadThrough?: number,
  ) {
    const { event, channelId } = entry;
    const earlier = entry.rootId === undefined ? undefined : threadReadThrough;
    const rootId = earlier === undefined ? entry.rootId : undefined;
    const own = effectiveFrontier(state, `msg:${event.id}`, channelId, rootId);
    const frontier = earlier === undefined ? own : Math.max(own ?? -1, earlier);
    // Only whole-channel groups sync; message and thread unread is local.
    const forced = overrideActive(
      ownValue(state.overrides, channelId),
      effectiveFrontier(state, channelId),
    );
    // Channel catch-up writes the channel frontier, so replies and mentions
    // older than its cut are read too. An `activity:` frontier still covers
    // ordinary top-level messages only.
    const ordinary = timeline(entry, dm)
      ? state.frontiers[`activity:${channelId}`]
      : undefined;
    const thread = rootId
      ? state.frontiers[`thread-activity:${rootId}`]
      : undefined;
    // Past the retention window everything is read; overrides still force.
    const caughtUp = Math.max(
      frontier ?? -1,
      ordinary ?? -1,
      thread ?? -1,
      seen,
      reads.floor(),
    );
    return event.created_at > caughtUp || !!forced;
  }
  /** Through when the channel's row has seen this entry; seeing reads nothing.
   * Ordinary messages go by the channel's `seen:` cut. Attention goes only by
   * its own receipt, never a timestamp: a mention delivered after the visit
   * with an equal or older one (a retried send, a slow clock) must light the
   * row. An open visit sees everything. */
  function rowCut(entry: Evidence, state: ReadState, dm: boolean) {
    const row = seenRows.get(entry.channelId);
    if (!priority(entry, dm))
      return Math.max(
        row?.through ?? -1,
        state.frontiers[seenKey(entry.channelId)] ?? -1,
      );
    const { id } = entry.event;
    return row?.through === Number.POSITIVE_INFINITY ||
      row?.ids.has(id) ||
      state.frontiers[receiptKey(id)] !== undefined
      ? Number.POSITIVE_INFINITY
      : -1;
  }
  /** Ending a visit saves what the row saw, so it stays quiet after a reload:
   * the channel's cut, synced, and a receipt for each unread attention
   * message, kept on this device. Only marks the saved state lacks are
   * written, so revisiting a quiet channel writes nothing. */
  function seeChannel(channelId: string, save = true) {
    let snapshot = seenRows.get(channelId);
    if (!snapshot) return;
    if (snapshot.through === Number.POSITIVE_INFINITY) {
      indexEvidence();
      const rows = byChannel.get(channelId) ?? [];
      const state = reads.state();
      const dm = isDm(channelId);
      const saved = state.frontiers[seenKey(channelId)] ?? -1;
      const marks: Record<string, number> = {};
      const ids = new Set<string>();
      let through = -1,
        ordinary = false;
      for (const entry of rows) {
        const { id, created_at } = entry.event;
        through = Math.max(through, created_at);
        if (!isUnread(entry, state, dm)) continue;
        if (!priority(entry, dm)) ordinary ||= created_at > saved;
        else {
          ids.add(id);
          if (state.frontiers[receiptKey(id)] === undefined)
            marks[receiptKey(id)] = created_at;
        }
      }
      if (ordinary) marks[seenKey(channelId)] = through;
      snapshot = { through, ids, marks };
      seenRows.set(channelId, snapshot);
    }
    const marks = snapshot.marks ?? {};
    if (
      !save ||
      closed ||
      reads.snapshot().capability !== "frontier-sync" ||
      !Object.keys(marks).length
    )
      return;
    const generation = epoch;
    void reads
      .readMessages(
        Object.entries(marks).map(([key, timestamp]) => ({
          key,
          timestamp,
          channelId,
        })),
        undefined,
        () => !closed && generation === epoch && allowed(channelId),
        true,
      )
      .catch(() => undefined);
  }
  /** An ordinary top-level message: the channel catch-up mark reads it. Its
   * event alone decides this, except DM, which needs the listed channel. */
  function timeline(entry: Evidence, dm: boolean) {
    return !threadReference(entry.event) && !priority(entry, dm);
  }
  /** The channel catch-up mark reads this message. Until the channel's type
   * is known, it might be a DM, whose messages catch-up never reads. A roster
   * can list a channel before its metadata arrives, so being listed is not
   * enough. */
  function caughtUp(
    entry: Evidence,
    frontier: (key: string) => number | undefined,
  ) {
    const type = channels
      .list()
      .channels.find((channel) => channel.id === entry.channelId)?.channelType;
    return (
      type !== undefined &&
      timeline(entry, type === "dm") &&
      (frontier(`activity:${entry.channelId}`) ?? -1) >= entry.event.created_at
    );
  }
  /** A mark is redundant when a broader mark already reads all it reads.
   * The channel mark covers a message mark, and the channel catch-up mark
   * (`activity:`) covers an ordinary top-level message's mark. Older desktop
   * and mobile clients ignore `activity:`, so they show those messages as
   * unread; that is accepted. A reply finds its channel from its own event,
   * but finds its thread only while the root is loaded; after a reload without
   * the root, a thread or thread catch-up mark no longer reads it. So neither
   * covers a message mark. A message's channel comes from retained evidence,
   * or from the channel that read state saved for a marked message (`home`);
   * marks without either are kept. Catch-up needs the message itself, because only
   * its event says whether catch-up reads it. */
  reads.setCoverage({
    covered(key, frontier, home) {
      const value = frontier(key) ?? Number.POSITIVE_INFINITY;
      const separator = key.indexOf(":");
      if (separator < 0) return undefined;
      const kind = key.slice(0, separator);
      const id = key.slice(separator + 1);
      const by = (other: string, through: number) =>
        (frontier(other) ?? -1) >= through ? other : undefined;
      // A channel read reads everything its row has seen.
      if (kind === "activity" || (kind === "seen" && !id.startsWith("msg:")))
        return by(id, value);
      // A receipt is redundant once its message is read, by any mark.
      if (kind === "seen") {
        const message = id.slice("msg:".length);
        if (by(`msg:${message}`, value)) return `msg:${message}`;
        return messageCover(message, value);
      }
      // Both marks name the same thread root, so this needs no event.
      if (kind === "thread-activity" && by(`thread:${id}`, value))
        return `thread:${id}`;
      if (kind === "msg") return messageCover(id, value);
      if (kind === "thread" || kind === "thread-activity") {
        const channel = where(id);
        return channel === undefined ? undefined : by(channel.id, value);
      }
      return undefined;
      function where(target: string) {
        if (closed) return undefined;
        indexEvidence();
        const entry = byId.get(target);
        const channel = entry?.channelId ?? home(target);
        return channel === undefined ? undefined : { id: channel, entry };
      }
      function messageCover(target: string, through: number) {
        const found = where(target);
        if (!found) return undefined;
        const { id: channel, entry } = found;
        return (
          by(channel, entry?.event.created_at ?? through) ??
          (entry && caughtUp(entry, frontier)
            ? `activity:${entry.channelId}`
            : undefined)
        );
      }
    },
    home(id) {
      if (closed) return undefined;
      indexEvidence();
      return byId.get(id)?.channelId;
    },
  });
  function category(
    entry: Evidence,
    dm: boolean,
  ): MessageAttention["category"] {
    // DM events p-tag the recipient, so a mention check would classify every
    // direct message as a mention. Direct wins inside DM channels. Thread
    // attention follows the direct parent, even when the root is unknown.
    // A quiet agent message earns none, even when it mentions the viewer,
    // unless its conversation still counts agents' mentions.
    if (entry.quiet) return undefined;
    if (entry.agentQuiet) return agentMention(entry) ? "mention" : undefined;
    return dm
      ? "direct"
      : entry.mentioned
        ? "mention"
        : conversation(entry)
          ? "thread"
          : undefined;
  }
  /** Read by its own receipt, never by a timestamp cut: attention, and
   * broadcasts, which the timeline shows apart from their thread. */
  function priority(entry: Evidence, dm: boolean) {
    return !!category(entry, dm) || entry.broadcast;
  }
  function attention(
    channelId: string,
    messageId: string,
    threadReadThrough?: number,
  ): MessageAttention {
    const unknown = Object.freeze({
      status: "unknown",
      unread: false,
      viewing: false,
    } as const);
    if (closed || !allowed(channelId)) return unknown;
    indexEvidence();
    const event = events.get(messageId);
    if (!event || channelOf(event) !== channelId || !contentKind(event))
      return unknown;
    const entry = byId.get(messageId);
    const relayed =
      entry && !entry.quiet && selfAuthored(entry) && relayPending(entry);
    if (relayed) {
      // Its profile brings the attestation that settles it.
      if (!profiles?.snapshot().get(relayed))
        void profiles?.ensure([relayed], "background").catch(() => {});
      return Object.freeze({
        status: "unknown",
        category: "mention",
        pending: true,
        mentioned: true,
        ...(entry.rootId ? { rootId: entry.rootId } : {}),
        ...(entry.parentId ? { reply: true as const } : {}),
        unread: false,
        viewing: false,
      });
    }
    if (!entry || entry.quiet || selfAuthored(entry))
      return Object.freeze({
        status: "ineligible",
        unread: false,
        viewing: false,
      });
    const dm = isDm(channelId);
    const kind = category(entry, dm);
    // A queued or running lookup may still make this reply thread attention.
    // A read reply is never looked up, so it is undecided but not pending.
    // A broadcast is never undecided: its lookup can still raise it from
    // ineligible to thread attention, but its unread state never waits.
    const open = undecided(entry, dm);
    if (open) want(entry, dm);
    const pending =
      open &&
      lookups.get(conversationKey(channelId, entry.parentId ?? ""))?.done ===
        false;
    const viewing = [...views.values()].some(
      (view) =>
        view.channelId === channelId &&
        view.visible(messageId, view.ids.has(messageId)),
    );
    const state = reads.state();
    const prefixRead =
      Math.max(
        ownValue(state.frontiers, channelId) ?? -1,
        timeline(entry, dm)
          ? (state.frontiers[`activity:${channelId}`] ?? -1)
          : -1,
        reads.floor(),
      ) >= event.created_at;
    return Object.freeze({
      status: kind
        ? "eligible"
        : open || (threadReference(event) && !entry.rootId)
          ? "unknown"
          : "ineligible",
      ...(kind ? { category: kind } : {}),
      ...(pending ? { pending: true } : {}),
      ...(entry.mentioned && (!entry.agentQuiet || kind)
        ? { mentioned: true }
        : {}),
      ...(entry.rootId ? { rootId: entry.rootId } : {}),
      ...(entry.parentId ? { reply: true as const } : {}),
      unread: isUnread(entry, state, dm, -1, threadReadThrough),
      viewing,
      ...(reads.localUnread(`msg:${messageId}`)
        ? { marked: true as const }
        : {}),
      ...(prefixRead ? { prefixRead: true as const } : {}),
    });
  }
  /** Whether `entry` is unread from shared NIP-RS state alone (ignoring
   * device-only `msg:` marks), optionally bounded by a sidebar row `cut`. */
  function isSharedUnread(
    entry: Evidence,
    state: ReadState,
    dm: boolean,
    cut = -1,
  ): boolean {
    return (
      !selfAuthored(entry) &&
      !entry.quiet &&
      relevant(entry, dm) &&
      afterFrontier(entry, state, dm, cut)
    );
  }
  /** Whether a reply whose local root recovery failed (`entry.rootId === undefined`)
   * is already covered by a saved read position for `rootId` (either the matched
   * relay root or the event's own `threadRootId` tag). */
  function coveredByFallbackThreadRoot(
    entry: Evidence,
    state: ReadState,
    rootId: string | undefined = entry.threadRootId,
  ): boolean {
    if (
      entry.parentId === undefined ||
      entry.rootId !== undefined ||
      rootId === undefined ||
      overrideActive(
        ownValue(state.overrides, entry.channelId),
        effectiveFrontier(state, entry.channelId),
      )
    )
      return false;
    const threadThrough = Math.max(
      effectiveFrontier(
        state,
        `msg:${entry.event.id}`,
        entry.channelId,
        rootId,
      ) ?? -1,
      ownValue(state.frontiers, `thread-activity:${rootId}`) ?? -1,
      reads.floor(),
    );
    return entry.event.created_at <= threadThrough;
  }
  /** Pure unread fold shared by `compute()` (which passes `onEntry: want`) and
   * passive `shadowState()` (which passes no callback and triggers no lookups). */
  function foldUnreadTarget(
    target: ReadTarget,
    state: ReadState,
    options?: {
      onEntry?: (entry: Evidence, dm: boolean) => void;
      collectThreads?: boolean;
      sharedCounts?: boolean;
      fallbackThreadRoot?: boolean;
      floor?: number;
    },
  ) {
    const channelId = target.channelId;
    const evidence = known.has(channelId);
    const dm = isDm(channelId);
    const floor = options?.floor;
    let count = 0,
      attention = 0,
      markedCount = 0,
      markedAttention = 0,
      rowCount = 0,
      rowAttention = 0,
      rowMarked = 0,
      sharedRowCount = 0,
      sharedRowAttention = 0,
      floorFrom = -Infinity,
      floorBefore = Infinity;
    const rowThreads = new Set<string>();
    const threads = options?.collectThreads
      ? new Map<
          string,
          Readonly<{
            unread: boolean;
            marked: boolean;
            unmarkedUnread?: boolean;
          }>
        >()
      : undefined;
    let latest: RelayEvent | undefined, oldest: RelayEvent | undefined;
    for (const entry of byChannel.get(channelId) ?? []) {
      const event = entry.event;
      if (floor !== undefined) {
        if (event.created_at <= floor) {
          if (event.created_at > floorFrom) floorFrom = event.created_at;
        } else if (event.created_at < floorBefore) {
          floorBefore = event.created_at;
        }
      }
      if (
        target.kind === "channel" &&
        (!latest ||
          event.created_at > latest.created_at ||
          (event.created_at === latest.created_at && event.id < latest.id))
      )
        latest = event;
      if (!inTarget(entry, target)) continue;
      options?.onEntry?.(entry, dm);
      if (!isUnread(entry, state, dm)) continue;
      count++;
      const hasAttention = !!category(entry, dm);
      if (hasAttention) attention++;
      const msgMarked = !!reads.localUnread(`msg:${event.id}`);
      if (msgMarked) {
        markedCount++;
        if (hasAttention) markedAttention++;
      }
      if (
        target.kind === "channel" &&
        (!entry.parentId || entry.broadcast) &&
        (!oldest || order(event, oldest) < 0)
      )
        oldest = event;
      if (
        threads &&
        entry.parentId &&
        entry.rootId &&
        activityEvidence(entry)
      ) {
        const prev = threads.get(entry.rootId);
        const threadMarked =
          (prev?.marked ?? !!reads.localUnread(`msg:${entry.rootId}`)) ||
          msgMarked;
        const sharedUnread = options?.sharedCounts
          ? isSharedUnread(entry, state, dm)
          : undefined;
        threads.set(entry.rootId, {
          unread: true,
          marked: threadMarked,
          ...(sharedUnread !== undefined
            ? {
                unmarkedUnread: (prev?.unmarkedUnread ?? false) || sharedUnread,
              }
            : {}),
        });
      }
      const cut = target.kind === "channel" ? rowCut(entry, state, dm) : -1;
      if (target.kind !== "channel" || !isUnread(entry, state, dm, cut))
        continue;
      rowCount++;
      if (hasAttention) rowAttention++;
      else if (msgMarked) rowMarked++;
      if (options?.sharedCounts && isSharedUnread(entry, state, dm, cut)) {
        if (
          !options.fallbackThreadRoot ||
          !coveredByFallbackThreadRoot(entry, state)
        ) {
          sharedRowCount++;
          if (hasAttention) sharedRowAttention++;
        }
      }
      if (entry.rootId && activityEvidence(entry)) rowThreads.add(entry.rootId);
    }
    const key = targetKey(target);
    const manual = reads.localUnread(key)
      ? ("local-only" as const)
      : overrideActive(
            ownValue(state.overrides, key),
            effectiveFrontier(state, key, channelId),
          )
        ? ("remote" as const)
        : ("none" as const);
    return {
      evidence,
      latest,
      oldest,
      count,
      attention,
      markedCount,
      markedAttention,
      rowCount,
      rowAttention,
      rowMarked,
      sharedRowCount,
      sharedRowAttention,
      rowThreadCount: rowThreads.size,
      manual,
      threads,
      floorFrom,
      floorBefore,
    };
  }
  /** Cached channel -> manual `thread:` root index keyed by `reads.version()`,
   * avoiding an O(marks) scan per member channel during shadow evaluation. */
  let manualThreadIndexVersion = -1;
  let manualThreadIndex = new Map<string, Set<string>>();
  let manualThreadIndexUnresolved = new Set<string>();
  function manualThreadMarksIn(
    channelId: string,
  ): ReadonlySet<string> | undefined {
    const version = reads.version();
    if (manualThreadIndexVersion !== version) {
      manualThreadIndexVersion = version;
      manualThreadIndex = new Map();
      manualThreadIndexUnresolved = new Set();
      for (const localKey of reads.localUnreadKeys()) {
        if (!localKey.startsWith("thread:")) continue;
        const root = localKey.slice(7);
        const saved = reads.localCover(localKey);
        const home =
          saved?.[2] ?? byId.get(root)?.channelId ?? reads.home(root);
        if (!home) {
          manualThreadIndexUnresolved.add(root);
          continue;
        }
        let set = manualThreadIndex.get(home);
        if (!set) {
          set = new Set();
          manualThreadIndex.set(home, set);
        }
        set.add(root);
      }
    } else if (manualThreadIndexUnresolved.size > 0) {
      for (const root of [...manualThreadIndexUnresolved]) {
        const home = byId.get(root)?.channelId ?? reads.home(root);
        if (!home) continue;
        manualThreadIndexUnresolved.delete(root);
        let set = manualThreadIndex.get(home);
        if (!set) {
          set = new Set();
          manualThreadIndex.set(home, set);
        }
        set.add(root);
      }
    }
    return manualThreadIndex.get(channelId);
  }
  function compute(target: ReadTarget): UnreadSnapshot {
    // Prunes verified roots first, so a thread's access does not depend on
    // when the last rebuild ran.
    indexEvidence();
    const accessible =
      allowed(target.channelId) &&
      (target.kind === "channel" ||
        (target.kind === "thread" &&
          rootChannels.get(target.rootId) === target.channelId) ||
        (() => {
          const event =
            target.kind === "thread"
              ? structural(target.rootId)
              : events.get(target.messageId);
          return (
            !!event &&
            channelOf(event) === target.channelId &&
            contentKind(event)
          );
        })());
    if (!accessible)
      return Object.freeze({
        target,
        observedCount: null,
        attentionCount: null,
        coverage: "unknown",
        freshness: "unknown",
        manual: "none",
      });
    const state = reads.state();
    const {
      evidence,
      latest,
      oldest,
      count,
      attention,
      markedCount,
      markedAttention,
      rowCount,
      rowAttention,
      rowMarked,
      rowThreadCount,
      manual,
    } = foldUnreadTarget(target, state, { onEntry: want });
    return Object.freeze({
      target,
      ...(latest
        ? { latestMessage: { id: latest.id, createdAt: latest.created_at } }
        : {}),
      ...(evidence && oldest ? { oldestUnreadId: oldest.id } : {}),
      ...(evidence && target.kind === "channel" && sampled
        ? { sampled: true as const }
        : {}),
      // `repairAgain` spans a restart's gap: the settling repair publishes
      // before the next one begins.
      ...(evidence &&
      target.kind === "channel" &&
      !sampled &&
      (!requested || refresh || repairAgain)
        ? { sampling: true as const }
        : {}),
      observedCount: evidence ? count : null,
      attentionCount: evidence ? attention : null,
      coverage: evidence ? "observed" : "unknown",
      freshness,
      manual,
      ...(evidence && markedCount
        ? {
            marked: Object.freeze({
              count: markedCount,
              attention: markedAttention,
            }),
          }
        : {}),
      ...(error ? { error } : {}),
      ...(evidence && target.kind === "channel" && manual === "none"
        ? {
            row: Object.freeze({
              observedCount: rowCount,
              attentionCount: rowAttention,
              threadCount: rowThreadCount,
              markedCount: rowMarked,
            }),
          }
        : {}),
    });
  }
  const equal = (a: UnreadSnapshot, b: UnreadSnapshot) =>
    a.latestMessage?.id === b.latestMessage?.id &&
    a.oldestUnreadId === b.oldestUnreadId &&
    a.sampled === b.sampled &&
    a.sampling === b.sampling &&
    a.observedCount === b.observedCount &&
    a.attentionCount === b.attentionCount &&
    a.row?.observedCount === b.row?.observedCount &&
    a.row?.attentionCount === b.row?.attentionCount &&
    a.row?.threadCount === b.row?.threadCount &&
    a.row?.markedCount === b.row?.markedCount &&
    a.coverage === b.coverage &&
    a.freshness === b.freshness &&
    a.manual === b.manual &&
    a.marked?.count === b.marked?.count &&
    a.marked?.attention === b.marked?.attention &&
    a.error === b.error;
  // Folds read profiles only through agent owners. Keep the answers they got:
  // a profile change that leaves them all alone cannot change a projection.
  const ownersRead = new Map<string, string | undefined>();
  // A lookup that changed a recorded answer leaves earlier projections behind,
  // even once every recorded answer matches the directory again.
  let ownersMixed = false;
  const agentOwner = (pubkey: string) => {
    const owner = profiles?.owner?.(pubkey);
    if (ownersRead.has(pubkey) && ownersRead.get(pubkey) !== owner)
      ownersMixed = true;
    ownersRead.set(pubkey, owner);
    return owner;
  };
  function computeActivity(channelId: string): ThreadActivitySnapshot {
    if (!allowed(channelId) || !known.has(channelId))
      return Object.freeze({
        channelId,
        items: null,
        coverage: "unknown",
        freshness: "unknown",
      });
    indexEvidence();
    const state = reads.state();
    const dm = isDm(channelId);
    const grouped = new Map<string, ThreadActivityItem>();
    const mentions: MentionActivityItem[] = [];
    // Only unread activity is presented; most publishes have none.
    let rowsById: Map<string, ChannelMessage> | undefined;
    const previewOf = (event: RelayEvent) => {
      rowsById ??= new Map(
        folded(channelId).map((message) => [message.id, message]),
      );
      const row = rowsById.get(event.id);
      return row
        ? previewText(row)
        : previewBody(event.content, messageAudience(event));
    };
    for (const evidence of byChannel.get(channelId) ?? []) {
      const { event, rootId } = evidence;
      want(evidence, dm);
      // A top-level mention is listed by message. A DM never has one, and a
      // broadcast alone is not one.
      if (!evidence.parentId) {
        if (
          category(evidence, dm) === "mention" &&
          isUnread(evidence, state, dm)
        )
          mentions.push(
            Object.freeze({
              channelId,
              messageId: event.id,
              authorId: relayedAuthor(event) ?? event.pubkey,
              workflowOwnerId: workflowOwner(event, workflowAuthority),
              createdAt: event.created_at,
              preview: previewOf(event),
            }),
          );
        continue;
      }
      if (
        !rootId ||
        !activityEvidence(evidence) ||
        !isUnread(evidence, state, dm)
      )
        continue;
      const current = grouped.get(rootId);
      const preview = previewOf(event);
      const participating = conversation(evidence)
        ? true
        : current?.participating;
      const mention =
        category(evidence, dm) === "mention" &&
        (!current?.mention ||
          event.created_at > current.mention.createdAt ||
          (event.created_at === current.mention.createdAt &&
            event.id < current.mention.messageId))
          ? Object.freeze({
              channelId,
              messageId: event.id,
              authorId: relayedAuthor(event) ?? event.pubkey,
              workflowOwnerId: workflowOwner(event, workflowAuthority),
              createdAt: event.created_at,
              preview,
            })
          : current?.mention;
      // A marked root counts toward its thread, as its replies do.
      const marked =
        (current
          ? (current.marked ?? 0)
          : reads.localUnread(`msg:${rootId}`)
            ? 1
            : 0) + (reads.localUnread(`msg:${event.id}`) ? 1 : 0);
      const marks = {
        ...(participating ? { participating } : {}),
        ...(mention ? { mention } : {}),
        ...(marked ? { marked } : {}),
      };
      if (!current) {
        grouped.set(
          rootId,
          Object.freeze({
            channelId,
            rootId,
            latestMessageId: event.id,
            authorId: relayedAuthor(event) ?? event.pubkey,
            workflowOwnerId: workflowOwner(event, workflowAuthority),
            createdAt: event.created_at,
            preview,
            unreadCount: 1,
            ...marks,
          }),
        );
        continue;
      }
      const latest =
        event.created_at > current.createdAt ||
        (event.created_at === current.createdAt &&
          event.id < current.latestMessageId);
      grouped.set(
        rootId,
        Object.freeze({
          channelId,
          rootId,
          latestMessageId: latest ? event.id : current.latestMessageId,
          authorId: latest
            ? (relayedAuthor(event) ?? event.pubkey)
            : current.authorId,
          workflowOwnerId: latest
            ? workflowOwner(event, workflowAuthority)
            : current.workflowOwnerId,
          createdAt: latest ? event.created_at : current.createdAt,
          preview: latest ? preview : current.preview,
          unreadCount: current.unreadCount + 1,
          ...marks,
        }),
      );
    }
    return Object.freeze({
      channelId,
      items: freezeArray(
        [...grouped.values()].sort(
          (a, b) =>
            b.createdAt - a.createdAt ||
            a.latestMessageId.localeCompare(b.latestMessageId),
        ),
      ),
      mentions: freezeArray(
        mentions.sort(
          (a, b) =>
            b.createdAt - a.createdAt || a.messageId.localeCompare(b.messageId),
        ),
      ),
      coverage: "observed",
      freshness,
      ...(error ? { error } : {}),
    });
  }
  const equalActivity = (
    a: ThreadActivitySnapshot,
    b: ThreadActivitySnapshot,
  ) =>
    a.coverage === b.coverage &&
    a.freshness === b.freshness &&
    a.error === b.error &&
    ((a.items === null && b.items === null) ||
      (a.items !== null &&
        b.items !== null &&
        a.items.length === b.items.length &&
        a.items.every((item, index) => {
          const other = b.items?.[index];
          return (
            item.rootId === other?.rootId &&
            item.latestMessageId === other.latestMessageId &&
            item.authorId === other.authorId &&
            item.workflowOwnerId === other.workflowOwnerId &&
            item.createdAt === other.createdAt &&
            item.preview === other.preview &&
            item.unreadCount === other.unreadCount &&
            item.participating === other.participating &&
            item.marked === other.marked &&
            item.mention?.messageId === other.mention?.messageId &&
            item.mention?.authorId === other.mention?.authorId &&
            item.mention?.preview === other.mention?.preview
          );
        }))) &&
    (a.mentions?.length ?? 0) === (b.mentions?.length ?? 0) &&
    (a.mentions ?? []).every((mention, index) => {
      const other = b.mentions?.[index];
      return (
        mention.messageId === other?.messageId &&
        mention.authorId === other.authorId &&
        mention.workflowOwnerId === other.workflowOwnerId &&
        mention.createdAt === other.createdAt &&
        mention.preview === other.preview
      );
    });
  function activity(channelId: string) {
    const previous = activitySnapshots.get(channelId);
    if (previous && !activityDirty.delete(channelId)) return previous;
    const value = computeActivity(channelId);
    if (previous && equalActivity(previous, value)) return previous;
    activitySnapshots.set(channelId, value);
    return value;
  }
  function messages(
    channelId: string,
    limit = MESSAGES_LIMIT,
  ): UnreadMessagesSnapshot {
    if (closed || !allowed(channelId) || !known.has(channelId))
      return Object.freeze({ channelId, items: null });
    indexEvidence();
    const state = reads.state();
    const dm = isDm(channelId);
    const unread = (byChannel.get(channelId) ?? [])
      .filter((entry) => isUnread(entry, state, dm))
      .sort((a, b) => order(b.event, a.event));
    const items = unread
      .slice(0, limit >= 1 ? Math.min(Math.floor(limit), MESSAGES_MAX) : 0)
      .map(({ event, parentId, rootId, threadRootId }) => {
        const root = parentId ? (rootId ?? threadRootId) : undefined;
        return Object.freeze({
          id: event.id,
          createdAt: event.created_at,
          authorId: event.pubkey,
          ...(root ? { rootId: root } : {}),
        });
      });
    return Object.freeze({
      channelId,
      items: freezeArray(items),
      ...(unread.length > items.length ? { truncated: true as const } : {}),
      ...(!sampled ||
      freshness !== "observed" ||
      narrowed.has(channelId) ||
      cutOff(channelId, state)
        ? { incomplete: true as const }
        : {}),
    });
  }
  /** Cached across capped channels per `(reads.version(), indexGeneration, byId.size)`
   * so checking `cutOff` across 3,000 channels never rescans `localUnreadKeys`. */
  let missingMarkCache:
    | { version: number; generation: number; size: number; missing: boolean }
    | undefined;
  function hasMissingMsgMark() {
    const version = reads.version();
    const size = byId.size;
    if (
      missingMarkCache &&
      missingMarkCache.version === version &&
      missingMarkCache.generation === indexGeneration &&
      missingMarkCache.size === size
    )
      return missingMarkCache.missing;
    const missing = reads
      .localUnreadKeys()
      .some(
        (key) =>
          key.startsWith("msg:") &&
          !byId.has(key.slice(4)) &&
          !!reads.localUnread(key),
      );
    missingMarkCache = {
      version,
      generation: indexGeneration,
      size,
      missing,
    };
    return missing;
  }
  /** Cached set of channels for which NIP-RS stores at least one per-message
   * receipt (`msg:<id>` or `seen:msg:<id>`), keyed on reads version and index
   * sizes so carryover checks across 3,000 channels stay O(1) per channel. */
  let receiptChannelsCache:
    | {
        version: number;
        generation: number;
        byIdSize: number;
        previewSize: number;
        lookupSize: number;
        receiptHomeSize: number;
        channels: Set<string>;
      }
    | undefined;
  function receiptChannels(): ReadonlySet<string> {
    const version = reads.version();
    const byIdSize = byId.size;
    const previewSize = previewEvents.size;
    const lookupSize = lookupEvents.size;
    const receiptHomeSize = receiptHomes.size;
    if (
      receiptChannelsCache &&
      receiptChannelsCache.version === version &&
      receiptChannelsCache.generation === indexGeneration &&
      receiptChannelsCache.byIdSize === byIdSize &&
      receiptChannelsCache.previewSize === previewSize &&
      receiptChannelsCache.lookupSize === lookupSize &&
      receiptChannelsCache.receiptHomeSize === receiptHomeSize
    )
      return receiptChannelsCache.channels;
    const channels = new Set<string>();
    const { frontiers } = reads.state();
    for (const key of Object.keys(frontiers)) {
      let id: string | undefined;
      if (key.startsWith("msg:")) id = key.slice(4);
      else if (key.startsWith("seen:msg:")) id = key.slice(9);
      if (!id) continue;
      const preview = previewEvents.get(id);
      const lookup = lookupEvents.get(id);
      const ch =
        byId.get(id)?.channelId ??
        reads.home(id) ??
        receiptHomes.get(id) ??
        (preview ? channelOf(preview) : undefined) ??
        (lookup ? channelOf(lookup) : undefined);
      if (ch) channels.add(ch);
    }
    receiptChannelsCache = {
      version,
      generation: indexGeneration,
      byIdSize,
      previewSize,
      lookupSize,
      receiptHomeSize,
      channels,
    };
    return channels;
  }
  /** A full repair batch may have left out rows of this channel at or before
   * its oldest one, and one of them can be unread: the channel's read mark
   * does not reach that row, or unread intent may name a message evidence
   * lacks. Whether the channel has such rows at all is unknown. */
  function cutOff(channelId: string, state: ReadState) {
    const cut = capped.get(channelId);
    if (cut === undefined) return false;
    if (
      Math.max(ownValue(state.frontiers, channelId) ?? -1, reads.floor()) < cut
    )
      return true;
    return (
      overrideActive(
        ownValue(state.overrides, channelId),
        effectiveFrontier(state, channelId),
      ) || hasMissingMsgMark()
    );
  }
  function snapshot(target: ReadTarget) {
    const key = keyFor(target),
      previous = snapshots.get(key);
    if (previous && !dirty.delete(key)) return previous;
    const value = compute(previous?.target ?? Object.freeze({ ...target }));
    if (previous && equal(previous, value)) return previous;
    if (!previous && snapshots.size >= 4096) {
      for (const key of snapshots.keys())
        if (!listeners.has(key)) {
          snapshots.delete(key);
          dirty.delete(key);
        }
      if (snapshots.size >= 4096)
        throw new Error("Unread selector capacity reached");
    }
    snapshots.set(key, value);
    return value;
  }
  /** The channels a read-state key can change the Inbox rows of, or true when
   * it cannot say. Keys name a channel, or a message or thread by id. */
  function channelOfReadKey(key: string): string | true | undefined {
    const colon = key.indexOf(":");
    if (colon < 0) return key;
    const prefix = key.slice(0, colon);
    const rest = key.slice(colon + 1);
    if (prefix === "activity" || prefix === "seen")
      return rest.startsWith("msg:")
        ? byId.get(rest.slice(4))?.channelId
        : rest;
    if (prefix === "msg") return byId.get(rest)?.channelId;
    if (prefix === "thread" || prefix === "thread-activity")
      return byId.get(rest)?.channelId ?? true;
    return true;
  }
  /** Channels whose read inputs differ from the last projection's. Every
   * save replaces the state object, so an unchanged one means no change. */
  function readChanges(state: ReadState): ReadonlySet<string> | true {
    const last = inboxReads;
    if (last?.state === state) return new Set();
    const local = new Map(
      reads.localUnreadKeys().map((key) => [key, reads.localUnread(key) ?? 0]),
    );
    inboxReads = { state, local };
    if (!last) return true;
    const keys = new Set<string>();
    changedKeys(last.state.frontiers, state.frontiers, Object.is, keys);
    changedKeys(last.state.overrides, state.overrides, sameOverride, keys);
    for (const [key, revision] of local)
      if (last.local.get(key) !== revision) keys.add(key);
    for (const key of last.local.keys()) if (!local.has(key)) keys.add(key);
    const changed = new Set<string>();
    for (const key of keys) {
      const channelId = channelOfReadKey(key);
      if (channelId === true) return true;
      if (channelId !== undefined) changed.add(channelId);
    }
    return changed;
  }
  /** Diffs `reads` against the last shadow dirty notification so dwell reads in
   * one active channel only dirty that channel instead of every member, while
   * also dirtying any cached channel whose messages crossed the retention floor. */
  function shadowReadChanges(): ReadonlySet<string> | undefined {
    const state = reads.state();
    const floor = reads.floor();
    const last = shadowReads;
    const local = new Map(
      reads.localUnreadKeys().map((key) => [key, reads.localUnread(key) ?? 0]),
    );
    shadowReads = { state, local, floor };
    if (!last) return undefined;
    const keys = new Set<string>();
    changedKeys(last.state.frontiers, state.frontiers, Object.is, keys);
    changedKeys(last.state.overrides, state.overrides, sameOverride, keys);
    for (const [key, revision] of local)
      if (last.local.get(key) !== revision) keys.add(key);
    for (const key of last.local.keys()) if (!local.has(key)) keys.add(key);
    const changed = new Set<string>();
    for (const key of keys) {
      let channelId = channelOfReadKey(key);
      if (
        channelId === true &&
        (key.startsWith("thread:") || key.startsWith("thread-activity:"))
      ) {
        const root = key.slice(key.indexOf(":") + 1);
        channelId = reads.localCover(key)?.[2] ?? reads.home(root) ?? true;
      }
      if (channelId === true) return undefined;
      if (channelId !== undefined) changed.add(channelId);
    }
    if (floor !== last.floor) {
      for (const [channelId, bounds] of shadowFloors) {
        if (floor < bounds.floorFrom || floor >= bounds.floorBefore) {
          changed.add(channelId);
          shadowFloors.delete(channelId);
        }
      }
    }
    return changed;
  }
  function inbox(): InboxSnapshot {
    if (inboxSnapshot && !inboxDirty) return inboxSnapshot;
    inboxDirty = false;
    indexEvidence();
    const state = reads.state();
    const stale = inboxStale;
    inboxStale = new Set();
    const readStale = readChanges(state);
    const rebuildAll =
      !incrementalInbox || stale === true || readStale === true;
    const floor = reads.floor();
    const visited = new Set<string>();
    const items: InboxItem[] = [];
    if (!closed)
      for (const channel of channels.list().channels) {
        if (
          channel.huddle ||
          channel.metadataPending ||
          channel.cached ||
          channel.archived ||
          !viewerMember(channel, viewer)
        )
          continue;
        const channelEvidence = byChannel.get(channel.id);
        if (!channelEvidence?.length) continue;
        visited.add(channel.id);
        const previous = inboxChannels.get(channel.id);
        if (
          previous &&
          !rebuildAll &&
          !stale.has(channel.id) &&
          !readStale.has(channel.id) &&
          previous.generation === indexGeneration &&
          previous.type === channel.channelType &&
          previous.count === channelEvidence.length &&
          previous.floorFrom <= floor &&
          floor < previous.floorBefore
        ) {
          items.push(...previous.items);
          continue;
        }
        const contribution: InboxItem[] = [];
        const settle = () => {
          let floorFrom = -Infinity,
            floorBefore = Infinity;
          for (const { event } of channelEvidence)
            if (event.created_at <= floor)
              floorFrom = Math.max(floorFrom, event.created_at);
            else floorBefore = Math.min(floorBefore, event.created_at);
          // Rows that did not change keep their identity, as an unchanged
          // snapshot does for its consumers.
          const before = new Map(
            previous?.items.map((item) => [item.id, item]),
          );
          const stable = contribution.map((item) => {
            const old = before.get(item.id);
            return old && inboxJson(old) === JSON.stringify(item) ? old : item;
          });
          inboxChannels.set(channel.id, {
            generation: indexGeneration,
            type: channel.channelType,
            count: channelEvidence.length,
            floorFrom,
            floorBefore,
            items: stable,
          });
          items.push(...stable);
        };
        const dm = channel.channelType === "dm";
        const session = channel.channelType === "solo";
        const evidence = channelEvidence.filter((entry) => {
          want(entry, dm);
          return (
            !selfAuthored(entry) &&
            (!!category(entry, dm) ||
              (session && !entry.parentId && !entry.quiet && !entry.agentQuiet))
          );
        });
        // A session's top-level timeline is one conversation; its threads,
        // roots included, stay separate.
        const roots = new Set(evidence.map((entry) => entry.rootId));
        const groups = new Map<string, Evidence[]>();
        const elsewhere = new Set<string>();
        for (const entry of evidence) {
          const id =
            dm || (session && !entry.parentId && !roots.has(entry.event.id))
              ? channel.id
              : (entry.rootId ?? entry.event.id);
          if (id !== channel.id) elsewhere.add(id);
          const group = groups.get(id) ?? [];
          group.push(entry);
          groups.set(id, group);
        }
        if (!groups.size) {
          settle();
          continue;
        }
        const rows = folded(channel.id);
        const rowsById = new Map(rows.map((row) => [row.id, row]));
        // A session's top-level row shows its newest message from someone
        // else, unless that message is the root of its own thread row. This
        // mostly matches its newest evidence, but follows a relay-signed row's
        // author rather than its signer.
        const newest = session
          ? rows.reduce<RelayEvent | undefined>((best, row) => {
              const event = events.get(row.id);
              return event &&
                !row.threadRootId &&
                !row.membership &&
                row.audience !== "agents" &&
                row.authorId !== viewer &&
                !quietAgentRow(row.id) &&
                !elsewhere.has(row.id) &&
                (!best || order(event, best) > 0)
                ? event
                : best;
            }, undefined)
          : undefined;
        for (const [id, entries] of groups) {
          entries.sort((a, b) => order(a.event, b.event));
          const project = (
            entries: readonly Evidence[],
            timeline = false,
          ): InboxItem | undefined => {
            const latest = entries[entries.length - 1];
            if (!latest) return;
            // The row shows its newest message, matching its time; opening
            // still resumes at the representative.
            const shown =
              timeline && newest && order(newest, latest.event) >= 0
                ? newest
                : latest.event;
            const unread = entries.filter((entry) =>
              isUnread(entry, state, dm),
            );
            const more = unread.filter((entry) => entry.event.id !== shown.id);
            // Senders with the most unread messages first; ties, the newest.
            // A workflow stays apart from its owner's own messages.
            const moreSenders = new Map<
              string,
              { sender: InboxSender; count: number }
            >();
            for (const { event } of [...more].reverse()) {
              const sender = inboxSender(event);
              const key = senderKey(sender);
              const known = moreSenders.get(key);
              if (known) known.count++;
              else moreSenders.set(key, { sender, count: 1 });
            }
            const shownSender = inboxSender(shown);
            const representative = unread[0] ?? latest;
            const replies = entries.filter(
              (entry) => entry.rootId !== undefined,
            );
            const lastReply = replies[replies.length - 1];
            const target: ReadTarget = dm
              ? { kind: "channel", channelId: channel.id }
              : lastReply?.rootId &&
                  events.has(lastReply.rootId) &&
                  !tombstones.has(lastReply.rootId)
                ? {
                    kind: "thread",
                    channelId: channel.id,
                    rootId: lastReply.rootId,
                  }
                : {
                    kind: "message",
                    channelId: channel.id,
                    messageId: latest.event.id,
                  };
            // A DM reads its channel, and a session's top-level timeline reads
            // with one catch-up (`markTimelineRead`), not a step per message.
            const readThrough: { target: ReadTarget; messageId: string }[] =
              dm || timeline
                ? []
                : entries
                    .filter(
                      (entry) =>
                        !entry.rootId ||
                        !!reads.localUnread(`msg:${entry.event.id}`),
                    )
                    .map((entry) => ({
                      target: {
                        kind: "message" as const,
                        channelId: channel.id,
                        messageId: entry.event.id,
                      },
                      messageId: entry.event.id,
                    }));
            if (!dm && lastReply?.rootId)
              readThrough.push({
                target: {
                  kind: "thread",
                  channelId: channel.id,
                  rootId: lastReply.rootId,
                },
                messageId: lastReply.event.id,
              });
            const shownRow = rowsById.get(shown.id);
            return Object.freeze({
              id: `${channel.id}:${id}`,
              channelId: channel.id,
              target: Object.freeze(target),
              messageId: representative.event.id,
              latestMessageId: latest.event.id,
              messageIds: freezeArray(entries.map((entry) => entry.event.id)),
              ...(representative.rootId
                ? { rootId: representative.rootId }
                : representative.parentId
                  ? { rootUnknown: true as const }
                  : {}),
              ...(dm &&
              representative.rootId &&
              unread.every((entry) => entry.rootId === representative.rootId)
                ? { threadOnly: true as const }
                : {}),
              authorId: shownSender.authorId,
              workflowOwnerId: shownSender.workflowOwnerId,
              preview: shownRow
                ? previewText(shownRow)
                : previewBody(shown.content, messageAudience(shown)),
              previewMessageId: shown.id,
              previewMentions: shownRow
                ? rowPreviewMentions(shownRow)
                : noMentions,
              createdAt: shown.created_at,
              ...(more.length
                ? {
                    moreUnread: Object.freeze({
                      count: more.length,
                      senders: freezeArray(
                        [...moreSenders.values()]
                          .sort((a, b) => b.count - a.count)
                          .map(({ sender }) => Object.freeze(sender)),
                      ),
                    }),
                  }
                : {}),
              mentioned: entries.some((entry) => entry.mentioned),
              messages: freezeArray(
                entries.map(({ event, mentioned }) =>
                  Object.freeze({
                    id: event.id,
                    createdAt: event.created_at,
                    mentioned,
                  }),
                ),
              ),
              thread: entries.some((entry) => entry.parentId !== undefined),
              unreadCount: unread.length,
              manual:
                !!reads.localUnread(targetKey(target)) ||
                readThrough.some(
                  ({ target }) => !!reads.localUnread(targetKey(target)),
                ) ||
                (timeline &&
                  (entries.some(
                    (entry) => !!reads.localUnread(`msg:${entry.event.id}`),
                  ) ||
                    // A Solo chat marked unread as a whole: the mark that
                    // bolds its row also makes it need you.
                    snapshot({ kind: "channel", channelId: channel.id })
                      .manual !== "none")),
              ...(timeline ? { timeline: true as const } : {}),
              readThrough: freezeArray(
                readThrough.map((step) =>
                  Object.freeze({
                    ...step,
                    target: Object.freeze(step.target),
                  }),
                ),
              ),
            });
          };
          const item = project(entries, id === channel.id && session);
          if (item)
            contribution.push(
              Object.freeze({
                ...item,
                mention: project(
                  entries.filter((entry) => category(entry, dm) === "mention"),
                ),
              }),
            );
        }
        settle();
      }
    for (const id of inboxChannels.keys())
      if (!visited.has(id)) inboxChannels.delete(id);
    items.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const next: InboxSnapshot = Object.freeze({
      status: error
        ? "error"
        : inboxLoading
          ? "loading"
          : freshness === "unknown"
            ? "idle"
            : "ready",
      items: freezeArray(items),
      freshness,
      ...(error ? { error } : {}),
    });
    const visibleChannels = new Set(next.items.map((item) => item.channelId));
    const overlayMarkSeq = (id: string) => {
      let max = -1;
      for (const overlay of overlayRefs.get(id) ?? []) {
        if (overlay.seq > max) max = overlay.seq;
        for (const nested of overlayRefs.get(overlay.event.id) ?? []) {
          if (nested.seq > max) max = nested.seq;
        }
      }
      return max;
    };
    const marks = reads
      .localUnreadKeys()
      .filter((key) => key.startsWith("msg:"))
      .map((key) => {
        const id = key.slice(4);
        const entry = byId.get(id);
        const visible = !!entry && visibleChannels.has(entry.channelId);
        const seq = visible ? overlayMarkSeq(id) : -1;
        const resolvedRoot = visible ? (entry.rootId ?? "") : "";
        return `${key}@${reads.localUnread(key)}:${seq}:${resolvedRoot}`;
      })
      .join(" ");
    // Keep React's snapshot stable for irrelevant evidence and duplicate deliveries.
    if (!inboxSnapshot || inboxMarks !== marks || inboxChanged(next)) {
      inboxSnapshot = next;
      inboxMarks = marks;
    }
    return inboxSnapshot;
  }
  /** Whether `next` differs from the kept Inbox snapshot beyond its marks. */
  function inboxChanged(next: InboxSnapshot) {
    const kept = inboxSnapshot;
    return (
      !kept ||
      kept.status !== next.status ||
      kept.freshness !== next.freshness ||
      kept.error !== next.error ||
      !sameItems(kept.items, next.items)
    );
  }
  function addActivityListener(channelId: string, listener: () => void) {
    activity(channelId);
    const set = activityListeners.get(channelId) ?? new Set();
    set.add(listener);
    activityListeners.set(channelId, set);
    return () => {
      set.delete(listener);
      if (!set.size) activityListeners.delete(channelId);
    };
  }
  function clearInboxTimer() {
    clearTimeout(inboxTimer);
    inboxTimer = undefined;
  }
  function flushInbox() {
    inboxTimer = undefined;
    if (closed || !inboxListeners.size) return;
    if (inbox() !== inboxBase)
      for (const listener of inboxListeners) notify(listener);
  }
  /**
   * `deferInbox` coalesces the Inbox projection of live evidence into one
   * recompute per window; every other publish settles it synchronously. The
   * Inbox rebuilds only the channels named, or all without names, except for
   * `readsOnly`, which leaves its channels to the read-state diff.
   */
  function publish(
    channelIds?: ReadonlySet<string>,
    deferInbox = false,
    readsOnly = false,
  ) {
    if (closed) return;
    inboxDirty = true;
    // A read-state change names the Inbox channels it touches itself.
    if (!channelIds && !readsOnly) inboxStale = true;
    else if (channelIds && inboxStale !== true)
      for (const id of channelIds) inboxStale.add(id);
    const defer = deferInbox && inboxListeners.size > 0;
    // A pending window compares against what listeners last saw: a direct
    // inbox() read since then may already hold the newer snapshot.
    const previousInbox = inboxTimer ? inboxBase : inboxSnapshot;
    if (defer && !inboxTimer) {
      inboxBase = inboxSnapshot;
      inboxTimer = setTimeout(flushInbox, INBOX_COALESCE_MS);
    } else if (!defer) clearInboxTimer();
    const nextInbox = inboxListeners.size && !defer ? inbox() : undefined;
    const changed: string[] = [];
    const changedActivity: string[] = [];
    for (const [key, old] of snapshots) {
      if (channelIds && !channelIds.has(old.target.channelId)) continue;
      // Revisit dormant selectors lazily, retaining identity if unchanged.
      if (!listeners.has(key)) {
        dirty.add(key);
        continue;
      }
      const next = compute(old.target);
      if (!equal(old, next)) {
        snapshots.set(key, next);
        changed.push(key);
      }
    }
    for (const [channelId, old] of activitySnapshots) {
      if (channelIds && !channelIds.has(channelId)) continue;
      if (!activityListeners.has(channelId)) {
        activityDirty.add(channelId);
        continue;
      }
      const next = computeActivity(channelId);
      if (!equalActivity(old, next)) {
        activitySnapshots.set(channelId, next);
        changedActivity.push(channelId);
      }
    }
    // Replace/invalidate ALL affected projections before any reentrant callback.
    if (nextInbox && nextInbox !== previousInbox)
      for (const listener of inboxListeners) notify(listener);
    for (const key of changed)
      for (const listener of listeners.get(key) ?? []) notify(listener);
    for (const channelId of changedActivity)
      for (const listener of activityListeners.get(channelId) ?? [])
        notify(listener);
    if (shadowDirtyListeners.size) {
      const shadowChannels =
        channelIds === undefined && readsOnly
          ? shadowReadChanges()
          : channelIds;
      if (shadowChannels === undefined || shadowChannels.size > 0) {
        for (const listener of shadowDirtyListeners)
          notify(() => listener(shadowChannels));
      }
    }
  }
  // The read mark covering each device-local message or thread unread when it
  // was first seen. Any later advance, from this device or a peer, ends it.
  const localBases = new Map<string, number>();
  const clearing = new Set<string>();
  /** A thread mark ends when its thread is read past where it stood when
   * marked, on any device. Message marks end only when read here. */
  function endCoveredLocal() {
    if (closed) return;
    const state = reads.state();
    const live = new Set<string>();
    for (const key of reads.localUnreadKeys()) {
      if (!key.startsWith("thread:")) continue;
      const saved = reads.localCover(key);
      const revision = reads.localUnread(key);
      indexEvidence();
      const root = key.slice(7);
      const channel =
        saved?.[2] ?? byId.get(root)?.channelId ?? reads.home(root);
      const at = effectiveFrontier(state, key, channel) ?? -1;
      live.add(key);
      const base = saved?.[1] ?? localBases.get(key);
      if (base === undefined) localBases.set(key, at);
      else if (at > base && !clearing.has(key)) {
        clearing.add(key);
        void reads
          .clearLocalUnread(
            key,
            [key],
            (journal) =>
              !closed && ownValue(journal.localUnread, key) === revision,
          )
          .catch(() => undefined)
          .finally(() => clearing.delete(key));
      }
    }
    for (const key of localBases.keys())
      if (!live.has(key)) localBases.delete(key);
  }
  // Sync health changes do not invalidate projections. Legacy reminders
  // without a saved cover can use evidence that arrived since the last check.
  let readVersion = reads.version();
  const stopRead = reads.subscribe(() => {
    const version = reads.version();
    if (version !== readVersion) {
      readVersion = version;
      publish(undefined, false, true);
    } else if (!localBases.size) return;
    endCoveredLocal();
  });
  /** Classifies indexed messages again: a sender's profile or attestation
   * arrived, or the quiet-agent list changed. A message only ever becomes
   * quiet here. After a list change, channels with quiet agent mentions are
   * published too, since whether those count follows the current list. */
  function reclassifyQuietAgents(listChanged: boolean) {
    if (closed || !quietAgents) return;
    // A stale index reclassifies everything when next read; cached
    // projections must not outlive that.
    if (!indexed) {
      if (listChanged) {
        // The setting now in effect holds once a conversation leaves every
        // list, so record it for retained messages before reindexing.
        for (const [id, mode] of quietAgentIds) {
          const event = events.get(id);
          const channelId = event && channelOf(event);
          const current = channelId
            ? quietAgents.match(channelId, quietRoot(event))?.mentions
            : undefined;
          if (current && current !== mode) quietAgentIds.set(id, current);
        }
        publish();
      } else {
        const named = new Set(
          [...byChannel.keys()].filter((id) => quietAgents.names(id)),
        );
        if (named.size) publish(named);
      }
      return;
    }
    const changed = new Set<string>();
    for (const [channelId, rows] of byChannel) {
      const named = quietAgents.names(channelId);
      if (!named && !listChanged) continue;
      for (const entry of rows) {
        if (entry.quiet) continue;
        if (entry.agentQuiet) {
          if (!listChanged || !entry.mentioned) continue;
          changed.add(channelId);
          // Remember how mentions count while the conversation is listed.
          const mentions = named
            ? quietAgents.match(channelId, quietRoot(entry.event))?.mentions
            : undefined;
          if (mentions) quietAgentIds.set(entry.event.id, mentions);
        } else if (named && quietAgent(entry.event, channelId)) {
          entry.agentQuiet = true;
          changed.add(channelId);
        }
      }
    }
    if (changed.size) publish(changed);
  }
  const stopQuietAgents = quietAgents?.subscribe(() =>
    reclassifyQuietAgents(true),
  );
  const stopProfiles = profiles?.subscribe(() => {
    reclassifyQuietAgents(false);
    const owner = profiles.owner;
    if (
      !owner ||
      (!ownersMixed &&
        [...ownersRead].every(([key, value]) => owner(key) === value))
    )
      return;
    ownersMixed = false;
    ownersRead.clear();
    // Owners resolve one at a time, so a fold since the last notification can
    // already hold a newer answer than another channel's cached fold. Folds
    // read profiles only through owners, so unchanged answers keep their rows.
    foldedRows.clear();
    publish();
  });
  /** A choice changes relevance in every projection and held live alert. */
  function followsChanged(channelIds?: ReadonlySet<string>) {
    publish(channelIds);
    for (const listener of [...membershipListeners]) listener();
  }
  const stopFollows = follows.subscribe(() => {
    saved = undefined;
    followsChanged();
  });
  function purge() {
    // A revoke/regrant must not revive a transaction accepted under the old access epoch.
    epoch++;
    forget();
    for (const channelId of channelReadGenerations.keys())
      if (!allowed(channelId)) channelReadGenerations.delete(channelId);
    for (const [key, lookup] of lookups)
      if (!allowed(lookup.channelId)) lookups.delete(key);
    for (const [id, event] of lookupEvents)
      if (!allowed(channelOf(event) ?? "")) lookupEvents.delete(id);
    for (const [id, event] of previewEvents)
      if (!allowed(channelOf(event) ?? "")) previewEvents.delete(id);
    for (const [id, ch] of receiptHomes)
      if (!allowed(ch)) receiptHomes.delete(id);
    missingRoots.clear();
    previewMembership.clear();
    emptyPreviews.clear();
    missingPreviews.clear();
    afterFrontierCache.clear();
    missingMarkCache = undefined;
    receiptChannelsCache = undefined;
    for (const [id, event] of witnesses)
      if (!allowed(channelOf(event) ?? "")) witnesses.delete(id);
    for (const [key, { channelId }] of queued)
      if (!allowed(channelId)) queued.delete(key);
    const denied = new Set(
      [...known, ...capped.keys(), ...narrowed].filter(
        (channel) => !allowed(channel),
      ),
    );
    for (const channel of denied) {
      known.delete(channel);
      capped.delete(channel);
      narrowed.delete(channel);
      openChannels.delete(channel);
      seenRows.delete(channel);
    }
    const retained = new Map(events);
    const owners = channelOwnership((targetId) => retained.get(targetId));
    for (const [id, event] of retained) {
      const channels = owners(event);
      if (!channels || [...channels].some((channel) => !allowed(channel)))
        events.delete(id);
    }
    pruneRoots();
    indexed = false;
    for (const id of inboxChannels.keys())
      if (!allowed(id)) inboxChannels.delete(id);
    // Reference-only tombstones are retained only with a still-accessible target.
    bytes = [...events.values()].reduce(
      (total, event) => total + eventBytes(event),
      0,
    );
    publish();
  }
  // Names/previews do not affect unread. Read membership once, without a
  // roster scan for every channel, and retain only the invalidation inputs.
  const types = (list: ReturnType<ChannelQueries["list"]>) =>
    new Map(
      list.channels
        .filter((channel) => !channel.cached && viewerMember(channel, viewer))
        .map((channel) => [
          channel.id,
          `${channel.channelType ?? ""}:${!!channel.huddle}:${!!channel.metadataPending}`,
        ]),
    );
  const cachedIds = (list: ReturnType<ChannelQueries["list"]>) =>
    new Set(
      list.channels
        .filter((channel) => channel.cached)
        .map((channel) => channel.id),
    );
  const inboxArchiveKey = (list: ReturnType<ChannelQueries["list"]>) =>
    list.channels
      .filter(
        (channel) =>
          channel.archived && !channel.cached && viewerMember(channel, viewer),
      )
      .map((channel) => channel.id)
      .sort()
      .join(",");
  const initialList = channels.list();
  let archivedKey = inboxArchiveKey(initialList);
  let cachedChannels = cachedIds(initialList);
  let channelTypes = types(initialList);
  let accessKey = [...channelTypes.keys()].sort().join(",");
  const onChannels = () => {
    const list = channels.list();
    const nextTypes = types(list);
    const next = [...nextTypes.keys()].sort().join(",");
    const changed = new Set(
      [...nextTypes].flatMap(([id, type]) =>
        channelTypes.get(id) !== type ? [id] : [],
      ),
    );
    const confirmed = [...nextTypes.keys()].some((id) =>
      cachedChannels.has(id),
    );
    const gained = [...nextTypes.keys()].some((id) => !channelTypes.has(id));
    cachedChannels = cachedIds(list);
    channelTypes = nextTypes;
    // Channel archive changes Inbox eligibility, not membership or read intent.
    const nextArchived = inboxArchiveKey(list);
    const archiveChanged = nextArchived !== archivedKey;
    archivedKey = nextArchived;
    if (next === accessKey) {
      if (changed.size || archiveChanged) publish(changed);
    } else {
      accessKey = next;
      // An initial observation made against a display-only roster still owes
      // evidence when membership becomes fresh, including during an active repair.
      // A newly accessible channel has no evidence yet, and the epoch bump
      // abandons any in-flight observation, so both also observe again.
      // Until that repair finishes, the channels it adds hold only what their
      // windows and live traffic delivered; purge() publishes that.
      const observe = requested && (confirmed || gained || !!refresh);
      if (observe) sampled = false;
      purge();
      if (observe) {
        repairAgain = true;
        if (!refresh) void repair();
      }
    }
  };
  const stopChannels = channels.subscribeList(onChannels, { traffic: false });
  // Conversation membership for unread replies whose parent conversation is
  // not decided by retained evidence: the parent may be the viewer's own older
  // message, or the viewer may have replied to it outside the sampled window.
  // A selector that evaluates an otherwise-unread reply asks the relay once per
  // parent. Selectors only queue the parent; the fetch starts in a microtask,
  // so channels nobody observes cost nothing. Fetched events are structure
  // only: they never count and never start another lookup, so a lookup cannot
  // walk up an old thread.
  function want(entry: Evidence, dm: boolean) {
    const { channelId, parentId, threadRootId } = entry;
    if (!parentId || selfAuthored(entry)) return;
    // Activity groups unread thread replies by root, and a thread read mark
    // reads a broadcast only by its root, so fetch a root the sampled window
    // dropped for a followed thread or for an unread reply in it that lights
    // activity or shows in the timeline.
    const structuralRootId =
      !entry.rootId &&
      (chosen(entry) === true ||
        ((activityEvidence(entry) || entry.broadcast) &&
          isUnread(entry, reads.state(), dm)))
        ? threadRootId
        : undefined;
    const structuralRecovery = structuralRootId !== undefined;
    const key = structuralRecovery
      ? `${conversationKey(channelId, structuralRootId)}:structure`
      : conversationKey(channelId, parentId);
    if (
      lookups.has(key) ||
      (!structuralRecovery &&
        (!unknownConversation(entry, dm) ||
          !afterFrontier(entry, reads.state(), dm)))
    )
      return;
    lookups.set(key, {
      channelId,
      done: false,
      evidence: undefined,
      more: false,
    });
    // One lookup per parent also decides the whole thread: the root is
    // fetched (so a reply still groups and opens, and the viewer may have
    // written it) and its replies are asked for (the viewer may have replied
    // on another branch).
    const rootId = threadRootId === parentId ? undefined : threadRootId;
    const ids = new Set(structuralRecovery ? [structuralRootId] : [parentId]);
    if (rootId && !structural(rootId)) ids.add(rootId);
    queued.set(key, {
      channelId,
      parentId: structuralRootId ?? parentId,
      rootId,
      ids,
      structuralOnly: structuralRecovery,
    });
    if (scheduled || retry) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void resolveConversations();
    });
  }
  function resetLookups() {
    lookups.clear();
    lookupEvents.clear();
    missingRoots.clear();
    previewMembership.clear();
    queued.clear();
    retracted.clear();
    witnesses.clear();
    failures = 0;
    if (retry) clearTimeout(retry);
    retry = undefined;
  }
  // At most one lookup per retained reply (keyed by its parent), and the
  // window holds at most 4,096 events, so the lookups the current window
  // needs fit together and a fixed working set drains. Queued lookups from a
  // window that was reset are not capped here; they drain as before.
  function remember(key: string, lookup: Lookup) {
    lookups.delete(key);
    lookups.set(key, lookup);
    for (const [oldest] of lookups) {
      if (lookups.size <= 4096) break;
      lookups.delete(oldest);
    }
  }
  function keep(event: RelayEvent) {
    lookupEvents.set(event.id, event);
    for (const [oldest] of lookupEvents) {
      if (lookupEvents.size <= 1024) break;
      lookupEvents.delete(oldest);
    }
  }
  const contentKinds = [9, 40002, 40008];
  type Target = { parentId: string; rootId: string | undefined };
  /** The viewer's reply decides this lookup: it answers the parent, or is
   * anywhere in the parent's thread. */
  const decides = (event: RelayEvent, { parentId, rootId }: Target) => {
    const reference = threadReference(event);
    return (
      reference !== undefined &&
      (reference.parentId === parentId ||
        reference.rootId === (rootId ?? parentId))
    );
  };
  /** Per-read lookup deadline from the moment the read is issued, so
   * sequential background reads never share one 10 s timeout budget. */
  const lookupSignal = () =>
    AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]);
  /** The viewer's replies under these parents and their roots, with their
   * deletions. `#e` also matches root tags, which the whole-thread answer
   * relies on, so a busy thread can fill one page: split a full page, and page
   * one parent back in time until a reply that decides it appears. */
  async function viewerReplies(
    channelId: string,
    parents: readonly Target[],
    until?: number,
    pages = 0,
  ): Promise<RelayEvent[]> {
    const rows = await reader.read(
      [
        {
          kinds: contentKinds,
          authors: [viewer],
          "#h": [channelId],
          "#e": [
            ...new Set(
              parents.flatMap(({ parentId, rootId }) =>
                rootId ? [parentId, rootId] : [parentId],
              ),
            ),
          ],
          include_aux: true,
          limit: 500,
          ...(until === undefined ? {} : { until }),
        },
      ],
      { signal: lookupSignal(), priority: "background" },
    );
    const content = rows.filter((event) => contentKinds.includes(event.kind));
    if (content.length < 500) return [...rows];
    if (parents.length > 1) {
      const half = Math.ceil(parents.length / 2);
      return [
        ...(await viewerReplies(channelId, parents.slice(0, half))),
        ...(await viewerReplies(channelId, parents.slice(half))),
      ];
    }
    // `until` is inclusive: stop when a page makes no progress, and after ten
    // pages (5,000 replies under one root) as a cost bound.
    const oldest = Math.min(...content.map((event) => event.created_at));
    const [target] = parents;
    if (
      !target ||
      content.some((event) => decides(event, target)) ||
      oldest === until ||
      pages >= 9
    )
      return [...rows];
    return [
      ...rows,
      ...(await viewerReplies(channelId, parents, oldest, pages + 1)),
    ];
  }
  let resolving = false;
  async function resolveConversations() {
    if (closed || resolving || !queued.size) return;
    resolving = true;
    try {
      while (!closed && queued.size) {
        const channelId = queued.values().next().value?.channelId;
        if (!channelId) return;
        const chunk = [...queued]
          .filter(([, item]) => item.channelId === channelId)
          .slice(0, 50);
        for (const [key] of chunk) queued.delete(key);
        const parents = chunk.map(([, item]) => item);
        // A reset or access change during the read makes its answer stale.
        // Re-queue only lookups the reset kept; cleared ones are asked again
        // by the next selector that needs them.
        const generation = epoch;
        const requeue = () => {
          for (const [key, item] of chunk)
            if (lookups.get(key)?.done === false) queued.set(key, item);
        };
        const ids = [
          ...new Set(chunk.flatMap(([, item]) => [...item.ids])),
        ].filter((id) => !structural(id));
        const needReplies = parents.filter((parent) => !parent.structuralOnly);
        let fetched: readonly RelayEvent[];
        let replies: readonly RelayEvent[];
        try {
          fetched = ids.length
            ? await reader.read(
                [
                  {
                    kinds: contentKinds,
                    ids,
                    include_aux: true,
                    limit: ids.length,
                  },
                ],
                { signal: lookupSignal(), priority: "background" },
              )
            : [];
          if (closed) return;
          replies = needReplies.length
            ? await viewerReplies(channelId, needReplies)
            : [];
        } catch {
          if (closed) return;
          requeue();
          // A reset retires its requests; that is not a relay failure.
          if (generation !== epoch) continue;
          // Mark only the chunk whose request actually ran and failed.
          for (const [key] of chunk) {
            const lookup = lookups.get(key);
            if (lookup && !lookup.done) lookup.failed = true;
          }
          notifyEvidence();
          // Keep the parents pending, so they are not asked twice, and retry
          // the batch with backoff while the relay is unavailable.
          const delay = Math.min(60000, 1000 * 2 ** failures++);
          retry = setTimeout(() => {
            retry = undefined;
            void resolveConversations();
          }, delay);
          return;
        }
        failures = 0;
        if (closed) return;
        if (generation !== epoch) {
          requeue();
          continue;
        }
        if (!allowed(channelId)) continue;
        const removed = new Set<string>();
        for (const event of [...fetched, ...replies])
          if (event.kind === 5 || event.kind === 9005)
            for (const [name, id] of event.tags)
              if (name === "e" && id) removed.add(`${event.pubkey}:${id}`);
        const live = (event: RelayEvent) =>
          contentKind(event) &&
          channelOf(event) === channelId &&
          !removed.has(`${event.pubkey}:${event.id}`) &&
          !(event.pubkey === viewer && retracted.has(event.id));
        // Once per batch, before the cache can drop a root a held reply needs.
        if (lookupEvents.size + fetched.length > 1024) verifyHeldRoots();
        for (const event of fetched) if (live(event)) keep(event);
        const mine = replies.filter(
          (event) => event.pubkey === viewer && live(event),
        );
        for (const target of parents) {
          if (target.structuralOnly) {
            remember(
              `${conversationKey(channelId, target.parentId)}:structure`,
              {
                channelId,
                done: true,
                evidence: undefined,
                more: false,
              },
            );
            continue;
          }
          const found = mine.filter((event) => decides(event, target));
          // The viewer's own parent or root, live and in this channel.
          const authored = [target.parentId, target.rootId].flatMap((id) => {
            const event = id === undefined ? undefined : structural(id);
            return event?.pubkey === viewer && live(event) ? [event] : [];
          });
          const lookup: Lookup = {
            channelId,
            done: true,
            evidence: undefined,
            more: found.length + authored.length > 1,
          };
          remember(conversationKey(channelId, target.parentId), lookup);
          // The viewer's own parent or root is the witness when there is one:
          // it may come from the structural cache, which a later lookup
          // reuses, so its deletion must stay observable. Replies are always
          // refetched.
          const newest = found.reduce<RelayEvent | undefined>(
            (best, event) =>
              !best || event.created_at > best.created_at ? event : best,
            undefined,
          );
          const chosen = authored[0] ?? newest;
          if (chosen) witness(lookup, chosen);
        }
        indexed = false;
        // A background lookup, not a user action: its batches share one
        // Inbox recompute instead of refolding every channel per batch.
        publish(new Set([channelId]), true);
        // Fetched parents can place a reply only recency holds in a thread.
        if (quietAgents?.names(channelId)) quietAdded([channelId]);
        // Live notifications wait on pending replies; let them re-check.
        for (const listener of [...membershipListeners]) listener();
        notifyEvidence();
      }
    } finally {
      resolving = false;
    }
  }
  async function repair(priority: Priority = "foreground") {
    requested = true;
    if (closed) return;
    if (refresh) return refresh;
    repairAgain = false;
    inboxLoading = true;
    const generation = epoch;
    const reset = resets;
    const current = () => !closed && generation === epoch && reset === resets;
    refresh = (async () => {
      await reads.ensure();
      if (!current()) return;
      const ids = channels
        .list()
        .channels.filter(
          (channel) => !channel.cached && viewerMember(channel, viewer),
        )
        .map((channel) => channel.id)
        // Batches key their marks, so they must not move when a channel is renamed.
        .sort();
      if (!ids.length) {
        freshness = "observed";
        owing = false;
        error = undefined;
        sampled = true;
        return;
      }
      try {
        // The relay caps aggregate explicit #h values at 128 per request.
        // Keep roster scope: an unscoped read also includes unjoined open channels.
        // Each bounded batch owns its queue-inclusive deadline after marker sync;
        // optional profiles must not block the initial user-visible observation.
        for (let offset = 0; offset < ids.length; offset += 128) {
          const batch = ids.slice(offset, offset + 128);
          const key = batch.join(",");
          const mark = repaired.get(key);
          const asked = Math.floor(Date.now() / 1000);
          const signal = AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(10000),
          ]);
          const result = await reader.read(
            [
              {
                kinds: [9, 40002, 40008],
                "#h": batch,
                include_aux: true,
                limit: REPAIR_LIMIT,
                ...(mark === undefined
                  ? {}
                  : { since: Math.max(0, mark - REPAIR_OVERLAP) }),
              },
            ],
            { signal, priority },
          );
          // An overflow, refresh or cache clear while this read was out
          // discarded what the mark stands for: an overflow waits for refresh,
          // a refresh or cache clear reads again.
          if (!current()) return;
          // Before `accept`, whose listeners may read `messages()`.
          const cut =
            result.length >= REPAIR_LIMIT
              ? Math.min(
                  ...result
                    .filter(contentKind)
                    .map((event) => event.created_at),
                )
              : undefined;
          for (const id of batch)
            if (cut === undefined) capped.delete(id);
            else capped.set(id, cut);
          // Accepting notifies subscribers (the Inbox after its window), and one
          // may refresh from there.
          if (!accept(result) || !current()) return;
          // The mark is anchored on what the relay returned, not the clock: a
          // skewed clock or a future-dated event cannot move the window past
          // unseen history. Only a read that returned fewer than its limit saw
          // everything in its window, so only it installs or advances the mark;
          // the earlier mark was itself such a read, so coverage chains. A read
          // that filled its limit may have cut off older rows (a deletion would
          // later free a slot for one), so it drops the mark and the next repair
          // reads unbounded. An empty read sets nothing either.
          const newest = Math.max(
            0,
            ...result.map((event) => event.created_at),
          );
          if (result.length >= REPAIR_LIMIT) repaired.delete(key);
          else if (newest)
            repaired.set(key, Math.max(mark ?? 0, Math.min(newest, asked)));
        }
        freshness = "observed";
        owing = false;
        error = undefined;
        sampled = true;
        publish();
        notifyEvidence();
        void findHomes(generation);
      } catch (cause) {
        if (!current()) return;
        freshness = "stale";
        owing = true;
        error =
          cause instanceof Error ? cause.message : "Unread observation failed";
        publish();
        notifyEvidence();
      }
    })().finally(() => {
      refresh = undefined;
      inboxLoading = false;
      publish();
      if (!closed && repairAgain) void repair();
    });
    publish();
    return refresh;
  }
  // Marked messages already asked for this session, found or not.
  const askedHomes = new Set<string>();
  // The running lookup and the access epoch it serves.
  let findingHomes: { generation: number; done: Promise<void> } | undefined;
  /** Asks the relay for marked messages whose channel is not known, so the
   * channel marks that cover them can replace their marks (see
   * `setCoverage`). Only marks that some channel mark could cover are asked
   * for, each once per session. A failure only keeps marks, which stay
   * correct; the next session asks again. Found messages are not evidence. */
  function findHomes(generation: number) {
    if (findingHomes?.generation === generation) return findingHomes.done;
    // A lookup for an older epoch first releases the IDs it did not use.
    const previous = findingHomes?.done;
    const running = (async () => {
      await previous;
      if (closed || generation !== epoch) return;
      indexEvidence();
      const { frontiers, overrides } = reads.state();
      // Overrides turn pruning off, so channels would not help.
      if (Object.keys(overrides).length) return;
      const broadest = Math.max(
        -1,
        ...Object.entries(frontiers).flatMap(([key, value]) =>
          key.includes(":") ? [] : [value],
        ),
      );
      const ids = new Set<string>();
      for (const [key, value] of Object.entries(frontiers)) {
        const id = markMessage(key);
        if (
          id !== undefined &&
          /^[0-9a-f]{64}$/.test(id) &&
          value <= broadest &&
          !askedHomes.has(id) &&
          !byId.has(id) &&
          reads.home(id) === undefined
        )
          ids.add(id);
      }
      const found: Record<string, string> = {};
      try {
        const wanted = [...ids];
        for (let offset = 0; offset < wanted.length; offset += 100) {
          const batch = wanted.slice(offset, offset + 100);
          for (const id of batch) askedHomes.add(id);
          const signal = AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(10000),
          ]);
          const rows = await reader.read(
            [{ ids: batch, kinds: contentKinds, limit: batch.length }],
            { signal, priority: "background" },
          );
          if (closed || generation !== epoch) break;
          for (const event of rows) {
            const channel = channelOf(event);
            if (ids.has(event.id) && contentKind(event) && channel)
              found[event.id] = channel;
          }
        }
      } catch {
        // Keep what was found; the rest is asked for next session.
      }
      if (generation !== epoch) {
        // An access change discarded this answer; the new epoch asks again.
        for (const id of ids) askedHomes.delete(id);
        return;
      }
      if (!closed && Object.keys(found).length)
        await reads.learnHomes(found).catch(() => {});
    })().finally(() => {
      if (findingHomes?.done === running) findingHomes = undefined;
    });
    findingHomes = { generation, done: running };
    return running;
  }
  /** The viewer's deletions end lookup memberships they were evidence for,
   * including ones decided before the deletion, and even when the deletion
   * itself is not retained as counted evidence. */
  function retract(batch: readonly RelayEvent[]) {
    const ids = batch.flatMap((event) =>
      (event.kind === 5 || event.kind === 9005) && event.pubkey === viewer
        ? event.tags.flatMap(([name, id]) => (name === "e" && id ? [id] : []))
        : [],
    );
    if (!ids.length) return;
    // Lookup witnesses and fetched events feed the evidence index.
    indexed = false;
    const changed = new Set<string>();
    for (const id of ids) {
      retracted.delete(id);
      retracted.add(id);
      witnesses.delete(id);
      // A deleted message must be fetched again, not reused from the cache.
      lookupEvents.delete(id);
      for (const [key, lookup] of lookups) {
        if (lookup.evidence !== id) continue;
        changed.add(lookup.channelId);
        // Other messages of the viewer may still hold the membership: ask
        // again (the retracted message stays excluded) rather than end it.
        if (lookup.more) lookups.delete(key);
        else lookup.evidence = undefined;
      }
    }
    // The viewer's deletion of a fetched root sends its replies back to a
    // fresh lookup, as dropping it from the cache does.
    const gone = new Set(ids);
    for (const [reply, rootId] of verifiedRoots)
      if (gone.has(rootId)) verifiedRoots.delete(reply);
    for (const id of gone) rootChannels.delete(id);
    for (const id of retracted) {
      if (retracted.size <= 1024) break;
      retracted.delete(id);
    }
    if (changed.size) publish(changed);
  }
  /** Narrows a full window below the low-water mark, with room for `size` more
   * bytes, instead of emptying it. The channels retaining the most rows give
   * up their oldest first, so a quiet channel keeps its newest unread through a
   * busy one's traffic. A deletion or edit leaves with the messages it names,
   * so no retained message loses one; the caller then drops deletions and
   * edits left without a target. Batch marks stay: each channel still retains
   * everything newer than its oldest kept row, and reading every batch in full
   * would only bring the dropped rows back. */
  function evictOldest(size: number) {
    const fits = () =>
      events.size < EVIDENCE_LOW_EVENTS && bytes + size <= EVIDENCE_LOW_BYTES;
    const drop = (event: RelayEvent) => {
      if (!events.delete(event.id)) return;
      bytes -= eventBytes(event);
      if (contentKind(event)) {
        const channel = channelOf(event);
        if (channel) narrowed.add(channel);
        return;
      }
      for (const [name, id] of event.tags) {
        const target = name === "e" && id ? events.get(id) : undefined;
        if (target) drop(target);
      }
    };
    // Newest first, so each channel's oldest row pops off the end.
    const byAge = new Map<string, RelayEvent[]>();
    for (const event of [...events.values()].sort((a, b) => order(b, a))) {
      const channel = channelOf(event) ?? "";
      const rows = byAge.get(channel) ?? [];
      rows.push(event);
      byAge.set(channel, rows);
    }
    while (!fits()) {
      let busiest: RelayEvent[] | undefined;
      for (const rows of byAge.values())
        if (!busiest || rows.length > busiest.length) busiest = rows;
      const oldest = busiest?.pop();
      if (!oldest) break;
      drop(oldest);
    }
    indexed = false;
  }
  /** Drops retained deletions and edits whose target is gone, as `purge` does. */
  function dropOrphans() {
    const retained = new Map(events);
    const owners = channelOwnership((targetId) => retained.get(targetId));
    for (const [id, event] of retained)
      if (!owners(event)) {
        events.delete(id);
        bytes -= eventBytes(event);
      }
  }
  function accept(batch: readonly RelayEvent[]) {
    if (closed) return false;
    retract(batch);
    const changed = new Set<string>();
    const incoming = new Map(batch.map((event) => [event.id, event]));
    const owners = channelOwnership((id) => incoming.get(id) ?? events.get(id));
    let evicted = false;
    // Roots of this batch's replies, resolved before an eviction can drop
    // them and recorded as each reply is admitted.
    const pendingRoots = new Map<string, string>();
    for (const [index, event] of batch.entries()) {
      if (!ACCEPTED_KINDS.has(event.kind) || events.has(event.id)) continue;
      const channels = owners(event);
      if (!channels || [...channels].some((channel) => !allowed(channel)))
        continue;
      const size = eventBytes(event);
      if (size > EVIDENCE_BYTES) {
        events.clear();
        verifiedRoots.clear();
        rootChannels.clear();
        indexed = false;
        forget();
        known.clear();
        capped.clear();
        narrowed.clear();
        sampled = false;
        bytes = 0;
        error = "Unread observation capacity reached; refresh available";
        freshness = "stale";
        owing = true;
        publish();
        return false;
      }
      if (events.size >= EVIDENCE_EVENTS || bytes + size > EVIDENCE_BYTES) {
        verifyHeldRoots();
        for (const pending of batch.slice(index)) {
          if (pendingRoots.has(pending.id) || events.has(pending.id)) continue;
          if (!contentKind(pending) || !threadReference(pending)) continue;
          const found = root(pending);
          if (found !== undefined && found !== pending.id)
            pendingRoots.set(pending.id, found);
        }
        evictOldest(size);
        evicted = true;
      }
      events.set(event.id, event);
      const pendingRoot = pendingRoots.get(event.id);
      if (pendingRoot !== undefined) recordRoot(event, pendingRoot);
      bytes += size;
      if (indexed && !extendIndex(event)) indexed = false;
      for (const channel of channels) {
        known.add(channel);
        changed.add(channel);
      }
      // The recursively resolved owner set already includes every activity
      // projection affected by a deletion, including delete-of-edit chains.
    }
    if (evicted) dropOrphans();
    if (changed.size) {
      // The session admits profiles from this same batch after unread evidence.
      if (profiles)
        queueMicrotask(() => {
          if (closed) return;
          const authors = new Set<string>();
          for (const edit of events.values()) {
            if (edit.kind !== 40003) continue;
            for (const [name, id] of edit.tags) {
              const original = name === "e" && id ? events.get(id) : undefined;
              if (original && contentKind(original)) {
                const author = messageAuthor(original, signingAuthority);
                if (author !== edit.pubkey) authors.add(author);
              }
            }
          }
          if (authors.size)
            void profiles.ensure([...authors], "background").catch(() => {});
        });
      const global = evicted || freshness !== "observed";
      freshness = "observed";
      // A freshness change is state, not just new evidence: settle it now.
      publish(global ? undefined : changed, !global);
      const quietChannels = quietAgents
        ? [...changed].filter((id) => quietAgents.names(id))
        : [];
      if (quietChannels.length) quietAdded(quietChannels);
    }
    return true;
  }
  function requireMessage(target: ReadTarget, id: string) {
    targetKey(target);
    const event = events.get(id);
    if (
      closed ||
      !allowed(target.channelId) ||
      !event ||
      !contentKind(event) ||
      deleted(event) ||
      channelOf(event) !== target.channelId
    )
      throw new Error("Verified readable message evidence unavailable");
    if (
      (target.kind === "thread" && root(event) !== target.rootId) ||
      (target.kind === "message" && target.messageId !== id)
    )
      throw new Error("Message does not belong to the read target");
    if (
      target.kind === "channel" &&
      threadReference(event) &&
      !event.tags.some(([name, value]) => name === "broadcast" && value === "1")
    )
      throw new Error("A thread reply cannot advance the channel frontier");
    return event;
  }
  /** Coordination between agents has no unread state, so no unread intent
   * may be saved for it. */
  /** The message marks an explicit read of `target` through `cut` reads:
   * those in its conversation, made no later than revision `before`. */
  function marksThrough(target: ReadTarget, cut: number, before: number) {
    if (target.kind === "message") return [];
    indexEvidence();
    const dm = isDm(target.channelId);
    return (byChannel.get(target.channelId) ?? [])
      .filter(
        (row) =>
          row.event.created_at <= cut &&
          (target.kind === "thread"
            ? row.rootId === target.rootId
            : dm || !row.parentId),
      )
      .map((row) => `msg:${row.event.id}`)
      .filter((local) => (reads.localUnread(local) ?? Infinity) <= before);
  }
  function refuseAgentCoordination(messageId: string) {
    const event = events.get(messageId);
    if (event && agentAudience(event))
      throw new Error("Messages between agents cannot be marked unread");
  }
  function messageSubtree(channelId: string, messageId: string) {
    const selected = requireMessage(
      { kind: "message", channelId, messageId },
      messageId,
    );
    indexEvidence();
    const children = new Map<string, string[]>();
    for (const { event } of byChannel.get(channelId) ?? []) {
      const parent = threadReference(event)?.parentId;
      if (!parent || event.id === selected.id || !root(event)) continue;
      const siblings = children.get(parent) ?? [];
      siblings.push(event.id);
      children.set(parent, siblings);
    }
    const ids = new Set<string>([messageId]);
    const stack = [messageId];
    while (stack.length) {
      const parent = stack.pop();
      if (!parent) break;
      for (const id of children.get(parent) ?? []) {
        if (ids.has(id)) continue;
        ids.add(id);
        stack.push(id);
      }
    }
    return [...ids].flatMap((id) => {
      const event = events.get(id);
      return event ? [event] : [];
    });
  }
  // Queued explicit reads and manual intent share the same access fence.
  function channelIntentValid(channelId: string) {
    const generation = channelReadGenerations.get(channelId) ?? {};
    channelReadGenerations.set(channelId, generation);
    return () =>
      !closed &&
      channelReadGenerations.get(channelId) === generation &&
      allowed(channelId);
  }
  /** A DM read through retained evidence: its newest message. A reader that
   * shows only the thread `rootId` stops one second before the earliest
   * message outside it that the frontier still leaves unread (a top-level
   * message or a reply in another thread): one frontier cannot skip that
   * message, so the thread's later replies stay unread too. Per-message unread
   * intent never stops it, since an advance leaves that message unread. */
  function dmCut(channelId: string, rootId: string | undefined) {
    indexEvidence();
    const rows = byChannel.get(channelId) ?? [];
    const state = reads.state();
    return rows.reduce(
      (cut, row) =>
        rootId &&
        row.event.id !== rootId &&
        // The marked root names the thread even when its root is not retained.
        (row.rootId ?? row.threadRootId) !== rootId &&
        row.event.pubkey !== viewer &&
        relevant(row, true) &&
        afterFrontier(row, state, true)
          ? Math.min(cut, row.event.created_at - 1)
          : cut,
      rows.reduce((newest, row) => Math.max(newest, row.event.created_at), -1),
    );
  }
  /** The `ids` a DM read covered: verified, and at or before its `cut`. */
  function dmCovered(channelId: string, ids: readonly string[], cut: number) {
    return ids.filter((id) => {
      try {
        const target = { kind: "message" as const, channelId, messageId: id };
        return requireMessage(target, id).created_at <= cut;
      } catch {
        return false;
      }
    });
  }
  // Capture evidence and time once per click, including every channel in a sweep.
  function channelReadIntent(
    channelId: string,
    clickedAt: number,
    rootId?: string,
    savedCut?: ReturnType<typeof reads.captureLocalUnreadRevision>,
  ) {
    if (closed || !allowed(channelId))
      throw new Error("Read target unavailable");
    indexEvidence();
    const rows = byChannel.get(channelId) ?? [];
    // Explicit catch-up covers everything posted up to this click, including
    // messages this client has not loaded: a cut at the newest retained message
    // lets older activity arrive later and relight the channel. Snapshot it at
    // invocation, not after a queued storage write. Frontiers merge by maximum,
    // so a device clock running ahead also covers arrivals until real time
    // passes it; automatic reading must never use the clock. A DM thread shown
    // alone reads as its reader does: a later arrival outside it was not shown.
    const cut =
      rootId && rows.length && isDm(channelId)
        ? dmCut(channelId, rootId)
        : rows.reduce(
            (newest, { event }) => Math.max(newest, event.created_at),
            clickedAt,
          );
    const keys = new Set([channelId]);
    for (const { event, rootId } of rows) {
      keys.add(`msg:${event.id}`);
      if (rootId) keys.add(`thread:${rootId}`);
      // A retained top-level message establishes its thread's channel even
      // when that thread's replies are outside our bounded evidence window.
      if (!threadReference(event)) keys.add(`thread:${event.id}`);
    }
    const valid = channelIntentValid(channelId);
    const visit = visits.get(channelId) ?? 0;
    const undoValid = () => valid() && (visits.get(channelId) ?? 0) === visit;
    const fence = reads.captureLocalUnread([...keys], savedCut);
    return async () => {
      const result =
        rows.length || reads.snapshot().capability === "frontier-sync"
          ? await reads.read(channelId, cut, valid, true, [...keys], fence, {
              keys,
              valid: undoValid,
            })
          : await reads.clearLocalUnread(channelId, [...keys], valid, fence, {
              keys,
              valid: undoValid,
            });
      if (!undoValid() && result.undo) {
        const { undo, ...withoutUndo } = result;
        return withoutUndo;
      }
      return result;
    };
  }
  const capability: UnreadCapability = Object.freeze<UnreadCapability>({
    inbox,
    subscribeInbox(listener) {
      inbox();
      inboxListeners.add(listener);
      return () => inboxListeners.delete(listener);
    },
    snapshot,
    attention,
    subscribe(target, listener) {
      snapshot(target);
      const key = keyFor(target),
        set = listeners.get(key) ?? new Set();
      set.add(listener);
      listeners.set(key, set);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(key);
      };
    },
    activity,
    subscribeActivity: addActivityListener,
    messages,
    sync,
    subscribeSync(listener) {
      const stop = reads.subscribe(listener);
      const stopFollows = follows.syncHealth
        ? follows.subscribe(listener)
        : undefined;
      membershipListeners.add(listener);
      return () => {
        stop();
        stopFollows?.();
        membershipListeners.delete(listener);
      };
    },
    ensure: () => refresh ?? (requested ? Promise.resolve() : repair()),
    refresh: async () => {
      // An explicit refresh re-observes everything. The reset fences a running
      // repair, which the refresh waits out rather than joins.
      forget();
      const running = refresh;
      await reads.refresh("foreground");
      await running?.catch(() => undefined);
      await repair();
    },
    revision: reads.intentRevision,
    generation: () => epoch,
    retrySync: async () => {
      await reads.refresh();
      await reads.flush();
      await follows.retry?.();
    },
    syncedManualUnread: false,
    threadReadThrough(channelId, rootId) {
      if (closed || !allowed(channelId)) return -1;
      const { frontiers } = reads.state();
      return Math.max(
        frontiers[`thread:${rootId}`] ?? -1,
        frontiers[`thread-activity:${rootId}`] ?? -1,
        ownValue(frontiers, channelId) ?? -1,
        reads.floor(),
      );
    },
    following(channelId, rootId) {
      if (closed || !allowed(channelId)) return false;
      const id = rootId.toLowerCase();
      const key = conversationKey(channelId, id);
      const explicit = choices().get(key);
      if (explicit !== undefined) return explicit;
      indexEvidence();
      // The reference's automatic follow, which `conversation` applies to
      // every reply under the root: the viewer wrote or replied in the thread.
      return ownThreads.has(key);
    },
    async follow(channelId, rootId, following) {
      if (closed || !allowed(channelId) || !/^[0-9a-f]{64}$/i.test(rootId))
        throw new Error("Thread unavailable");
      const key = conversationKey(channelId, rootId.toLowerCase());
      if (follows.set) {
        await follows.set(key, following);
        saved = undefined;
        followsChanged(new Set([channelId]));
        return;
      }
      const next = new Map(choices());
      next.delete(key);
      next.set(key, following);
      const changed = new Set([channelId]);
      for (const [oldest] of next) {
        if (next.size <= THREAD_FOLLOW_LIMIT) break;
        next.delete(oldest);
        changed.add(oldest.slice(0, oldest.indexOf(":")));
      }
      follows.write(next);
      saved = next;
      followsChanged(changed);
    },
    present(channelId, rootId, visit) {
      if (closed || !allowed(channelId)) return;
      presenting.set(visit, targetKey({ kind: "thread", channelId, rootId }));
    },
    leave,
    reading(channelId, rootId, visit) {
      if (closed || !allowed(channelId) || handles.size >= 64)
        throw new Error("Reading handle unavailable");
      let active = true;
      const generation = epoch;
      const manualRevision = reads.revision();
      // A synced channel mark unread changes no local revision: its saved
      // stamp fences the lease too.
      const unreadSet = reads.unreadSet(channelId);
      const observed = new Set<string>();
      const owned = !visit;
      const stay = visit ?? {};
      visiting.set(stay, channelId);
      // Automatic reads take the channel's turn after manual marks, so each
      // saves in the order the person acted.
      const ordered = {
        read: (...args: Parameters<typeof reads.read>) =>
          serialize(channelId, () => reads.read(...args)),
        clearLocalUnread: (
          ...args: Parameters<typeof reads.clearLocalUnread>
        ) => serialize(channelId, () => reads.clearLocalUnread(...args)),
      };
      const dispose = () => {
        active = false;
        handles.delete(dispose);
        views.delete(dispose);
        if (owned) leave(stay);
      };
      // A newer manual unread cancels this lease. Inside a save, check the
      // journal being replaced: another window may have marked it since.
      const manual = (key: string, journal?: ReadJournal) =>
        (journal
          ? ownValue(journal.localUnread, key)
          : reads.localUnread(key)) ?? 0;
      const valid = (journal?: ReadJournal) =>
        active &&
        !closed &&
        generation === epoch &&
        allowed(channelId) &&
        manual(channelId, journal) <= manualRevision &&
        (journal
          ? (ownValue(journal.state.overrides, channelId)?.set ?? 0)
          : reads.unreadSet(channelId)) <= unreadSet;
      handles.add(dispose);
      // Reading a DM reads all of it, through the newest retained message,
      // and ends a manual unread on it. A DM is all for the reader, so there
      // is no backlog to keep. A thread reader stops before unread messages it
      // does not show (`dmCut`). One lease is one earned dwell, so its catchUp
      // and observe share the first cutoff: a message arriving between them
      // waits for the next dwell. Returns undefined outside DMs.
      let dmRead: Promise<unknown> | undefined;
      let dmReadCut = -1;
      const readDm = (
        witnesses: readonly Readonly<{ target: ReadTarget; id: string }>[],
      ) => {
        if (!isDm(channelId)) return undefined;
        if (dmRead) return dmRead;
        for (const { target, id } of witnesses) {
          let event: RelayEvent;
          try {
            event = requireMessage(target, id);
          } catch {
            continue;
          }
          const cut = dmCut(channelId, rootId);
          // It also ends the reminders on messages it reads, except one this
          // visit showed when it was marked unread.
          const reminders = (byChannel.get(channelId) ?? [])
            .filter(
              (row) =>
                row.event.created_at <= cut &&
                (!rootId ||
                  row.event.id === rootId ||
                  (row.rootId ?? row.threadRootId) === rootId),
            )
            .map((row) => `msg:${row.event.id}`)
            .filter(
              (local) => reads.localUnread(local) && !shields(local, stay),
            );
          dmReadCut = cut;
          dmRead =
            (ownValue(reads.state().frontiers, channelId) ?? -1) < cut ||
            manual(channelId) ||
            reminders.length
              ? ordered.read(
                  channelId,
                  cut,
                  (journal) =>
                    valid(journal) &&
                    requireMessage(target, id) === event &&
                    reminders.every(
                      (local) => manual(local, journal) <= manualRevision,
                    ),
                  true,
                  [channelId, ...reminders],
                )
              : Promise.resolve();
          return dmRead;
        }
        // No witness verified: nothing here can be read.
        return null;
      };
      return Object.freeze({
        dispose,
        view(
          ids: readonly string[],
          visible: (id: string, measured: boolean) => boolean,
        ) {
          if (!valid() || ids.length > 128) return;
          const verified = ids.filter((id) => {
            try {
              requireMessage({ kind: "message", channelId, messageId: id }, id);
              return true;
            } catch {
              return false;
            }
          });
          views.set(dispose, {
            channelId,
            ids: new Set(verified),
            visible: (id, measured) => valid() && visible(id, measured),
          });
        },
        async catchUp(id: string, rootId?: string) {
          if (!valid()) return false;
          const target = rootId
            ? { kind: "thread" as const, channelId, rootId }
            : { kind: "channel" as const, channelId };
          const dm = readDm([{ target, id }]);
          if (dm === null) return false;
          if (dm) {
            await dm;
            // The lease's first cutoff: a newer message waits for the next.
            return dmCovered(channelId, [id], dmReadCut).length > 0;
          }
          const event = requireMessage(target, id);
          // A broadcast reply is shown in the channel but never its cutoff.
          if (!rootId && threadReference(event)) return false;
          // Catch-up moves the main read mark: a channel's to its newest
          // top-level message reached (never past a reply), a thread's to its
          // newest reply. Everything at or below it is read on every device.
          const key = rootId ? `thread:${rootId}` : channelId;
          // A historical window is not the live bottom. Check retained evidence
          // at invocation, not after a later arrival queues behind this intent.
          indexEvidence();
          const rows = byChannel.get(channelId) ?? [];
          const newer = rows.some(
            (entry) =>
              entry.event.created_at > event.created_at &&
              (rootId
                ? entry.rootId === rootId
                : !threadReference(entry.event)),
          );
          if (newer) return false;
          const cut = event.created_at;
          const state = reads.state();
          const current = (journal: ReadJournal) =>
            valid(journal) &&
            requireMessage(target, id) === event &&
            (!rootId || manual(`thread:${rootId}`, journal) <= manualRevision);
          // Reaching the live bottom of a channel ends a manual unread on the
          // channel, synced or local. Synced message marks stay unread.
          const endManual =
            !rootId &&
            (!!reads.localUnread(channelId) ||
              overrideActive(
                ownValue(state.overrides, channelId),
                effectiveFrontier(state, channelId),
              ));
          // Reaching a thread's bottom ends its own and its replies' local
          // reminders, a channel's those of the top-level messages it covers,
          // even when the read mark is already there.
          const reminders = (
            rootId
              ? [
                  key,
                  ...rows
                    .filter((entry) => entry.rootId === rootId)
                    .map((entry) => `msg:${entry.event.id}`),
                ]
              : rows
                  .filter(
                    (entry) => !entry.parentId && entry.event.created_at <= cut,
                  )
                  .map((entry) => `msg:${entry.event.id}`)
          ).filter(
            (local) => reads.localUnread(local) && !shields(local, stay),
          );
          const fresh = (journal: ReadJournal) =>
            current(journal) &&
            reminders.every(
              (local) => manual(local, journal) <= manualRevision,
            );
          if ((effectiveFrontier(state, key, channelId) ?? -1) >= cut) {
            if (endManual)
              await ordered.clearLocalUnread(
                channelId,
                [channelId, ...reminders],
                fresh,
              );
            else if (reminders.length)
              await ordered.clearLocalUnread(key, reminders, fresh);
          } else {
            await ordered.read(
              key,
              cut,
              current,
              endManual,
              endManual ? [channelId] : undefined,
            );
            if (reminders.length)
              await ordered.clearLocalUnread(key, reminders, fresh);
          }
          return true;
        },
        async observe(ids: readonly string[]) {
          if (!valid() || ids.length > 128) return [];
          const dm = readDm(
            ids.map((id) => ({
              target: { kind: "message" as const, channelId, messageId: id },
              id,
            })),
          );
          if (dm === null) return [];
          if (dm) {
            await dm;
            return dmCovered(channelId, ids, dmReadCut);
          }
          const read: string[] = [];
          for (const id of ids) {
            if (!valid() || observed.has(id)) continue;
            const target = {
              kind: "message" as const,
              channelId,
              messageId: id,
            };
            const event = requireMessage(target, id);
            // Reading it ends its reminder, unless this visit marked it.
            const local = targetKey(target);
            const ends = !!reads.localUnread(local) && !shields(local, stay);
            const current = (journal: ReadJournal) =>
              valid(journal) &&
              requireMessage(target, id) === event &&
              (!ends || manual(local, journal) <= manualRevision);
            indexEvidence();
            const entry = byId.get(id);
            const state = reads.state();
            if (
              (entry &&
                !ownValue(state.overrides, targetKey(target)) &&
                caughtUp(entry, (key) => ownValue(state.frontiers, key))) ||
              (effectiveFrontier(
                reads.state(),
                targetKey(target),
                channelId,
                threadReference(event) ? root(event) : undefined,
              ) ?? -1) >= event.created_at
            ) {
              // Shown: its own local reminder ends with no new read mark.
              if (ends) await ordered.clearLocalUnread(local, [local], current);
              observed.add(id);
              read.push(id);
              continue;
            }
            await ordered.read(local, event.created_at, current, false);
            if (ends) await ordered.clearLocalUnread(local, [local], current);
            observed.add(id);
            read.push(id);
          }
          return read;
        },
      });
    },
    async markThrough(target, id) {
      const event = requireMessage(target, id),
        generation = epoch,
        clicked = reads.revision();
      return serialize(target.channelId, () =>
        reads.read(
          targetKey(target),
          event.created_at,
          () =>
            !closed &&
            generation === epoch &&
            requireMessage(target, id) === event,
          true,
          [
            targetKey(target),
            ...marksThrough(target, event.created_at, clicked),
          ],
        ),
      );
    },
    async markReadThrough(steps) {
      const results: ReadMutationResult[] = [];
      for (const save of capability.prepareReadThrough(steps))
        results.push(await save());
      return results;
    },
    prepareReadThrough(steps) {
      const generation = epoch;
      const admitted = steps.map(({ target, messageId }) => ({
        target,
        messageId,
        event: requireMessage(target, messageId),
      }));
      // Reserve one saved cut at the click, before any newer manual action.
      const cut = reads.captureLocalUnreadRevision();
      const clicked = reads.revision();
      return admitted.map(({ target, messageId, event }) => {
        const fence = reads.captureLocalUnread([targetKey(target)], cut);
        return () =>
          serialize(target.channelId, () =>
            reads.read(
              targetKey(target),
              event.created_at,
              () =>
                !closed &&
                generation === epoch &&
                requireMessage(target, messageId) === event,
              true,
              [
                targetKey(target),
                ...marksThrough(target, event.created_at, clicked),
              ],
              fence,
            ),
          );
      });
    },
    async markTimelineRead(channelId, messageIds) {
      const target = { kind: "channel" as const, channelId };
      const shown = messageIds.map((id) => requireMessage(target, id));
      // A DM's catch-up is its channel read, never `activity:`; until the
      // channel's type is known, it might be a DM.
      const type = channels
        .list()
        .channels.find((channel) => channel.id === channelId)?.channelType;
      if (type === undefined || type === "dm")
        throw new Error("Read target unavailable");
      if (!shown.length || shown.some(threadReference))
        throw new Error("A thread reply cannot advance the channel frontier");
      const generation = epoch;
      const valid = () =>
        !closed &&
        generation === epoch &&
        shown.every((event, index) => {
          const id = messageIds[index];
          return id !== undefined && requireMessage(target, id) === event;
        });
      return serialize(channelId, () => {
        indexEvidence();
        const state = reads.state();
        const entries = shown.flatMap((event) => byId.get(event.id) ?? []);
        const cut = Math.max(
          ...entries
            .filter((entry) => timeline(entry, false))
            .map((entry) => entry.event.created_at),
          -1,
        );
        const marks = entries
          .filter(
            (entry) =>
              (!timeline(entry, false) ||
                !!reads.localUnread(`msg:${entry.event.id}`)) &&
              isUnread(entry, state, false),
          )
          .map((entry) => ({
            key: `msg:${entry.event.id}`,
            timestamp: entry.event.created_at,
            channelId,
          }));
        // Reading a Solo chat from Activity also ends its whole-chat mark.
        const marked = snapshot(target).manual !== "none";
        const covered =
          (ownValue(state.frontiers, channelId) ?? -1) >= cut && !marked;
        return reads.readMessages(
          covered
            ? marks
            : [{ key: channelId, timestamp: cut, channelId }, ...marks],
          undefined,
          valid,
          false,
          undefined,
          [],
          { explicit: true },
        );
      });
    },
    async markMessageRead(channelId, messageId) {
      const visit = visits.get(channelId) ?? 0;
      const rows = messageSubtree(channelId, messageId);
      const generation = epoch;
      return serialize(channelId, async () => {
        const valid = () =>
          !closed &&
          generation === epoch &&
          (visits.get(channelId) ?? 0) === visit &&
          allowed(channelId) &&
          rows.every((row) => events.get(row.id) === row && !deleted(row));
        if (!valid()) throw new Error("Unread channel visit expired");
        return reads.readMessages(
          rows
            .filter((row) => !ownMessage(row))
            .map((row) => ({
              key: `msg:${row.id}`,
              timestamp: row.created_at,
              channelId,
              ...(threadReference(row) && root(row)
                ? { rootId: root(row) }
                : {}),
            })),
          undefined,
          valid,
          false,
          undefined,
          rows.map((row) => `msg:${row.id}`),
          { explicit: true },
        );
      });
    },
    async markCapturedMessagesRead(messageIds) {
      const selected = [...new Set(messageIds)].map((id) => {
        const event = events.get(id);
        const channelId = event && channelOf(event);
        if (!channelId)
          throw new Error("Verified readable message evidence unavailable");
        return {
          id,
          channelId,
          event: requireMessage(
            { kind: "message", channelId, messageId: id },
            id,
          ),
        };
      });
      if (!selected.length) throw new Error("Read target unavailable");
      const channelIds = [
        ...new Set(selected.map(({ channelId }) => channelId)),
      ];
      const channelValid = new Map(
        channelIds.map((channelId) => [
          channelId,
          channelIntentValid(channelId),
        ]),
      );
      const visit = new Map(
        channelIds.map((channelId) => [channelId, visits.get(channelId) ?? 0]),
      );
      const generation = epoch;
      const messageValid = ({
        id,
        channelId,
        event,
      }: (typeof selected)[number]) =>
        !closed &&
        channelValid.get(channelId)?.() &&
        (visits.get(channelId) ?? 0) === visit.get(channelId) &&
        events.get(id) === event &&
        !deleted(event) &&
        channelOf(event) === channelId;
      const valid = () => generation === epoch && selected.every(messageValid);
      const messageKeys = selected.map(({ id }) => `msg:${id}`);
      const fence = reads.captureLocalUnread(messageKeys);
      const messageRead = ({
        id,
        channelId,
        event,
      }: (typeof selected)[number]) => ({
        key: `msg:${id}`,
        timestamp: event.created_at,
        channelId,
        ...(threadReference(event) && root(event)
          ? { rootId: root(event) }
          : {}),
      });
      return serializeChannels(channelIds, async () => {
        if (!valid()) throw new Error("Unread channel visit expired");
        const result = await reads.readMessages(
          selected.filter(({ event }) => !ownMessage(event)).map(messageRead),
          undefined,
          valid,
          false,
          fence,
          messageKeys,
          {
            preserveCapturedSet: true,
            selectedMessages: selected.map(messageRead),
            undo: {
              keys: new Set(messageKeys),
              intentKeys: [
                ...new Set([
                  ...messageKeys,
                  ...selected.flatMap(({ id, channelId, event }) => [
                    channelId,
                    ...(threadReference(event) && root(event)
                      ? [`thread:${root(event)}`]
                      : []),
                    `msg:${id}`,
                  ]),
                ]),
              ],
              valid,
            },
          },
        );
        const { undo, ...savedResult } = result;
        if (!undo || !valid()) return savedResult;
        return {
          ...savedResult,
          undoScope: "captured-action",
          undo: () => serializeChannels(channelIds, undo),
        };
      });
    },
    leaveChannel(channelId) {
      openChannels.delete(channelId);
      visits.set(channelId, (visits.get(channelId) ?? 0) + 1);
      if (!closed && allowed(channelId)) {
        indexEvidence();
        seeChannel(channelId);
      } else seenRows.delete(channelId);
      publish(new Set([channelId]), true);
    },
    setChannelActive(channelId, active) {
      if (closed || !allowed(channelId) || !openChannels.has(channelId)) return;
      if (
        (seenRows.get(channelId)?.through === Number.POSITIVE_INFINITY) ===
        active
      )
        return;
      if (active)
        seenRows.set(channelId, {
          through: Number.POSITIVE_INFINITY,
          ids: new Set(),
        });
      else seeChannel(channelId, false);
      publish(new Set([channelId]), true);
    },
    enterChannel(channelId, active = true) {
      const visit = visits.get(channelId) ?? 0;
      // Only an active visit sees arrivals. Background entry sees no more
      // than the row already had: a save still pending, failed or
      // unsupported leaves that snapshot the only thing keeping it quiet.
      // Its marks were the last visit's to save, so they are not carried.
      if (!closed && allowed(channelId)) {
        openChannels.add(channelId);
        const prior = seenRows.get(channelId);
        seenRows.set(
          channelId,
          active
            ? { through: Number.POSITIVE_INFINITY, ids: new Set() }
            : prior && prior.through !== Number.POSITIVE_INFINITY
              ? { through: prior.through, ids: prior.ids }
              : { through: -1, ids: new Set() },
        );
        publish(new Set([channelId]), true);
      }
      return serialize(channelId, async () => {
        await reads.ready;
        if (
          closed ||
          !allowed(channelId) ||
          (visits.get(channelId) ?? 0) !== visit
        )
          throw new Error("Unread channel visit expired");
      });
    },
    async markChannelRead(channelId) {
      return capability.prepareChannelRead(channelId)();
    },
    prepareChannelRead(channelId, rootId) {
      const read = channelReadIntent(
        channelId,
        Math.floor(Date.now() / 1000),
        rootId,
      );
      return () => serialize(channelId, read);
    },
    prepareThreadRead(channelId, rootId) {
      const target = { kind: "thread" as const, channelId, rootId };
      const selected = requireMessage(target, rootId);
      indexEvidence();
      const rows = (byChannel.get(channelId) ?? [])
        .filter((row) => row.rootId === rootId && !ownMessage(row.event))
        .map((row) => row.event);
      const keys = [targetKey(target), ...rows.map((row) => `msg:${row.id}`)];
      const channelValid = channelIntentValid(channelId);
      const valid = () =>
        channelValid() &&
        events.get(rootId) === selected &&
        !deleted(selected) &&
        root(selected) === rootId &&
        rows.every(
          (row) =>
            events.get(row.id) === row && !deleted(row) && root(row) === rootId,
        );
      const visit = visits.get(channelId) ?? 0;
      const undoValid = () => valid() && (visits.get(channelId) ?? 0) === visit;
      const fence = reads.captureLocalUnread(keys);
      return () =>
        serialize(channelId, async () => {
          // The thread's own mark syncs the read; reply marks stay local.
          const newest = Math.max(-1, ...rows.map((row) => row.created_at));
          const result = await reads.readMessages(
            [
              ...(newest < 0
                ? []
                : [{ key: targetKey(target), timestamp: newest, channelId }]),
              ...rows.map((row) => ({
                key: `msg:${row.id}`,
                timestamp: row.created_at,
                channelId,
                rootId,
              })),
            ],
            undefined,
            valid,
            false,
            fence,
            [targetKey(target)],
            { undo: { keys: new Set(keys), valid: undoValid } },
          );
          if (!undoValid() && result.undo) {
            const { undo, ...withoutUndo } = result;
            return withoutUndo;
          }
          return result;
        });
    },
    async markAllChannelsRead(channelIds) {
      if (closed) throw new Error("Read target unavailable");
      // Decide the sweep from the list at invocation; channels granted later wait
      // for the next explicit action, like arrivals after a per-channel cut.
      const clickedAt = Math.floor(Date.now() / 1000);
      const selected = channels
        .list()
        .channels.filter(
          (channel) =>
            allowed(channel.id) && (!channelIds || channelIds.has(channel.id)),
        )
        .filter((channel) => {
          const current = compute({ kind: "channel", channelId: channel.id });
          // The sidebar can be quiet while unopened replies still have receipts.
          // Explicit Mark all must consume retained unread intent, not styling.
          return (
            current.manual !== "none" ||
            (byChannel.get(channel.id) ?? []).some(
              (entry) =>
                isUnread(entry, reads.state(), channel.channelType === "dm") ||
                !!(
                  entry.rootId && reads.localUnread(`thread:${entry.rootId}`)
                ) ||
                (!threadReference(entry.event) &&
                  !!reads.localUnread(`thread:${entry.event.id}`)),
            )
          );
        });
      // All channels share one saved revision cut, reserved before queued writes.
      const savedCut = selected.length
        ? reads.captureLocalUnreadRevision()
        : undefined;
      const pending = selected.map((channel) => ({
        channelId: channel.id,
        read: channelReadIntent(channel.id, clickedAt, undefined, savedCut),
      }));
      const results: ReadMutationResult[] = [];
      let failure: unknown;
      let failed = false;
      let prior = Promise.resolve();
      for (const { channelId, read } of pending) {
        // Reserve each channel's place now, before a newer manual action. Saves
        // still run sequentially; a revoked channel is skipped when its turn arrives.
        const before = prior;
        const write = serialize(channelId, async () => {
          await before;
          if (allowed(channelId)) return read();
        });
        prior = write.then(
          (result) => {
            if (result) {
              results.push({
                operationId: result.operationId,
                durability: result.durability,
                sync: result.sync,
              });
            }
          },
          (error) => {
            if (!failed) failure = error;
            failed = true;
          },
        );
      }
      await prior;
      if (failed) throw failure;
      return results;
    },
    async markUnreadLocal(target) {
      const key = targetKey(target);
      const channelValid = channelIntentValid(target.channelId);
      const valid = () => {
        if (!channelValid()) return false;
        if (target.kind !== "channel")
          requireMessage(
            target,
            target.kind === "thread" ? target.rootId : target.messageId,
          );
        return true;
      };
      if (!valid()) throw new Error("Unread target unavailable");
      if (target.kind === "message") refuseAgentCoordination(target.messageId);
      if (target.kind === "message") {
        const holders = new Set<object>();
        for (const [visit, channel] of visiting)
          if (channel === target.channelId) holders.add(visit);
        if (holders.size) markedDuring.set(target.messageId, holders);
      }
      if (target.kind === "thread") {
        const holders = new Set<object>();
        for (const [visit, presented] of presenting)
          if (presented === key) holders.add(visit);
        if (holders.size) markedWhilePresented.set(key, holders);
      }
      const result = await reads.markLocalUnread(
        key,
        valid,
        (save) => serialize(target.channelId, save),
        // A message mark stays on this device until it is read here.
        target.kind === "thread" ? { channelId: target.channelId } : undefined,
      );
      endCoveredLocal();
      // A reply in a thread you don't follow would never show as unread, so
      // marking it follows the thread, as replying would.
      const root =
        target.kind === "message"
          ? byId.get(target.messageId)?.rootId
          : undefined;
      const rootEvent = root ? events.get(root) : undefined;
      if (
        root &&
        !isDm(target.channelId) &&
        !(rootEvent && agentAudience(rootEvent)) &&
        !capability.following(target.channelId, root)
      )
        // The mark is saved; a follow that fails to save leaves it standing.
        void capability
          .follow(target.channelId, root, true)
          .catch(() => undefined);
      return result;
    },
    async clearUnreadLocal(target) {
      const key = targetKey(target);
      const channelValid = channelIntentValid(target.channelId);
      const valid = () => {
        if (!channelValid()) return false;
        if (target.kind !== "channel")
          requireMessage(
            target,
            target.kind === "thread" ? target.rootId : target.messageId,
          );
        return true;
      };
      if (!valid()) throw new Error("Unread target unavailable");
      return serialize(target.channelId, () =>
        reads.clearLocalUnread(key, [key], valid),
      );
    },
  });
  /** Active whole-thread `thread:` marks in `channelId`: uses the
   * `reads.version()`-cached index (O(1) per channel), drops marks whose thread
   * another device already read past (`effectiveFrontier > base`), and skips
   * explicitly unfollowed threads unless Inbox still shows them via a mention. */
  function activeManualThreads(
    channelId: string,
    state: ReadState,
  ): ReadonlySet<string> {
    const roots = new Set<string>();
    const marked = manualThreadMarksIn(channelId);
    if (!marked?.size) return roots;
    const dm = isDm(channelId);
    const choiceMap = choices();
    let mentionedRoots: Set<string> | undefined;
    const hasInboxMention = (root: string) => {
      if (!mentionedRoots) {
        mentionedRoots = new Set();
        for (const entry of byChannel.get(channelId) ?? []) {
          if (selfAuthored(entry)) continue;
          if (category(entry, dm) !== "mention") continue;
          mentionedRoots.add(entry.rootId ?? entry.event.id);
        }
      }
      return mentionedRoots.has(root);
    };
    for (const root of marked) {
      const key = `thread:${root}`;
      const saved = reads.localCover(key);
      const base = saved?.[1] ?? localBases.get(key);
      if (base !== undefined) {
        const at = effectiveFrontier(state, key, channelId) ?? -1;
        if (at > base) continue;
      }
      if (
        choiceMap.get(conversationKey(channelId, root)) === false &&
        !hasInboxMention(root)
      )
        continue;
      roots.add(root);
    }
    return roots;
  }
  const EMPTY_PREVIEW_LIMIT = 3;
  const newestTime = (...times: (number | undefined)[]) => {
    const known = times.filter((time) => time !== undefined);
    return known.length ? Math.max(...known) : undefined;
  };
  const previewTargetKey = (
    channelId: string,
    messageId: string,
    rootId?: string,
  ) => `${channelId}:${messageId}:${rootId ?? ""}`;
  const afterFrontierCacheKey = (
    channelId: string,
    previewId: string,
    muted: boolean,
  ) => `${channelId}:${previewId}:${muted ? 1 : 0}`;
  const storesAnyReadState = (state: ReadState) =>
    Object.keys(state.frontiers).length > 0 ||
    Object.keys(state.overrides).length > 0 ||
    reads.localUnreadKeys().length > 0;
  const conversationRowOf = (
    rows: ReadonlyMap<string, ActivityRow>,
    id: string,
  ) =>
    ["channel", "dm", "solo"]
      .map((name) => rows.get(`${name}:${id}`))
      .find((row) => row !== undefined);
  const threadStoredIn = (
    state: ReadState,
    channelId: string,
    rootId: string,
  ) =>
    effectiveFrontier(state, `thread:${rootId}`, channelId) !== undefined ||
    ownValue(state.frontiers, `thread-activity:${rootId}`) !== undefined ||
    overrideActive(
      ownValue(state.overrides, channelId),
      ownValue(state.frontiers, channelId),
    );
  const isChannelCutOff = (channelId: string, state: ReadState) =>
    !closed &&
    allowed(channelId) &&
    (narrowed.has(channelId) || cutOff(channelId, state));
  function sharedChannelUnread(
    channelId: string,
    dm: boolean,
    muted: boolean,
    state: ReadState,
  ): boolean {
    if (closed || !allowed(channelId)) return false;
    indexEvidence();
    const { evidence, manual, sharedRowCount, sharedRowAttention } =
      foldUnreadTarget({ kind: "channel", channelId }, state, {
        sharedCounts: true,
        fallbackThreadRoot: true,
      });
    if (manual !== "none") return true;
    if (!evidence) return false;
    return sharedRowCount > 0 && (dm || !muted || sharedRowAttention > 0);
  }
  function sharedUnreadThreadsOf(
    channelId: string,
    state: ReadState,
  ): ReadonlySet<string> {
    const roots = new Set<string>();
    if (closed || !allowed(channelId) || !known.has(channelId)) return roots;
    indexEvidence();
    const dm = isDm(channelId);
    for (const entry of byChannel.get(channelId) ?? []) {
      const { rootId } = entry;
      if (
        !entry.parentId ||
        !rootId ||
        !activityEvidence(entry) ||
        !isSharedUnread(entry, state, dm)
      )
        continue;
      roots.add(rootId);
    }
    return roots;
  }
  function previewThreadRootOf(
    channelId: string,
    messageId: string,
  ): string | undefined {
    if (closed || !allowed(channelId)) return undefined;
    indexEvidence();
    const entry = byId.get(messageId);
    if (entry && entry.channelId === channelId)
      return entry.rootId ?? entry.threadRootId;
    const fetched = previewEvents.get(messageId) ?? lookupEvents.get(messageId);
    if (!fetched || channelOf(fetched) !== channelId) return undefined;
    const reference = threadReference(fetched);
    return reference ? (root(fetched) ?? reference.rootId) : undefined;
  }
  function lookupStateOf(channelIds: readonly string[]): Readonly<{
    pending: ReadonlySet<string>;
    failed: ReadonlySet<string>;
  }> {
    const pending = new Set<string>();
    const failed = new Set<string>();
    if (closed) return { pending, failed };
    indexEvidence();
    for (const lookup of lookups.values()) {
      if (lookup.done) continue;
      if (lookup.failed) failed.add(lookup.channelId);
      else pending.add(lookup.channelId);
    }
    const state = reads.state();
    for (const channelId of channelIds) {
      if (!allowed(channelId)) continue;
      const dm = isDm(channelId);
      for (const entry of byChannel.get(channelId) ?? []) {
        const parentLookup = entry.parentId
          ? lookups.get(conversationKey(channelId, entry.parentId))
          : undefined;
        const needsParent =
          undecided(entry, dm) && afterFrontier(entry, state, dm);
        const structuralRootId =
          !entry.rootId &&
          !selfAuthored(entry) &&
          entry.parentId &&
          (chosen(entry) === true ||
            ((activityEvidence(entry) || entry.broadcast) &&
              isUnread(entry, state, dm)))
            ? entry.threadRootId
            : undefined;
        const structureLookup =
          structuralRootId !== undefined
            ? lookups.get(
                `${conversationKey(channelId, structuralRootId)}:structure`,
              )
            : undefined;
        const needsStructure =
          structuralRootId !== undefined && !structureLookup?.done;
        if (needsParent && !parentLookup?.failed) {
          want(entry, dm);
          pending.add(channelId);
        } else if (needsParent && parentLookup?.failed) {
          failed.add(channelId);
        }
        if (needsStructure && !structureLookup?.failed) {
          want(entry, dm);
          pending.add(channelId);
        } else if (needsStructure && structureLookup?.failed) {
          failed.add(channelId);
        }
      }
    }
    return { pending, failed };
  }
  function sharedPreviewUnreadOf(
    channelId: string,
    messageId: string,
    state: ReadState,
    rootId?: string,
    muted = false,
  ): boolean | undefined {
    if (closed || !allowed(channelId)) return undefined;
    indexEvidence();
    if (tombstones.has(messageId)) return false;
    let entry = byId.get(messageId);
    const fromPreview = !entry;
    if (!entry) {
      const fetched =
        previewEvents.get(messageId) ?? lookupEvents.get(messageId);
      if (fetched && channelOf(fetched) === channelId) {
        const reference = threadReference(fetched);
        const parentId = reference?.parentId;
        const quiet = agentAudience(fetched);
        entry = {
          event: fetched,
          channelId,
          rootId: parentId ? root(fetched) : undefined,
          parentId,
          threadRootId: reference?.rootId,
          mentioned: mentionsViewer(fetched),
          broadcast: fetched.tags.some(
            ([name, value]) => name === "broadcast" && value === "1",
          ),
          quiet,
          agentQuiet: !quiet && quietAgent(fetched, channelId),
        };
      }
    }
    if (!entry || entry.channelId !== channelId) return undefined;
    const dm = isDm(channelId);
    if (rootId !== undefined) {
      const knownRoot = entry.rootId ?? entry.threadRootId;
      if (
        selfAuthored(entry) ||
        entry.quiet ||
        (entry.agentQuiet && !agentMention(entry)) ||
        !entry.parentId ||
        (knownRoot !== undefined
          ? knownRoot !== rootId
          : entry.parentId !== rootId)
      )
        return false;
      if (coveredByFallbackThreadRoot(entry, state, rootId)) return false;
      const explicitChoice = choices().get(conversationKey(channelId, rootId));
      if (explicitChoice === false && !entry.mentioned) return false;
      const rootEvent =
        byId.get(rootId)?.event ??
        lookupEvents.get(rootId) ??
        previewEvents.get(rootId);
      const key = conversationKey(channelId, rootId);
      const inThread =
        explicitChoice === true ||
        entry.mentioned ||
        conversation(entry) ||
        rootEvent?.pubkey === viewer ||
        previewMembership.get(key) === true;
      if (inThread) return afterFrontier(entry, state, dm);
      if (previewMembership.get(key) === false) return false;
      if (fromPreview || (dm && entry.rootId === undefined)) return undefined;
      if (unknownConversation(entry, dm)) return undefined;
      return false;
    }
    if (coveredByFallbackThreadRoot(entry, state)) return false;
    if (!dm && muted && !category(entry, dm)) return false;
    return isSharedUnread(entry, state, dm, rowCut(entry, state, dm));
  }
  async function resolvePreviewsForCarryover(
    targets: readonly Readonly<{
      channelId: string;
      messageId: string;
      rootId?: string;
    }>[],
  ): Promise<boolean> {
    if (closed || !targets.length) return true;
    indexEvidence();
    const wanted = new Map<string, string>();
    const wantedRoots = new Set<string>();
    const addWanted = (channelId: string, id: string, isRoot = false) => {
      if (
        !allowed(channelId) ||
        byId.has(id) ||
        tombstones.has(id) ||
        lookupEvents.has(id) ||
        previewEvents.has(id) ||
        (isRoot && missingRoots.has(id))
      )
        return;
      wanted.set(id, channelId);
      if (isRoot) wantedRoots.add(id);
    };
    for (const { channelId, messageId, rootId } of targets) {
      addWanted(channelId, messageId);
      if (rootId) addWanted(channelId, rootId, true);
    }
    const ids = [...wanted.keys()];
    const generation = epoch;
    for (let at = 0; at < ids.length; at += 500) {
      if (closed || generation !== epoch) return false;
      const batch = ids.slice(at, at + 500);
      let fetched: readonly RelayEvent[];
      try {
        fetched = await reader.read(
          [
            {
              kinds: contentKinds,
              ids: batch,
              include_aux: true,
              limit: batch.length,
            },
          ],
          { signal: lookupSignal(), priority: "background" },
        );
      } catch {
        return false;
      }
      if (closed || generation !== epoch) return false;
      const deletions = new Map<string, RelayEvent[]>();
      for (const event of fetched) {
        if (event.kind === 5 || event.kind === 9005) {
          for (const [name, id] of event.tags) {
            if (name === "e" && id) {
              const list = deletions.get(id);
              if (list) list.push(event);
              else deletions.set(id, [event]);
            }
          }
        }
      }
      for (const event of fetched) {
        if (!contentKind(event)) continue;
        const expectedChannel = wanted.get(event.id);
        if (!expectedChannel || channelOf(event) !== expectedChannel) continue;
        if (
          deletions
            .get(event.id)
            ?.some((del) => deletionApplies(del, event, signingAuthority))
        ) {
          tombstones.add(event.id);
          continue;
        }
        missingRoots.delete(event.id);
        previewEvents.set(event.id, event);
      }
      for (const id of batch) {
        if (
          wantedRoots.has(id) &&
          !byId.has(id) &&
          !tombstones.has(id) &&
          !lookupEvents.has(id) &&
          !previewEvents.has(id)
        ) {
          missingRoots.add(id);
        }
      }
    }
    for (const { channelId, messageId, rootId } of targets) {
      if (!rootId || !allowed(channelId)) continue;
      if (closed || generation !== epoch) return false;
      const key = conversationKey(channelId, rootId);
      if (previewMembership.has(key)) continue;
      if (choices().get(key) !== undefined) continue;
      const previewEvent =
        byId.get(messageId)?.event ??
        previewEvents.get(messageId) ??
        lookupEvents.get(messageId);
      if (!previewEvent || channelOf(previewEvent) !== channelId) continue;
      const reference = threadReference(previewEvent);
      if (!reference) continue;
      const quiet = agentAudience(previewEvent);
      const entry: Evidence = byId.get(messageId) ?? {
        event: previewEvent,
        channelId,
        rootId: root(previewEvent),
        parentId: reference.parentId,
        threadRootId: reference.rootId,
        mentioned: mentionsViewer(previewEvent),
        broadcast: previewEvent.tags.some(
          ([name, value]) => name === "broadcast" && value === "1",
        ),
        quiet,
        agentQuiet: !quiet && quietAgent(previewEvent, channelId),
      };
      if (
        selfAuthored(entry) ||
        entry.quiet ||
        (entry.agentQuiet && !agentMention(entry)) ||
        entry.mentioned ||
        conversation(entry)
      )
        continue;
      const rootEvent =
        byId.get(rootId)?.event ??
        lookupEvents.get(rootId) ??
        previewEvents.get(rootId);
      if (rootEvent?.pubkey === viewer) continue;
      if (byId.has(messageId) && !isDm(channelId)) continue;
      const target: Target = {
        parentId: reference.parentId,
        rootId,
      };
      let replies: readonly RelayEvent[];
      try {
        replies = await viewerReplies(channelId, [target]);
      } catch {
        return false;
      }
      if (closed || generation !== epoch) return false;
      const replyDeletions = new Map<string, RelayEvent[]>();
      for (const event of replies) {
        if (event.kind === 5 || event.kind === 9005) {
          for (const [name, id] of event.tags) {
            if (name === "e" && id) {
              const list = replyDeletions.get(id);
              if (list) list.push(event);
              else replyDeletions.set(id, [event]);
            }
          }
        }
      }
      const participated = replies.some(
        (event) =>
          event.pubkey === viewer &&
          contentKind(event) &&
          channelOf(event) === channelId &&
          !(
            replyDeletions
              .get(event.id)
              ?.some((del) => deletionApplies(del, event, signingAuthority)) ??
            false
          ) &&
          !retracted.has(event.id) &&
          decides(event, target),
      );
      previewMembership.set(key, participated);
    }
    return true;
  }
  async function resolveUnattributedReceipts(): Promise<boolean> {
    if (closed) return true;
    indexEvidence();
    const HEX_ID = /^[0-9a-f]{64}$/;
    const MAX_RECEIPT_LOOKUP_IDS = 1_000;
    const { frontiers } = reads.state();
    const unattributed: { id: string; at: number }[] = [];
    const seen = new Set<string>();
    for (const [key, value] of Object.entries(frontiers)) {
      let id: string | undefined;
      if (key.startsWith("msg:")) id = key.slice(4);
      else if (key.startsWith("seen:msg:")) id = key.slice(9);
      if (!id || !HEX_ID.test(id) || seen.has(id)) continue;
      if (
        byId.has(id) ||
        reads.home(id) !== undefined ||
        receiptHomes.has(id) ||
        previewEvents.has(id) ||
        lookupEvents.has(id) ||
        checkedReceiptIds.has(id)
      )
        continue;
      seen.add(id);
      unattributed.push({ id, at: typeof value === "number" ? value : 0 });
    }
    if (!unattributed.length) return true;
    unattributed.sort((a, b) => b.at - a.at);
    const ids = unattributed
      .slice(0, MAX_RECEIPT_LOOKUP_IDS)
      .map((item) => item.id);
    const generation = epoch;
    const receiptKinds = [...new Set([...contentKinds, 45001, 45003])];
    for (let at = 0; at < ids.length; at += 500) {
      if (closed || generation !== epoch) return false;
      const batch = ids.slice(at, at + 500);
      let fetched: readonly RelayEvent[];
      try {
        fetched = await reader.read(
          [
            {
              kinds: receiptKinds,
              ids: batch,
              limit: batch.length,
            },
          ],
          { signal: lookupSignal(), priority: "background" },
        );
      } catch {
        return false;
      }
      if (closed || generation !== epoch) return false;
      for (const event of fetched) {
        const ch = channelOf(event);
        if (ch && allowed(ch)) receiptHomes.set(event.id, ch);
      }
      for (const id of batch) checkedReceiptIds.add(id);
    }
    receiptChannelsCache = undefined;
    return true;
  }
  async function hasUnreadAfterFrontier(
    channelId: string,
    since: number,
    excludeMessageId: string,
    muted: boolean,
  ): Promise<boolean | undefined> {
    if (closed || !allowed(channelId)) return false;
    indexEvidence();
    const PAGE_LIMIT = 200;
    const MAX_PAGES = 10;
    const MAX_DELETED = 4_096;
    const generation = epoch;
    const deletions = new Map<string, RelayEvent[]>();
    let deletionCount = 0;
    const seenIds = new Set<string>();
    let cursor: { until: number; before_id: string } | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      let fetched: readonly RelayEvent[];
      try {
        fetched = await reader.read(
          [
            {
              kinds: contentKinds,
              "#h": [channelId],
              ...(since > 0 ? { since: since + 1 } : {}),
              ...(cursor
                ? { until: cursor.until, before_id: cursor.before_id }
                : {}),
              limit: PAGE_LIMIT,
              include_aux: true,
            },
          ],
          { signal: lookupSignal(), priority: "background" },
        );
      } catch {
        return undefined;
      }
      if (closed || generation !== epoch) return undefined;
      for (const event of fetched) {
        if (event.kind === 5 || event.kind === 9005) {
          for (const [name, id] of event.tags) {
            if (name === "e" && id && deletionCount < MAX_DELETED) {
              deletionCount++;
              const list = deletions.get(id);
              if (list) list.push(event);
              else deletions.set(id, [event]);
            }
          }
        }
      }
      const state = reads.state();
      const dm = isDm(channelId);
      let contentCount = 0;
      let lastContent: RelayEvent | undefined;
      for (const event of fetched) {
        if (!contentKind(event) || channelOf(event) !== channelId) continue;
        contentCount++;
        if (
          !lastContent ||
          event.created_at < lastContent.created_at ||
          (event.created_at === lastContent.created_at &&
            event.id > lastContent.id)
        ) {
          lastContent = event;
        }
        if (
          seenIds.has(event.id) ||
          event.id === excludeMessageId ||
          deletions
            .get(event.id)
            ?.some((del) => deletionApplies(del, event, signingAuthority)) ||
          tombstones.has(event.id)
        )
          continue;
        seenIds.add(event.id);
        const reference = threadReference(event);
        const parentId = reference?.parentId;
        const quiet = agentAudience(event);
        const entry: Evidence = {
          event,
          channelId,
          rootId: parentId ? root(event) : undefined,
          parentId,
          threadRootId: reference?.rootId,
          mentioned: mentionsViewer(event),
          broadcast: event.tags.some(
            ([name, value]) => name === "broadcast" && value === "1",
          ),
          quiet,
          agentQuiet: !quiet && quietAgent(event, channelId),
        };
        if (coveredByFallbackThreadRoot(entry, state)) continue;
        if (!dm && muted && !category(entry, dm)) continue;
        if (isSharedUnread(entry, state, dm, rowCut(entry, state, dm)))
          return true;
      }
      // Only running out of history settles the channel as read; a full page
      // of deleted messages still advances the cursor backwards.
      if (
        contentCount < PAGE_LIMIT ||
        !lastContent ||
        lastContent.created_at <= since
      )
        return false;
      if (
        cursor &&
        (lastContent.created_at > cursor.until ||
          (lastContent.created_at === cursor.until &&
            lastContent.id <= cursor.before_id))
      )
        return true;
      cursor = { until: lastContent.created_at, before_id: lastContent.id };
    }
    // Stopped at MAX_PAGES without exhausting history: carry conservatively.
    return true;
  }
  return {
    capability,
    /** Passive, no-fetch, no-refold local unread state for shadow comparison.
     * Shares `foldUnreadTarget()` with `compute()` (omitting `want()`), and
     * returns `undefined` when `channelId` has no local evidence and no manual
     * channel or thread unread marks. */
    shadowState(channelId: string): ShadowChannelState | undefined {
      if (closed || !allowed(channelId)) {
        shadowFloors.delete(channelId);
        return;
      }
      indexEvidence();
      const target: ReadTarget = { kind: "channel", channelId };
      const state = reads.state();
      const floor = reads.floor();
      const {
        evidence,
        count,
        attention,
        markedCount,
        markedAttention,
        rowCount,
        rowAttention,
        rowMarked,
        sharedRowCount,
        sharedRowAttention,
        rowThreadCount,
        manual,
        threads: foldedThreads,
        floorFrom,
        floorBefore,
      } = foldUnreadTarget(target, state, {
        collectThreads: true,
        sharedCounts: true,
        floor,
      });
      const threads =
        foldedThreads ??
        new Map<
          string,
          Readonly<{
            unread: boolean;
            marked: boolean;
            unmarkedUnread?: boolean;
          }>
        >();
      // Include active whole-thread unread marks (e.g. Inbox Undo via `thread:`
      // local unread) from the version-cached index.
      for (const root of activeManualThreads(channelId, state)) {
        const prev = threads.get(root);
        threads.set(root, {
          unread: true,
          marked: prev?.marked ?? false,
          unmarkedUnread: true,
        });
      }
      if (!evidence) {
        shadowFloors.delete(channelId);
        if (manual === "none" && threads.size === 0) return;
        return {
          snapshot: Object.freeze({
            target,
            observedCount: null,
            attentionCount: null,
            coverage: "unknown",
            freshness,
            manual,
          }),
          threads,
        };
      }
      shadowFloors.set(channelId, { floorFrom, floorBefore });
      const snapshot: UnreadSnapshot = Object.freeze({
        target,
        observedCount: count,
        attentionCount: attention,
        coverage: "observed",
        freshness,
        manual,
        ...(markedCount
          ? {
              marked: Object.freeze({
                count: markedCount,
                attention: markedAttention,
              }),
            }
          : {}),
        ...(manual === "none"
          ? {
              row: Object.freeze({
                observedCount: rowCount,
                attentionCount: rowAttention,
                threadCount: rowThreadCount,
                markedCount: rowMarked,
              }),
            }
          : {}),
      });
      return {
        snapshot,
        threads,
        sharedRow: Object.freeze({
          observedCount: sharedRowCount,
          attentionCount: sharedRowAttention,
        }),
      };
    },
    /** Single host-only carryover planner: owns all NIP-RS unread carryover
     * decisions inside the unread engine using one pinned retention floor per
     * attempt, resolving foreign-device receipts, ambiguous unretained
     * previews, and post-frontier history scans for individually-covered or
     * missing previews before returning exact `carry_unread` targets. */
    async planCarryover({
      channels: activeChannels,
      rows,
      muted,
    }: Readonly<{
      channels: readonly CarryoverChannel[];
      rows: ReadonlyMap<string, ActivityRow>;
      muted: ReadonlySet<string>;
    }>): Promise<CarryoverPlanResult> {
      if (closed) return { kind: "wait" };
      indexEvidence();
      const initialState = reads.state();
      if (!storesAnyReadState(initialState))
        return { kind: "ready", targets: [] };

      type ListedChannel = Readonly<{
        id: string;
        dm: boolean;
        row: ActivityRow | undefined;
        threads: readonly ActivityRow[];
        snapshot: UnreadSnapshot;
      }>;
      const threadsByChannel = new Map<string, ActivityRow[]>();
      for (const row of rows.values()) {
        if (row.kind !== "thread") continue;
        let list = threadsByChannel.get(row.channelId);
        if (!list) {
          list = [];
          threadsByChannel.set(row.channelId, list);
        }
        list.push(row);
      }
      const buildListed = (): ListedChannel[] => {
        const listed: ListedChannel[] = [];
        for (const { id, dm } of activeChannels) {
          if (!isValidActivityChannelId(id)) continue;
          listed.push({
            id,
            dm,
            row: conversationRowOf(rows, id),
            threads: threadsByChannel.get(id) ?? [],
            snapshot: capability.snapshot({ kind: "channel", channelId: id }),
          });
        }
        return listed;
      };
      const evidenceDecides = (
        channel: ListedChannel,
        state: ReadState,
        lookupIdx: Readonly<{
          pending: ReadonlySet<string>;
          failed: ReadonlySet<string>;
        }>,
      ) =>
        channel.snapshot.freshness !== "stale" &&
        !isChannelCutOff(channel.id, state) &&
        !lookupIdx.pending.has(channel.id) &&
        !lookupIdx.failed.has(channel.id) &&
        (channel.snapshot.sampled ||
          (sampled && channel.snapshot.coverage === "unknown"));

      const repairAndLookupsReady = (
        listed: readonly ListedChannel[],
        state: ReadState,
      ) => {
        if (listed.some(({ snapshot }) => snapshot.freshness === "stale"))
          return false;
        const lookupIdx = lookupStateOf(listed.map((c) => c.id));
        return listed.every((channel) => {
          if (
            lookupIdx.pending.has(channel.id) ||
            lookupIdx.failed.has(channel.id)
          )
            return false;
          return (
            evidenceDecides(channel, state, lookupIdx) ||
            isChannelCutOff(channel.id, state)
          );
        });
      };

      const initialListed = buildListed();
      if (!repairAndLookupsReady(initialListed, initialState))
        return { kind: "wait" };

      // 1. Attribute foreign-device per-message receipts once and bounded.
      const receiptsOk = await resolveUnattributedReceipts().catch(() => false);
      if (closed) return { kind: "wait" };
      if (!receiptsOk) return { kind: "retry" };

      const channelReadSig = (channelId: string, state: ReadState) => {
        const frontier = ownValue(state.frontiers, channelId);
        return `${frontier ?? ""}|${ownValue(state.frontiers, `seen:${channelId}`) ?? ""}|${ownValue(state.frontiers, `activity:${channelId}`) ?? ""}|${overrideActive(ownValue(state.overrides, channelId), frontier) ? 1 : 0}`;
      };

      // 2. Pin `state`, `readsVersion`, and `floor` per pass; if an unrelated
      //    channel is read mid-scan, re-evaluate in place without backoff while
      //    keeping cached scans for every channel whose own read state held.
      const MAX_RECOMPUTE_PASSES = 8;
      for (let pass = 0; pass < MAX_RECOMPUTE_PASSES; pass++) {
        const state = reads.state();
        if (!storesAnyReadState(state)) return { kind: "ready", targets: [] };
        const readsVersion = reads.version();
        const floor = reads.floor();
        const listed = buildListed();
        if (!repairAndLookupsReady(listed, state)) return { kind: "wait" };
        const lookupIdx = lookupStateOf(listed.map((c) => c.id));

        const hasReceiptOn = (messageId: string | undefined) =>
          messageId !== undefined &&
          (ownValue(state.frontiers, `msg:${messageId}`) !== undefined ||
            ownValue(state.frontiers, `seen:msg:${messageId}`) !== undefined);
        const channelStored = (channel: ListedChannel) => {
          const { id: channelId, row, threads } = channel;
          const frontier = ownValue(state.frontiers, channelId);
          if (
            frontier !== undefined ||
            ownValue(state.frontiers, `activity:${channelId}`) !== undefined ||
            ownValue(state.frontiers, `seen:${channelId}`) !== undefined ||
            overrideActive(ownValue(state.overrides, channelId), frontier) ||
            receiptChannels().has(channelId)
          )
            return true;
          return (
            hasReceiptOn(row?.preview?.id) ||
            threads.some((thread) => hasReceiptOn(thread.preview?.id))
          );
        };

        const previewCoveredIndividually = (channel: ListedChannel) => {
          const preview = channel.row?.preview;
          if (!preview) {
            return {
              channelThrough: undefined as number | undefined,
              coveredIndividually: false,
            };
          }
          const channelThrough = newestTime(
            ownValue(state.frontiers, channel.id),
            floor,
          );
          if (
            channelThrough !== undefined &&
            preview.createdAt <= channelThrough
          ) {
            return { channelThrough, coveredIndividually: false };
          }
          // Detect thread coverage from the preview's own thread reference first
          // (falling back to thread rows when unretained), so a later non-broadcast
          // reply moving `thread.preview.id` never hides an older unread post.
          const previewRootId =
            previewThreadRootOf(channel.id, preview.id) ??
            channel.threads.find((thread) => thread.preview?.id === preview.id)
              ?.id;
          const threadThrough = previewRootId
            ? newestTime(
                effectiveFrontier(
                  state,
                  `msg:${preview.id}`,
                  channel.id,
                  previewRootId,
                ),
                ownValue(state.frontiers, `thread-activity:${previewRootId}`),
              )
            : undefined;
          const msgFrontier = ownValue(state.frontiers, `msg:${preview.id}`);
          const coveredByMsg =
            msgFrontier !== undefined && preview.createdAt <= msgFrontier;
          const coveredBySeenMsg =
            ownValue(state.frontiers, `seen:msg:${preview.id}`) !== undefined;
          const coveredByThread =
            previewRootId !== undefined &&
            threadThrough !== undefined &&
            preview.createdAt <= threadThrough;
          return {
            channelThrough,
            coveredIndividually:
              coveredByThread || coveredByMsg || coveredBySeenMsg,
          };
        };

        const lookupAfterFrontier = (
          channelId: string,
          since: number,
          previewId: string,
          channelMuted: boolean,
        ): boolean | undefined => {
          const cached = afterFrontierCache.get(
            afterFrontierCacheKey(channelId, previewId, channelMuted),
          );
          if (!cached || cached.channelSig !== channelReadSig(channelId, state))
            return undefined;
          if (
            cached.since === since ||
            (!cached.found && cached.since <= since)
          )
            return cached.found;
          return undefined;
        };

        // 3. Batch-resolve ambiguous unretained previews and DM/thread roots.
        const needPreviews: {
          channelId: string;
          messageId: string;
          rootId?: string;
        }[] = [];
        const seenPreviewKeys = new Set<string>();
        const addPreview = (
          channelId: string,
          messageId: string,
          rootId?: string,
        ) => {
          if (
            missingPreviews.has(previewTargetKey(channelId, messageId, rootId))
          )
            return;
          const key = `${messageId}:${rootId ?? ""}`;
          if (seenPreviewKeys.has(key)) return;
          seenPreviewKeys.add(key);
          needPreviews.push(
            rootId
              ? { channelId, messageId, rootId }
              : { channelId, messageId },
          );
        };
        for (const channel of listed) {
          const { id: channelId, row, threads } = channel;
          if (evidenceDecides(channel, state, lookupIdx)) continue;
          const channelMuted = muted.has(channelId);
          if (
            row?.preview &&
            row.preview.pubkey !== viewer &&
            channel.snapshot.manual === "none" &&
            channelStored(channel) &&
            !overrideActive(
              ownValue(state.overrides, channelId),
              ownValue(state.frontiers, channelId),
            ) &&
            ownValue(state.frontiers, `seen:msg:${row.preview.id}`) ===
              undefined &&
            !sharedChannelUnread(channelId, channel.dm, channelMuted, state) &&
            sharedPreviewUnreadOf(
              channelId,
              row.preview.id,
              state,
              undefined,
              channelMuted,
            ) === undefined
          ) {
            const { channelThrough, coveredIndividually } =
              previewCoveredIndividually(channel);
            if (!coveredIndividually) {
              const ordinaryCut = newestTime(
                ownValue(state.frontiers, `seen:${channelId}`),
                ownValue(state.frontiers, `activity:${channelId}`),
              );
              const mutedStream = !channel.dm && channelMuted;
              // Also fetch an unretained preview when the channel has listed
              // threads so an unseen broadcast reply read in its thread (after a
              // later non-broadcast reply moved `thread.preview.id`) resolves its
              // thread root instead of carrying as a false unread.
              if (
                (channelThrough === undefined ||
                  row.preview.createdAt > channelThrough) &&
                (mutedStream ||
                  threads.length > 0 ||
                  (ordinaryCut !== undefined &&
                    row.preview.createdAt <= ordinaryCut))
              ) {
                addPreview(channelId, row.preview.id);
              }
            }
          }
          const unreadThreads = sharedUnreadThreadsOf(channelId, state);
          for (const thread of threads) {
            if (
              unreadThreads.has(thread.id) ||
              !threadStoredIn(state, channelId, thread.id) ||
              !thread.preview ||
              thread.preview.pubkey === viewer ||
              sharedPreviewUnreadOf(
                channelId,
                thread.preview.id,
                state,
                thread.id,
              ) !== undefined
            )
              continue;
            const through = newestTime(
              effectiveFrontier(
                state,
                `msg:${thread.preview.id}`,
                channelId,
                thread.id,
              ),
              ownValue(state.frontiers, `thread-activity:${thread.id}`),
              floor,
            );
            const channelOverride = overrideActive(
              ownValue(state.overrides, channelId),
              ownValue(state.frontiers, channelId),
            );
            if (
              channelOverride ||
              through === undefined ||
              thread.preview.createdAt > through
            ) {
              addPreview(channelId, thread.preview.id, thread.id);
            }
          }
        }
        if (needPreviews.length) {
          const ok = await resolvePreviewsForCarryover(needPreviews).catch(
            () => false,
          );
          if (closed) return { kind: "wait" };
          if (!ok) return { kind: "retry" };
          for (const target of needPreviews) {
            const key = previewTargetKey(
              target.channelId,
              target.messageId,
              target.rootId,
            );
            const resolved = sharedPreviewUnreadOf(
              target.channelId,
              target.messageId,
              state,
              target.rootId,
              muted.has(target.channelId),
            );
            if (resolved !== undefined) {
              emptyPreviews.delete(key);
              missingPreviews.delete(key);
            } else {
              const count = (emptyPreviews.get(key) ?? 0) + 1;
              if (count >= EMPTY_PREVIEW_LIMIT) {
                emptyPreviews.delete(key);
                missingPreviews.add(key);
              } else {
                emptyPreviews.set(key, count);
              }
            }
          }
        }

        // 4. Scan post-frontier history for cut-off channels whose preview is
        //    covered individually, covered only by an ordinary-message
        //    `seen:`/`activity:` cut, viewer-authored after the frontier, or
        //    missing (e.g. kind 45001 forum post).
        for (const channel of listed) {
          const { id: channelId, row } = channel;
          if (evidenceDecides(channel, state, lookupIdx)) continue;
          if (!isChannelCutOff(channelId, state)) continue;
          if (
            !row?.preview ||
            channel.snapshot.manual !== "none" ||
            !channelStored(channel) ||
            overrideActive(
              ownValue(state.overrides, channelId),
              ownValue(state.frontiers, channelId),
            )
          )
            continue;
          const channelMuted = muted.has(channelId);
          if (sharedChannelUnread(channelId, channel.dm, channelMuted, state))
            continue;
          const retained =
            row.preview.pubkey === viewer
              ? undefined
              : sharedPreviewUnreadOf(
                  channelId,
                  row.preview.id,
                  state,
                  undefined,
                  channelMuted,
                );
          if (retained === true) continue;
          const { channelThrough, coveredIndividually } =
            previewCoveredIndividually(channel);
          const afterChannelThrough =
            channelThrough === undefined ||
            row.preview.createdAt > channelThrough;
          const ownAfterFrontier =
            row.preview.pubkey === viewer && afterChannelThrough;
          const ordinaryCut = newestTime(
            ownValue(state.frontiers, `seen:${channelId}`),
            ownValue(state.frontiers, `activity:${channelId}`),
          );
          const coveredByOrdinaryCut =
            afterChannelThrough &&
            ordinaryCut !== undefined &&
            row.preview.createdAt <= ordinaryCut &&
            retained === false;
          const missing =
            afterChannelThrough &&
            missingPreviews.has(previewTargetKey(channelId, row.preview.id));
          if (
            !coveredIndividually &&
            !ownAfterFrontier &&
            !coveredByOrdinaryCut &&
            !missing
          )
            continue;
          const since = channelThrough ?? 0;
          if (
            lookupAfterFrontier(
              channelId,
              since,
              row.preview.id,
              channelMuted,
            ) !== undefined
          )
            continue;
          const found = await hasUnreadAfterFrontier(
            channelId,
            since,
            row.preview.id,
            channelMuted,
          ).catch(() => undefined);
          if (closed) return { kind: "wait" };
          if (found === undefined) return { kind: "retry" };
          afterFrontierCache.set(
            afterFrontierCacheKey(channelId, row.preview.id, channelMuted),
            { since, found, channelSig: channelReadSig(channelId, state) },
          );
        }

        // 5. If NIP-RS read state changed while awaiting I/O above, recompute
        //    immediately in place (no backoff) reusing cached scans for every
        //    channel whose own read state did not change.
        if (reads.version() !== readsVersion) continue;
        const finalListed = buildListed();
        if (!repairAndLookupsReady(finalListed, state)) return { kind: "wait" };
        const finalLookups = lookupStateOf(finalListed.map((c) => c.id));

        const timelineVerdict = (
          channel: ListedChannel,
          sharedUnread: boolean,
        ): boolean | undefined => {
          if (channel.snapshot.manual !== "none") return true;
          if (!channelStored(channel)) return false;
          if (sharedUnread) return true;
          const frontier = ownValue(state.frontiers, channel.id);
          if (overrideActive(ownValue(state.overrides, channel.id), frontier))
            return true;
          if (!channel.row) return undefined;
          const { preview } = channel.row;
          if (!preview) return false;
          const channelMuted = muted.has(channel.id);
          const { channelThrough, coveredIndividually } =
            previewCoveredIndividually(channel);
          const afterChannelThrough =
            channelThrough === undefined || preview.createdAt > channelThrough;
          if (preview.pubkey === viewer) {
            if (!afterChannelThrough) return false;
            return lookupAfterFrontier(
              channel.id,
              channelThrough ?? 0,
              preview.id,
              channelMuted,
            );
          }
          const retained = sharedPreviewUnreadOf(
            channel.id,
            preview.id,
            state,
            undefined,
            channelMuted,
          );
          if (retained === true) return true;
          const ordinaryCut = newestTime(
            ownValue(state.frontiers, `seen:${channel.id}`),
            ownValue(state.frontiers, `activity:${channel.id}`),
          );
          const coveredByOrdinaryCut =
            afterChannelThrough &&
            ordinaryCut !== undefined &&
            preview.createdAt <= ordinaryCut &&
            retained === false;
          const missing =
            afterChannelThrough &&
            missingPreviews.has(previewTargetKey(channel.id, preview.id));
          if (coveredIndividually || coveredByOrdinaryCut || missing) {
            return lookupAfterFrontier(
              channel.id,
              channelThrough ?? 0,
              preview.id,
              channelMuted,
            );
          }
          if (retained === false) return false;
          if (
            channelThrough !== undefined &&
            preview.createdAt <= channelThrough
          )
            return false;
          if (!channel.dm && channelMuted) return undefined;
          if (ordinaryCut !== undefined && preview.createdAt <= ordinaryCut)
            return undefined;
          return true;
        };

        const threadUnreadVerdict = (row: ActivityRow): boolean | undefined => {
          const { preview } = row;
          if (!preview || preview.pubkey === viewer) return false;
          const retained = sharedPreviewUnreadOf(
            row.channelId,
            preview.id,
            state,
            row.id,
          );
          if (retained !== undefined) return retained;
          if (
            missingPreviews.has(
              previewTargetKey(row.channelId, preview.id, row.id),
            )
          )
            return false;
          const channelOverride = overrideActive(
            ownValue(state.overrides, row.channelId),
            ownValue(state.frontiers, row.channelId),
          );
          if (channelOverride) return undefined;
          const through = newestTime(
            effectiveFrontier(
              state,
              `msg:${preview.id}`,
              row.channelId,
              row.id,
            ),
            ownValue(state.frontiers, `thread-activity:${row.id}`),
            floor,
          );
          if (through !== undefined && preview.createdAt <= through)
            return false;
          return undefined;
        };

        const targets: ActivityTarget[] = [];
        let needsRetry = false;
        for (const channel of finalListed) {
          const { id: channelId } = channel;
          const decided = evidenceDecides(channel, state, finalLookups);
          const channelMuted = muted.has(channelId);
          const explicitMark = channel.snapshot.manual !== "none";
          const hasStored = channelStored(channel);
          const sharedUnread =
            explicitMark ||
            (hasStored &&
              sharedChannelUnread(channelId, channel.dm, channelMuted, state));
          let timeline = false;
          if (explicitMark) {
            timeline = true;
          } else if (decided) {
            timeline = hasStored && sharedUnread;
          } else if (channel.row !== undefined) {
            const verdict = timelineVerdict(channel, sharedUnread);
            if (verdict === undefined) {
              needsRetry = true;
              break;
            }
            timeline = verdict;
          } else {
            // Evicted/unlisted cut-off channel has no relay row: use positive
            // local evidence rather than holding all writes forever.
            timeline = hasStored && sharedUnread;
          }
          const sharedThreadRoots = sharedUnreadThreadsOf(channelId, state);
          const rowThreads: string[] = [];
          if (!decided) {
            for (const row of channel.threads) {
              if (
                sharedThreadRoots.has(row.id) ||
                !threadStoredIn(state, channelId, row.id)
              )
                continue;
              const verdict = threadUnreadVerdict(row);
              if (verdict === undefined) {
                needsRetry = true;
                break;
              }
              if (verdict) rowThreads.push(row.id);
            }
            if (needsRetry) break;
          }
          const carriedThreads = new Set<string>([
            ...[...sharedThreadRoots].filter((rootId) =>
              threadStoredIn(state, channelId, rootId),
            ),
            ...activeManualThreads(channelId, state),
            ...rowThreads,
          ]);
          if (timeline) targets.push({ channelId });
          for (const rootId of carriedThreads)
            targets.push({ channelId, rootId });
        }
        if (needsRetry) return { kind: "retry" };
        return { kind: "ready", targets };
      }
      return { kind: "retry" };
    },
    /** Host-only carryover signal: fires when repair or a thread lookup batch
     * finishes or fails, so carryover waits on the engine instead of a timer. */
    subscribeEvidence(listener: () => void) {
      if (closed) return () => {};
      evidenceListeners.add(listener);
      return () => {
        evidenceListeners.delete(listener);
      };
    },
    /** O(1) dirty signal for debounced shadow comparison; passes affected
     * channel IDs when known so unchanged members are never re-derived. */
    subscribeShadowDirty(listener: (channelIds?: ReadonlySet<string>) => void) {
      if (closed) return () => {};
      if (shadowDirtyListeners.size === 0) {
        shadowReads = {
          state: reads.state(),
          local: new Map(
            reads
              .localUnreadKeys()
              .map((key) => [key, reads.localUnread(key) ?? 0]),
          ),
          floor: reads.floor(),
        };
      }
      shadowDirtyListeners.add(listener);
      return () => {
        shadowDirtyListeners.delete(listener);
        if (shadowDirtyListeners.size === 0) {
          shadowReads = undefined;
          shadowFloors.clear();
        }
      };
    },
    /** The thread `event` is in for quiet-agent scopes: the root its retained
     * ancestry resolves to, else the root its tags name, else itself. */
    threadRoot: (event: EventData) => quietRoot(event),
    /** Folded Inbox preview, verified sender attribution, and verified thread
     * root for one retained message in `channelId`, matching `inbox()`. */
    messageProjection(
      channelId: string,
      messageId: string,
    ): InboxMessageProjection | undefined {
      if (closed || !allowed(channelId)) return;
      indexEvidence();
      const entry = byId.get(messageId);
      if (!entry || entry.channelId !== channelId) return;
      const sender = inboxSender(entry.event);
      const row = folded(channelId).find((item) => item.id === messageId);
      return Object.freeze({
        ...(entry.rootId ? { rootId: entry.rootId } : {}),
        ...(entry.parentId ? { reply: true as const } : {}),
        authorId: sender.authorId,
        workflowOwnerId: sender.workflowOwnerId,
        preview: row
          ? previewText(row)
          : previewBody(entry.event.content, messageAudience(entry.event)),
        previewMessageId: entry.event.id,
        previewMentions: row ? rowPreviewMentions(row) : noMentions,
        createdAt: entry.event.created_at,
      });
    },
    /** How a retained message was classified for quiet-agent conversations:
     * `quiet`, a `mention` that still counts, or undefined when it is not an
     * agent's message there (or not retained). Sticky, like unread itself. */
    agentQuiet(id: string): "quiet" | "mention" | undefined {
      if (!events.has(id)) return undefined;
      indexEvidence();
      if (!quietAgentIds.has(id)) return undefined;
      const entry = byId.get(id);
      return entry && agentMention(entry) ? "mention" : "quiet";
    },
    /** When the channel's newest retained message that is not quiet was
     * posted: agents' messages where agents are quiet and agents-audience
     * coordination are skipped, a mention that still counts is not. */
    latestEligible(channelId: string) {
      indexEvidence();
      let latest: RelayEvent | undefined;
      for (const entry of byChannel.get(channelId) ?? []) {
        if (entry.quiet) continue;
        if (latest && entry.event.created_at <= latest.created_at) continue;
        // Classified as it would be now: recency may ask before unread has
        // reclassified for the same profile or list change.
        const quiet = entry.agentQuiet || quietAgent(entry.event, channelId);
        if (quiet && !agentMention({ ...entry, agentQuiet: true })) continue;
        latest = entry.event;
      }
      return latest;
    },
    /** Told, with the channels concerned, when retained messages are first
     * classified quiet or a quiet-agent conversation gains messages: either
     * can move recency back, or up to a mention that now counts. */
    subscribeQuietAgents(listener: (channelIds: readonly string[]) => void) {
      quietListeners.add(listener);
      return () => quietListeners.delete(listener);
    },
    // Private session evidence lookup; never seeds timeline windows or grants access.
    // Reference-only auxiliaries inherit every owning channel through the same
    // bounded, fail-closed ancestry used for retention.
    /** Changes whenever `event` may answer differently. */
    eventsRevision: () => events.revision + witnesses.revision,
    event(id: string) {
      if (closed) return;
      const witnessed = witnesses.get(id);
      if (witnessed)
        return allowed(channelOf(witnessed) ?? "") ? witnessed : undefined;
      const event = events.get(id);
      if (!event) return;
      const owners = channelOwnership((targetId) => events.get(targetId))(
        event,
      );
      return owners && [...owners].every(allowed) ? event : undefined;
    },
    // Edits omitted by later relay queries can still affect the shared fold.
    // Discover tombstones before ownership verification can expose retained edits.
    // Display authorization stays in the shared fold; no second edit projection.
    retainedEditIds(ids: readonly string[]) {
      if (closed) return [];
      const targets = new Set(ids);
      const owners = channelOwnership((id) => events.get(id));
      return [...events.values()].flatMap((event) => {
        if (event.kind !== 40003 || deleted(event)) return [];
        const channels = owners(event);
        if (!channels || ![...channels].every(allowed)) return [];
        return event.tags.some(([name, id]) => {
          const target = id && targets.has(id) ? events.get(id) : undefined;
          return (
            name === "e" &&
            target &&
            contentKind(target) &&
            (target.pubkey === event.pubkey ||
              messageAuthor(target, signingAuthority) === event.pubkey ||
              ([9, 40002].includes(target.kind) &&
                event.tags.some(
                  ([name, channel]) =>
                    name === "h" && channel === channelOf(target),
                ))) &&
            !deleted(target)
          );
        })
          ? [event.id]
          : [];
      });
    },
    accept,
    purge,
    /** `covered`: the membership route's replay was continuous, so read state
     * resumes from it instead of reading its snapshot again. */
    /** A repair is still owed: evidence (see `owing`) or read-state markers. */
    owed: () => requested && (owing || reads.owed()),
    reconnect(covered = false) {
      if (requested)
        void (covered ? reads.resume() : reads.refresh()).then(() =>
          repair("background"),
        );
    },
    stale() {
      epoch++;
      channelReadGenerations.clear();
      freshness = "stale";
      owing = true;
      reads.stale();
      publish();
    },
    clear() {
      epoch++;
      channelReadGenerations.clear();
      resetLookups();
      // Every channel loses its evidence, so a session that observes unread
      // observes again, as for a newly accessible channel: now, or once the
      // repair the epoch bump abandons settles.
      repairAgain = requested;
      indexed = false;
      events.clear();
      verifiedRoots.clear();
      rootChannels.clear();
      inboxChannels.clear();
      forget();
      known.clear();
      capped.clear();
      narrowed.clear();
      sampled = false;
      previewEvents.clear();
      receiptHomes.clear();
      checkedReceiptIds.clear();
      emptyPreviews.clear();
      missingPreviews.clear();
      afterFrontierCache.clear();
      openChannels.clear();
      seenRows.clear();
      bytes = 0;
      freshness = "unknown";
      error = undefined;
      publish();
      if (requested && !refresh) void repair();
    },
    dispose() {
      closed = true;
      epoch++;
      channelReadGenerations.clear();
      lifetime.abort();
      resetLookups();
      membershipListeners.clear();
      for (const stop of [...handles]) stop();
      stopRead();
      stopProfiles?.();
      stopQuietAgents?.();
      quietListeners.clear();
      stopFollows();
      stopChannels();
      listeners.clear();
      snapshots.clear();
      dirty.clear();
      activityListeners.clear();
      activitySnapshots.clear();
      activityDirty.clear();
      shadowDirtyListeners.clear();
      evidenceListeners.clear();
      previewEvents.clear();
      receiptHomes.clear();
      checkedReceiptIds.clear();
      emptyPreviews.clear();
      missingPreviews.clear();
      afterFrontierCache.clear();
      missingRoots.clear();
      previewMembership.clear();
      missingMarkCache = undefined;
      receiptChannelsCache = undefined;
      events.clear();
      verifiedRoots.clear();
      rootChannels.clear();
      clearInboxTimer();
      inboxSnapshot = undefined;
      inboxDirty = true;
      inboxChannels.clear();
      inboxReads = undefined;
      shadowReads = undefined;
      shadowFloors.clear();
      inboxListeners.clear();
      openChannels.clear();
      seenRows.clear();
      reads.dispose();
    },
  };
}
