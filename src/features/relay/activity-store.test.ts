import { afterEach, expect, test, vi } from "vitest";
import { bindRelayActivity, FOCUS_SYNC_FLOOR_MS } from "./activity-binding";
import {
  createActivityStore,
  HELD_MAX_AGE_MS,
  LIST_MAX_ROWS,
  MAX_HELD_ATTEMPTS,
  MAX_HELD_INTENTS,
  POST_WRITE_SYNC_DEBOUNCE_MS,
  WRITE_COALESCE_MS,
} from "./activity-store";
import {
  activityCacheUsage,
  browserActivityStorage,
  forgetActivityList,
  purgeActivityStorage,
} from "./activity-storage";
import { relayPartition } from "./partition";
import { purgeRelayCache, purgeRelayPartition } from "./partition-purge";
import {
  applied,
  CHANNEL,
  conversationRow,
  createTestStore,
  disposeStores,
  DM,
  firstPage,
  hex,
  holdWrites,
  loaded,
  memoryStorage,
  OTHER,
  ME,
  ROOT,
  scriptedRelay,
  threadRow,
  totals,
} from "./activity-relay-fixture";

afterEach(() => {
  disposeStores();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a first page fills the list, and a restart reads since its saved marker", async () => {
  const { relay, storage, store } = loaded();
  await store.sync();
  expect(relay.reads().map((request) => request.path)).toEqual([
    "/me/activity?limit=500",
  ]);
  expect(store.snapshot().status).toBe("ready");
  expect(store.snapshot().rows.size).toBe(2);

  const again = scriptedRelay();
  again.read({ rows: [], totals: null, marker: "101.0" });
  const restarted = createTestStore({ host: again.host, storage });
  // Cold start shows the saved rows before any read.
  expect(restarted.snapshot().status).toBe("ready");
  expect(restarted.snapshot().totals).toEqual(
    totals({ channel: 1, thread: 1 }),
  );
  await restarted.sync();
  expect(again.reads().map((request) => request.path)).toEqual([
    "/me/activity?since=100.5",
  ]);
  // Null totals keep the last ones.
  expect(restarted.snapshot().totals).toEqual(
    totals({ channel: 1, thread: 1 }),
  );
});

test("the first-page fill follows next and keeps the first page's marker and totals", async () => {
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL)], { next: "cursor1" }));
  relay.read({
    rows: [conversationRow(DM, { kind: "dm" })],
    next: null,
    marker: "200.0",
  });
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
  });
  await store.sync();
  expect(relay.reads().map((request) => request.path)).toEqual([
    "/me/activity?limit=500",
    "/me/activity?limit=500&before=cursor1",
  ]);
  expect(store.snapshot().rows.size).toBe(2);
  expect(store.snapshot().totals?.channel).toBe(1);
});

test("reset discards the list and reads page one again", async () => {
  const { relay, store } = loaded();
  await store.sync();
  relay.read({ rows: [], reset: true, marker: null });
  relay.read(
    firstPage([conversationRow(DM, { kind: "dm" })], { marker: "300.0" }),
  );
  await store.sync();
  expect([...store.snapshot().rows.keys()]).toEqual([`dm:${DM}`]);
});

test("a removed conversation drops its threads with it", async () => {
  const { relay, store } = loaded();
  await store.sync();
  relay.read({
    rows: [],
    removed: [{ kind: "channel", id: CHANNEL }],
    totals: totals(),
    marker: "101.0",
  });
  await store.sync();
  expect(store.snapshot().rows.size).toBe(0);
  expect(store.snapshot().totals).toEqual(totals());
});

test("a failed read keeps the last rows, marks them stale and waits out Retry-After", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const { relay, store } = loaded();
  await store.sync();
  relay.read({}, { status: 429, headers: { "retry-after": "30" } });
  await store.sync();
  expect(store.snapshot().status).toBe("stale");
  expect(store.snapshot().rows.size).toBe(2);
  // Inside the window nothing is read.
  await store.sync();
  expect(relay.reads()).toHaveLength(2);
  relay.read({ rows: [], marker: "102.0" });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(relay.reads()).toHaveLength(3);
  expect(store.snapshot().status).toBe("ready");
});

test("a retry timer that fires before the clock reaches its time still reads", async () => {
  vi.useFakeTimers();
  const relay = scriptedRelay();
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    // The clock never moves, so the retry always lands "early".
    now: () => 0,
    random: () => 1,
  });
  await store.sync();
  expect(store.snapshot().status).toBe("empty");
  relay.read(firstPage([conversationRow(CHANNEL)]));
  await vi.advanceTimersByTimeAsync(1000);
  expect(store.snapshot().status).toBe("ready");
});

test("a malformed page fails the read rather than moving the marker", async () => {
  const { relay, store, storage } = loaded();
  await store.sync();
  relay.read({ rows: [{ kind: "channel", id: CHANNEL }], marker: "999.0" });
  await store.sync();
  expect(store.snapshot().status).toBe("stale");
  expect((storage.value as { marker: string }).marker).toBe("100.5");
});

test("a huge Retry-After waits at most an hour", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const { relay, store } = loaded();
  await store.sync();
  relay.read({}, { status: 429, headers: { "retry-after": "3000000" } });
  await store.sync();
  await vi.advanceTimersByTimeAsync(1000);
  expect(relay.reads()).toHaveLength(2);
  relay.read({ rows: [], marker: "102.0" });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(relay.reads()).toHaveLength(3);
});

const row = (
  store: { snapshot(): { rows: ReadonlyMap<string, unknown> } },
  key: string,
) =>
  store.snapshot().rows.get(key) as
    | { unread: boolean; muted: boolean }
    | undefined;

const through = (channelId: string, messageId = hex("a")) =>
  ({ type: "mark_through", target: { channelId }, messageId }) as const;

test("a mark shows at once, and the row the relay answers with stands", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)]);
  await store.sync();
  const held = holdWrites(relay);
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  const sending = store.send([through(CHANNEL)]);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);
  await vi.waitFor(() => expect(held.waiting()).toBe(true));
  held.release();
  await sending;
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
});

/** A store whose first read listed `rows`, with marks still held. */
async function holding(rows = [conversationRow(CHANNEL)]) {
  const relay = scriptedRelay();
  const storage = memoryStorage();
  relay.read(firstPage(rows));
  const store = createTestStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  await store.sync();
  return { relay, storage, store };
}

/** Each request's intent types, in the order sent. */
const intentTypes = (relay: ReturnType<typeof scriptedRelay>) =>
  relay
    .writes()
    .map((request) =>
      (request.body as { intents: { type: string }[] }).intents.map(
        (intent) => intent.type,
      ),
    );

test("marks wait until the carryover settles, then go out in the order asked", async () => {
  const { relay, store } = await holding();
  relay.write(applied(1));
  relay.write(applied(1));
  await store.send([through(CHANNEL)]);
  // Shown at once, but nothing reaches the relay: its first mark would close
  // the account's carryover.
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);
  await store.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  expect(relay.writes()).toEqual([]);
  store.settleCarryover();
  await vi.waitFor(() =>
    expect(intentTypes(relay)).toEqual([["mark_through"], ["mark_unread"]]),
  );
});

test("a held mark stays shown over a read, and only the relay's row is saved", async () => {
  const { relay, storage, store } = await holding();
  const saved = () =>
    (storage.value as { rows: { id: string; unread: boolean }[] }).rows.find(
      (entry) => entry.id === CHANNEL,
    )?.unread;
  await store.send([through(CHANNEL)]);
  // A read that leaves the row alone saves the relay's copy: a quit now
  // leaves nothing on disk the relay does not hold.
  relay.read({ rows: [], marker: "101.0" });
  await store.sync();
  expect(saved()).toBe(true);
  // A read that lists the row unread does not undo the mark.
  relay.read({ rows: [conversationRow(CHANNEL)], marker: "102.0" });
  await store.sync();
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(saved()).toBe(true);
});

test("a held mark does not hide a newer message, live or from a read", async () => {
  const { relay, store } = await holding([
    conversationRow(CHANNEL),
    conversationRow(DM, { kind: "dm" }),
  ]);
  await store.send([through(CHANNEL), through(DM)]);
  store.observe({ ...message, id: hex("e") });
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  relay.read({
    rows: [conversationRow(DM, { kind: "dm", preview: hex("f") })],
    marker: "101.0",
  });
  await store.sync();
  expect(row(store, `dm:${DM}`)?.unread).toBe(true);
});

test("clear drops held marks, so the carryover sends none of them", async () => {
  const { relay, store } = await holding();
  await store.send([through(CHANNEL)]);
  store.clear();
  store.settleCarryover();
  relay.write(applied(1));
  await store.send([through(DM)]);
  expect(relay.writes().map((request) => request.body)).toEqual([
    {
      intents: [
        {
          type: "mark_through",
          target: { channel_id: DM },
          message_id: hex("a"),
        },
      ],
    },
  ]);
});

test("marks go out one request at a time, in the order asked", async () => {
  const { relay, store } = loaded([
    conversationRow(CHANNEL),
    conversationRow(DM, { kind: "dm" }),
  ]);
  await store.sync();
  const held = holdWrites(relay);
  relay.write(applied(1));
  relay.write(applied(1));
  const first = store.send([through(CHANNEL)]);
  const second = store.send([
    { type: "mark_unread", target: { channelId: CHANNEL } },
  ]);
  await vi.waitFor(() => expect(held.waiting()).toBe(true));
  // Only the first has been sent: the second waits for its answer.
  held.release();
  await vi.waitFor(() => expect(relay.writes()).toHaveLength(1));
  await vi.waitFor(() => expect(held.waiting()).toBe(true));
  expect(relay.writes()).toHaveLength(1);
  held.release();
  await Promise.all([first, second]);
  expect(
    relay
      .writes()
      .map(
        (request) =>
          (request.body as { intents: { type: string }[] }).intents[0]?.type,
      ),
  ).toEqual(["mark_through", "mark_unread"]);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
});

test.each([
  ["blocked", { outcomes: ["blocked"] }],
  ["invalid", { outcomes: ["invalid"] }],
])(
  "a mark the relay terminally rejected (%s) puts its row and totals back",
  async (_, answer) => {
    const { relay, store } = loaded([conversationRow(CHANNEL)]);
    await store.sync();
    relay.write(answer);
    await store.send([through(CHANNEL)]);
    expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
    expect(store.snapshot().totals?.channel).toBe(1);
    expect(store.heldCount).toBe(0);
  },
);

test("a write is followed by a since read for the totals it changed", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)]);
  await store.sync();
  relay.write(applied(1));
  relay.read({ rows: [], totals: totals({ thread: 1 }), marker: "101.0" });
  await store.send([through(CHANNEL)]);
  await vi.waitFor(() => expect(relay.reads()).toHaveLength(2));
  expect(relay.reads()[1]?.path).toBe("/me/activity?since=100.5");
});

test("more than 100 intents go in requests of 100", async () => {
  const { relay, store } = loaded();
  await store.sync();
  const intents = Array.from({ length: 150 }, () => through(CHANNEL));
  relay.write(applied(100));
  relay.write(applied(50));
  await store.send(intents);
  expect(
    relay
      .writes()
      .map(
        (request) => (request.body as { intents: unknown[] }).intents.length,
      ),
  ).toEqual([100, 50]);
});

test("a mark asked for before clear sends nothing after it", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)]);
  await store.sync();
  const held = holdWrites(relay);
  relay.write(applied(1));
  const first = store.send([through(CHANNEL)]);
  const second = store.send([through(DM)]);
  await vi.waitFor(() => expect(held.waiting()).toBe(true));
  store.clear();
  held.release();
  await Promise.all([first, second]);
  expect(relay.writes()).toHaveLength(1);
  expect(store.snapshot().rows.size).toBe(0);
});

test("a mark for a row the list does not have is still sent", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)]);
  await store.sync();
  relay.write(applied(1));
  await store.send([through(DM)]);
  expect(relay.writes()).toHaveLength(1);
});

const message = {
  channelId: CHANNEL,
  id: hex("c"),
  pubkey: OTHER,
  createdAt: 1796742900,
  broadcast: false,
  agents: false,
  own: false,
};

test("a live message follows the contract's rule for each row", async () => {
  const { store } = loaded([
    conversationRow(CHANNEL, { unread: false }),
    threadRow(ROOT, CHANNEL, { unread: false }),
  ]);
  await store.sync();
  // An agents-only reply moves its thread, never its conversation.
  store.observe({ ...message, rootId: ROOT, agents: true });
  expect(row(store, `thread:${ROOT}`)?.unread).toBe(true);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  // A top-level message makes the conversation unread; your own reads it.
  store.observe(message);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  store.observe({ ...message, id: hex("e"), pubkey: ME, own: true });
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
});

test("a live message never makes a muted row unread, though it moves its preview", async () => {
  const { store } = loaded([
    conversationRow(CHANNEL, { unread: false, muted: true }),
  ]);
  await store.sync();
  store.observe(message);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  const preview = (
    store.snapshot().rows.get(`channel:${CHANNEL}`) as {
      preview: { id: string };
    }
  ).preview;
  expect(preview.id).toBe(hex("c"));
});

test("a broadcast reply makes its conversation unread, as well as its thread", async () => {
  const { store } = loaded([
    conversationRow(CHANNEL, { unread: false }),
    threadRow(ROOT, CHANNEL, { unread: false }),
  ]);
  await store.sync();
  store.observe({ ...message, rootId: ROOT, broadcast: true });
  expect(row(store, `thread:${ROOT}`)?.unread).toBe(true);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
});

test("a plain reply leaves its conversation alone", async () => {
  const { store } = loaded([
    conversationRow(CHANNEL, { unread: false }),
    threadRow(ROOT, CHANNEL, { unread: false }),
  ]);
  await store.sync();
  store.observe({ ...message, rootId: ROOT });
  expect(row(store, `thread:${ROOT}`)?.unread).toBe(true);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
});

test("an agents-only top-level message leaves its conversation alone", async () => {
  const { store } = loaded([conversationRow(CHANNEL, { unread: false })]);
  await store.sync();
  store.observe({ ...message, agents: true });
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
});

test("clear forgets the list, drops a read in flight, and the next read is page one", async () => {
  const { relay, store, storage } = loaded();
  await store.sync();
  // A `since` read from before the access change is still on its way.
  relay.read({ rows: [conversationRow(DM, { kind: "dm" })], marker: "101.0" });
  const inFlight = store.sync();
  store.clear();
  expect(store.snapshot().rows.size).toBe(0);
  expect(storage.value).toBeUndefined();
  await inFlight;
  expect(store.snapshot().rows.size).toBe(0);
  expect(storage.value).toBeUndefined();
  relay.read(firstPage([conversationRow(OTHER)], { marker: "200.0" }));
  await store.sync();
  expect(relay.reads().map((request) => request.path)).toEqual([
    "/me/activity?limit=500",
    "/me/activity?since=100.5",
    "/me/activity?limit=500",
  ]);
  expect([...store.snapshot().rows.values()].map((r) => r.channelId)).toEqual([
    OTHER,
  ]);
  expect(storage.value).toMatchObject({ marker: "200.0" });
});

test("a corrupt saved list starts empty and reads page one", async () => {
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL)]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage({
      v: 1,
      marker: "1.0",
      rows: [{ kind: "channel" }],
    }),
  });
  expect(store.snapshot().status).toBe("empty");
  await store.sync();
  expect(relay.reads().map((request) => request.path)).toEqual([
    "/me/activity?limit=500",
  ]);
});

const stubStorage = (values: Map<string, string>) =>
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });

test("Clear cache and a partition erase forget the saved list", async () => {
  const values = new Map<string, string>();
  stubStorage(values);
  const origin = "wss://relay.example";
  const storage = browserActivityStorage(relayPartition(origin, ME));
  const save = () =>
    storage.save({
      v: 1,
      marker: "100.5",
      rows: [conversationRow(CHANNEL)],
      totals: totals({ channel: 1 }),
    });
  const only = (name: string) => (store: string, work: () => Promise<void>) =>
    store === name ? work() : Promise.resolve();
  save();
  expect(storage.load()).not.toBe(null);
  await purgeRelayCache(origin, ME, only("relay activity list"));
  expect(storage.load()).toBe(null);
  expect(values.size).toBe(0);
  // Signing out purges the cache stores too, this one among them.
  save();
  await purgeRelayPartition(origin, ME, only("relay activity list"));
  expect(values.size).toBe(0);
});

test("a full or blocked storage keeps the list in memory only", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("full");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  });
  const storage = browserActivityStorage("partition");
  expect(storage.load()).toBeUndefined();
  expect(() => storage.save({ v: 1 })).not.toThrow();
  expect(() => storage.clear()).not.toThrow();
});

test("writes are held with optimistic rows until both carried and nipRsSettled open, then flush in order <=100 per request", async () => {
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL), conversationRow(DM, { kind: "dm" })]),
  );
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
  });
  await store.sync();
  expect(store.writesOpen).toBe(false);

  // Queue 150 intents across two calls while held; send returns immediately without parking waiters.
  const firstBatch = Array.from({ length: 80 }, (_, index) =>
    through(CHANNEL, hex(index % 2 === 0 ? "a" : "b")),
  );
  const secondBatch = [
    ...Array.from({ length: 69 }, () => through(DM, hex("c"))),
    { type: "mark_unread" as const, target: { channelId: CHANNEL } },
  ];
  await store.send(firstBatch);
  await store.send(secondBatch);

  // Optimistic row state shows immediately while held.
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(row(store, `dm:${DM}`)?.unread).toBe(false);
  expect(store.heldCount).toBe(150);
  expect(relay.writes()).toEqual([]);

  // Opening only one gate still holds.
  store.setNipRsSettled(true);
  await Promise.resolve();
  expect(relay.writes()).toEqual([]);
  expect(store.heldCount).toBe(150);

  // Opening the second gate flushes in order, <=100 per request.
  relay.write(applied(100));
  relay.write(applied(50));
  relay.read({ rows: [], totals: null, marker: "101.0" });
  store.setCarried(true);
  await store.whenFlushed();

  expect(store.heldCount).toBe(0);
  expect(
    relay
      .writes()
      .map(
        (request) => (request.body as { intents: unknown[] }).intents.length,
      ),
  ).toEqual([100, 50]);
  const lastIntent = (
    relay.writes()[1]?.body as { intents: { type: string }[] } | undefined
  )?.intents.at(-1);
  expect(lastIntent?.type).toBe("mark_unread");
  store.dispose();
});

test("held marks never overwrite persisted relay state across a since read and restart", async () => {
  const { relay, storage, store } = loaded([conversationRow(CHANNEL)], {
    carried: false,
    nipRsSettled: false,
  });
  await store.sync();
  await store.send([through(CHANNEL)]);
  // Optimistic overlay shows read in memory while held.
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);

  // An empty since read with null totals persists only the confirmed list.
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await store.sync();
  expect(relay.writes()).toEqual([]);

  // Persisted relay list itself is untouched by optimistic held overlays.
  const listOnly = createTestStore({
    host: scriptedRelay().host,
    storage: { ...storage, flags: undefined, queue: undefined },
    carried: true,
    nipRsSettled: true,
  });
  expect(row(listOnly, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(listOnly.snapshot().totals?.channel).toBe(1);
  expect(listOnly.heldCount).toBe(0);

  // Restarting with persisted flags keeps held marks across a quit and flushes
  // them to the relay once carryover settles.
  const restartedRelay = scriptedRelay();
  restartedRelay.read({ rows: [], totals: null, marker: "100.7" });
  restartedRelay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false })]),
  );
  restartedRelay.read({ rows: [], totals: null, marker: "100.8" });
  const restarted = createTestStore({
    host: restartedRelay.host,
    storage,
    carried: false,
    nipRsSettled: false,
  });
  expect(restarted.heldCount).toBe(1);
  expect(row(restarted, `channel:${CHANNEL}`)?.unread).toBe(false);
  await restarted.sync();
  restarted.setNipRsSettled(true);
  restarted.settleCarryover();
  await restarted.whenFlushed();
  expect(restarted.heldCount).toBe(0);
  expect(restartedRelay.writes()).toHaveLength(1);
  expect(
    (
      restartedRelay.writes()[0]?.body as
        | { intents: { type: string }[] }
        | undefined
    )?.intents,
  ).toEqual([
    {
      type: "mark_through",
      target: { channel_id: CHANNEL },
      message_id: hex("a"),
    },
  ]);
});

test("persisted held marks keep only monotonic reads, coalesce writes, preserve peer pendingMutes, expire only at startup, and drop restored reads for carried scopes", async () => {
  let clock = 1_000_000;
  let queueSaves = 0;
  let flagSaves = 0;
  const baseStorage = memoryStorage();
  const storage = {
    ...baseStorage,
    flags: {
      load: () => baseStorage.flags.load(),
      save: (value: unknown) => {
        flagSaves++;
        return baseStorage.flags.save(value);
      },
    },
    queue: {
      load: () => baseStorage.queue.load(),
      save: (value: unknown) => {
        queueSaves++;
        return baseStorage.queue.save(value);
      },
    },
  };
  const relayA = scriptedRelay();
  relayA.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const storeA = createTestStore({
    host: relayA.host,
    storage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  await storeA.sync();

  // Burst of held sends coalesces into one queue-storage save without touching
  // flags storage, and `mark_unread` is persisted alongside read marks.
  queueSaves = 0;
  flagSaves = 0;
  void storeA.send([through(CHANNEL, hex("a"))]);
  void storeA.send([through(DM, hex("b"))]);
  void storeA.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  await Promise.resolve();
  expect(queueSaves).toBe(1);
  expect(flagSaves).toBe(0);

  // Window A records a pending mute; Window B saves a held read on the same
  // shared flag storage and MUST preserve Window A's pending mute (r4944506792).
  storeA.setPendingMute(CHANNEL, "muted");
  const storeB = createTestStore({
    host: scriptedRelay().host,
    storage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  expect(storeB.heldCount).toBe(3);
  await storeB.send([through(DM, hex("c"))]);
  const reloaded = createTestStore({
    host: scriptedRelay().host,
    storage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  expect(reloaded.pendingMutes.get(CHANNEL)).toBe("muted");
  expect(reloaded.heldCount).toBe(4);

  // Replay-after-carry P2: while held, mark channel read then unread, restart ->
  // carryover carries CHANNEL as unread and passes its scope to settleCarryover(),
  // dropping the startup-restored mark_through (and skipping the redundant
  // restored mark_unread since the relay row is already unread).
  const carryStorage = memoryStorage();
  const rCarry1 = scriptedRelay();
  rCarry1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sCarry1 = createTestStore({
    host: rCarry1.host,
    storage: carryStorage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  await sCarry1.sync();
  await sCarry1.send([through(CHANNEL, hex("a"))]);
  await sCarry1.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  sCarry1.dispose();

  const rCarry2 = scriptedRelay();
  rCarry2.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sCarry2 = createTestStore({
    host: rCarry2.host,
    storage: carryStorage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  await sCarry2.sync();
  expect(sCarry2.heldCount).toBe(2);
  sCarry2.setNipRsSettled(true);
  sCarry2.settleCarryover(new Set([`${CHANNEL}/`]));
  await sCarry2.whenFlushed();
  expect(sCarry2.heldCount).toBe(0);
  expect(rCarry2.writes()).toEqual([]);
  expect(row(sCarry2, `channel:${CHANNEL}`)?.unread).toBe(true);

  // In-session mark held > 24 h is NOT dropped (flushes when carryover opens),
  // whereas a startup-restored mark > 24 h old (or > 5 min in the future) is
  // dropped on load and counted in droppedHeldCount.
  const ageStorage = memoryStorage();
  const rAge = scriptedRelay();
  rAge.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const inSession = createTestStore({
    host: rAge.host,
    storage: ageStorage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  await inSession.sync();
  await inSession.send([through(CHANNEL, hex("a"))]);
  clock += HELD_MAX_AGE_MS + 60_000;
  // Another write in-session after 24 h must NOT drop the earlier in-session mark.
  await inSession.send([through(DM, hex("b"))]);
  rAge.write(applied(2, [conversationRow(CHANNEL, { unread: false })]));
  rAge.read({ rows: [], totals: null, marker: "100.7" });
  inSession.setNipRsSettled(true);
  inSession.settleCarryover();
  await inSession.whenFlushed();
  expect(inSession.droppedHeldCount).toBe(0);
  expect(
    (rAge.writes()[0]?.body as { intents: unknown[] } | undefined)?.intents,
  ).toHaveLength(2);

  // Startup expiry counts expired and future-dated (> 5 min) entries in droppedHeldCount,
  // and rejects IDs longer than 128 characters.
  const expiredStorage = memoryStorage(undefined, {
    v: 1,
    carried: false,
    mutesMoved: false,
    held: [
      {
        id: "old-1",
        intent: through(CHANNEL, hex("a")),
        at: 100,
        previewId: hex("a"),
        queuedAt: clock - HELD_MAX_AGE_MS - 1,
      },
      {
        id: "future-1",
        intent: through(CHANNEL, hex("a")),
        at: 100,
        previewId: hex("a"),
        queuedAt: clock + 10 * 60_000,
      },
      {
        id: "x".repeat(129),
        intent: through(CHANNEL, hex("a")),
        at: 100,
        previewId: hex("a"),
        queuedAt: clock,
      },
    ],
  });
  const expiredRestart = createTestStore({
    host: scriptedRelay().host,
    storage: expiredStorage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  expect(expiredRestart.heldCount).toBe(0);
  expect(expiredRestart.droppedHeldCount).toBe(2);
  // Expired/future entries were pruned from flag storage so a second restart
  // does not re-count them.
  expect(
    (expiredStorage.flagValue as { held?: unknown[] } | undefined)?.held,
  ).toBeUndefined();
  const secondRestart = createTestStore({
    host: scriptedRelay().host,
    storage: expiredStorage,
    now: () => clock,
    carried: false,
    nipRsSettled: false,
  });
  expect(secondRestart.heldCount).toBe(0);
  expect(secondRestart.droppedHeldCount).toBe(0);
});

test("clear drops held intents without sending them", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)], {
    carried: false,
    nipRsSettled: false,
  });
  await store.sync();
  await store.send([through(CHANNEL)]);
  expect(store.heldCount).toBe(1);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);

  store.clear();
  expect(store.heldCount).toBe(0);

  store.setNipRsSettled(true);
  store.setCarried(true);
  await store.whenFlushed();
  expect(relay.writes()).toEqual([]);
  store.dispose();
});

test("held queue caps at 1,000 intents, dropping the oldest and their optimistic overlay", async () => {
  const { relay, store } = loaded(
    [conversationRow(CHANNEL), conversationRow(DM, { kind: "dm" })],
    {
      carried: false,
      nipRsSettled: false,
    },
  );
  await store.sync();
  // First mark DM read, then queue 1,050 marks on CHANNEL so the DM mark is evicted.
  await store.send([through(DM)]);
  expect(row(store, `dm:${DM}`)?.unread).toBe(false);

  const total = MAX_HELD_INTENTS + 49;
  for (let index = 0; index < total; index++) {
    await store.send([through(CHANNEL, index.toString(16).padStart(64, "0"))]);
  }
  expect(store.heldCount).toBe(MAX_HELD_INTENTS);
  expect(store.droppedHeldCount).toBe(50);
  // Evicted DM mark no longer overrides the confirmed unread DM row.
  expect(row(store, `dm:${DM}`)?.unread).toBe(true);

  for (let batch = 0; batch < MAX_HELD_INTENTS / 100; batch++)
    relay.write(applied(100));
  relay.read({ rows: [], totals: null, marker: "101.0" });
  store.setNipRsSettled(true);
  store.setCarried(true);
  await store.whenFlushed();

  const sentIds = relay
    .writes()
    .flatMap((request) =>
      (request.body as { intents: { message_id: string }[] }).intents.map(
        (intent) => intent.message_id,
      ),
    );
  expect(sentIds).toHaveLength(MAX_HELD_INTENTS);
  // First 49 CHANNEL intents (+ 1 DM intent = 50 total) were dropped; remaining 1,000 arrived in order.
  expect(sentIds[0]).toBe((49).toString(16).padStart(64, "0"));
  expect(sentIds.at(-1)).toBe((total - 1).toString(16).padStart(64, "0"));
  store.dispose();
});

test("a newer live message overrides a held mark_through in snapshot and during flush", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)], {
    carried: false,
    nipRsSettled: false,
  });
  await store.sync();
  await store.send([through(CHANNEL, hex("a"))]);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);

  // A newer live message arrives while the mark is still held: row must show unread again.
  store.observe(message);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(store.snapshot().totals?.channel).toBe(1);

  // When gates open, the stale held mark still sends to the relay, but must not flip the newer row back to read mid-flush.
  const held = holdWrites(relay);
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "101.0" });
  store.setNipRsSettled(true);
  store.setCarried(true);
  await vi.waitFor(() => expect(held.waiting()).toBe(true));
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  held.release();
  await store.whenFlushed();
  expect(relay.writes()).toHaveLength(1);
});

test("a since read returning a newer unread preview overrides a held mark_through", async () => {
  const { relay, store } = loaded([conversationRow(CHANNEL)], {
    carried: false,
    nipRsSettled: false,
  });
  await store.sync();
  await store.send([through(CHANNEL, hex("a"))]);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);

  relay.read({
    rows: [conversationRow(CHANNEL, { unread: true, preview: hex("b") })],
    totals: totals({ channel: 1 }),
    marker: "101.0",
  });
  await store.sync();
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(store.snapshot().totals?.channel).toBe(1);
});

test("a since read redelivering the same preview id with a different relay at keeps a held mark_through active", async () => {
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: false })], {
      totals: totals(),
    }),
  );
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
  });
  await store.sync();
  // Live message arrives (sets client clock `at` and preview hex("c")).
  store.observe(message);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(store.snapshot().totals?.channel).toBe(1);
  // Viewer reads it while writes are held.
  await store.send([through(CHANNEL, hex("c"))]);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);

  // Next since read returns the same preview hex("c") unread with the relay's different `at`.
  relay.read({
    rows: [
      {
        ...conversationRow(CHANNEL, { unread: true, preview: hex("c") }),
        at: 1796742901,
      },
    ],
    totals: totals({ channel: 1 }),
    marker: "101.0",
  });
  await store.sync();
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);
});
test("held marks queued before the first read still apply once their rows load", async () => {
  const relay = scriptedRelay();
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
  });
  // Queue a manual mark_unread, a matching mark_through, and a stale mark_through before any row is loaded.
  const third = "33333333-3333-3333-3333-333333333333";
  await store.send([
    { type: "mark_unread", target: { channelId: CHANNEL } },
    through(DM, hex("a")),
    through(third, hex("a")),
  ]);
  expect(store.heldCount).toBe(3);

  relay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: false }),
      conversationRow(DM, { kind: "dm", unread: true, preview: hex("a") }),
      conversationRow(third, { unread: true, preview: hex("b") }),
    ]),
  );
  await store.sync();

  // mark_unread stays overlaid even though the relay returned unread: false.
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(true);
  // mark_through at hex("a") applies because the loaded row's preview matches.
  expect(row(store, `dm:${DM}`)?.unread).toBe(false);
  // mark_through at hex("a") does not hide a newer loaded preview hex("b").
  expect(row(store, `channel:${third}`)?.unread).toBe(true);

  // A loaded row with preview: null that was marked read through M stays read
  // when a subsequent since read delivers M as its first preview, while a later N lights it.
  const noPreview = "44444444-4444-4444-4444-444444444444";
  relay.read({
    rows: [{ ...conversationRow(noPreview, { unread: false }), preview: null }],
    totals: totals({ channel: 2 }),
    marker: "100.6",
  });
  await store.sync();
  await store.send([through(noPreview, hex("d"))]);
  relay.read({
    rows: [conversationRow(noPreview, { unread: true, preview: hex("d") })],
    totals: totals({ channel: 3 }),
    marker: "100.7",
  });
  await store.sync();
  expect(row(store, `channel:${noPreview}`)?.unread).toBe(false);

  relay.read({
    rows: [conversationRow(noPreview, { unread: true, preview: hex("e") })],
    totals: totals({ channel: 3 }),
    marker: "100.8",
  });
  await store.sync();
  expect(row(store, `channel:${noPreview}`)?.unread).toBe(true);
});
test("a failed held-mark flush keeps only unknown and unsent batches for backoff retry without restoring stale rows", async () => {
  vi.useFakeTimers();
  const relay = scriptedRelay();
  relay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: true, preview: hex("a") }),
      conversationRow(DM, { kind: "dm", unread: true, preview: hex("b") }),
    ]),
  );
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    random: () => 0,
  });
  await store.sync();

  // Queue 101 held marks: batch 1 (100) marks CHANNEL read; batch 2 (1) marks DM read.
  const first100 = Array.from({ length: 100 }, () =>
    through(CHANNEL, hex("a")),
  );
  await store.send([...first100, through(DM, hex("b"))]);
  expect(store.heldCount).toBe(101);

  // Batch 1 succeeds and echoes CHANNEL read; batch 2 fails with 500.
  relay.write(
    applied(100, [
      conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
    ]),
  );
  relay.write({}, { status: 500 });
  store.setNipRsSettled(true);
  store.setCarried(true);
  await store.whenFlushed();

  // Only the 1 failed intent remains held; batch 1 is not replayed and CHANNEL stays read.
  expect(store.heldCount).toBe(1);
  expect(relay.writes()).toHaveLength(2);
  expect(row(store, `channel:${CHANNEL}`)?.unread).toBe(false);

  // Backoff retry sends only the 1 remaining DM intent and succeeds.
  relay.write(
    applied(1, [
      conversationRow(DM, { kind: "dm", unread: false, preview: hex("b") }),
    ]),
  );
  relay.read({ rows: [], totals: null, marker: "101.0" });
  await vi.advanceTimersByTimeAsync(2_000);
  await store.whenFlushed();

  expect(store.heldCount).toBe(0);
  expect(relay.writes()).toHaveLength(3);
  expect(
    (relay.writes()[2]?.body as { intents: unknown[] } | undefined)?.intents,
  ).toHaveLength(1);
  expect(row(store, `dm:${DM}`)?.unread).toBe(false);
  store.dispose();
});
test("appending during an in-flight held flush at the 1,000 cap never drops unsent marks, and new marks honour Retry-After", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    random: () => 0,
  });
  await store.sync();

  // Fill to the 1,000-intent cap while held.
  const initial = Array.from({ length: MAX_HELD_INTENTS }, (_, i) =>
    through(CHANNEL, i.toString(16).padStart(64, "0")),
  );
  await store.send(initial);
  expect(store.heldCount).toBe(MAX_HELD_INTENTS);

  // Hold ONLY the first write batch (1..100) in flight and append mark #1001.
  const realRequest = relay.host.request;
  let releaseFirstWrite: (() => void) | undefined;
  let heldFirst = false;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && !heldFirst) {
      heldFirst = true;
      await new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });
    }
    return realRequest(path, body, signal);
  };
  relay.write(applied(100));
  for (let b = 0; b < 9; b++) relay.write(applied(100));
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  store.setNipRsSettled(true);
  store.setCarried(true);
  await vi.waitFor(() => expect(releaseFirstWrite).toBeDefined());

  const extraId = (MAX_HELD_INTENTS + 1).toString(16).padStart(64, "0");
  await store.send([through(CHANNEL, extraId)]);
  releaseFirstWrite?.();
  await store.whenFlushed();

  // Every intent from 100..999 plus the appended mark #1001 must have been sent (1,001 total, none lost).
  const sentIds = relay
    .writes()
    .flatMap((request) =>
      (request.body as { intents: { message_id: string }[] }).intents.map(
        (intent) => intent.message_id,
      ),
    );
  expect(sentIds).toHaveLength(MAX_HELD_INTENTS + 1);
  expect(sentIds[100]).toBe((100).toString(16).padStart(64, "0"));
  expect(sentIds.at(-1)).toBe(extraId);

  // Verify Retry-After: 60 on a held retry is NOT cancelled when a new mark arrives 1 s later.
  store.setCarried(false);
  await store.send([through(CHANNEL, hex("a"))]);
  const writesBeforeRetry = relay.writes().length;
  relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  store.setCarried(true);
  await store.whenFlushed();
  expect(relay.writes()).toHaveLength(writesBeforeRetry + 1);

  await vi.advanceTimersByTimeAsync(1_000);
  await store.send([through(CHANNEL, hex("b"))]);
  await vi.advanceTimersByTimeAsync(58_000);
  // Still no retry before the 60 s Retry-After deadline.
  expect(relay.writes()).toHaveLength(writesBeforeRetry + 1);

  relay.write(applied(2));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  await vi.advanceTimersByTimeAsync(1_000);
  await store.whenFlushed();
  expect(relay.writes()).toHaveLength(writesBeforeRetry + 2);
  store.dispose();
});
test("flushHeld does not retry an older unknown mark_through superseded by a later applied mark_unread, and clear resets flush state", async () => {
  vi.useFakeTimers();
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    random: () => 0,
  });
  await store.sync();

  await store.send([
    through(CHANNEL, hex("a")),
    { type: "mark_unread", target: { channelId: CHANNEL } },
  ]);
  // Opposite-direction writes on the same scope serialize: batch 1 sends mark_through first,
  // retries if unknown, and only sends mark_unread once mark_through settles.
  relay.write({ outcomes: ["unknown"], rows: [] });
  store.setNipRsSettled(true);
  store.setCarried(true);
  await store.whenFlushed();
  expect(store.heldCount).toBe(2);
  expect(intentTypes(relay)).toEqual([["mark_through"]]);

  relay.write(applied(1));
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await vi.advanceTimersByTimeAsync(2_000);
  await store.whenFlushed();
  expect(store.heldCount).toBe(0);
  expect(intentTypes(relay)).toEqual([
    ["mark_through"],
    ["mark_through"],
    ["mark_unread"],
  ]);

  // Independent mark_read intents on the same channel batch together and retry unknowns.
  const writesAfterSerialize = relay.writes().length;
  store.setCarried(false);
  await store.send([
    { type: "mark_read", target: { channelId: CHANNEL }, messageId: hex("a") },
    { type: "mark_read", target: { channelId: CHANNEL }, messageId: hex("b") },
  ]);
  relay.write({ outcomes: ["unknown", "applied"], rows: [] });
  store.setCarried(true);
  await store.whenFlushed();
  expect(store.heldCount).toBe(1);
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.65" });
  await vi.advanceTimersByTimeAsync(2_000);
  await store.whenFlushed();
  expect(store.heldCount).toBe(0);
  expect(relay.writes()).toHaveLength(writesAfterSerialize + 2);
  expect(
    (
      relay.writes().at(-1)?.body as
        | { intents: { message_id: string }[] }
        | undefined
    )?.intents[0]?.message_id,
  ).toBe(hex("a"));

  // clear() during an in-flight held flush resets flushingHeld so marks sent after clear() flush cleanly.
  const writesBeforeClear = relay.writes().length;
  store.setCarried(false);
  await store.send([through(CHANNEL, hex("b"))]);
  const realRequest = relay.host.request;
  let releaseStale: (() => void) | undefined;
  let heldOnce = false;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && !heldOnce) {
      heldOnce = true;
      await new Promise<void>((resolve) => {
        releaseStale = resolve;
      });
    }
    return realRequest(path, body, signal);
  };
  relay.write(applied(1));
  store.setCarried(true);
  await vi.waitFor(() => expect(releaseStale).toBeDefined());

  store.clear();
  store.setCarried(false);
  await store.send([through(DM, hex("c"))]);
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  store.setCarried(true);
  releaseStale?.();
  await store.whenFlushed();
  expect(store.heldCount).toBe(0);
  expect(relay.writes()).toHaveLength(writesBeforeClear + 2);
  store.dispose();
});

test("suppresses a held mark_unread once a later mark_through clears it even after preview changes, while keeping an uncleared mark_unread across an own post", async () => {
  const relay = scriptedRelay();
  relay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
      conversationRow(DM, { kind: "dm", unread: false, preview: hex("d") }),
    ]),
  );
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: false,
    nipRsSettled: true,
  });
  await store.sync();

  // 1. WITH explicit read: mark_unread then mark_through(A), then own post B arrives.
  //    The later mark_through cleared the flag, so the row stays read even though B is now preview.
  await store.send([
    { type: "mark_unread", target: { channelId: CHANNEL } },
    through(CHANNEL, hex("a")),
  ]);
  store.observe({
    channelId: CHANNEL,
    id: hex("b"),
    pubkey: "viewer",
    createdAt: 200,
    own: true,
    broadcast: false,
    agents: false,
  });
  expect(store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(false);

  // Also stays read when A is deleted and a read page returns preview: null.
  relay.read({
    rows: [{ ...conversationRow(CHANNEL, { unread: false }), preview: null }],
    totals: totals(),
    marker: "100.6",
  });
  await store.sync();
  expect(store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(false);

  // 2. WITHOUT explicit read: mark_unread alone survives an own post (per spec,
  //    only mark_through clears a manual unread flag).
  await store.send([{ type: "mark_unread", target: { channelId: DM } }]);
  store.observe({
    channelId: DM,
    id: hex("e"),
    pubkey: "viewer",
    createdAt: 201,
    own: true,
    broadcast: false,
    agents: false,
  });
  expect(store.snapshot().rows.get(`dm:${DM}`)?.unread).toBe(true);

  // Send order is still preserved when writes open (mark_unread before mark_through),
  // AND row + totals stay read across both acknowledgements even with no echoed rows.
  relay.write(applied(1)); // CHANNEL mark_unread (no rows)
  relay.write(applied(2)); // CHANNEL mark_through(A) + DM mark_unread (no rows)
  relay.read({ rows: [], totals: null, marker: "100.7" });
  const observedSnapshots: {
    channelUnread: boolean | undefined;
    channelTotal: number | undefined;
  }[] = [];
  const stopObs = store.subscribe(() => {
    const s = store.snapshot();
    observedSnapshots.push({
      channelUnread: s.rows.get(`channel:${CHANNEL}`)?.unread,
      channelTotal: s.totals?.channel,
    });
  });
  store.setCarried(true);
  await store.whenFlushed();
  stopObs();
  expect(
    observedSnapshots.every(
      (s) => s.channelUnread === false && s.channelTotal === 0,
    ),
  ).toBe(true);
  expect(store.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(false);
  expect(store.snapshot().totals?.channel).toBe(0);
  expect(store.snapshot().rows.get(`dm:${DM}`)?.unread).toBe(true);
  expect(
    relay.writes().map((w) =>
      (
        w.body as {
          intents: { type: string; target: { channel_id: string } }[];
        }
      ).intents.map((i) => `${i.type}:${i.target.channel_id}`),
    ),
  ).toEqual([
    [`mark_unread:${CHANNEL}`],
    [`mark_through:${CHANNEL}`, `mark_unread:${DM}`],
  ]);
  store.dispose();
});

test("trims list to LIST_MAX_ROWS evicting oldest read unmuted rows on reads and echoed writes", async () => {
  const relay = scriptedRelay();
  // Fill 5,000 read rows across 10 pages of 500, plus 1 unread row on page 10.
  for (let page = 0; page < 10; page++) {
    const rows = Array.from({ length: 500 }, (_, i) => {
      const idx = page * 500 + i;
      return {
        ...conversationRow(`ch-${idx}`, {
          unread: idx === 0, // oldest row is unread and must be kept
          muted: idx === 1, // second oldest is muted and must be kept
        }),
        at: 1000 + idx,
      };
    });
    relay.read(
      page === 0
        ? firstPage(rows, { next: "p1", totals: totals({ channel: 1 }) })
        : { rows, next: page < 9 ? `p${page + 1}` : null, marker: "100.5" },
    );
  }
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await store.sync();
  expect(store.snapshot().rows.size).toBe(LIST_MAX_ROWS);

  // A since read adding 5 new rows trims back to LIST_MAX_ROWS, evicting oldest read unmuted rows (ch-2..ch-6).
  const extraReadRows = Array.from({ length: 5 }, (_, i) => ({
    ...conversationRow(`new-read-${i}`, { unread: false }),
    at: 9000 + i,
  }));
  relay.read({ rows: extraReadRows, totals: null, marker: "101.0" });
  await store.sync();
  expect(store.snapshot().rows.size).toBe(LIST_MAX_ROWS);
  expect(store.snapshot().rows.has("channel:ch-0")).toBe(true);
  expect(store.snapshot().rows.has("channel:ch-1")).toBe(true);
  expect(store.snapshot().rows.has("channel:ch-2")).toBe(false);

  // An echoed write returning 3 more rows also trims to LIST_MAX_ROWS.
  const echoedRows = Array.from({ length: 3 }, (_, i) => ({
    ...conversationRow(`echo-${i}`, { unread: false }),
    at: 9500 + i,
  }));
  relay.write(applied(1, echoedRows));
  relay.read({ rows: [], totals: null, marker: "102.0" });
  await store.send([through("ch-0")]);
  expect(store.snapshot().rows.size).toBe(LIST_MAX_ROWS);
});

test("forgetActivityList and purgeActivityStorage propagate removeItem errors", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {
      throw new Error("storage blocked");
    },
  });
  await expect(forgetActivityList("partition")).rejects.toThrow(
    "storage blocked",
  );
  await expect(purgeActivityStorage("partition")).rejects.toThrow(
    "storage blocked",
  );
});

test("healthSnapshot tracks write outcomes, read counts, Retry-After, and settle_ms latency", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await store.sync(); // fill = 1

  // Failed read with Retry-After -> failures = 1, retryAfter = 1.
  relay.read({}, { status: 429, headers: { "retry-after": "5" } });
  await store.sync();
  // Retry timer fires after 5 s and receives a reset on since -> reset = 1, fill = 2.
  relay.read({ rows: [], reset: true, marker: null });
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  await vi.advanceTimersByTimeAsync(5_000);

  // Write outcomes: 1 applied + 1 blocked + 1 invalid + 1 unknown (failed), plus settle_ms from read mark to echoed read row.
  const originalRequest = relay.host.request;
  const held = holdWrites(relay);
  relay.write({
    outcomes: ["applied", "blocked", "invalid"],
    rows: [conversationRow(CHANNEL, { unread: false })],
  });
  relay.read({ rows: [], totals: null, marker: "101.0" });
  const sending = store.send([
    through(CHANNEL, hex("a")),
    through(DM, hex("b")),
    through("bad", hex("c")),
  ]);
  await vi.advanceTimersByTimeAsync(0);
  expect(held.waiting()).toBe(true);
  vi.advanceTimersByTime(250);
  held.release();
  await sending;

  // One failed write (no scripted answer -> 500 -> unknown = 1, stays held for retry).
  relay.host.request = originalRequest;
  await store.send([through(DM, hex("d"))]);

  const health = store.healthSnapshot();
  expect(health.writes).toEqual({
    applied: 1,
    blocked: 1,
    invalid: 1,
    unknown: 1,
    held: 1,
    dropped: 0,
  });
  expect(health.reads).toMatchObject({
    fill: 2,
    reset: 1,
    failures: 1,
    retryAfter: 1,
  });
  expect(health.settleSamples).toEqual([250]);
});

test("settle_ms ignores mark_read and uses the latest mark_through start time", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await store.sync();

  // Dwell mark_read does not mark the row read and must not start the settle timer.
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await store.send([
    { type: "mark_read", target: { channelId: CHANNEL }, messageId: hex("a") },
  ]);

  // 10 minutes later, a real mark_through settles in 180 ms.
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const realRequest = relay.host.request;
  let holdNext = true;
  const releases: (() => void)[] = [];
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && holdNext) {
      holdNext = false;
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    }
    return realRequest(path, body, signal);
  };
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  const sending = store.send([through(CHANNEL, hex("b"))]);
  await vi.advanceTimersByTimeAsync(0);
  expect(releases).toHaveLength(1);
  vi.advanceTimersByTime(180);
  releases.shift()?.();
  await sending;

  expect(store.healthSnapshot().settleSamples).toEqual([180]);

  // A blocked mark_through must retire from the settle queue so a successful
  // mark 10 minutes later records only its own latency, not 10 minutes.
  relay.write({ outcomes: ["blocked"], rows: [] });
  relay.read({ rows: [], totals: null, marker: "100.8" });
  await store.send([through(CHANNEL, hex("c"))]);

  await vi.advanceTimersByTimeAsync(10 * 60_000);
  holdNext = true;
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  relay.read({ rows: [], totals: null, marker: "100.9" });
  const sending2 = store.send([through(CHANNEL, hex("d"))]);
  await vi.advanceTimersByTimeAsync(0);
  expect(releases).toHaveLength(1);
  vi.advanceTimersByTime(120);
  releases.shift()?.();
  await sending2;

  expect(store.healthSnapshot().settleSamples).toEqual([180, 120]);

  // A concurrent read returning an already-read row while a blocked POST is in
  // flight must NOT record a sample (non-applied marks never enter settleStarted).
  const blockedWrite = new Promise<void>((resolve) => {
    releases.push(resolve);
  });
  let holdBlocked = true;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && holdBlocked) {
      holdBlocked = false;
      await blockedWrite;
    }
    return realRequest(path, body, signal);
  };
  relay.write({ outcomes: ["blocked"], rows: [] });
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false })],
    totals: totals(),
    marker: "101.0",
  });
  const blockedSend = store.send([through(CHANNEL, hex("e"))]);
  await vi.advanceTimersByTimeAsync(0);
  // Focus sync lands with unread: false BEFORE the blocked POST finishes.
  await store.sync();
  releases.shift()?.();
  await blockedSend;
  expect(store.healthSnapshot().settleSamples).toEqual([180, 120]);

  // Retrying the same held intents across multiple 500 outages counts each
  // intent's unknown outcome at most once (never multiplying unknown per retry).
  store.setCarried(false);
  await store.send([through(CHANNEL, hex("f")), through(DM, hex("0"))]);
  const unknownBefore = store.healthSnapshot().writes.unknown;
  for (let attempt = 0; attempt < 4; attempt++)
    relay.write({}, { status: 500 });
  relay.write(
    applied(2, [
      conversationRow(CHANNEL, { unread: false }),
      conversationRow(DM, { kind: "dm", unread: false }),
    ]),
  );
  relay.read({ rows: [], totals: null, marker: "101.1" });
  store.setCarried(true);
  await store.whenFlushed();
  for (let attempt = 0; attempt < 4; attempt++) {
    await vi.advanceTimersByTimeAsync(60_000);
    await store.whenFlushed();
  }
  expect(store.heldCount).toBe(0);
  expect(store.healthSnapshot().writes.unknown - unknownBefore).toBe(2);

  // A held mark overtaken by a newer message before flush does not enter
  // settleStarted, so a read 10 minutes later records only its own latency.
  store.setCarried(false);
  await store.send([through(CHANNEL, hex("a"))]);
  store.observe(message); // newer live message hex("c") overtakes hex("a")
  relay.write(applied(1)); // no echoed row
  relay.read({ rows: [], totals: null, marker: "101.2" });
  store.setCarried(true);
  await store.whenFlushed();

  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const samplesBefore = store.healthSnapshot().settleSamples.length;
  const holdLater = new Promise<void>((resolve) => {
    releases.push(resolve);
  });
  let holdOnce = true;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && holdOnce) {
      holdOnce = false;
      await holdLater;
    }
    return realRequest(path, body, signal);
  };
  relay.write(
    applied(1, [
      conversationRow(CHANNEL, { unread: false, preview: hex("c") }),
    ]),
  );
  relay.read({ rows: [], totals: null, marker: "101.3" });
  const laterSend = store.send([through(CHANNEL, hex("c"))]);
  await vi.advanceTimersByTimeAsync(0);
  vi.advanceTimersByTime(95);
  releases.shift()?.();
  await laterSend;
  expect(store.healthSnapshot().settleSamples.slice(samplesBefore)).toEqual([
    95,
  ]);

  // An ordinary in-flight mark_through for A superseded by unread B (shown in
  // the write echo / refresh) retires A's start time so reading B 10 minutes
  // later records only B's own latency.
  const samplesBeforeOrdinary = store.healthSnapshot().settleSamples.length;
  relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: true, preview: hex("d") })]),
  );
  await store.send([through(CHANNEL, hex("c"))]);
  await vi.advanceTimersByTimeAsync(10 * 60_000);

  const holdB = new Promise<void>((resolve) => {
    releases.push(resolve);
  });
  let holdBOnce = true;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && holdBOnce) {
      holdBOnce = false;
      await holdB;
    }
    return realRequest(path, body, signal);
  };
  relay.write(
    applied(1, [
      conversationRow(CHANNEL, { unread: false, preview: hex("d") }),
    ]),
  );
  const sendB = store.send([through(CHANNEL, hex("d"))]);
  await vi.advanceTimersByTimeAsync(0);
  vi.advanceTimersByTime(40);
  releases.shift()?.();
  await sendB;
  expect(
    store.healthSnapshot().settleSamples.slice(samplesBeforeOrdinary),
  ).toEqual([40]);
});

test("settle_ms ignores a pre-write GET when confirming a post-write mark_through", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: true, preview: hex("a") })]),
  );
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await store.sync();

  const realRequest = relay.host.request;
  const getReleases: (() => void)[] = [];
  let onSecondGet: (() => void) | undefined;
  const secondGetStarted = new Promise<void>((resolve) => {
    onSecondGet = resolve;
  });
  let getCount = 0;
  relay.host.request = async (path, body, signal) => {
    if (body === undefined) {
      const n = ++getCount;
      await new Promise<void>((resolve) => {
        getReleases.push(resolve);
        if (n === 2) onSecondGet?.();
      });
    }
    return realRequest(path, body, signal);
  };
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, preview: hex("a") })],
    totals: totals(),
    marker: "100.6",
  });
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, preview: hex("b") })],
    totals: totals(),
    marker: "100.7",
  });
  const oldGet = store.sync();
  await Promise.resolve();
  expect(getReleases).toHaveLength(1);

  // Live message B arrives; user reads B; POST returns applied with no echoed rows
  // (and queues the post-write follow-up GET behind `oldGet`).
  store.observe({
    channelId: CHANNEL,
    id: hex("b"),
    pubkey: OTHER,
    createdAt: 300,
    own: false,
    broadcast: false,
    agents: false,
  });
  relay.write(applied(1));
  await store.send([through(CHANNEL, hex("b"))]);

  // Releasing the pre-write GET (reporting A read) must NOT consume B's start.
  vi.advanceTimersByTime(15);
  getReleases.shift()?.();
  await secondGetStarted;
  expect(store.healthSnapshot().settleSamples).toEqual([]);

  // Releasing the post-write follow-up GET records B's true latency (15 + 110 = 125).
  vi.advanceTimersByTime(110);
  getReleases.shift()?.();
  await oldGet;
  expect(store.healthSnapshot().settleSamples).toEqual([125]);
  store.dispose();
});

test("post-carryover writes retry transient failures with identical operands and never clobber a concurrent since row", async () => {
  vi.useFakeTimers();
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
    random: () => 0,
  });
  await store.sync();

  // First write hits a 500 while a concurrent `since` read lands a newer preview.
  const originalRequest = relay.host.request;
  const held = holdWrites(relay);
  const firstSend = store.send([through(CHANNEL, hex("a"))]);
  await vi.advanceTimersByTimeAsync(0);
  expect(held.waiting()).toBe(true);

  relay.read({
    rows: [
      conversationRow(CHANNEL, {
        unread: true,
        preview: hex("f"),
        createdAt: 1796743000,
      }),
    ],
    totals: totals({ channel: 1 }),
    marker: "100.6",
  });
  await store.sync();
  expect(store.snapshot().rows.get(`channel:${CHANNEL}`)?.preview?.id).toBe(
    hex("f"),
  );

  // Releasing the failed write must NOT clobber preview `f` back to `a`, and
  // must retry the same operand `a` after backoff.
  relay.host.request = originalRequest;
  held.release();
  await firstSend;
  expect(store.snapshot().rows.get(`channel:${CHANNEL}`)?.preview?.id).toBe(
    hex("f"),
  );
  expect(store.heldCount).toBe(1);

  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  await vi.advanceTimersByTimeAsync(1_000);
  await store.whenFlushed();
  expect(store.heldCount).toBe(0);
  expect(relay.writes()).toHaveLength(2);
  expect(relay.writes()[1]?.body).toEqual(relay.writes()[0]?.body);
});

test("HTTP 400 is terminal without stalling later marks, and persistent unknown drops after MAX_HELD_ATTEMPTS", async () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const relay = scriptedRelay();
  relay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: true }),
      conversationRow(DM, { kind: "dm", unread: true }),
    ]),
  );
  const store = createTestStore({
    host: relay.host,
    storage,
    carried: false,
    nipRsSettled: false,
    random: () => 0,
  });
  await store.sync();

  // Queue two opposite-direction marks so they flush in separate batches:
  // batch 1 gets HTTP 400 (terminal invalid); batch 2 must flush immediately.
  await store.send([through(CHANNEL, hex("a"))]);
  await store.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  relay.write({ error: { code: "invalid_request" } }, { status: 400 });
  relay.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  store.setNipRsSettled(true);
  store.settleCarryover();
  await store.whenFlushed();

  expect(store.heldCount).toBe(0);
  expect(store.healthSnapshot().writes.invalid).toBe(1);
  expect(store.healthSnapshot().writes.applied).toBe(1);
  expect(relay.writes()).toHaveLength(2);
  expect(
    (storage.queueValue as { held?: unknown } | undefined)?.held,
  ).toBeUndefined();

  // A persistently `unknown` intent drops after MAX_HELD_ATTEMPTS and unblocks later marks.
  for (let i = 0; i < MAX_HELD_ATTEMPTS; i++) {
    relay.write({ outcomes: ["unknown"], rows: [] });
  }
  await store.send([through(DM, hex("b"))]);
  for (let i = 1; i < MAX_HELD_ATTEMPTS; i++) {
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await store.whenFlushed();
  }
  expect(store.heldCount).toBe(0);
  expect(store.droppedHeldCount).toBe(1);
  expect(relay.writes()).toHaveLength(2 + MAX_HELD_ATTEMPTS);

  relay.write(applied(1, [conversationRow(DM, { kind: "dm", unread: false })]));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  await store.send([through(DM, hex("c"))]);
  await store.whenFlushed();
  expect(row(store, `dm:${DM}`)?.unread).toBe(false);
});

test("default coalescing batches rapid sends, debounces post-write sync, and skips focus reads within the cooldown floor", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const relay = scriptedRelay();
  relay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: true }),
      conversationRow(DM, { kind: "dm", unread: true }),
    ]),
  );
  const store = createActivityStore({
    host: relay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
    random: () => 0,
  });
  const listeners = new Map<string, Set<() => void>>();
  const target = {
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn as () => void);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      listeners.get(type)?.delete(fn as () => void);
    },
  };
  const binding = bindRelayActivity({
    store,
    source: {
      viewer: ME,
      base: { subscribeSync: () => () => {} },
      channels: () => [],
      muted: () => undefined,
      subscribeEvidence: () => () => {},
    } as unknown as Parameters<typeof bindRelayActivity>[0]["source"],
    subscribeRoster: () => () => {},
    subscribeMuted: () => () => {},
    target,
  });
  await vi.waitFor(() => expect(relay.reads()).toHaveLength(1));

  // Focus right after a successful read is skipped until FOCUS_SYNC_FLOOR_MS passes.
  for (const fn of listeners.get("focus") ?? []) fn();
  await Promise.resolve();
  expect(relay.reads()).toHaveLength(1);

  relay.read({ rows: [], totals: null, marker: "100.6" });
  vi.advanceTimersByTime(FOCUS_SYNC_FLOOR_MS);
  for (const fn of listeners.get("focus") ?? []) fn();
  await vi.waitFor(() => expect(relay.reads()).toHaveLength(2));

  // Rapid sends within WRITE_COALESCE_MS batch into one POST and one debounced post-write sync.
  relay.write(applied(2));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  void store.send([through(CHANNEL, hex("a"))]);
  void store.send([through(DM, hex("b"))]);
  expect(relay.writes()).toHaveLength(0);

  await vi.advanceTimersByTimeAsync(WRITE_COALESCE_MS);
  await store.whenFlushed();
  expect(relay.writes()).toHaveLength(1);
  expect(
    (relay.writes()[0]?.body as { intents: unknown[] } | undefined)?.intents,
  ).toHaveLength(2);
  expect(relay.reads()).toHaveLength(2);

  await vi.advanceTimersByTimeAsync(POST_WRITE_SYNC_DEBOUNCE_MS);
  await vi.waitFor(() => expect(relay.reads()).toHaveLength(3));
  binding.dispose();
});

test("flags stay separate from queued writes and clear() removes only this window's held marks", async () => {
  const storage = memoryStorage();
  const relayA = scriptedRelay();
  relayA.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const storeA = createTestStore({
    host: relayA.host,
    storage,
    carried: false,
    nipRsSettled: false,
  });
  await storeA.sync();
  await storeA.send([through(CHANNEL, hex("a"))]);
  storeA.setPendingMute(CHANNEL, "muted");
  await Promise.resolve();

  // Flags record never holds queued marks or pendingMutes.
  expect(storage.flagValue).toBeUndefined();
  expect(storage.queueValue).toMatchObject({
    v: 1,
    pendingMutes: { [CHANNEL]: "muted" },
  });

  // Window B queues its own mark on the same shared queue storage.
  const storeB = createTestStore({
    host: scriptedRelay().host,
    storage,
    carried: false,
    nipRsSettled: false,
  });
  await storeB.send([through(DM, hex("b"))]);
  await Promise.resolve();

  // Window A clears: only Window A's mark is removed; Window B's survives.
  storeA.clear();
  const restarted = createTestStore({
    host: scriptedRelay().host,
    storage,
    carried: false,
    nipRsSettled: false,
  });
  expect(restarted.heldCount).toBe(1);
  expect(restarted.pendingMutes.get(CHANNEL)).toBe("muted");
});

test("live observe() ignores a reply whose channelId does not match the listed thread row", async () => {
  const { store } = loaded([
    threadRow(ROOT, CHANNEL, { unread: false, preview: hex("a") }),
  ]);
  await store.sync();

  store.observe({
    channelId: DM,
    id: hex("e"),
    pubkey: OTHER,
    createdAt: 1796742999,
    rootId: ROOT,
    broadcast: false,
    agents: false,
    own: false,
  });

  expect(row(store, `thread:${ROOT}`)?.unread).toBe(false);
  expect(store.snapshot().rows.get(`thread:${ROOT}`)?.preview?.id).toBe(
    hex("a"),
  );
});

test("no-change since reads skip list persistence while changed reads persist", async () => {
  const base = memoryStorage();
  let listSaves = 0;
  const storage = {
    ...base,
    save: (value: unknown) => {
      listSaves++;
      return base.save(value);
    },
  };
  const relay = scriptedRelay();
  relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const store = createTestStore({
    host: relay.host,
    storage,
    carried: true,
    nipRsSettled: true,
  });
  await store.sync();
  expect(listSaves).toBe(1);

  // No-change since read advances in-memory marker without rewriting the list cache.
  relay.read({ rows: [], removed: [], totals: null, marker: "100.6" });
  await store.sync();
  expect(listSaves).toBe(1);

  // Next since read uses the updated in-memory marker and persists once a row changes.
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false })],
    removed: [],
    totals: totals({ channel: 0 }),
    marker: "100.7",
  });
  await store.sync();
  expect(relay.reads()[2]?.path).toBe("/me/activity?since=100.6");
  expect(listSaves).toBe(2);
});

test("browserActivityStorage uses IndexedDB off localStorage, hydrates before first sync, migrates legacy list, and clears/purges cleanly", async () => {
  const idbRows = new Map<string, unknown>();
  const lsValues = new Map<string, string>();
  let closedCount = 0;
  stubStorage(lsValues);
  vi.stubGlobal("indexedDB", {
    open() {
      const storeNames = new Set<string>();
      const db = {
        objectStoreNames: { contains: (name: string) => storeNames.has(name) },
        createObjectStore: (name: string) => {
          storeNames.add(name);
          return {};
        },
        close: () => {
          closedCount++;
        },
        transaction: () => {
          const tx = {
            error: null,
            abort: () => {},
            oncomplete: () => {},
            onabort: () => {},
            onerror: () => {},
            objectStore: () => ({
              get(key: string) {
                const req = {
                  result: idbRows.get(key),
                  onsuccess: () => {},
                };
                queueMicrotask(() => {
                  req.onsuccess();
                  tx.oncomplete();
                });
                return req;
              },
              put(record: { scope: string }) {
                idbRows.set(record.scope, record);
                queueMicrotask(() => tx.oncomplete());
                return {};
              },
              delete(key: string) {
                idbRows.delete(key);
                queueMicrotask(() => tx.oncomplete());
                return {};
              },
            }),
          };
          return tx;
        },
      };
      const req = {
        result: db,
        onupgradeneeded: () => {},
        onsuccess: () => {},
        onerror: () => {},
        onblocked: () => {},
      };
      queueMicrotask(() => {
        req.onupgradeneeded();
        req.onsuccess();
      });
      return req;
    },
  });

  const scope = "part-idb";
  // Seed a legacy localStorage list entry: loading migrates it and deletes the localStorage key.
  lsValues.set(
    `buzz-activity-v2:${scope}`,
    JSON.stringify({
      v: 1,
      marker: "100.5",
      rows: [conversationRow(CHANNEL, { unread: true })],
      totals: totals({ channel: 1 }),
    }),
  );

  const storage = browserActivityStorage(scope);
  const relay = scriptedRelay();
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false })],
    removed: [],
    totals: totals({ channel: 0 }),
    marker: "100.6",
  });
  const store = createTestStore({
    host: relay.host,
    storage,
    carried: true,
    nipRsSettled: true,
  });
  // Calling sync() immediately awaits async IDB hydration and issues a `since` read, not a full fill.
  await store.sync();
  expect(relay.reads()).toHaveLength(1);
  expect(relay.reads()[0]?.path).toBe("/me/activity?since=100.5");
  expect(lsValues.has(`buzz-activity-v2:${scope}`)).toBe(false);
  await vi.waitFor(() => expect(idbRows.has(scope)).toBe(true));
  expect(await activityCacheUsage(scope)).toBeGreaterThan(0);

  storage.flags?.save({ v: 1, carried: true, mutesMoved: true });
  storage.queue?.save({ v: 1, pendingMutes: { [CHANNEL]: "muted" } });

  // Clear cache forgets only the IDB list, preserving flags and queue.
  await forgetActivityList(scope);
  expect(idbRows.has(scope)).toBe(false);
  expect(storage.flags?.load()).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  expect(storage.queue?.load()).toEqual({
    v: 1,
    pendingMutes: { [CHANNEL]: "muted" },
  });

  // Partition erase removes IDB list, flags, and queue.
  await storage.save({ v: 1, marker: "100.6", rows: [], totals: totals() });
  await purgeActivityStorage(scope);
  expect(idbRows.has(scope)).toBe(false);
  expect(lsValues.size).toBe(0);

  store.dispose();
  expect(closedCount).toBeGreaterThan(0);
});

test("re-reads stored queue across windows, drops stale restored marks on relay change, persists mark_unread, and survives read-unread-read quit", async () => {
  const now = 1_796_742_900_000;

  // 1. Two windows load the same queued read; Window A settles it and removes
  //    it from storage; Window B re-reads storage before dispatch and skips it.
  const shared = memoryStorage();
  const relaySeed = scriptedRelay();
  relaySeed.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const seed = createTestStore({
    host: relaySeed.host,
    storage: shared,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await seed.sync();
  await seed.send([through(CHANNEL, hex("a"))]);
  seed.dispose();

  const relayA = scriptedRelay();
  relayA.read({ rows: [], totals: null, marker: "100.6" });
  relayA.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  relayA.read({ rows: [], totals: null, marker: "100.7" });
  const winA = createTestStore({
    host: relayA.host,
    storage: shared,
    now: () => now,
    carried: false,
    nipRsSettled: true,
  });
  const relayB = scriptedRelay();
  relayB.read({ rows: [], totals: null, marker: "100.6" });
  const winB = createTestStore({
    host: relayB.host,
    storage: shared,
    now: () => now,
    carried: false,
    nipRsSettled: true,
  });
  await winA.sync();
  await winB.sync();
  winA.setCarried(true);
  await winA.whenFlushed();
  expect(relayA.writes()).toHaveLength(1);
  // Window B opens writes after Window A removed the entry from storage.
  winB.setCarried(true);
  await winB.whenFlushed();
  expect(relayB.writes()).toHaveLength(0);

  // 2. Restored mark_through is dropped when `since` shows another device
  //    changed the row (e.g. phone marked unread after desktop quit).
  const phoneStorage = memoryStorage();
  const rDesktop = scriptedRelay();
  rDesktop.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const desktop = createTestStore({
    host: rDesktop.host,
    storage: phoneStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await desktop.sync();
  await desktop.send([through(CHANNEL, hex("a"))]);
  desktop.dispose();

  const rRestart = scriptedRelay();
  // Relay `since` reports CHANNEL changed (phone read + marked unread).
  rRestart.read({
    rows: [conversationRow(CHANNEL, { unread: true })],
    totals: totals({ channel: 1 }),
    marker: "101.0",
  });
  const restarted = createTestStore({
    host: rRestart.host,
    storage: phoneStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await restarted.sync();
  await restarted.whenFlushed();
  expect(rRestart.writes()).toHaveLength(0);
  expect(row(restarted, `channel:${CHANNEL}`)?.unread).toBe(true);

  // 3. `mark_unread` made during hold survives quit and replays when relay is
  //    still read (even after another device already closed carryover).
  const unreadStorage = memoryStorage();
  const rU1 = scriptedRelay();
  rU1.read(firstPage([conversationRow(CHANNEL, { unread: false })]));
  const sU1 = createTestStore({
    host: rU1.host,
    storage: unreadStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sU1.sync();
  await sU1.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  sU1.dispose();

  const rU2 = scriptedRelay();
  rU2.read({ rows: [], totals: null, marker: "100.6" });
  rU2.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  rU2.read({ rows: [], totals: null, marker: "100.7" });
  const sU2 = createTestStore({
    host: rU2.host,
    storage: unreadStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sU2.sync();
  await sU2.whenFlushed();
  expect(rU2.writes()).toHaveLength(1);
  expect(rU2.writes()[0]?.body).toEqual({
    intents: [{ type: "mark_unread", target: { channel_id: CHANNEL } }],
  });

  // 4. Open writes stay in-memory only (never persisted to queue storage,
  //    eliminating cross-window/restart replay races on open marks).
  const openStorage = memoryStorage();
  const rOpen1 = scriptedRelay();
  rOpen1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sOpen1 = createTestStore({
    host: rOpen1.host,
    storage: openStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sOpen1.sync();
  const gate = holdWrites(rOpen1);
  rOpen1.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  const inFlight = sOpen1.send([through(CHANNEL, hex("a"))]);
  await vi.waitFor(() => expect(gate.waiting()).toBe(true));
  sOpen1.dispose();
  gate.release();
  await inFlight;
  expect(
    (openStorage.queueValue as { held?: unknown[] })?.held,
  ).toBeUndefined();

  // 5. Distinct held `mark_through` anchors (`a` then `b`) queued during hold
  //    BOTH survive restart (projectedUnread does not drop newer anchors), and
  //    a full fill / `reset: true` drops restored marks safely.
  const twoAnchorsStorage = memoryStorage();
  const rTwo1 = scriptedRelay();
  rTwo1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sTwo1 = createTestStore({
    host: rTwo1.host,
    storage: twoAnchorsStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sTwo1.sync();
  await sTwo1.send([through(CHANNEL, hex("a")), through(CHANNEL, hex("b"))]);
  sTwo1.dispose();

  const rTwo2 = scriptedRelay();
  rTwo2.read({ rows: [], totals: null, marker: "100.6" });
  rTwo2.write(applied(2, [conversationRow(CHANNEL, { unread: false })]));
  rTwo2.read({ rows: [], totals: null, marker: "100.7" });
  const sTwo2 = createTestStore({
    host: rTwo2.host,
    storage: twoAnchorsStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sTwo2.sync();
  await sTwo2.whenFlushed();
  expect(rTwo2.writes()).toHaveLength(1);
  expect(rTwo2.writes()[0]?.body).toEqual({
    intents: [
      {
        type: "mark_through",
        target: { channel_id: CHANNEL },
        message_id: hex("a"),
      },
      {
        type: "mark_through",
        target: { channel_id: CHANNEL },
        message_id: hex("b"),
      },
    ],
  });

  // Reset / full fill drops restored marks instead of replaying blind.
  const resetStorage = memoryStorage();
  const rRes1 = scriptedRelay();
  rRes1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sRes1 = createTestStore({
    host: rRes1.host,
    storage: resetStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sRes1.sync();
  await sRes1.send([through(CHANNEL, hex("a"))]);
  sRes1.dispose();

  const rRes2 = scriptedRelay();
  rRes2.read({ rows: [], totals: null, marker: null, reset: true });
  rRes2.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sRes2 = createTestStore({
    host: rRes2.host,
    storage: resetStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sRes2.sync();
  await sRes2.whenFlushed();
  expect(rRes2.writes()).toHaveLength(0);
});

test("keeps retrying held-behind-move marks past MAX_HELD_ATTEMPTS, sends >1,000 open marks without trimming, flushes mark_unread and pagehide immediately under shipped defaults, schedules trailing focus sync, protects newer since rows from stale POST echoes, fails carry on HTTP 400, and migrates IDB before removing localStorage", async () => {
  vi.useFakeTimers();

  // 8. Marks queued behind the carryover hold retry without hitting MAX_HELD_ATTEMPTS.
  const holdRelay = scriptedRelay();
  holdRelay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const holdStore = createTestStore({
    host: holdRelay.host,
    storage: memoryStorage(),
    random: () => 0,
    carried: false,
    nipRsSettled: false,
  });
  await holdStore.sync();
  await holdStore.send([through(CHANNEL, hex("a"))]);
  for (let i = 0; i < MAX_HELD_ATTEMPTS + 2; i++) {
    holdRelay.write({}, { status: 503 });
  }
  holdRelay.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  holdRelay.read({ rows: [], totals: null, marker: "100.6" });
  holdStore.setNipRsSettled(true);
  holdStore.setCarried(true);
  for (let i = 0; i < MAX_HELD_ATTEMPTS + 3; i++) {
    await vi.advanceTimersByTimeAsync(5 * 60_000);
  }
  await holdStore.whenFlushed();
  expect(holdStore.droppedHeldCount).toBe(0);
  expect(holdRelay.writes()).toHaveLength(MAX_HELD_ATTEMPTS + 3);
  expect(row(holdStore, `channel:${CHANNEL}`)?.unread).toBe(false);

  // 9. Open writes > MAX_HELD_INTENTS (1,200 intents) are never trimmed.
  const bulkRelay = scriptedRelay();
  bulkRelay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  for (let i = 0; i < 12; i++) bulkRelay.write(applied(100));
  bulkRelay.read({ rows: [], totals: null, marker: "100.6" });
  const bulkStore = createTestStore({
    host: bulkRelay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await bulkStore.sync();
  const bulkIntents = Array.from({ length: 1_200 }, (_, i) => ({
    type: "mark_through" as const,
    target: { channelId: CHANNEL, rootId: i.toString(16).padStart(64, "0") },
    messageId: hex("a"),
  }));
  await bulkStore.send(bulkIntents);
  await bulkStore.whenFlushed();
  const sentTotal = bulkRelay
    .writes()
    .reduce(
      (sum, req) =>
        sum + ((req.body as { intents: unknown[] }).intents?.length ?? 0),
      0,
    );
  expect(sentTotal).toBe(1_200);
  expect(bulkStore.droppedHeldCount).toBe(0);

  // 10 + 13 + shipped production defaults: createActivityStore with NO overrides
  // dispatches mark_unread immediately, flushes coalesced reads on pagehide,
  // and schedules a trailing focus sync at FOCUS_SYNC_FLOOR_MS expiry.
  const prodRelay = scriptedRelay();
  prodRelay.read(firstPage([conversationRow(CHANNEL, { unread: false })]));
  const prodStore = createActivityStore({
    host: prodRelay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  const listeners = new Map<string, Set<() => void>>();
  const target = {
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
  };
  const binding = bindRelayActivity({
    store: prodStore,
    source: {
      viewer: ME,
      base: {
        sync: () => ({ capability: "supported", completeness: "complete" }),
        subscribeSync: () => () => {},
        ensure: async () => {},
      },
      channels: () => [],
      muted: () => new Set(),
      subscribeEvidence: () => () => {},
    } as unknown as Parameters<typeof bindRelayActivity>[0]["source"],
    subscribeRoster: () => () => {},
    subscribeMuted: () => () => {},
    target: target as unknown as EventTarget,
  });
  await vi.waitFor(() => expect(prodRelay.reads()).toHaveLength(1));

  // Focus inside FOCUS_SYNC_FLOOR_MS skips immediate GET but schedules one at floor expiry.
  prodRelay.read({ rows: [], totals: null, marker: "100.6" });
  for (const fn of listeners.get("focus") ?? []) fn();
  await Promise.resolve();
  expect(prodRelay.reads()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(FOCUS_SYNC_FLOOR_MS);
  await vi.waitFor(() => expect(prodRelay.reads()).toHaveLength(2));

  // mark_unread sends immediately (0 ms wait) under shipped 250 ms default.
  prodRelay.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  prodRelay.read({ rows: [], totals: null, marker: "100.7" });
  void prodStore.send([
    { type: "mark_unread", target: { channelId: CHANNEL } },
  ]);
  await prodStore.whenFlushed();
  expect(prodRelay.writes()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(POST_WRITE_SYNC_DEBOUNCE_MS);
  await vi.waitFor(() => expect(prodRelay.reads()).toHaveLength(3));

  // mark_through coalesces within WRITE_COALESCE_MS, and pagehide flushes immediately.
  prodRelay.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  prodRelay.read({ rows: [], totals: null, marker: "100.8" });
  void prodStore.send([through(CHANNEL, hex("a"))]);
  expect(prodRelay.writes()).toHaveLength(1);
  for (const fn of listeners.get("pagehide") ?? []) fn();
  await prodStore.whenFlushed();
  expect(prodRelay.writes()).toHaveLength(2);
  binding.dispose();

  // Smaller: HTTP 400 on carry() returns failed: true with unknown outcomes.
  const carry400Relay = scriptedRelay();
  carry400Relay.read(firstPage([conversationRow(CHANNEL, { unread: false })]));
  carry400Relay.write({}, { status: 400 });
  const carry400Store = createTestStore({
    host: carry400Relay.host,
    storage: memoryStorage(),
    carried: false,
    nipRsSettled: true,
  });
  await carry400Store.sync();
  const res400 = await carry400Store.carry([
    { type: "carry_unread", target: { channelId: CHANNEL } },
  ]);
  expect(res400.failed).toBe(true);
  expect(res400.outcomes).toEqual(["unknown"]);

  // Smaller: Stale POST echoed row does not overwrite a newer `since` row.
  const echoRelay = scriptedRelay();
  echoRelay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const echoStore = createTestStore({
    host: echoRelay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await echoStore.sync();
  const writeGate = holdWrites(echoRelay);
  echoRelay.write(
    applied(1, [
      conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
    ]),
  );
  echoRelay.read({
    rows: [conversationRow(CHANNEL, { unread: true, preview: hex("b") })],
    totals: totals({ channel: 1 }),
    marker: "100.6",
  });
  echoRelay.read({ rows: [], totals: null, marker: "100.7" });
  const sendP = echoStore.send([through(CHANNEL, hex("a"))]);
  await vi.waitFor(() => expect(writeGate.waiting()).toBe(true));
  // Concurrent `since` lands with newer preview hex("b") while POST is in flight.
  await echoStore.sync();
  expect(echoStore.snapshot().rows.get(`channel:${CHANNEL}`)?.preview?.id).toBe(
    hex("b"),
  );
  writeGate.release();
  await sendP;
  await echoStore.whenFlushed();
  expect(echoStore.snapshot().rows.get(`channel:${CHANNEL}`)?.preview?.id).toBe(
    hex("b"),
  );
  expect(row(echoStore, `channel:${CHANNEL}`)?.unread).toBe(true);

  // 12 + Smaller: legacy localStorage migration writes IndexedDB BEFORE removing
  // legacy key (so a no-change `since` launch stays cached), failed IDB open
  // clears `opening` for retry, and purgeActivityStorage removes flags/queue
  // even when IDB delete rejects.
  const scope = "https://example.org|idb-migrate-no-change";
  const ls = new Map<string, string>();
  ls.set(
    `buzz-activity-v2:${scope}`,
    JSON.stringify({
      v: 1,
      marker: "100.5",
      rows: [conversationRow(CHANNEL, { unread: true })],
      totals: totals({ channel: 1 }),
    }),
  );
  ls.set(
    `buzz-activity-flags-v1:${scope}`,
    JSON.stringify({ v: 1, carried: true, mutesMoved: true }),
  );
  ls.set(
    `buzz-activity-queue-v1:${scope}`,
    JSON.stringify({ v: 1, pendingMutes: { [CHANNEL]: "muted" } }),
  );
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => ls.get(key) ?? null,
    setItem: (key: string, value: string) => ls.set(key, value),
    removeItem: (key: string) => ls.delete(key),
  });
  const idbRows = new Map<string, unknown>();
  let failOpenOnce = true;
  let failDelete = false;
  vi.stubGlobal("indexedDB", {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (failOpenOnce) {
          failOpenOnce = false;
          req.error = new Error("transient open error");
          (req.onerror as (() => void) | undefined)?.();
          return;
        }
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              abort: () => {},
              objectStore: () => ({
                get: (key: string) => {
                  const r: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    r.result = idbRows.get(key);
                    (r.onsuccess as (() => void) | undefined)?.();
                    queueMicrotask(() =>
                      (tx.oncomplete as (() => void) | undefined)?.(),
                    );
                  });
                  return r;
                },
                put: (record: { scope: string }) => {
                  idbRows.set(record.scope, record);
                  queueMicrotask(() =>
                    (tx.oncomplete as (() => void) | undefined)?.(),
                  );
                },
                delete: (key: string) => {
                  queueMicrotask(() => {
                    if (failDelete) {
                      tx.error = new Error("idb delete failed");
                      (tx.onerror as (() => void) | undefined)?.();
                    } else {
                      idbRows.delete(key);
                      (tx.oncomplete as (() => void) | undefined)?.();
                    }
                  });
                },
              }),
            };
            return tx;
          },
        };
        req.result = db;
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  });

  const migStorage = browserActivityStorage(scope);
  // First open fails -> falls back to legacy localStorage WITHOUT deleting it,
  // and clears `opening` so the next load retries IDB cleanly.
  const firstLoad = await migStorage.load();
  expect(firstLoad).toMatchObject({ marker: "100.5" });
  expect(ls.has(`buzz-activity-v2:${scope}`)).toBe(true);
  // Second load opens IDB, migrates legacy into IDB, then removes legacy key.
  const secondLoad = await migStorage.load();
  expect(secondLoad).toMatchObject({ marker: "100.5" });
  expect(idbRows.has(scope)).toBe(true);
  expect(ls.has(`buzz-activity-v2:${scope}`)).toBe(false);
  migStorage.close?.();

  // purgeActivityStorage removes flags and queue even when IDB delete rejects.
  failDelete = true;
  await expect(purgeActivityStorage(scope)).rejects.toThrow(
    "idb delete failed",
  );
  expect(ls.has(`buzz-activity-flags-v1:${scope}`)).toBe(false);
  expect(ls.has(`buzz-activity-queue-v1:${scope}`)).toBe(false);

  vi.useRealTimers();
});

test("yields during first-refresh backoff without spinning, prevents late peer retries from recreating settled IDs, preserves ordered restored read->unread pairs and independent mark_read receipts, and protects same-preview and removed rows via rowReadSeq", async () => {
  vi.useFakeTimers();
  const now = 1_796_742_900_000;

  // P1 r4952252929: restart with writesOpen + restored mark + first GET 429
  // (30 s backoff) yields cleanly instead of spinning in a microtask loop,
  // then flushes once the 30 s retry succeeds.
  const backoffStorage = memoryStorage();
  const rSeed = scriptedRelay();
  rSeed.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sSeed = createTestStore({
    host: rSeed.host,
    storage: backoffStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sSeed.sync();
  await sSeed.send([through(CHANNEL, hex("a"))]);
  sSeed.dispose();

  const rBackoff = scriptedRelay();
  rBackoff.read({}, { status: 429, headers: { "retry-after": "30" } });
  rBackoff.read({ rows: [], totals: null, marker: "100.6" });
  rBackoff.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  rBackoff.read({ rows: [], totals: null, marker: "100.7" });
  vi.setSystemTime(now);
  const sBackoff = createTestStore({
    host: rBackoff.host,
    storage: backoffStorage,
    now: () => Date.now(),
    random: () => 0,
    carried: true,
    nipRsSettled: false,
  });
  await sBackoff.sync(); // 429 -> arms 30 s retry timer
  sBackoff.setNipRsSettled(true); // triggers flushHeld while !refreshed & in backoff
  await sBackoff.whenFlushed(); // resolves immediately (no infinite microtask loop!)
  expect(rBackoff.writes()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(30_000);
  await sBackoff.whenFlushed();
  expect(rBackoff.writes()).toHaveLength(1);
  expect(row(sBackoff, `channel:${CHANNEL}`)?.unread).toBe(false);

  // P2 r4952252939: overlapping sends across Window A and Window B: A settles
  // and removes the ID from storage, then B gets a delayed 429 -> B must NOT
  // recreate the ID in storage or resend it.
  const overlapStorage = memoryStorage();
  const rOverlapSeed = scriptedRelay();
  rOverlapSeed.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sOverlapSeed = createTestStore({
    host: rOverlapSeed.host,
    storage: overlapStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sOverlapSeed.sync();
  await sOverlapSeed.send([through(CHANNEL, hex("a"))]);
  sOverlapSeed.dispose();

  const rWinA = scriptedRelay();
  rWinA.read({ rows: [], totals: null, marker: "100.6" });
  const gateA = holdWrites(rWinA);
  rWinA.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  rWinA.read({ rows: [], totals: null, marker: "100.7" });
  const winA = createTestStore({
    host: rWinA.host,
    storage: overlapStorage,
    now: () => now,
    random: () => 0,
    carried: false,
    nipRsSettled: true,
  });
  const rWinB = scriptedRelay();
  rWinB.read({ rows: [], totals: null, marker: "100.6" });
  const gateB = holdWrites(rWinB);
  rWinB.write({}, { status: 429, headers: { "retry-after": "1" } });
  const winB = createTestStore({
    host: rWinB.host,
    storage: overlapStorage,
    now: () => now,
    random: () => 0,
    carried: false,
    nipRsSettled: true,
  });
  await winA.sync();
  await winB.sync();
  winA.setCarried(true);
  winB.setCarried(true);
  await vi.waitFor(() => expect(gateA.waiting() && gateB.waiting()).toBe(true));
  // Window A settles first and removes the ID from shared storage.
  gateA.release();
  await winA.whenFlushed();
  expect(
    (overlapStorage.queueValue as { held?: unknown[] })?.held,
  ).toBeUndefined();
  // Window B's overlapping request fails with 429: must NOT recreate the ID.
  gateB.release();
  await winB.whenFlushed();
  expect(
    (overlapStorage.queueValue as { held?: unknown[] })?.held,
  ).toBeUndefined();
  expect(winB.heldCount).toBe(0);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(rWinB.writes()).toHaveLength(1);

  // P2 r4952252950: while held, unread -> mark_through -> mark_unread -> quit ->
  // restart with empty `since` preserves BOTH marks in order so relay ends unread.
  const pairStorage = memoryStorage();
  const rPair1 = scriptedRelay();
  rPair1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sPair1 = createTestStore({
    host: rPair1.host,
    storage: pairStorage,
    now: () => now,
    random: () => 0,
    carried: false,
    nipRsSettled: false,
  });
  await sPair1.sync();
  await sPair1.send([through(CHANNEL, hex("a"))]);
  await sPair1.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  sPair1.dispose();

  const rPair2 = scriptedRelay();
  rPair2.read({ rows: [], totals: null, marker: "100.6" });
  rPair2.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  rPair2.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  rPair2.read({ rows: [], totals: null, marker: "100.7" });
  const sPair2 = createTestStore({
    host: rPair2.host,
    storage: pairStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sPair2.sync();
  await sPair2.whenFlushed();
  expect(rPair2.writes().map((w) => w.body)).toEqual([
    {
      intents: [
        {
          type: "mark_through",
          target: { channel_id: CHANNEL },
          message_id: hex("a"),
        },
      ],
    },
    {
      intents: [{ type: "mark_unread", target: { channel_id: CHANNEL } }],
    },
  ]);
  expect(row(sPair2, `channel:${CHANNEL}`)?.unread).toBe(true);

  // P2 r4952252960: restored `mark_read` mention receipt survives when an
  // unrelated newer message N advances the channel row on restart.
  const receiptStorage = memoryStorage();
  const rRec1 = scriptedRelay();
  rRec1.read(
    firstPage([conversationRow(CHANNEL, { unread: true, preview: hex("a") })]),
  );
  const sRec1 = createTestStore({
    host: rRec1.host,
    storage: receiptStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sRec1.sync();
  await sRec1.send([
    { type: "mark_read", target: { channelId: CHANNEL }, messageId: hex("a") },
  ]);
  sRec1.dispose();

  const rRec2 = scriptedRelay();
  rRec2.read({
    rows: [conversationRow(CHANNEL, { unread: true, preview: hex("b") })],
    totals: totals({ channel: 1 }),
    marker: "100.6",
  });
  rRec2.write(applied(1));
  rRec2.read({ rows: [], totals: null, marker: "100.7" });
  const sRec2 = createTestStore({
    host: rRec2.host,
    storage: receiptStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sRec2.sync();
  await sRec2.whenFlushed();
  expect(rRec2.writes()).toHaveLength(1);
  expect(rRec2.writes()[0]?.body).toEqual({
    intents: [
      {
        type: "mark_read",
        target: { channel_id: CHANNEL },
        message_id: hex("a"),
      },
    ],
  });

  // P2 r4952252967: same-preview `since` marking unread (and `since` removing
  // a row) arriving after POST dispatch is NOT clobbered by `this.list.intend`
  // or a slow POST echo.
  const samePreviewRelay = scriptedRelay();
  samePreviewRelay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: true, preview: hex("a") }),
      conversationRow(DM, { kind: "dm", unread: true, preview: hex("b") }),
    ]),
  );
  const samePreviewStore = createTestStore({
    host: samePreviewRelay.host,
    storage: memoryStorage(),
    carried: true,
    nipRsSettled: true,
  });
  await samePreviewStore.sync();
  const slowGate = holdWrites(samePreviewRelay);
  samePreviewRelay.write(
    applied(2, [
      conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
      conversationRow(DM, { kind: "dm", unread: false, preview: hex("b") }),
    ]),
  );
  samePreviewRelay.read({
    rows: [conversationRow(CHANNEL, { unread: true, preview: hex("a") })],
    removed: [{ kind: "dm", id: DM }],
    totals: totals({ channel: 1 }),
    marker: "100.6",
  });
  samePreviewRelay.read({ rows: [], totals: null, marker: "100.7" });
  const slowSend = samePreviewStore.send([
    through(CHANNEL, hex("a")),
    through(DM, hex("b")),
  ]);
  await vi.waitFor(() => expect(slowGate.waiting()).toBe(true));
  await samePreviewStore.sync();
  // While the write is still in flight, snapshot overlays `heldInFlight`; DM was already removed.
  expect(row(samePreviewStore, `dm:${DM}`)).toBeUndefined();
  slowGate.release();
  await slowSend;
  await samePreviewStore.whenFlushed();
  // Once the slow POST finishes, neither `list.intend` nor the stale echo may
  // overwrite the newer `since` unread flag or re-insert the removed DM.
  expect(row(samePreviewStore, `channel:${CHANNEL}`)?.unread).toBe(true);
  expect(row(samePreviewStore, `dm:${DM}`)).toBeUndefined();

  // P2 r4952668685: unchanged 30 s `since` overlap (same marker `seq`: 100.5 ->
  // 100.6) does NOT drop a pending restored read.
  const skewStorage = memoryStorage();
  const rSkew1 = scriptedRelay();
  rSkew1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sSkew1 = createTestStore({
    host: rSkew1.host,
    storage: skewStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sSkew1.sync();
  await sSkew1.send([through(CHANNEL, hex("a"))]);
  sSkew1.dispose();

  const rSkew2 = scriptedRelay();
  rSkew2.read({
    rows: [conversationRow(CHANNEL, { unread: true })],
    totals: totals({ channel: 1 }),
    marker: "100.6",
  });
  rSkew2.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  rSkew2.read({ rows: [], totals: null, marker: "101.0" });
  const sSkew2 = createTestStore({
    host: rSkew2.host,
    storage: skewStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  await sSkew2.sync();
  await sSkew2.whenFlushed();
  expect(rSkew2.writes()).toHaveLength(1);
  expect(row(sSkew2, `channel:${CHANNEL}`)?.unread).toBe(false);

  // P2 r4952668699: Window B awaits its startup refresh while Window A settles
  // the shared restored `mark_unread` and removes its ID -> Window B re-checks
  // storage after refresh and sends nothing.
  const recheckStorage = memoryStorage();
  const rRcSeed = scriptedRelay();
  rRcSeed.read(firstPage([conversationRow(CHANNEL, { unread: false })]));
  const sRcSeed = createTestStore({
    host: rRcSeed.host,
    storage: recheckStorage,
    now: () => now,
    carried: false,
    nipRsSettled: false,
  });
  await sRcSeed.sync();
  await sRcSeed.send([{ type: "mark_unread", target: { channelId: CHANNEL } }]);
  sRcSeed.dispose();

  const rRcA = scriptedRelay();
  rRcA.read({ rows: [], totals: null, marker: "100.6" });
  rRcA.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  rRcA.read({ rows: [], totals: null, marker: "101.0" });
  const rcWinA = createTestStore({
    host: rRcA.host,
    storage: recheckStorage,
    now: () => now,
    carried: true,
    nipRsSettled: true,
  });
  const rRcB = scriptedRelay();
  let releaseBRefresh: (() => void) | undefined;
  const realBReq = rRcB.host.request;
  rRcB.host.request = async (path, body, signal) => {
    if (body === undefined && !releaseBRefresh) {
      await new Promise<void>((resolve) => {
        releaseBRefresh = resolve;
      });
    }
    return realBReq(path, body, signal);
  };
  rRcB.read({ rows: [], totals: null, marker: "100.6" });
  const rcWinB = createTestStore({
    host: rRcB.host,
    storage: recheckStorage,
    now: () => now,
    carried: true,
    nipRsSettled: false,
  });
  // Start Window B's refresh (held), open writes so flushHeld awaits refresh.
  rcWinB.setNipRsSettled(true);
  await vi.waitFor(() => expect(releaseBRefresh).toBeDefined());
  // Window A settles and removes the ID from storage while B's refresh is pending.
  await rcWinA.sync();
  await rcWinA.whenFlushed();
  expect(rRcA.writes()).toHaveLength(1);
  // Release B's stale empty refresh: B must re-check storage and send nothing.
  releaseBRefresh?.();
  await rcWinB.whenFlushed();
  expect(rRcB.writes()).toHaveLength(0);

  // P2 r4948992945: user Clear cache (`clear({ keepQueued: true })`) clears
  // the list cache while keeping queued marks waiting to retry intact.
  const ccStorage = memoryStorage();
  const rCc = scriptedRelay();
  rCc.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  rCc.write({}, { status: 429, headers: { "retry-after": "60" } });
  const sCc = createTestStore({
    host: rCc.host,
    storage: ccStorage,
    now: () => now,
    random: () => 0,
    carried: true,
    nipRsSettled: true,
  });
  await sCc.sync();
  await sCc.send([through(CHANNEL, hex("a"))]);
  expect(sCc.heldCount).toBe(1);
  sCc.clear({ keepQueued: true });
  expect(sCc.snapshot().rows.size).toBe(0);
  expect(sCc.heldCount).toBe(1);
  rCc.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  rCc.write(applied(1, [conversationRow(CHANNEL, { unread: false })]));
  rCc.read({ rows: [], totals: null, marker: "100.6" });
  await sCc.sync();
  await sCc.whenFlushed();
  expect(rCc.writes()).toHaveLength(2);
  expect(row(sCc, `channel:${CHANNEL}`)?.unread).toBe(false);

  vi.useRealTimers();
});
