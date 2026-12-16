/**
 * The relay's `/buzz/v1` rows on top of the NIP-RS unread capability. Row
 * state (a sidebar row bold, a thread listed, an Activity row) comes from the
 * relay once its list has loaded; message display (the "new" divider, which
 * messages are unread) still comes from local evidence, since the relay's rows
 * carry no per-message read position. Every mark is saved locally as before
 * and also sent to the relay as an intent once the NIP-RS carryover has
 * settled (the store holds it until then), except Mark as unread on one
 * message, which stays on this device.
 *
 * Opening a channel is not reading it: entering a channel sends no intent,
 * and a channel's row shows the relay's `unread`, never the local `seen:` cut.
 */

import {
  ACTIVITY_ELIGIBLE_KINDS,
  type ActivityRow,
  type ActivityTarget,
  type ReadIntent,
} from "./activity-api";
import type {
  ActivityState,
  ActivityStore,
  CapturedRowPreview,
} from "./activity-store";
import { agentAudience } from "./audience";
import type { RelayEvent } from "./events";
import type { InboxItem, InboxSnapshot } from "./inbox";
import type { ReadMutationResult } from "./read-state";
import type { ReadTarget } from "./read-state-model";
import { threadReference } from "./thread-reference";
import type {
  InboxMessageProjection,
  ReadingHandle,
  ThreadActivitySnapshot,
  UnreadCapability,
  UnreadSnapshot,
} from "./unread";

type EventLookup = (id: string) => RelayEvent | undefined;
type MessageProjectionLookup = (
  channelId: string,
  messageId: string,
) => InboxMessageProjection | undefined;

const tag = (event: RelayEvent, name: string) =>
  event.tags.find((entry) => entry[0] === name)?.[1];
const channelOf = (event: RelayEvent) => tag(event, "h");
const tagsViewer = (event: RelayEvent, viewer: string) =>
  event.tags.some(([name, value]) => name === "p" && value === viewer);
/** The relay's rule, so a live message changes a row only when the relay's
 * own list would. */
const isContent = (event: RelayEvent) =>
  ACTIVITY_ELIGIBLE_KINDS.includes(event.kind);

/** A live event as the store's rule reads it, or undefined when it is not a
 * channel message. */
export function liveMessage(event: RelayEvent, viewer: string) {
  const channelId = channelOf(event);
  if (!isContent(event) || !channelId) return;
  return {
    channelId,
    id: event.id,
    pubkey: event.pubkey,
    createdAt: event.created_at,
    rootId: threadReference(event)?.rootId,
    broadcast: event.tags.some(
      ([name, value]) => name === "broadcast" && value === "1",
    ),
    agents: agentAudience(event),
    own: event.pubkey === viewer,
  };
}

/** The local target a relay row stands for. */
const rowTarget = (row: ActivityRow): ReadTarget =>
  row.kind === "thread"
    ? { kind: "thread", channelId: row.channelId, rootId: row.id }
    : { kind: "channel", channelId: row.channelId };

const activityTarget = (target: ReadTarget): ActivityTarget =>
  target.kind === "thread"
    ? { channelId: target.channelId, rootId: target.rootId }
    : { channelId: target.channelId };

/** One relay view of the rows, indexed per channel, rebuilt only when the
 * store's state changes. */
type RowIndex = Readonly<{
  conversation: ReadonlyMap<string, ActivityRow>;
  threads: ReadonlyMap<string, readonly ActivityRow[]>;
  thread: ReadonlyMap<string, ActivityRow>;
}>;
function indexRows(rows: ReadonlyMap<string, ActivityRow>): RowIndex {
  const conversation = new Map<string, ActivityRow>();
  const threads = new Map<string, ActivityRow[]>();
  const thread = new Map<string, ActivityRow>();
  for (const row of rows.values()) {
    if (row.kind !== "thread") {
      conversation.set(row.channelId, row);
      continue;
    }
    thread.set(row.id, row);
    const list = threads.get(row.channelId) ?? [];
    list.push(row);
    threads.set(row.channelId, list);
  }
  return { conversation, threads, thread };
}

/** A channel's unread from its relay row, in its top-level fields and its
 * sidebar row alike, so every caller (the row, Mark as read or unread,
 * Escape, archived DMs) agrees. Message counts stay local; the relay decides
 * whether the channel is unread. A muted row keeps local attention, since a
 * mention gets through a mute. */
function channelSnapshot(
  base: UnreadSnapshot,
  row: ActivityRow,
): UnreadSnapshot {
  const counted = relayCounts(base, row);
  // A message marked unread on this device stays unread here, whatever the
  // relay row says: the mark is device-only and sent nowhere.
  const marks = base.marked ?? { count: 0, attention: 0 };
  const observed = Math.max(counted.observed, marks.count);
  const attention = Math.max(counted.attention, marks.attention);
  // The relay never lists a muted row as unread, so a mark on it is local
  // alone: keep it, or Mark as unread would do nothing.
  const kept = row.muted;
  return Object.freeze({
    ...base,
    observedCount: observed,
    attentionCount: attention,
    manual: kept ? base.manual : "none",
    row: Object.freeze({
      observedCount: observed,
      attentionCount: attention,
      threadCount: base.row?.threadCount ?? 0,
      markedCount: base.row?.markedCount ?? 0,
    }),
  });
}

/** The counts a relay row leaves a channel: local attention only while the
 * row is unread or muted, and at least one unread message whenever it counts. */
function relayCounts(base: UnreadSnapshot, row: ActivityRow) {
  const attention = row.unread || row.muted ? (base.attentionCount ?? 0) : 0;
  const counts = row.unread || attention > 0;
  const observed = counts ? Math.max(1, base.observedCount ?? 0, attention) : 0;
  return { observed, attention };
}

/** Whether the relay says this target was read: its row is listed, not
 * unread and not muted (a muted row's mentions still count locally). */
const readOnRelay = (row: ActivityRow | undefined) =>
  !!row && !row.unread && !row.muted;

/** Whether an Inbox item is read on the relay. A non-broadcast reply in a DM
 * thread leaves the DM conversation row read while flagging its thread row
 * unread, so DM items must also check their matching (or listed) thread rows. */
function itemReadOnRelay(item: InboxItem, index: RowIndex): boolean {
  if (item.target.kind === "thread")
    return readOnRelay(index.thread.get(item.target.rootId));
  const conversation = index.conversation.get(item.channelId);
  if (!readOnRelay(conversation)) return false;
  if (conversation?.kind !== "dm") return true;
  if (item.rootId) {
    const thread = index.thread.get(item.rootId);
    if (thread && !readOnRelay(thread)) return false;
  }
  const threads = index.threads.get(item.channelId);
  if (threads?.some((thread) => thread.unread)) return false;
  return true;
}

const locallyUnread = (item: InboxItem) =>
  item.unreadCount > 0 || item.manual || !!item.moreUnread;

/** A DM item shown unread once the relay lists its row (or a DM thread row) as
 * unread, as when another device flagged it: local evidence alone has it read.
 * Only a DM item targets its channel. */
function relayUnread(item: InboxItem, index: RowIndex): InboxItem {
  if (item.target.kind !== "channel" || locallyUnread(item)) return item;
  const conversation = index.conversation.get(item.channelId);
  const unread =
    conversation?.unread ||
    (conversation?.kind === "dm" &&
      ((item.rootId ? index.thread.get(item.rootId)?.unread : false) ||
        index.threads.get(item.channelId)?.some((thread) => thread.unread)));
  return unread ? Object.freeze({ ...item, unreadCount: 1 }) : item;
}

/** An item, and its mention projection, shown read once the relay lists its
 * row as read. It stays in the Inbox, as the NIP-RS path keeps recent read
 * conversations: Activity's own filter decides whether a read one shows. */
function relayRead(
  item: InboxItem,
  index: RowIndex,
  isMarked: (channelId: string, messageId: string) => boolean,
  projection?: MessageProjectionLookup,
): InboxItem {
  const mention =
    item.mention && relayRead(item.mention, index, isMarked, projection);
  if (!itemReadOnRelay(item, index) || !locallyUnread(item))
    return mention === item.mention
      ? item
      : Object.freeze({ ...item, mention });
  const { moreUnread: _, ...rest } = item;
  // Messages marked unread on this device stay unread: the mark is device-only.
  const marked = item.messages.filter(({ id }) => isMarked(item.channelId, id));
  if (marked.length) {
    const representative = marked[0] as (typeof marked)[number];
    const shown = marked[marked.length - 1] as (typeof marked)[number];
    const rep = projection?.(item.channelId, representative.id);
    if (!rep)
      return Object.freeze({
        ...rest,
        messageId: representative.id,
        unreadCount: marked.length,
        manual: true,
        mention,
      });
    const {
      rootId: _rootId,
      rootUnknown: _rootUnknown,
      threadOnly: _threadOnly,
      ...baseRest
    } = rest;
    const repRoot =
      item.target.kind === "thread" ? item.target.rootId : rep.rootId;
    const dm = item.target.kind === "channel";
    const threadOnly =
      dm &&
      !!repRoot &&
      marked.every(
        ({ id }) => projection?.(item.channelId, id)?.rootId === repRoot,
      );
    const shownProjection =
      shown.id === item.previewMessageId
        ? undefined
        : projection?.(item.channelId, shown.id);
    return Object.freeze({
      ...baseRest,
      ...(shownProjection
        ? {
            authorId: shownProjection.authorId,
            workflowOwnerId: shownProjection.workflowOwnerId,
            preview: shownProjection.preview,
            previewMessageId: shownProjection.previewMessageId,
            previewMentions: shownProjection.previewMentions,
            createdAt: shownProjection.createdAt,
          }
        : {}),
      messageId: representative.id,
      ...(repRoot
        ? { rootId: repRoot }
        : rep.reply
          ? { rootUnknown: true as const }
          : {}),
      ...(threadOnly ? { threadOnly: true as const } : {}),
      unreadCount: marked.length,
      manual: true,
      mention,
    });
  }
  return Object.freeze({ ...rest, unreadCount: 0, manual: false, mention });
}

/** Memoises `derive(input)` by the identity of every input, so a consumer
 * of `useSyncExternalStore` gets the same snapshot until something changed. */
function memo<K, I extends readonly unknown[], O>(derive: (...input: I) => O) {
  const cache = new Map<K, { input: I; output: O }>();
  return (key: K, ...input: I): O => {
    const hit = cache.get(key);
    if (hit?.input.every((value, index) => value === input[index]))
      return hit.output;
    const output = derive(...input);
    cache.set(key, { input, output });
    return output;
  };
}

export type ActivityUnreadOptions = Readonly<{
  base: UnreadCapability;
  store: ActivityStore;
  viewer: string;
  event: EventLookup;
  /** Folded Inbox preview and verified root lookup from `createUnread`, so
   * device-marked previews reuse the exact same projection as `inbox()`. */
  projection?: MessageProjectionLookup;
  /** `"relay"` (default) shows relay row state in the UI; `"local"` keeps
   * NIP-RS row state while still forwarding marks to the relay store. */
  display?: "local" | "relay";
}>;

/** The store's rows, indexed per channel once per change. */
class RelayRows {
  private indexed: { rows: ActivityState["rows"]; index: RowIndex } | undefined;
  constructor(private readonly store: ActivityStore) {}

  index() {
    const { rows } = this.store.snapshot();
    if (this.indexed?.rows !== rows)
      this.indexed = { rows, index: indexRows(rows) };
    return this.indexed.index;
  }

  /** The list has loaded at least once; a stale one still answers. */
  hasList() {
    const { status } = this.store.snapshot();
    return status === "ready" || status === "stale";
  }

  /** Safe to display relay row state in the UI (`on` mode): the list has
   * loaded AND one-time NIP-RS carryover has finished, so pre-migration
   * unreads never flash as read before `carry_unread` lands. */
  loaded() {
    return this.store.isCarried && this.hasList();
  }

  row(target: ReadTarget) {
    const rows = this.index();
    return target.kind === "thread"
      ? rows.thread.get(target.rootId)
      : rows.conversation.get(target.channelId);
  }

  all() {
    return [...this.store.snapshot().rows.values()];
  }
}

/** Maximum `mark_through` anchors sent for one `markTimelineRead` batch:
 * covers ±15 min author clock skew (`1_800` s) without turning a 152-message
 * Solo Inbox item into 152 relay transactions. */
const MAX_TIMELINE_ANCHORS = 4;
const TIMELINE_SKEW_WINDOW_SECS = 1_800;

/** Which intents each local mark becomes. */
class ActivityIntents {
  constructor(
    private readonly rows: RelayRows,
    private readonly base: UnreadCapability,
    private readonly event: EventLookup,
  ) {}

  /** Anchors for a timeline batch mark: includes the relay row's preview when
   * present in `ids` (so the true latest arrival is never dropped behind
   * fast-clock messages) plus up to `MAX_TIMELINE_ANCHORS` newest distinct
   * anchors within the ±15 min skew window. */
  timeline(channelId: string, ids: readonly string[]): ReadIntent[] {
    const seen = new Set<string>();
    const known: { id: string; createdAt: number }[] = [];
    for (const id of ids) {
      if (seen.has(id)) continue;
      const found = this.event(id);
      if (!found) continue;
      seen.add(id);
      known.push({ id, createdAt: found.created_at });
    }
    if (!known.length) return [];
    known.sort((a, b) => b.createdAt - a.createdAt);
    const first = known[0];
    if (!first) return [];
    const previewId = this.rows.row({ kind: "channel", channelId })?.preview
      ?.id;
    const picked: { id: string; createdAt: number }[] = [];
    const pickedIds = new Set<string>();
    const add = (entry: { id: string; createdAt: number }) => {
      if (pickedIds.has(entry.id)) return;
      pickedIds.add(entry.id);
      picked.push(entry);
    };
    if (previewId && seen.has(previewId)) {
      const previewEntry = known.find((entry) => entry.id === previewId);
      if (previewEntry) add(previewEntry);
    }
    add(first);
    for (
      let i = 1;
      i < known.length && picked.length < MAX_TIMELINE_ANCHORS;
      i++
    ) {
      const candidate = known[i];
      if (!candidate || pickedIds.has(candidate.id)) continue;
      if (first.createdAt - candidate.createdAt <= TIMELINE_SKEW_WINDOW_SECS)
        add(candidate);
      else break;
    }
    return picked.map(({ id }) => ({
      type: "mark_through",
      target: { channelId },
      messageId: id,
    }));
  }

  /** A row read through what it shows: the relay's preview, otherwise the
   * newest message local evidence holds. */
  throughRow(target: ReadTarget): ReadIntent[] {
    const messageId =
      this.rows.row(target)?.preview?.id ??
      this.base.snapshot(target).latestMessage?.id;
    return messageId
      ? [{ type: "mark_through", target: activityTarget(target), messageId }]
      : [];
  }

  /** A whole channel: its timeline and each of its threads that are unread,
   * as the local channel read covers its replies. */
  channel(channelId: string): ReadIntent[] {
    const threads = this.rows.index().threads.get(channelId) ?? [];
    return [
      ...this.throughRow({ kind: "channel", channelId }),
      ...threads
        .filter((row) => row.unread)
        .flatMap((row) => this.throughRow(rowTarget(row))),
    ];
  }

  /** Every unread row Mark all as read clears, read through its preview:
   * those in `channelIds` when given, otherwise the whole community. When
   * `maxAtSec` is provided (cold load after click), rows that arrived after the
   * click are left unread. */
  all(channelIds?: ReadonlySet<string>, maxAtSec?: number): ReadIntent[] {
    return this.rows
      .all()
      .filter((row) => !channelIds || channelIds.has(row.channelId))
      .filter((row) => row.unread)
      .filter((row) => maxAtSec === undefined || row.at <= maxAtSec)
      .flatMap((row) => this.throughRow(rowTarget(row)));
  }

  /** A message's scope: its thread when it is a reply. */
  scope(id: string): ActivityTarget | undefined {
    const found = this.event(id);
    const channelId = found && channelOf(found);
    if (!found || !channelId) return;
    const rootId = threadReference(found)?.rootId;
    return rootId ? { channelId, rootId } : { channelId };
  }

  /** Messages read on their own, each in its scope. */
  messages(ids: readonly string[]): ReadIntent[] {
    return ids.flatMap((messageId) => {
      const target = this.scope(messageId);
      return target ? [{ type: "mark_read" as const, target, messageId }] : [];
    });
  }

  through(target: ReadTarget, messageId: string): ReadIntent[] {
    return target.kind === "message"
      ? this.messages([target.messageId])
      : [{ type: "mark_through", target: activityTarget(target), messageId }];
  }
}

type Send = (
  intents: readonly ReadIntent[],
  captured?: ReadonlyMap<ReadIntent, CapturedRowPreview>,
) => void;

/** Row state from the relay once it has loaded, `base` before then and for
 * any target the relay does not list. Snapshots keep their identity until
 * something they read changes. */
function rowViews(
  base: UnreadCapability,
  rows: RelayRows,
  store: ActivityStore,
  projection?: MessageProjectionLookup,
) {
  const isMarked = (channelId: string, messageId: string) =>
    !!base.attention(channelId, messageId).marked;
  const channelView = memo((snapshot: UnreadSnapshot, row: ActivityRow) =>
    channelSnapshot(snapshot, row),
  );
  const inboxView = memo((inbox: InboxSnapshot, index: RowIndex) =>
    Object.freeze({
      ...inbox,
      items: inbox.items.map((item) =>
        relayUnread(relayRead(item, index, isMarked, projection), index),
      ),
    }),
  );
  const activityView = memo(
    (activity: ThreadActivitySnapshot, index: RowIndex) => {
      return Object.freeze({
        ...activity,
        items:
          activity.items?.filter(
            (item) =>
              !readOnRelay(index.thread.get(item.rootId)) || !!item.marked,
          ) ?? activity.items,
      });
    },
  );
  // Each subscription owns its store listener: callers pass one callback
  // for many targets, and the store's set would hold it once for all.
  const both = (stop: () => void, listener: () => void) => {
    const stopStore = store.subscribe(() => listener());
    return () => {
      stop();
      stopStore();
    };
  };
  return {
    snapshot(target: ReadTarget) {
      const snapshot = base.snapshot(target);
      const row =
        target.kind === "channel" && rows.loaded() && rows.row(target);
      return row ? channelView(target.channelId, snapshot, row) : snapshot;
    },
    subscribe: (target: ReadTarget, listener: () => void) =>
      both(base.subscribe(target, listener), listener),
    inbox() {
      const inbox = base.inbox();
      return rows.loaded() ? inboxView("inbox", inbox, rows.index()) : inbox;
    },
    subscribeInbox: (listener: () => void) =>
      both(base.subscribeInbox(listener), listener),
    activity(channelId: string) {
      const activity = base.activity(channelId);
      if (!rows.loaded()) return activity;
      return activityView(channelId, activity, rows.index());
    },
    subscribeActivity: (channelId: string, listener: () => void) =>
      both(base.subscribeActivity(channelId, listener), listener),
  };
}

/** Dwell reads a mention, or a reply that tags you; bottom dwell reads its
 * scope through the message. */
function relayReading(
  base: UnreadCapability,
  intents: ActivityIntents,
  send: Send,
  tagsYou: (id: string) => boolean,
) {
  return (
    channelId: string,
    rootId?: string,
    visit?: object,
  ): ReadingHandle => {
    const handle = base.reading(channelId, rootId, visit);
    return Object.freeze({
      view: handle.view,
      dispose: handle.dispose,
      // Only what the lease read goes to the relay: a dwell a newer Mark as
      // unread invalidated must not clear it on every device.
      async observe(messageIds: readonly string[]) {
        const read = (await handle.observe(messageIds)) ?? [];
        send(intents.messages(read.filter(tagsYou)));
        return read;
      },
      async catchUp(messageId: string, replyRoot?: string) {
        const read = (await handle.catchUp(messageId, replyRoot)) ?? false;
        if (!read) return false;
        const root = replyRoot ?? rootId;
        const target: ReadTarget = root
          ? { kind: "thread", channelId, rootId: root }
          : { kind: "channel", channelId };
        send(intents.through(target, messageId));
        return true;
      },
    });
  };
}

/** Prefix and single-message reads: saved locally first, then sent. */
function readMarks(
  base: UnreadCapability,
  intents: ActivityIntents,
  send: Send,
) {
  const captured = base.markCapturedMessagesRead?.bind(base);
  return {
    async markThrough(target: ReadTarget, messageId: string) {
      const result = await base.markThrough(target, messageId);
      send(intents.through(target, messageId));
      return result;
    },
    async markReadThrough(
      steps: Parameters<UnreadCapability["markReadThrough"]>[0],
    ) {
      const results = await base.markReadThrough(steps);
      const done = steps.slice(0, results.length);
      send(
        done.flatMap((step) => intents.through(step.target, step.messageId)),
      );
      return results;
    },
    prepareReadThrough(
      steps: Parameters<UnreadCapability["prepareReadThrough"]>[0],
    ) {
      const runs = base.prepareReadThrough(steps);
      return steps.slice(0, runs.length).map((step, at) => async () => {
        const result = await (runs[at] as (typeof runs)[number])();
        send(intents.through(step.target, step.messageId));
        return result;
      });
    },
    async markTimelineRead(channelId: string, messageIds: readonly string[]) {
      const result = await base.markTimelineRead(channelId, messageIds);
      send(intents.timeline(channelId, messageIds));
      return result;
    },
    async markMessageRead(channelId: string, messageId: string) {
      const result = await base.markMessageRead(channelId, messageId);
      send(intents.messages([messageId]));
      return result;
    },
    ...(captured && {
      async markCapturedMessagesRead(messageIds: readonly string[]) {
        const result = await captured(messageIds);
        send(intents.messages(messageIds));
        return result;
      },
    }),
  };
}

const intentScopeKey = (target: ActivityTarget) =>
  `${target.channelId}/${target.rootId ?? ""}`;

function captureRowPreviews(
  rows: RelayRows,
  intents: readonly ReadIntent[],
): ReadonlyMap<ReadIntent, CapturedRowPreview> {
  const captured = new Map<ReadIntent, CapturedRowPreview>();
  if (!intents.length) return captured;
  const index = rows.index();
  for (const intent of intents) {
    const row = intent.target.rootId
      ? index.thread.get(intent.target.rootId)
      : index.conversation.get(intent.target.channelId);
    captured.set(intent, {
      at: row?.at,
      previewId: row ? (row.preview?.id ?? null) : undefined,
    });
  }
  return captured;
}

/** Whole-row reads and unread marks. A channel's intents and row previews are
 * captured when the call is made, and any scope touched by a newer manual mark
 * while `markAllChannelsRead` is in flight is skipped so the sweep never
 * overwrites a later `mark_unread`. */
function rowMarks(
  base: UnreadCapability,
  rows: RelayRows,
  store: ActivityStore,
  intents: ActivityIntents,
  send: Send,
  touchScope: (target: ActivityTarget) => void,
  scopeVersion: (target: ActivityTarget) => number,
  snapshotVersions: () => ReadonlyMap<string, number>,
) {
  const after = (
    run: () => Promise<ReadMutationResult>,
    sent: readonly ReadIntent[],
  ) => {
    const captured = captureRowPreviews(rows, sent);
    return async () => {
      for (const intent of sent) touchScope(intent.target);
      const result = await run();
      send(sent, captured);
      return result;
    };
  };
  return {
    markChannelRead: (channelId: string) =>
      after(
        () => base.markChannelRead(channelId),
        intents.channel(channelId),
      )(),
    prepareChannelRead: (channelId: string, rootId?: string) =>
      after(
        base.prepareChannelRead(channelId, rootId),
        rootId
          ? intents.throughRow({ kind: "thread", channelId, rootId })
          : intents.channel(channelId),
      ),
    prepareThreadRead: (channelId: string, rootId: string) =>
      after(
        base.prepareThreadRead(channelId, rootId),
        intents.throughRow({ kind: "thread", channelId, rootId }),
      ),
    async markAllChannelsRead(channelIds?: ReadonlySet<string>) {
      // Capture scope versions, click timestamp, and (when already loaded) the
      // relay batch at click time. On a cold list, return the local sweep
      // immediately so confirmation dialogs never lock on network I/O, and
      // finish hydrating/syncing + sending click-bounded relay marks detached.
      const clickedVersions = snapshotVersions();
      const clickedAtSec = Math.floor(Date.now() / 1000);
      const readyNow = rows.hasList();
      const allNow = readyNow ? intents.all(channelIds) : undefined;
      const capturedNow = allNow ? captureRowPreviews(rows, allNow) : undefined;
      const sendRemaining = (
        all: readonly ReadIntent[],
        captured: ReadonlyMap<
          ReadIntent,
          { at: number | undefined; previewId: string | null | undefined }
        >,
      ) => {
        const remaining = all.filter(
          (intent) =>
            scopeVersion(intent.target) ===
            (clickedVersions.get(intentScopeKey(intent.target)) ?? 0),
        );
        send(remaining, captured);
      };
      try {
        return await base.markAllChannelsRead(channelIds);
      } finally {
        if (allNow && capturedNow) {
          sendRemaining(allNow, capturedNow);
        } else {
          void (async () => {
            await store.whenHydrated();
            if (!rows.hasList()) await store.sync();
            if (!rows.hasList()) return;
            const all = intents.all(channelIds, clickedAtSec);
            sendRemaining(all, captureRowPreviews(rows, all));
          })().catch(() => {});
        }
      }
    },
    async markUnreadLocal(target: ReadTarget) {
      if (target.kind !== "message") touchScope(activityTarget(target));
      const result = await base.markUnreadLocal(target);
      // A message-level mark has no relay equivalent, so it stays here.
      if (target.kind !== "message")
        send([{ type: "mark_unread", target: activityTarget(target) }]);
      return result;
    },
    async clearUnreadLocal(target: ReadTarget) {
      if (target.kind !== "message") touchScope(activityTarget(target));
      const sent = target.kind !== "message" ? intents.throughRow(target) : [];
      const captured = captureRowPreviews(rows, sent);
      const result = await base.clearUnreadLocal(target);
      if (sent.length) send(sent, captured);
      return result;
    },
  };
}

/** `base` with the relay's row state, once the store has loaded. Until then,
 * and for any target the relay does not list, `base` answers unchanged. */
export function createActivityUnread({
  base,
  store,
  viewer,
  event,
  projection,
  display = "relay",
}: ActivityUnreadOptions): UnreadCapability {
  const rows = new RelayRows(store);
  const intents = new ActivityIntents(rows, base, event);
  const versions = new Map<string, number>();
  const touchScope = (target: ActivityTarget) => {
    const key = intentScopeKey(target);
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };
  const scopeVersion = (target: ActivityTarget) =>
    versions.get(intentScopeKey(target)) ?? 0;
  const snapshotVersions = () => new Map(versions);
  const send: Send = (sent, captured) => {
    if (sent.length) void store.send(sent, captured).catch(() => {});
  };
  const tagsYou = (id: string) => {
    const found = event(id);
    return !!found && tagsViewer(found, viewer);
  };
  return Object.freeze<UnreadCapability>({
    ...base,
    ...(display === "relay" ? rowViews(base, rows, store, projection) : {}),
    reading: relayReading(base, intents, send, tagsYou),
    ...readMarks(base, intents, send),
    ...rowMarks(
      base,
      rows,
      store,
      intents,
      send,
      touchScope,
      scopeVersion,
      snapshotVersions,
    ),
  });
}
