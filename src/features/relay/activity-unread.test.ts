import { afterEach, expect, test, vi } from "vitest";
import type { ReadIntent } from "./activity-api";
import { createActivityUnread, liveMessage } from "./activity-unread";
import {
  applied,
  CHANNEL,
  conversationRow,
  createTestStore,
  disposeStores,
  DM,
  hex,
  memoryStorage,
  scriptedRelay,
  threadRow,
  totals,
} from "./activity-relay-fixture";
import type { RelayEvent } from "./events";
import { hasUnread, type InboxItem, type InboxSnapshot } from "./inbox";
import { keypair, message } from "./testing";
import {
  rowUnread,
  type UnreadCapability,
  type UnreadSnapshot,
} from "./unread";

afterEach(() => {
  disposeStores();
  vi.useRealTimers();
});

const me = keypair();
const peer = keypair();
const ROOT_A = hex("1");
const ROOT_B = hex("2");

const inboxItem = (channelId: string, rootId?: string) =>
  ({
    id: rootId ?? channelId,
    channelId,
    target: rootId
      ? { kind: "thread", channelId, rootId }
      : { kind: "channel", channelId },
    messageIds: [hex("e")],
    messages: [],
    unreadCount: 1,
    manual: false,
  }) as unknown as InboxItem;

/** The Inbox items Activity counts as unread. */
const unreadIds = (unread: UnreadCapability) =>
  unread
    .inbox()
    .items.filter(hasUnread)
    .map((item) => item.id);

/** NIP-RS with one unread channel, two threads and an Inbox of three. */
function nipRs() {
  const inbox: InboxSnapshot = {
    status: "ready",
    freshness: "observed",
    items: [inboxItem(CHANNEL), inboxItem(CHANNEL, ROOT_A), inboxItem(DM)],
  };
  const snapshots = new Map<string, UnreadSnapshot>();
  const ok = async () => ({
    operationId: "op",
    durability: "saved",
    sync: "pending",
  });
  return {
    inbox: () => inbox,
    subscribeInbox: () => () => {},
    snapshot: (target: { channelId: string }) => {
      let snapshot = snapshots.get(target.channelId);
      if (!snapshot) {
        snapshot = {
          target: { kind: "channel", channelId: target.channelId },
          observedCount: 3,
          attentionCount: 1,
          coverage: "observed",
          freshness: "observed",
          manual: "none",
          latestMessage: { id: hex("f"), createdAt: 9 },
        };
        snapshots.set(target.channelId, snapshot);
      }
      return snapshot;
    },
    subscribe: () => () => {},
    activity: (channelId: string) => ({
      channelId,
      coverage: "observed",
      freshness: "observed",
      items: [ROOT_A, ROOT_B].map((rootId) => ({
        channelId,
        rootId,
        unreadCount: 1,
      })),
    }),
    subscribeActivity: () => () => {},
    reading: () => ({
      view() {},
      observe: async (ids: readonly string[]) => ids,
      catchUp: async () => true,
      dispose() {},
    }),
    markChannelRead: vi.fn(ok),
    markTimelineRead: vi.fn(ok),
    markAllChannelsRead: vi.fn(async () => []),
    markUnreadLocal: vi.fn(ok),
    markThrough: vi.fn(ok),
    enterChannel: vi.fn(async () => {}),
  } as unknown as UnreadCapability;
}

type WireIntent = {
  type: string;
  target: { channel_id: string; root_id?: string };
  message_id?: string;
};

const ROWS = [
  conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
  conversationRow(DM, { kind: "dm", unread: true, preview: hex("c") }),
  threadRow(ROOT_A, CHANNEL, { unread: false }),
  threadRow(ROOT_B, CHANNEL, { unread: true, preview: hex("b") }),
];

/** The real store over a scripted relay: every write is answered `applied`,
 * and `sent` is the intents of each request the relay received. */
async function setup(
  events: RelayEvent[] = [],
  rows: unknown[] = ROWS,
  answer: Record<string, unknown>[] = [],
  saved?: unknown,
  carried = true,
) {
  const relay = scriptedRelay();
  relay.read({
    rows,
    totals: totals({ dm: 1, thread: 1 }),
    next: null,
    marker: "1.0",
  });
  for (let i = 0; i < 8; i++)
    relay.read({ rows: [], totals: null, marker: `1.${i + 1}` });
  const request = relay.host.request;
  const waiting: { count: number; go: () => void }[] = [];
  relay.host.request = (path, body, signal) => {
    const intents = (body as { intents?: unknown[] } | undefined)?.intents;
    if (intents) relay.write(applied(intents.length, answer));
    const response = request(path, body, signal);
    for (const wait of waiting)
      if (relay.writes().length >= wait.count) wait.go();
    return response;
  };
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(saved),
    carried,
    nipRsSettled: true,
  });
  if (carried) store.settleCarryover();
  const base = nipRs();
  const byId = new Map(events.map((event) => [event.id, event]));
  const unread = createActivityUnread({
    base,
    store,
    viewer: me.pubkey,
    event: (id) => byId.get(id),
  });
  return {
    relay,
    store,
    base,
    unread,
    event: byId,
    get sent(): ReadIntent[][] {
      return relay.writes().map(
        (request) =>
          (request.body as { intents: WireIntent[] }).intents.map((intent) => ({
            type: intent.type,
            target: {
              channelId: intent.target.channel_id,
              ...(intent.target.root_id
                ? { rootId: intent.target.root_id }
                : {}),
            },
            ...(intent.message_id ? { messageId: intent.message_id } : {}),
          })) as ReadIntent[],
      );
    },
    loaded: () => store.sync(),
    /** Resolves once the relay has received `count` writes. */
    written: (count: number) =>
      relay.writes().length >= count
        ? Promise.resolve()
        : new Promise<void>((go) => waiting.push({ count, go })),
  };
}

test("reading an older message while scrolled up leaves the row's newer message unread", async () => {
  // The unread row shows hex("a") at 1796742805; the reader reads an earlier
  // message.
  const older = message(peer, CHANNEL, "earlier", 1796742700);
  const unreadRow = conversationRow(CHANNEL, {
    unread: true,
    preview: hex("a"),
  });
  // The relay answers the older mark with the row, still unread.
  const h = await setup([older], [unreadRow], [unreadRow]);
  await h.loaded();
  await h.unread.markTimelineRead(CHANNEL, [older.id]);
  expect(h.sent).toEqual([
    [
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: older.id,
      },
    ],
  ]);
  await h.store.whenFlushed();
  expect(h.store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);
});

test("before the list loads, NIP-RS answers unchanged", async () => {
  const h = await setup();
  expect(h.unread.inbox()).toBe(h.base.inbox());
  expect(h.unread.snapshot({ kind: "channel", channelId: CHANNEL })).toBe(
    h.base.snapshot({ kind: "channel", channelId: CHANNEL }),
  );
});

test("rows read on the relay show read in the Inbox and leave the thread list", async () => {
  const h = await setup();
  await h.loaded();
  // Read conversations stay, so Activity → All lists them and its own filter
  // decides what Unread only shows.
  expect(h.unread.inbox().items.map((item) => item.id)).toEqual([
    CHANNEL,
    ROOT_A,
    DM,
  ]);
  expect(unreadIds(h.unread)).toEqual([DM]);
  expect(h.unread.activity(CHANNEL).items?.map((item) => item.rootId)).toEqual([
    ROOT_B,
  ]);
  // The same snapshot until something changes.
  expect(h.unread.inbox()).toBe(h.unread.inbox());
  const channel = { kind: "channel", channelId: CHANNEL } as const;
  expect(h.unread.snapshot(channel)).toBe(h.unread.snapshot(channel));
  // The timeline is read on the relay, whatever local evidence shows.
  expect(h.unread.snapshot(channel).row).toMatchObject({
    observedCount: 0,
    attentionCount: 0,
    markedCount: 0,
  });
});

test("reading a selected DM keeps it in the Inbox, shown read, with Mark as unread to offer", async () => {
  const h = await setup(
    [],
    [conversationRow(DM, { kind: "dm", unread: true, preview: hex("c") })],
  );
  const dmItem = { ...inboxItem(DM), messageIds: [hex("c")], unreadCount: 2 };
  const unreadDm = {
    ...dmItem,
    manual: true,
    moreUnread: { count: 1, senders: [] },
    mention: { ...dmItem, unreadCount: 1 },
  } as unknown as InboxItem;
  vi.spyOn(h.base, "inbox").mockReturnValue({
    status: "ready",
    freshness: "observed",
    items: [unreadDm],
  });
  await h.loaded();
  expect(unreadIds(h.unread)).toEqual([DM]);
  await h.unread.markChannelRead(DM);
  // The relay lists it read: it stays in Activity, shown read with its
  // mention projection, so the page's selection and Mark as unread still
  // find it and its Unread-only filter keeps only what is unread.
  const [item] = h.unread.inbox().items;
  expect(item).toMatchObject({
    id: DM,
    unreadCount: 0,
    manual: false,
    mention: { unreadCount: 0 },
  });
  expect(item).not.toHaveProperty("moreUnread");
  expect(unreadIds(h.unread)).toEqual([]);
});

test("a DM the relay lists unread shows unread, and one it lists read shows read, whatever local evidence says", async () => {
  const OTHER_DM = "5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
  const h = await setup(
    [],
    [
      conversationRow(DM, { kind: "dm", unread: true }),
      conversationRow(OTHER_DM, { kind: "dm", unread: false }),
    ],
  );
  const dmItem = (channelId: string, unreadCount: number, manual = false) =>
    ({ ...inboxItem(channelId), unreadCount, manual }) as InboxItem;
  vi.spyOn(h.base, "inbox").mockReturnValue({
    status: "ready",
    freshness: "observed",
    // Flagged on another device: this one has it read, and no mark.
    items: [dmItem(DM, 0), dmItem(OTHER_DM, 2, true)],
  });
  await h.loaded();
  expect(unreadIds(h.unread)).toEqual([DM]);
  expect(h.unread.inbox().items.map((item) => item.id)).toEqual([DM, OTHER_DM]);
});

test("live messages count only the relay's eligible kinds", () => {
  const event = message(peer, CHANNEL, "hello", 5);
  expect(liveMessage(event, me.pubkey)?.channelId).toBe(CHANNEL);
  for (const kind of [40002, 45001, 45003])
    expect(liveMessage({ ...event, kind }, me.pubkey)).toBeDefined();
  // A diff message (40008) is not activity on the relay.
  expect(liveMessage({ ...event, kind: 40008 }, me.pubkey)).toBeUndefined();
});

test("a muted channel with a mention for you stays bold", async () => {
  const h = await setup(
    [],
    [conversationRow(CHANNEL, { unread: false, muted: true })],
  );
  await h.loaded();
  const channel = { kind: "channel", channelId: CHANNEL } as const;
  const snapshot = h.unread.snapshot(channel);
  expect(snapshot.row).toMatchObject({ observedCount: 3, attentionCount: 1 });
  expect(rowUnread(snapshot, false, true)).toBe(true);
});

test("a channel read marks its timeline and its unread threads", async () => {
  const h = await setup();
  await h.loaded();
  await h.unread.markChannelRead(CHANNEL);
  expect(h.sent).toEqual([
    [
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: hex("a"),
      },
      {
        type: "mark_through",
        target: { channelId: CHANNEL, rootId: ROOT_B },
        messageId: hex("b"),
      },
    ],
  ]);
});

test("mark all read sends one mark per unread row", async () => {
  const h = await setup();
  await h.loaded();
  await h.unread.markAllChannelsRead();
  expect(h.sent[0]?.map((intent) => intent.target)).toEqual([
    { channelId: DM },
    { channelId: CHANNEL, rootId: ROOT_B },
  ]);
});

test("mark all read in one workspace leaves the other workspaces unread and unwritten", async () => {
  const h = await setup();
  await h.loaded();
  const workspace = new Set([CHANNEL]);
  await h.unread.markAllChannelsRead(workspace);
  // The DM is unread on the relay but outside the workspace: no mark, and
  // the local sweep is told to leave it.
  expect(h.base.markAllChannelsRead).toHaveBeenCalledWith(workspace);
  expect(h.sent[0]?.map((intent) => intent.target)).toEqual([
    { channelId: CHANNEL, rootId: ROOT_B },
  ]);
});

test("single-message Mark as unread stays on this device and sends nothing to the relay", async () => {
  const reply = message(peer, CHANNEL, "reply", 5, [
    ["e", ROOT_A, "", "root"],
    ["e", ROOT_A, "", "reply"],
  ]);
  const h = await setup([reply]);
  await h.loaded();
  await h.unread.markUnreadLocal({
    kind: "message",
    channelId: CHANNEL,
    messageId: reply.id,
  });
  expect(h.sent).toEqual([]);
  expect(h.base.markUnreadLocal).toHaveBeenCalled();
});

test("Mark as unread on a channel is sent to the relay", async () => {
  const h = await setup();
  await h.loaded();
  await h.unread.markUnreadLocal({ kind: "channel", channelId: CHANNEL });
  expect(h.sent).toEqual([
    [{ type: "mark_unread", target: { channelId: CHANNEL } }],
  ]);
});

test("dwell reads only messages that tag you; bottom dwell marks through", async () => {
  const plain = message(peer, CHANNEL, "hello", 5);
  const mention = message(peer, CHANNEL, "hi", 6, [["p", me.pubkey]]);
  const h = await setup(
    [plain, mention],
    [conversationRow(CHANNEL, { unread: true, preview: mention.id })],
  );
  await h.loaded();
  const reading = h.unread.reading(CHANNEL);
  await reading.observe([plain.id, mention.id]);
  await reading.catchUp(mention.id);
  await vi.waitFor(() => expect(h.sent).toHaveLength(2));
  expect(h.sent).toEqual([
    [
      {
        type: "mark_read",
        target: { channelId: CHANNEL },
        messageId: mention.id,
      },
    ],
    [
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: mention.id,
      },
    ],
  ]);
});

test("entering a channel sends nothing", async () => {
  const h = await setup();
  await h.loaded();
  await h.unread.enterChannel(CHANNEL, true);
  expect(h.sent).toEqual([]);
});

test("a dwell the lease declined sends nothing to the relay", async () => {
  const mention = message(peer, CHANNEL, "hi", 6, [["p", me.pubkey]]);
  const h = await setup([mention]);
  await h.loaded();
  // A Mark as unread during the dwell timer invalidated the lease.
  vi.spyOn(h.base, "reading").mockReturnValue({
    view() {},
    observe: async () => [],
    catchUp: async () => false,
    dispose() {},
  });
  const reading = h.unread.reading(CHANNEL);
  await reading.observe([mention.id]);
  await reading.catchUp(mention.id);
  expect(h.sent).toEqual([]);
});

test("a channel's top-level fields follow its relay row too", async () => {
  const h = await setup();
  const local = h.base.snapshot.bind(h.base);
  // No local evidence for the DM, which the relay shows unread.
  vi.spyOn(h.base, "snapshot").mockImplementation((target) =>
    target.channelId === DM
      ? {
          ...local(target),
          observedCount: null,
          attentionCount: null,
          coverage: "unknown",
        }
      : local(target),
  );
  await h.loaded();
  // The timeline is read on the relay, though local evidence shows 3.
  expect(
    h.unread.snapshot({ kind: "channel", channelId: CHANNEL }),
  ).toMatchObject({ observedCount: 0, attentionCount: 0, manual: "none" });
  // Unread on the relay with no local evidence: Mark as read shows, Escape
  // stops there, and an archived DM appears.
  // Coverage stays local: the timeline's reading gate and the community
  // `known` check still wait for evidence of their own.
  expect(h.unread.snapshot({ kind: "channel", channelId: DM })).toMatchObject({
    observedCount: 1,
    coverage: "unknown",
  });
});

test("one unsubscribe leaves the same listener on its other targets", async () => {
  const h = await setup();
  await h.loaded();
  const listener = vi.fn();
  const stop = h.unread.subscribe(
    { kind: "channel", channelId: CHANNEL },
    listener,
  );
  h.unread.subscribe({ kind: "channel", channelId: DM }, listener);
  stop();
  const live = liveMessage(message(peer, CHANNEL, "hello", 50), me.pubkey);
  if (live) h.store.observe(live);
  expect(listener).toHaveBeenCalled();
});

test("display local keeps base UI reads while still sending dwell mark_read", async () => {
  const mention = message(peer, CHANNEL, "hi", 6, [["p", me.pubkey]]);
  const h = await setup(
    [mention],
    [conversationRow(CHANNEL, { unread: true, preview: mention.id })],
  );
  // Base NIP-RS reports CHANNEL as read, while the relay row is unread.
  const readSnapshot: UnreadSnapshot = {
    target: { kind: "channel", channelId: CHANNEL },
    observedCount: 0,
    attentionCount: 0,
    coverage: "observed",
    freshness: "observed",
    manual: "none",
  };
  vi.spyOn(h.base, "snapshot").mockReturnValue(readSnapshot);
  const shadow = createActivityUnread({
    base: h.base,
    store: h.store,
    viewer: me.pubkey,
    event: (id) => h.event.get(id),
    display: "local",
  });
  await h.loaded();
  expect(shadow.snapshot({ kind: "channel", channelId: CHANNEL })).toBe(
    readSnapshot,
  );
  expect(shadow.inbox()).toBe(h.base.inbox());
  expect(shadow.activity(CHANNEL)).toEqual(h.base.activity(CHANNEL));
  // Write side still forwards dwell marks to the relay store.
  await shadow.reading(CHANNEL).observe([mention.id]);
  await vi.waitFor(() => expect(h.sent).toHaveLength(1));
  expect(h.sent).toEqual([
    [
      {
        type: "mark_read",
        target: { channelId: CHANNEL },
        messageId: mention.id,
      },
    ],
  ]);
});

test("markAllChannelsRead captures previews at click time so a message arriving during local save stays unread", async () => {
  const msgA = message(peer, CHANNEL, "first", 10);
  const msgB = message(peer, CHANNEL, "second", 20);
  const h = await setup(
    [msgA],
    [conversationRow(CHANNEL, { unread: true, preview: msgA.id })],
  );
  await h.loaded();
  // Hold writes so the mark enters `store.held`, then flush with `applied` and no echoed rows.
  h.store.setCarried(false);

  let releaseLocal!: () => void;
  vi.spyOn(h.base, "markAllChannelsRead").mockImplementation(
    () =>
      new Promise((resolve) => {
        releaseLocal = () => resolve({} as never);
      }),
  );

  const sweep = h.unread.markAllChannelsRead();
  // Message B arrives while the local save is still pending.
  h.store.observe({
    channelId: CHANNEL,
    id: msgB.id,
    pubkey: peer.pubkey,
    createdAt: 20,
    own: false,
    broadcast: false,
    agents: false,
  });
  releaseLocal();
  await sweep;

  // Held view must NOT hide B behind the older click-time mark_through(A).
  expect(h.store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);

  // Even after the relay responds `applied` with no echoed rows, B stays unread.
  h.relay.write({ outcomes: ["applied"], rows: [] });
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.store.setCarried(true);
  await h.store.whenFlushed();
  expect(h.store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);
});

test("markAllChannelsRead skips scopes marked unread while the sweep is saving locally", async () => {
  const msgX = message(peer, CHANNEL, "x", 10);
  const msgY = message(peer, DM, "y", 11);
  const h = await setup(
    [msgX, msgY],
    [
      conversationRow(CHANNEL, { unread: true, preview: msgX.id }),
      conversationRow(DM, { kind: "dm", unread: true, preview: msgY.id }),
    ],
  );
  await h.loaded();

  let releaseSweep!: () => void;
  vi.spyOn(h.base, "markAllChannelsRead").mockImplementation(
    () =>
      new Promise((resolve) => {
        releaseSweep = () => resolve({} as never);
      }),
  );
  vi.spyOn(h.base, "markUnreadLocal").mockResolvedValue({} as never);

  const sweep = h.unread.markAllChannelsRead();
  // While the sweep is awaiting local saves, the user manually marks CHANNEL unread.
  await h.unread.markUnreadLocal({ kind: "channel", channelId: CHANNEL });
  releaseSweep();
  await sweep;
  await h.store.whenFlushed();

  // Relay must receive mark_unread(CHANNEL) and mark_through(DM), NEVER the superseded mark_through(CHANNEL).
  expect(h.sent).toEqual([
    [{ type: "mark_unread", target: { channelId: CHANNEL } }],
    [
      {
        type: "mark_through",
        target: { channelId: DM },
        messageId: msgY.id,
      },
    ],
  ]);
  expect(h.store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);
  expect(h.store.snapshot().rows.get(`dm:${DM}`)?.unread).toBe(false);
});

test("ordinary non-broadcast DM thread reply stays unread in Activity when the DM row is read and the thread row is unread", async () => {
  const dmRoot = message(me, DM, "root", 10);
  const dmReply = message(peer, DM, "reply in dm thread", 20, [
    ["e", dmRoot.id, "", "reply"],
  ]);
  const h = await setup(
    [dmRoot, dmReply],
    [
      conversationRow(DM, { kind: "dm", unread: false, preview: dmRoot.id }),
      {
        kind: "thread",
        id: dmRoot.id,
        channel_id: DM,
        root_id: dmRoot.id,
        at: 20,
        preview: { id: dmReply.id, pubkey: peer.pubkey, created_at: 20 },
        unread: true,
        state: "default",
      },
    ],
  );
  await h.loaded();
  const dmItem = h.unread.inbox().items.find((item) => item.channelId === DM);
  expect(dmItem).toBeDefined();
  expect(dmItem?.unreadCount).toBeGreaterThan(0);
});

test("reading lease defaults fail closed when base returns undefined", async () => {
  const mention = message(peer, CHANNEL, "ping", 1796742805, [
    ["p", me.pubkey],
  ]);
  const h = await setup([mention]);
  await h.loaded();
  vi.spyOn(h.base, "reading").mockReturnValue({
    view() {},
    observe: async () => undefined,
    catchUp: async () => undefined,
    dispose() {},
  } as unknown as ReturnType<UnreadCapability["reading"]>);

  const handle = h.unread.reading(CHANNEL);
  expect(await handle.observe([mention.id])).toEqual([]);
  expect(await handle.catchUp(mention.id)).toBe(false);
  expect(h.sent).toEqual([]);
});

test("markTimelineRead sends every distinct known anchor so future-dated created_at cannot hide a later arrival", async () => {
  const futureSkewed = message(peer, CHANNEL, "future clock", 1796743400);
  const laterArrival = message(peer, CHANNEL, "honest clock", 1796742805);
  const h = await setup([futureSkewed, laterArrival]);
  await h.loaded();

  await h.unread.markTimelineRead(CHANNEL, [
    futureSkewed.id,
    laterArrival.id,
    futureSkewed.id,
  ]);

  expect(h.sent).toEqual([
    [
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: futureSkewed.id,
      },
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: laterArrival.id,
      },
    ],
  ]);
});

test("markTimelineRead bounds a 152-message batch to the 4 newest anchors", async () => {
  const many = Array.from({ length: 152 }, (_, i) =>
    message(peer, CHANNEL, `m-${i}`, 1796742800 + i),
  );
  const h = await setup(many);
  await h.loaded();
  await h.unread.markTimelineRead(
    CHANNEL,
    many.map((m) => m.id),
  );
  expect(
    h.sent[0]?.map((intent) => ("messageId" in intent ? intent.messageId : "")),
  ).toEqual(
    many
      .slice(-4)
      .reverse()
      .map((m) => m.id),
  );
});

test("markTimelineRead always sends the relay row's preview, even behind 4 fast-clock messages", async () => {
  const honestLatest = message(peer, CHANNEL, "honest latest", 1796742805);
  const skewed = Array.from({ length: 4 }, (_, i) =>
    message(peer, CHANNEL, `fast-${i}`, 1796743400 + i),
  );
  const h = await setup(
    [...skewed, honestLatest],
    [conversationRow(CHANNEL, { unread: true, preview: honestLatest.id })],
  );
  await h.loaded();
  await h.unread.markTimelineRead(CHANNEL, [
    ...skewed.map((m) => m.id),
    honestLatest.id,
  ]);
  expect(h.sent[0]).toHaveLength(4);
  expect(
    h.sent[0]?.map((intent) => ("messageId" in intent ? intent.messageId : "")),
  ).toContain(honestLatest.id);
});

test("Mark all as read on a cold list returns at once, then sends the relay marks once the list loads", async () => {
  const h = await setup();
  expect(h.store.relayStatus).toBe("empty");
  await h.unread.markAllChannelsRead();
  await h.written(1);
  expect(h.sent[0]?.map((intent) => intent.target)).toEqual([
    { channelId: DM },
    { channelId: CHANNEL, rootId: ROOT_B },
  ]);
});

test("a row marked unread while the cold list loads is not swept by Mark all as read", async () => {
  const h = await setup();
  const request = h.relay.host.request;
  let firstReadStarted = () => {};
  const started = new Promise<void>((go) => {
    firstReadStarted = go;
  });
  let releaseFirstRead = () => {};
  const gate = new Promise<void>((go) => {
    releaseFirstRead = go;
  });
  let held = false;
  h.relay.host.request = async (path, body, signal) => {
    if (body === undefined && !held) {
      held = true;
      firstReadStarted();
      await gate;
    }
    return request(path, body, signal);
  };
  await h.unread.markAllChannelsRead();
  await started;
  await h.unread.markUnreadLocal({ kind: "channel", channelId: DM });
  releaseFirstRead();
  await h.written(2);
  expect(h.sent[0]).toEqual([
    { type: "mark_unread", target: { channelId: DM } },
  ]);
  expect(h.sent[1]?.map((intent) => intent.target)).toEqual([
    { channelId: CHANNEL, rootId: ROOT_B },
  ]);
});

test("a cold Mark all as read leaves a row from the click's second unread", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_500);
  const freshDmRow = {
    ...conversationRow(DM, { kind: "dm", unread: true, preview: hex("d") }),
    at: 1_800_000_000,
  };
  const h = await setup(
    [],
    [
      freshDmRow,
      threadRow(ROOT_B, CHANNEL, { unread: true, preview: hex("b") }),
    ],
  );
  await h.unread.markAllChannelsRead();
  await h.written(1);
  expect(h.sent[0]?.map((intent) => intent.target)).toEqual([
    { channelId: CHANNEL, rootId: ROOT_B },
  ]);
});

test("a Mark all as read on a list only hydrated from cache waits for a fresh read", async () => {
  // The cached list shows the DM read; the relay has it unread.
  const savedDm = conversationRow(DM, { kind: "dm", unread: false });
  const h = await setup(
    [],
    [conversationRow(DM, { kind: "dm", unread: true, preview: hex("d") })],
    [],
    { v: 1, marker: "0.9", rows: [savedDm], totals: totals({ dm: 0 }) },
  );
  expect(h.store.snapshot().status).toBe("ready");
  await h.unread.markAllChannelsRead();
  await h.written(1);
  expect(h.sent[0]).toEqual([
    { type: "mark_through", target: { channelId: DM }, messageId: hex("d") },
  ]);
});

test("a Mark all as read during carryover also marks rows the carry may make unread", async () => {
  // The relay row is read, but NIP-RS still has the DM unread, so carryover
  // will carry it; the click's mark must land after that carry.
  const h = await setup(
    [],
    [conversationRow(DM, { kind: "dm", unread: false, preview: hex("d") })],
    [],
    undefined,
    false,
  );
  await h.loaded();
  await h.unread.markAllChannelsRead();
  expect(h.relay.writes()).toHaveLength(0);
  expect(h.store.heldCount).toBe(1);
  h.store.settleCarryover(new Set([`${DM}/`]), h.store.heldCursor - 1);
  await h.written(1);
  expect(h.sent[0]).toEqual([
    { type: "mark_through", target: { channelId: DM }, messageId: hex("d") },
  ]);
});
