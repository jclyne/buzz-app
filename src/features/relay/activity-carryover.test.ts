import { afterEach, expect, it, vi } from "vitest";
import type { ReadIntent } from "./activity-api";
import {
  carryIntents,
  createCarryover,
  evidenceReady,
  muteIntents,
  nipRsSettled,
  type CarryoverSource,
} from "./activity-carryover";
import {
  applied,
  CHANNEL,
  conversationRow,
  DM,
  firstPage,
  hex,
  ME,
  memoryStorage,
  OTHER,
  ROOT,
  scriptedRelay,
  threadRow,
  totals,
} from "./activity-relay-fixture";
import {
  forgetActivityList,
  purgeActivityStorage,
  browserActivityStorage,
} from "./activity-storage";
import { type ActivityStore, createActivityStore } from "./activity-store";
import type { ReadSyncSnapshot } from "./read-state";
import { EMPTY_READ_STATE, type ReadState } from "./read-state-model";
import type {
  ThreadActivitySnapshot,
  UnreadCapability,
  UnreadSnapshot,
} from "./unread";

const stores: ActivityStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function makeStore(
  rows: unknown[] = [conversationRow(CHANNEL, { unread: false })],
  storage = memoryStorage(),
) {
  const relay = scriptedRelay();
  relay.read(firstPage(rows));
  const store = createActivityStore({ host: relay.host, storage });
  stores.push(store);
  return { relay, storage, store };
}

function makeSnapshot(
  channelId: string,
  overrides: Partial<UnreadSnapshot> = {},
): UnreadSnapshot {
  return {
    target: { kind: "channel", channelId },
    observedCount: 0,
    attentionCount: 0,
    coverage: "observed",
    freshness: "observed",
    manual: "none",
    sampled: true,
    ...overrides,
  };
}

function makeSource(
  overrides: {
    snapshots?: Record<string, UnreadSnapshot>;
    sampled?: boolean;
    readFloor?: number;
    sharedChannelUnread?: (
      channelId: string,
      dm: boolean,
      muted: boolean,
    ) => boolean;
    sharedPreviewUnread?: (
      channelId: string,
      messageId: string,
      rootId?: string,
      muted?: boolean,
    ) => boolean | undefined;
    resolvePreviews?: (
      targets: readonly Readonly<{
        channelId: string;
        messageId: string;
        rootId?: string;
      }>[],
    ) => Promise<boolean>;
    hasUnreadAfter?: (
      channelId: string,
      since: number,
      excludeMessageId: string,
      muted: boolean,
    ) => Promise<boolean | undefined>;
    hasChannelReceipt?: (channelId: string) => boolean;
    sharedUnreadThreads?: Record<string, ReadonlySet<string>>;
    manualThreads?: Record<string, ReadonlySet<string>>;
    lookupState?: Readonly<{
      pending: ReadonlySet<string>;
      failed: ReadonlySet<string>;
    }>;
    cutOff?: ReadonlySet<string>;
    readState?: ReadState;
    sync?: ReadSyncSnapshot;
    channels?: readonly { id: string; dm: boolean }[];
    confirmed?: boolean;
    muted?: ReadonlySet<string> | undefined;
  } = {},
): CarryoverSource {
  const sync: ReadSyncSnapshot = overrides.sync ?? {
    capability: "frontier-sync",
    status: "reconciled",
    completeness: "snapshot",
  };
  const emptySet = new Set<string>();
  const base = {
    snapshot: (target: { channelId: string }) =>
      overrides.snapshots?.[target.channelId] ?? makeSnapshot(target.channelId),
    activity: (channelId: string): ThreadActivitySnapshot => ({
      channelId,
      coverage: "observed",
      freshness: "observed",
      items: [],
    }),
    sync: () => sync,
    subscribeSync: () => () => {},
    ensure: async () => {},
  } as unknown as UnreadCapability;
  return {
    base,
    sampled: () =>
      overrides.sampled ??
      (overrides.snapshots
        ? Object.values(overrides.snapshots).some(
            (snap) => snap.sampled === true,
          )
        : true),
    cutOff: (channelId: string) => overrides.cutOff?.has(channelId) ?? false,
    readFloor: () => overrides.readFloor ?? 0,
    sharedChannelUnread:
      overrides.sharedChannelUnread ??
      ((channelId, dm, muted) => {
        const snap = base.snapshot({ kind: "channel", channelId });
        return (
          snap.manual !== "none" ||
          ((snap.observedCount ?? 0) > 0 &&
            (dm || !muted || (snap.attentionCount ?? 0) > 0))
        );
      }),
    sharedPreviewUnread: overrides.sharedPreviewUnread ?? (() => undefined),
    resolvePreviews: overrides.resolvePreviews ?? (async () => true),
    hasUnreadAfter: overrides.hasUnreadAfter ?? (async () => false),
    hasChannelReceipt: overrides.hasChannelReceipt ?? (() => false),
    sharedUnreadThreads: (channelId: string) =>
      overrides.sharedUnreadThreads?.[channelId] ?? emptySet,
    manualThreads: (channelId: string) =>
      overrides.manualThreads?.[channelId] ?? emptySet,
    lookupState: () =>
      overrides.lookupState ?? { pending: emptySet, failed: emptySet },
    subscribeEvidence: () => () => {},
    readState: () => overrides.readState ?? EMPTY_READ_STATE,
    channels: () => overrides.channels ?? [{ id: CHANNEL, dm: false }],
    confirmed: () => overrides.confirmed ?? true,
    muted: () => ("muted" in overrides ? overrides.muted : new Set<string>()),
    viewer: ME,
  };
}

it("nipRsSettled returns true for unsupported or known completeness and false for unknown", () => {
  expect(
    nipRsSettled({
      capability: "unsupported",
      status: "local",
      completeness: "unknown",
    }),
  ).toBe(true);
  expect(
    nipRsSettled({
      capability: "frontier-sync",
      status: "reconciled",
      completeness: "snapshot",
    }),
  ).toBe(true);
  expect(
    nipRsSettled({
      capability: "frontier-sync",
      status: "pending",
      completeness: "unknown",
    }),
  ).toBe(false);
});

it("muteIntents emits set_state muted only for listed unmuted rows, never unmuting relay-muted rows", async () => {
  const { store } = makeStore([
    conversationRow(CHANNEL, { unread: false, muted: false }),
    conversationRow(DM, { kind: "dm", unread: false, muted: true }),
    threadRow(ROOT, CHANNEL, { unread: false }),
  ]);
  await store.sync();
  expect(muteIntents(new Set([CHANNEL]), store)).toEqual([
    { type: "set_state", target: { channelId: CHANNEL }, state: "muted" },
  ]);
});

it("carryIntents carries NIP-RS-unread channels and listed threads with stored state and uses preview fallback for cutOff channels", async () => {
  const { store } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: hex("a"),
      author: OTHER,
      createdAt: 200,
    }),
    conversationRow(DM, {
      kind: "dm",
      unread: false,
      preview: hex("b"),
      author: OTHER,
      createdAt: 300,
    }),
    threadRow(ROOT, CHANNEL, { unread: false }),
  ]);
  await store.sync();
  const source = makeSource({
    channels: [
      { id: CHANNEL, dm: false },
      { id: DM, dm: true },
    ],
    snapshots: {
      [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 2 }),
      [DM]: makeSnapshot(DM, { observedCount: 0 }),
    },
    sharedUnreadThreads: {
      [CHANNEL]: new Set([ROOT]),
    },
    cutOff: new Set([DM]),
    readState: {
      frontiers: {
        [CHANNEL]: 100,
        [DM]: 150, // older than DM preview createdAt=300
        [`thread:${ROOT}`]: 50,
      },
      overrides: {},
    },
  });
  expect(evidenceReady(source, store)).toBe(true);
  expect(carryIntents(source, store)).toEqual([
    { type: "carry_unread", target: { channelId: CHANNEL } },
    { type: "carry_unread", target: { channelId: CHANNEL, rootId: ROOT } },
    { type: "carry_unread", target: { channelId: DM } },
  ]);
});

it("carryover sends mutes first, then carry_unread in <=100 batches, retries unknowns, persists carried, and flushes held marks strictly after carry_unread", async () => {
  vi.useFakeTimers();
  const channelIds = Array.from({ length: 105 }, (_, i) => `ch-${i}`);
  const rows = [
    conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ...channelIds.map((id) => conversationRow(id, { unread: false })),
  ];
  const storage = memoryStorage();
  const { relay, store } = makeStore(rows, storage);
  await store.sync();

  // Hold a normal mark on a non-carried channel before carryover settles: it
  // must NEVER go ahead of carry_unread, and flushes strictly after it.
  await store.send([
    {
      type: "mark_through",
      target: { channelId: DM },
      messageId: hex("a"),
    },
  ]);
  expect(store.heldCount).toBe(1);
  expect(relay.writes()).toEqual([]);

  const snapshots = Object.fromEntries(
    channelIds.map((id) => [id, makeSnapshot(id, { observedCount: 1 })]),
  );
  const frontiers = Object.fromEntries(channelIds.map((id) => [id, 50]));
  const source = makeSource({
    channels: [
      { id: DM, dm: true },
      ...channelIds.map((id) => ({ id, dm: false })),
    ],
    snapshots,
    readState: { frontiers, overrides: {} },
    muted: new Set([DM]),
  });

  // 1. Mute move: applied.
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  // 2. carry_unread batch 1 (100): 99 applied + 1 unknown; batch 2 (5): applied.
  relay.write({
    outcomes: [...Array.from({ length: 99 }, () => "applied"), "unknown"],
    rows: [],
  });
  relay.write(applied(5));
  relay.read({ rows: [], totals: null, marker: "100.7" });
  // 3. Retry of the 1 unknown carry_unread: applied.
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.8" });
  // 4. Held mark_through flushes AFTER carryover opens the hold.
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.9" });

  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  await store.whenFlushed();

  expect(store.isMutesMoved).toBe(true);
  expect(store.isCarried).toBe(true);
  expect(store.heldCount).toBe(0);
  expect(storage.flagValue).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });

  // Verify exact wire order: set_state -> carry_unread(100) -> carry_unread(5) -> carry_unread(1 retry) -> mark_through(1).
  const written = relay.writes().map((req) => {
    const intents = (req.body as { intents: { type: string }[] }).intents;
    return {
      count: intents.length,
      types: [...new Set(intents.map((i) => i.type))],
    };
  });
  expect(written).toEqual([
    { count: 1, types: ["set_state"] },
    { count: 100, types: ["carry_unread"] },
    { count: 5, types: ["carry_unread"] },
    { count: 1, types: ["carry_unread"] },
    { count: 1, types: ["mark_through"] },
  ]);

  // Restart with persisted flags: carryover does not rerun and writes are open once NIP-RS settles.
  const again = scriptedRelay();
  again.read(firstPage(rows));
  const restarted = createActivityStore({
    host: again.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(restarted);
  expect(restarted.isCarried).toBe(true);
  expect(restarted.isMutesMoved).toBe(true);
  expect(restarted.writesOpen).toBe(true);

  carryover.dispose();
});

it("retries failed flags save on the next persist so carryover does not rerun after quota recovery", async () => {
  let allowFlagSave = false;
  const storage = memoryStorage();
  const realSave = storage.flags.save;
  storage.flags.save = (value: unknown) =>
    allowFlagSave ? realSave(value) : false;

  const { relay, store } = makeStore(
    [conversationRow(CHANNEL, { unread: false })],
    storage,
  );
  await store.sync();
  const source = makeSource({ readState: EMPTY_READ_STATE });
  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  expect(store.isCarried).toBe(true);
  expect(storage.flagValue).toBeUndefined();

  // Quota recovers: next sync persists flags too.
  allowFlagSave = true;
  relay.read({ rows: [], totals: totals(), marker: "100.6" });
  await store.sync();
  expect(storage.flagValue).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  carryover.dispose();
});

it("store.carry refuses non-carryover intents", async () => {
  const { store } = makeStore();
  await store.sync();
  await expect(
    store.carry([
      {
        type: "mark_through",
        target: { channelId: CHANNEL },
        messageId: hex("a"),
      } as ReadIntent,
    ]),
  ).rejects.toThrow("Only carryover and mute intents skip the hold");
});

it("forgetActivityList keeps carryover flags while purgeActivityStorage removes both list and flags", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  const storage = browserActivityStorage("part-1");
  await storage.save({ v: 1, marker: "1.0", rows: [], totals: totals() });
  storage.flags?.save({ v: 1, carried: true, mutesMoved: true });

  await forgetActivityList("part-1");
  expect(await storage.load()).toBeNull();
  expect(storage.flags?.load()).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });

  await purgeActivityStorage("part-1");
  expect(storage.flags?.load()).toBeNull();
  expect(values.size).toBe(0);
});

it("honours 429 Retry-After on carryover writes without back-to-back retries", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
  ]);
  await store.sync();
  const source = makeSource({
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 1 }) },
    readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
  });

  // First carry_unread POST gets 429 with Retry-After: 120.
  relay.write({}, { status: 429, headers: { "retry-after": "120" } });
  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  // Stopped after ONE failed POST, not three back-to-back.
  expect(relay.writes()).toHaveLength(1);
  expect(store.isCarried).toBe(false);

  // Inside the 120 s Retry-After window, no further POSTs are sent.
  await vi.advanceTimersByTimeAsync(119_000);
  expect(relay.writes()).toHaveLength(1);

  // At 120 s, retries once and succeeds.
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(relay.writes()).toHaveLength(2);
  carryover.dispose();
});

it("carryIntents excludes device-only message marks on both channels and threads", async () => {
  const markedOnlyThread = hex("7");
  const mixedThread = hex("8");
  const { store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    conversationRow(DM, { kind: "dm", unread: false }),
    threadRow(markedOnlyThread, CHANNEL, { unread: false }),
    threadRow(mixedThread, CHANNEL, { unread: false }),
  ]);
  await store.sync();

  const source = makeSource({
    channels: [
      { id: CHANNEL, dm: false },
      { id: DM, dm: true },
    ],
    snapshots: {
      // CHANNEL has only a device-local message mark: must NOT emit carry_unread.
      [CHANNEL]: makeSnapshot(CHANNEL, {
        observedCount: 1,
        attentionCount: 0,
        marked: { count: 1, attention: 0 },
        row: {
          observedCount: 1,
          attentionCount: 0,
          threadCount: 0,
          markedCount: 1,
        },
      }),
      // DM has 1 device mark plus 1 genuine unread message: MUST emit carry_unread.
      [DM]: makeSnapshot(DM, {
        observedCount: 2,
        attentionCount: 2,
        marked: { count: 1, attention: 1 },
        row: {
          observedCount: 2,
          attentionCount: 2,
          threadCount: 0,
          markedCount: 0,
        },
      }),
    },
    sharedChannelUnread: (channelId) => channelId === DM,
    sharedUnreadThreads: {
      [CHANNEL]: new Set([mixedThread]),
    },
    readState: {
      frontiers: {
        [CHANNEL]: 50,
        [DM]: 50,
        [`thread:${markedOnlyThread}`]: 50,
        [`thread:${mixedThread}`]: 50,
      },
      overrides: {},
    },
  });

  expect(carryIntents(source, store)).toEqual([
    {
      type: "carry_unread",
      target: { channelId: CHANNEL, rootId: mixedThread },
    },
    { type: "carry_unread", target: { channelId: DM } },
  ]);
});

it("carries unlisted channels and retained threads independently of parent row, skips read empty channels, and never replays applied batches on 429", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const emptyCh = "33333333-3333-3333-3333-333333333333";
  const evictedCh = "44444444-4444-4444-4444-444444444444";
  const orphanThread = hex("9");
  const { relay, store } = makeStore([
    // Empty read channel (preview: null) must NOT be carried as unread even when cutOff.
    { ...conversationRow(emptyCh, { unread: false }), preview: null },
    // Retained thread whose parent channel (evictedCh) is absent from the cached relay rows.
    threadRow(orphanThread, evictedCh, { unread: false }),
  ]);
  await store.sync();

  const source = makeSource({
    channels: [
      { id: emptyCh, dm: false },
      { id: evictedCh, dm: false },
    ],
    snapshots: {
      [emptyCh]: {
        target: { kind: "channel", channelId: emptyCh },
        observedCount: 0,
        attentionCount: 0,
        coverage: "observed",
        freshness: "observed",
        manual: "none",
      },
      [evictedCh]: makeSnapshot(evictedCh, { observedCount: 2 }),
    },
    cutOff: new Set([emptyCh]),
    sharedUnreadThreads: {
      [evictedCh]: new Set([orphanThread]),
    },
    muted: new Set([evictedCh]),
    readState: {
      frontiers: {
        [emptyCh]: 50,
        [evictedCh]: 50,
        [`thread:${orphanThread}`]: 50,
      },
      overrides: {},
    },
  });

  // Unlisted channel in muted preferences still emits set_state muted.
  expect(muteIntents(new Set([evictedCh]), store)).toEqual([
    { type: "set_state", target: { channelId: evictedCh }, state: "muted" },
  ]);
  // Read empty channel is skipped; unlisted channel's unread + orphan thread are both carried.
  expect(carryIntents(source, store)).toEqual([
    {
      type: "carry_unread",
      target: { channelId: evictedCh, rootId: orphanThread },
    },
  ]);

  // 101 mute intents: batch 1 (100) applies, batch 2 (1) hits 429; retry sends ONLY the 1 remaining intent.
  const manyMuted = new Set(
    Array.from({ length: 101 }, (_, i) => `ch-muted-${i}`),
  );
  const batchSource = makeSource({
    channels: [],
    muted: manyMuted,
    readState: EMPTY_READ_STATE,
  });
  relay.write(applied(100));
  relay.write({}, { status: 429, headers: { "retry-after": "30" } });
  const carryover = createCarryover(batchSource, store, () => 0);
  await carryover.run();
  expect(relay.writes()).toHaveLength(2);
  expect(store.isMutesMoved).toBe(false);

  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await vi.advanceTimersByTimeAsync(30_000);
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(relay.writes()).toHaveLength(3);
  expect(
    (relay.writes()[2]?.body as { intents: unknown[] } | undefined)?.intents,
  ).toHaveLength(1);
  carryover.dispose();
});

it("carries threads with a marked root + unread reply, carries manual whole-thread marks, and waits for pending lookupState", async () => {
  const rootMarkedThread = hex("b");
  const manualUndoThread = hex("c");
  const { store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    threadRow(rootMarkedThread, CHANNEL, { unread: false }),
    threadRow(manualUndoThread, CHANNEL, { unread: false }),
  ]);
  await store.sync();

  // 1. Thread with a marked root + 1 real unread reply (supplied via host-only
  //    sharedUnreadThreads) MUST carry; manual whole-thread Undo mark MUST carry.
  const source = makeSource({
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    sharedUnreadThreads: { [CHANNEL]: new Set([rootMarkedThread]) },
    manualThreads: { [CHANNEL]: new Set([manualUndoThread]) },
    readState: {
      frontiers: {
        [CHANNEL]: 50,
        [`thread:${rootMarkedThread}`]: 50,
      },
      overrides: {},
    },
  });
  expect(carryIntents(source, store)).toEqual([
    {
      type: "carry_unread",
      target: { channelId: CHANNEL, rootId: rootMarkedThread },
    },
    {
      type: "carry_unread",
      target: { channelId: CHANNEL, rootId: manualUndoThread },
    },
  ]);

  // 2. evidenceReady returns false while a channel still has pending thread parent lookups.
  const waitingSource = makeSource({
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    lookupState: { pending: new Set([CHANNEL]), failed: new Set() },
    readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
  });
  expect(evidenceReady(waitingSource, store)).toBe(false);
});

it("skips locally invalid sidebar mute IDs (e.g. containing colons) so valid mutes and carryover drain cleanly", async () => {
  const { store } = makeStore([conversationRow(CHANNEL, { unread: false })]);
  await store.sync();
  expect(muteIntents(new Set(["old:room", CHANNEL]), store)).toEqual([
    { type: "set_state", target: { channelId: CHANNEL }, state: "muted" },
  ]);
});

it("carries unread channels whose stored NIP-RS state is a legacy activity:<channelId> or sidebar seen:<channelId> frontier", async () => {
  const { store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    conversationRow(DM, { kind: "dm", unread: false }),
  ]);
  await store.sync();
  const source = makeSource({
    channels: [
      { id: CHANNEL, dm: false },
      { id: DM, dm: true },
    ],
    snapshots: {
      [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 2 }),
      [DM]: makeSnapshot(DM, { observedCount: 1 }),
    },
    readState: {
      frontiers: { [`activity:${CHANNEL}`]: 50, [`seen:${DM}`]: 20 },
      overrides: {},
    },
  });
  expect(carryIntents(source, store)).toEqual([
    { type: "carry_unread", target: { channelId: CHANNEL } },
    { type: "carry_unread", target: { channelId: DM } },
  ]);
});

it("carries a channel via sharedChannelUnread when a genuinely unread message also carries a device mark", async () => {
  const { store } = makeStore([conversationRow(CHANNEL, { unread: false })]);
  await store.sync();
  const baseSource = makeSource({
    // Aggregate snapshot.marked would have subtracted out the unread message if used naively,
    // while host-private sharedChannelUnread preserves the genuinely unread message.
    snapshots: {
      [CHANNEL]: makeSnapshot(CHANNEL, {
        observedCount: 1,
        marked: { count: 1, attention: 0 },
        row: {
          observedCount: 1,
          attentionCount: 0,
          threadCount: 0,
          markedCount: 1,
        },
      }),
    },
    readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
  });
  const source: CarryoverSource = {
    ...baseSource,
    sharedChannelUnread: (channelId) => channelId === CHANNEL,
  };
  expect(carryIntents(source, store)).toEqual([
    { type: "carry_unread", target: { channelId: CHANNEL } },
  ]);
});

it("carries explicit channel marks without stored frontiers, excludes archived/hidden cached thread channels, and settles on sampled/failed lookup signals", async () => {
  const archivedCh = "55555555-5555-5555-5555-555555555555";
  const archivedThread = hex("e");
  const { store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    conversationRow(DM, { kind: "dm", unread: false }),
    threadRow(archivedThread, archivedCh, { unread: false }),
  ]);
  await store.sync();

  // Explicit local-only channel mark with empty frontiers/overrides MUST carry,
  // while DM unread only due to empty read state must NOT carry, and archivedCh
  // (absent from source.channels()) must NOT be carried via its cached thread row.
  const source: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: DM, dm: true },
      ],
      snapshots: {
        [CHANNEL]: makeSnapshot(CHANNEL, {
          observedCount: 0,
          manual: "local-only",
        }),
        [DM]: makeSnapshot(DM, { observedCount: 2, manual: "none" }),
      },
      manualThreads: { [archivedCh]: new Set([archivedThread]) },
      readState: EMPTY_READ_STATE,
    }),
  };
  expect(carryIntents(source, store)).toEqual([
    { type: "carry_unread", target: { channelId: CHANNEL } },
  ]);

  // Engine signal readiness: empty account with sampled() === true is ready even
  // with zero observed channels; pending lookup holds; failed lookup ends wait.
  let lookupPending = true;
  let lookupFailed = false;
  const signalSource: CarryoverSource = {
    ...makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      snapshots: {
        [CHANNEL]: {
          target: { kind: "channel", channelId: CHANNEL },
          observedCount: null,
          attentionCount: null,
          coverage: "unknown",
          freshness: "observed",
          manual: "none",
        },
      },
      readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
    }),
    sampled: () => true,
    lookupState: () => ({
      pending: lookupPending ? new Set([CHANNEL]) : new Set(),
      failed: lookupFailed ? new Set([CHANNEL]) : new Set(),
    }),
  };
  expect(evidenceReady(signalSource, store)).toBe(false);
  lookupPending = false;
  lookupFailed = true;
  // A failed lookup is still retrying: evidenceReady must keep waiting until it succeeds.
  expect(evidenceReady(signalSource, store)).toBe(false);
  lookupFailed = false;
  expect(evidenceReady(signalSource, store)).toBe(true);
});

it("reconciles and persists a mute removed during carryover retry backoff across restart", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const remoteMutedCh = "77777777-7777-7777-7777-777777777777";
  const storage = memoryStorage();
  const { relay, store } = makeStore(
    [
      conversationRow(CHANNEL, { unread: false, muted: true }), // already muted in both places
      conversationRow(DM, { kind: "dm", unread: false, muted: false }), // waiting on 429
      conversationRow(remoteMutedCh, { unread: false, muted: true }), // remote-only mute
    ],
    storage,
  );
  await store.sync();

  let currentMuted = new Set([CHANNEL, DM]);
  const source: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: DM, dm: true },
        { id: remoteMutedCh, dm: false },
      ],
      readState: EMPTY_READ_STATE,
    }),
    muted: () => currentMuted,
  };

  // Initial mute move sends DM (CHANNEL already muted on relay) -> 429; user unmutes BOTH CHANNEL and DM during backoff.
  relay.write({}, { status: 429, headers: { "retry-after": "30" } });
  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  expect(store.isMutesMoved).toBe(false);

  currentMuted = new Set();
  await carryover.run();
  // Both reversals persisted immediately in queue storage even while waiting on backoff; remote-only mute untouched!
  expect(storage.queueValue).toEqual({
    v: 1,
    pendingMutes: { [CHANNEL]: "default", [DM]: "default" },
  });
  carryover.dispose();

  // App quits and restarts: the new session sends set_state default for BOTH CHANNEL and DM
  // (never touching remoteMutedCh) and clears pendingMutes once applied.
  const restartedRelay = scriptedRelay();
  restartedRelay.read(
    firstPage([
      conversationRow(CHANNEL, { unread: false, muted: true }),
      conversationRow(DM, { kind: "dm", unread: false, muted: true }),
      conversationRow(remoteMutedCh, { unread: false, muted: true }),
    ]),
  );
  restartedRelay.write(
    applied(2, [
      conversationRow(CHANNEL, { unread: false, muted: false }),
      conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ]),
  );
  restartedRelay.read({ rows: [], totals: null, marker: "100.6" });
  const restartedStore = createActivityStore({
    host: restartedRelay.host,
    storage,
  });
  stores.push(restartedStore);
  await restartedStore.sync();

  const restartedCarryover = createCarryover(source, restartedStore, () => 0);
  await restartedCarryover.run();
  expect(restartedStore.isMutesMoved).toBe(true);
  expect(restartedStore.isCarried).toBe(true);
  expect(restartedRelay.writes()[0]?.body).toEqual({
    intents: expect.arrayContaining([
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
      { type: "set_state", target: { channel_id: DM }, state: "default" },
    ]),
  });
  expect(
    (restartedRelay.writes()[0]?.body as { intents: unknown[] } | undefined)
      ?.intents,
  ).toHaveLength(2);
  expect(storage.flagValue).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  restartedCarryover.dispose();
});

it("retires settled mute reversals, catches new mutes added mid-flight, respects sharedPreviewUnread on cut-off rows, and drains held marks when an evicted channel is cut off", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);

  // 1. Cut-off channel whose retained preview was already seen on the sidebar row
  //    must NOT carry even when preview.createdAt > frontier.
  const seenPreviewId = hex("f");
  const evictedCutOff = "66666666-6666-6666-6666-666666666666";
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: seenPreviewId,
      createdAt: 15,
    }),
  ]);
  await store.sync();
  const cutOffSource: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: evictedCutOff, dm: false },
      ],
      snapshots: {
        [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }),
        [evictedCutOff]: {
          target: { kind: "channel", channelId: evictedCutOff },
          observedCount: null,
          attentionCount: null,
          coverage: "unknown",
          freshness: "observed",
          manual: "none",
        },
      },
      cutOff: new Set([CHANNEL, evictedCutOff]),
      readState: {
        frontiers: { [CHANNEL]: 12, [evictedCutOff]: 10 },
        overrides: {},
      },
    }),
    sharedChannelUnread: () => false,
    sharedPreviewUnread: (ch, id) =>
      ch === CHANNEL && id === seenPreviewId ? false : undefined,
  };
  // Evicted cut-off channel (row === undefined) must not block evidenceReady.
  expect(evidenceReady(cutOffSource, store)).toBe(true);
  expect(carryIntents(cutOffSource, store)).toEqual([]);

  // Queue an unrelated held mark; carryover settles and drains it cleanly.
  await store.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: seenPreviewId,
    },
  ]);
  expect(store.heldCount).toBe(1);
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  const c0 = createCarryover(cutOffSource, store, () => 0);
  await c0.run();
  await store.whenFlushed();
  expect(store.isCarried).toBe(true);
  expect(store.heldCount).toBe(0);
  c0.dispose();

  // 2. Unmuting during backoff retires sentMutes once the reversal applies (one
  //    default write, then settleMutes/settleCarryover), AND a new mute added
  //    while the final mute write is in flight is sent before settleMutes().
  const { relay: r2, store: s2 } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    conversationRow(DM, { kind: "dm", unread: false }),
  ]);
  await s2.sync();
  let mutedSet = new Set([CHANNEL]);
  const s2Source: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: DM, dm: true },
      ],
      readState: EMPTY_READ_STATE,
    }),
    muted: () => mutedSet,
  };
  r2.write({}, { status: 429, headers: { "retry-after": "5" } });
  const c2 = createCarryover(s2Source, s2, () => 0);
  await c2.run();
  expect(s2.isMutesMoved).toBe(false);

  // Unmute CHANNEL during backoff; while its default write is in flight, mute DM.
  mutedSet = new Set();
  await c2.run();
  const realReq = r2.host.request;
  let injectedNewMute = false;
  r2.host.request = async (path, body, signal) => {
    if (body !== undefined && !injectedNewMute) {
      injectedNewMute = true;
      mutedSet = new Set([DM]);
    }
    return realReq(path, body, signal);
  };
  r2.write(applied(1)); // CHANNEL -> default
  r2.read({ rows: [], totals: null, marker: "100.6" });
  r2.write(applied(1)); // DM -> muted
  r2.read({ rows: [], totals: null, marker: "100.7" });
  await vi.advanceTimersByTimeAsync(5_000);
  await vi.waitFor(() => expect(s2.isCarried).toBe(true));
  expect(s2.isMutesMoved).toBe(true);
  expect(r2.writes().map((w) => w.body)).toEqual([
    {
      intents: [
        { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
      ],
    },
    {
      intents: [
        {
          type: "set_state",
          target: { channel_id: CHANNEL },
          state: "default",
        },
      ],
    },
    {
      intents: [
        { type: "set_state", target: { channel_id: DM }, state: "muted" },
      ],
    },
  ]);
  c2.dispose();
});

it("honors readFloor and seen:msg:<id> on unretained previews while keeping explicit marks and unreceipted mentions unread", async () => {
  const chFloor = "11111111-1111-1111-1111-111111111111";
  const chReceipt = "22222222-2222-2222-2222-222222222222";
  const chUnreceipted = "33333333-3333-3333-3333-333333333333";
  const chOverride = "44444444-4444-4444-4444-444444444444";
  const oldThread = hex("1");
  const receiptMsg = hex("2");
  const unreceiptedMsg = hex("3");
  const overrideMsg = hex("4");
  const { store } = makeStore([
    conversationRow(chFloor, {
      unread: false,
      preview: hex("5"),
      createdAt: 15,
    }),
    {
      ...threadRow(oldThread, chFloor, { unread: false }),
      preview: { id: hex("6"), pubkey: OTHER, created_at: 15 },
    },
    conversationRow(chReceipt, {
      unread: false,
      preview: receiptMsg,
      createdAt: 25,
    }),
    conversationRow(chUnreceipted, {
      unread: false,
      preview: unreceiptedMsg,
      createdAt: 25,
    }),
    conversationRow(chOverride, {
      unread: false,
      preview: overrideMsg,
      createdAt: 15,
    }),
  ]);
  await store.sync();
  const source: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: chFloor, dm: false },
        { id: chReceipt, dm: false },
        { id: chUnreceipted, dm: false },
        { id: chOverride, dm: false },
      ],
      snapshots: Object.fromEntries(
        [chFloor, chReceipt, chUnreceipted, chOverride].map((id) => [
          id,
          makeSnapshot(id, { observedCount: 0 }),
        ]),
      ),
      cutOff: new Set([chFloor, chReceipt, chUnreceipted, chOverride]),
      readState: {
        frontiers: {
          [chFloor]: 10,
          [`thread:${oldThread}`]: 10,
          [chReceipt]: 10,
          [`seen:msg:${receiptMsg}`]: 25,
          [chUnreceipted]: 10,
          [`seen:${chUnreceipted}`]: 30, // timestamp alone must not silence an unretained mention
          [chOverride]: 10,
          [`seen:msg:${overrideMsg}`]: 15,
        },
        overrides: {
          [chOverride]: { set: 100, clear: 0, baseline: 10 },
        },
      },
    }),
    readFloor: () => 20,
    sharedChannelUnread: () => false,
    sharedPreviewUnread: (ch, id) =>
      ch === chUnreceipted && id === hex("3") ? true : undefined,
  };
  expect(carryIntents(source, store)).toEqual([
    { type: "carry_unread", target: { channelId: chUnreceipted } },
    { type: "carry_unread", target: { channelId: chOverride } },
  ]);
  // Without resolving the `seen:` preview, chUnreceipted stays undecided rather
  // than guessing from timestamps.
  expect(
    evidenceReady({ ...source, sharedPreviewUnread: () => undefined }, store),
  ).toBe(false);

  // Retained ineligible thread reply (e.g. audience=agents) does not carry via
  // preview fallback, while a genuinely evicted unread reply and a manual
  // whole-thread mark in the same narrowed/cut-off channel both carry.
  const quietAgentsThread = hex("7");
  const evictedUnreadThread = hex("8");
  const manualThread = hex("9");
  const quietPreviewId = hex("a");
  const evictedPreviewId = hex("b");
  const { store: threadStore } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: hex("c"),
      createdAt: 10,
    }),
    {
      ...threadRow(quietAgentsThread, CHANNEL, { unread: false }),
      preview: { id: quietPreviewId, pubkey: OTHER, created_at: 30 },
    },
    {
      ...threadRow(evictedUnreadThread, CHANNEL, { unread: false }),
      preview: { id: evictedPreviewId, pubkey: OTHER, created_at: 30 },
    },
    {
      ...threadRow(manualThread, CHANNEL, { unread: false }),
      preview: { id: hex("d"), pubkey: OTHER, created_at: 5 },
    },
  ]);
  await threadStore.sync();
  const threadSource: CarryoverSource = {
    ...makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
      cutOff: new Set([CHANNEL]),
      manualThreads: { [CHANNEL]: new Set([manualThread]) },
      readState: {
        frontiers: {
          [CHANNEL]: 10,
          [`thread:${quietAgentsThread}`]: 20,
          [`thread:${evictedUnreadThread}`]: 20,
          [`thread:${manualThread}`]: 20,
        },
        overrides: {},
      },
    }),
    sharedChannelUnread: () => false,
    sharedUnreadThreads: () => new Set(),
    sharedPreviewUnread: (_ch, msgId, rootId) =>
      rootId === quietAgentsThread && msgId === quietPreviewId
        ? false
        : rootId === evictedUnreadThread && msgId === evictedPreviewId
          ? true
          : undefined,
  };
  expect(carryIntents(threadSource, threadStore)).toEqual([
    {
      type: "carry_unread",
      target: { channelId: CHANNEL, rootId: manualThread },
    },
    {
      type: "carry_unread",
      target: { channelId: CHANNEL, rootId: evictedUnreadThread },
    },
  ]);
  expect(
    evidenceReady(
      {
        ...threadSource,
        sharedPreviewUnread: (_ch, msgId, rootId) =>
          rootId === quietAgentsThread && msgId === quietPreviewId
            ? false
            : undefined,
      },
      threadStore,
    ),
  ).toBe(false);
});

it("loadFlags rejects array-shaped pendingMutes fail-closed", () => {
  const relay = scriptedRelay();
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
    pendingMutes: ["muted"],
  });
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);
  expect(store.isCarried).toBe(true);
  expect(store.isMutesMoved).toBe(true);
  expect(store.pendingMutes.size).toBe(0);
});

it("createCarryover batch-resolves ambiguous seen-cut channel previews and unretained thread previews before deciding carryIntents", async () => {
  const seenPreview = hex("a");
  const quietThread = hex("b");
  const quietPreview = hex("c");
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: seenPreview,
      createdAt: 15,
    }),
    {
      ...threadRow(quietThread, CHANNEL, { unread: false }),
      preview: { id: quietPreview, pubkey: OTHER, created_at: 25 },
    },
  ]);
  await store.sync();

  const resolved = new Set<string>();
  const resolveCalls: { channelId: string; messageId: string }[][] = [];
  const source = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    cutOff: new Set([CHANNEL]),
    readState: {
      frontiers: {
        [CHANNEL]: 10,
        [`seen:${CHANNEL}`]: 20,
        [`thread:${quietThread}`]: 20,
      },
      overrides: {},
    },
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    sharedPreviewUnread: (_ch, msgId) =>
      resolved.has(msgId) ? false : undefined,
    resolvePreviews: async (targets) => {
      resolveCalls.push([...targets]);
      for (const t of targets) resolved.add(t.messageId);
      return true;
    },
  });

  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  expect(resolveCalls).toHaveLength(1);
  expect(resolveCalls[0]).toEqual([
    { channelId: CHANNEL, messageId: seenPreview },
    { channelId: CHANNEL, messageId: quietPreview, rootId: quietThread },
  ]);
  expect(relay.writes()).toHaveLength(0);
  expect(store.isCarried).toBe(true);
  carryover.dispose();

  // Legacy activity:<channelId> frontier newer than channel frontier (10 < 25 <= 30):
  // an empty resolvePreviews response leaves the channel undecided and retries
  // instead of guessing from timestamps; once resolved as a mention, it carries.
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const mentionPreview = hex("d");
  const { relay: legacyRelay, store: legacyStore } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: mentionPreview,
      createdAt: 25,
    }),
  ]);
  await legacyStore.sync();
  const legacyResolved: {
    channelId: string;
    messageId: string;
    rootId?: string;
  }[][] = [];
  let legacyMentionKnown = false;
  const legacySource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    cutOff: new Set([CHANNEL]),
    readState: {
      frontiers: { [CHANNEL]: 10, [`activity:${CHANNEL}`]: 30 },
      overrides: {},
    },
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    sharedPreviewUnread: (_ch, id) =>
      id === mentionPreview && legacyMentionKnown ? true : undefined,
    resolvePreviews: async (targets) => {
      legacyResolved.push([...targets]);
      if (legacyResolved.length >= 2) legacyMentionKnown = true;
      return true;
    },
  });
  expect(evidenceReady(legacySource, legacyStore)).toBe(false);
  legacyRelay.write(applied(1));
  legacyRelay.read({ rows: [], totals: null, marker: "100.6" });
  const legacyCarry = createCarryover(legacySource, legacyStore, () => 0);
  await legacyCarry.run();
  // First attempt returned empty preview -> must stay undecided, not carry/skip.
  expect(legacyStore.isCarried).toBe(false);
  expect(legacyResolved).toEqual([
    [{ channelId: CHANNEL, messageId: mentionPreview }],
  ]);
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(legacyStore.isCarried).toBe(true));
  expect(legacyResolved).toHaveLength(2);
  expect(legacyRelay.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });
  legacyCarry.dispose();
  vi.useRealTimers();

  // Restart with saved unmuted row + pendingMutes[CHANNEL] = "default" where
  // preferences arrive BEFORE first refresh: must keep pendingMutes until sync
  // returns the fresh muted: true row, then send set_state default.
  const cachedStorage = memoryStorage(
    {
      v: 1,
      marker: "100.5",
      rows: [conversationRow(CHANNEL, { unread: false, muted: false })],
      totals: totals(),
    },
    {
      v: 1,
      carried: false,
      mutesMoved: false,
      pendingMutes: { [CHANNEL]: "default" },
    },
  );
  const preRefreshRelay = scriptedRelay();
  const preRefreshStore = createActivityStore({
    host: preRefreshRelay.host,
    storage: cachedStorage,
  });
  stores.push(preRefreshStore);
  const preRefreshSource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    muted: new Set(),
    readState: EMPTY_READ_STATE,
  });
  const preRefreshCarry = createCarryover(
    preRefreshSource,
    preRefreshStore,
    () => 0,
  );
  // Preferences arrive before store.sync() -> cached unmuted row must NOT clear pendingMutes.
  await preRefreshCarry.run();
  expect(preRefreshStore.pendingMutes.get(CHANNEL)).toBe("default");

  // First fresh since read reports the relay actually has muted: true -> sends set_state default.
  preRefreshRelay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: true })],
    totals: totals(),
    marker: "100.6",
  });
  preRefreshRelay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  preRefreshRelay.read({ rows: [], totals: null, marker: "100.7" });
  await preRefreshStore.sync();
  await preRefreshCarry.run();
  expect(preRefreshRelay.writes()[0]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });
  expect(preRefreshStore.isCarried).toBe(true);
  preRefreshCarry.dispose();

  // Retry failed resolvePreviews before settling carryover, AND carry unread
  // threads when only an active channel unread override is stored (no frontier).
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const overrideThread = hex("e");
  const retryPreview = hex("f");
  const { relay: r3, store: s3 } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: retryPreview,
      createdAt: 25,
    }),
    conversationRow(DM, { kind: "dm", unread: false }),
    threadRow(overrideThread, DM, { unread: false }),
  ]);
  await s3.sync();
  let previewAttempt = 0;
  const resolvedSet = new Set<string>();
  const s3Source = makeSource({
    channels: [
      { id: CHANNEL, dm: false },
      { id: DM, dm: true },
    ],
    snapshots: {
      [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }),
      [DM]: makeSnapshot(DM, { observedCount: 1 }),
    },
    cutOff: new Set([CHANNEL]),
    sharedChannelUnread: (id) => id === DM,
    sharedUnreadThreads: { [DM]: new Set([overrideThread]) },
    readState: {
      frontiers: { [CHANNEL]: 10, [`activity:${CHANNEL}`]: 30 },
      overrides: { [DM]: { set: 100, clear: 0, baseline: 0 } },
    },
    sharedPreviewUnread: (_ch, id) => (resolvedSet.has(id) ? false : undefined),
    resolvePreviews: async (targets) => {
      previewAttempt++;
      if (previewAttempt === 1) return false;
      for (const t of targets) resolvedSet.add(t.messageId);
      return true;
    },
  });
  r3.write(applied(2)); // DM + overrideThread (CHANNEL NOT carried once retry resolves seen ordinary post)
  r3.read({ rows: [], totals: null, marker: "100.6" });
  const c3 = createCarryover(s3Source, s3, () => 0);
  await c3.run();
  expect(s3.isCarried).toBe(false);
  expect(previewAttempt).toBe(1);
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(s3.isCarried).toBe(true));
  expect(previewAttempt).toBe(2);
  expect(r3.writes()[0]?.body).toEqual({
    intents: [
      { type: "carry_unread", target: { channel_id: DM } },
      {
        type: "carry_unread",
        target: { channel_id: DM, root_id: overrideThread },
      },
    ],
  });
  c3.dispose();

  // Cut-off DM with active channel unread override fetches unretained thread
  // preview + root via resolvePreviews and carries even when preview predates
  // the channel frontier (25 < 50).
  const oldOverrideThread = hex("9");
  const oldOverridePreview = hex("8");
  const { relay: r4, store: s4 } = makeStore([
    conversationRow(DM, { kind: "dm", unread: false }),
    {
      ...threadRow(oldOverrideThread, DM, { unread: false }),
      preview: { id: oldOverridePreview, pubkey: OTHER, created_at: 25 },
    },
  ]);
  await s4.sync();
  const resolvedDmTargets: {
    channelId: string;
    messageId: string;
    rootId?: string;
  }[] = [];
  let dmThreadResolved = false;
  const s4Source = makeSource({
    channels: [{ id: DM, dm: true }],
    snapshots: { [DM]: makeSnapshot(DM, { observedCount: 0 }) },
    cutOff: new Set([DM]),
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    readState: {
      frontiers: { [DM]: 50 },
      overrides: { [DM]: { set: 100, clear: 0, baseline: 50 } },
    },
    sharedPreviewUnread: (ch, id, root) =>
      ch === DM && id === oldOverridePreview && root === oldOverrideThread
        ? dmThreadResolved
          ? true
          : undefined
        : undefined,
    resolvePreviews: async (targets) => {
      resolvedDmTargets.push(...targets);
      dmThreadResolved = true;
      return true;
    },
  });
  expect(evidenceReady(s4Source, s4)).toBe(false);
  r4.write(applied(2));
  r4.read({ rows: [], totals: null, marker: "100.6" });
  const c4 = createCarryover(s4Source, s4, () => 0);
  await c4.run();
  expect(resolvedDmTargets).toEqual([
    { channelId: DM, messageId: oldOverridePreview, rootId: oldOverrideThread },
  ]);
  expect(r4.writes()[0]?.body).toEqual({
    intents: [
      { type: "carry_unread", target: { channel_id: DM } },
      {
        type: "carry_unread",
        target: { channel_id: DM, root_id: oldOverrideThread },
      },
    ],
  });
  c4.dispose();

  // 1. Cut-off muted DM with an unretained newer preview still carries (DMs
  //    stay unread when muted), AND a cut-off channel whose broadcast preview
  //    was read in its thread (channel 41, thread 42, broadcast at 42) stays
  //    undecided until hasUnreadAfter checks after 41 — carrying CHANNEL when
  //    an older unread post sits behind the read broadcast.
  const broadcastMsg = hex("1");
  const broadcastThread = hex("2");
  const { relay: r5, store: s5 } = makeStore([
    conversationRow(DM, {
      kind: "dm",
      unread: false,
      muted: true,
      preview: hex("3"),
      createdAt: 60,
    }),
    conversationRow(CHANNEL, {
      unread: false,
      preview: broadcastMsg,
      createdAt: 42,
    }),
    {
      ...threadRow(broadcastThread, CHANNEL, { unread: false }),
      preview: { id: broadcastMsg, pubkey: OTHER, created_at: 42 },
    },
  ]);
  await s5.sync();
  const afterCalls: [string, number, string, boolean][] = [];
  const s5Source = makeSource({
    channels: [
      { id: DM, dm: true },
      { id: CHANNEL, dm: false },
    ],
    snapshots: {
      [DM]: makeSnapshot(DM, { observedCount: 0 }),
      [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }),
    },
    cutOff: new Set([DM, CHANNEL]),
    muted: new Set([DM]),
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    readState: {
      frontiers: {
        [DM]: 50,
        [CHANNEL]: 41,
        [`thread:${broadcastThread}`]: 42,
      },
      overrides: {},
    },
    hasUnreadAfter: async (ch, since, excludeId, muted) => {
      afterCalls.push([ch, since, excludeId, muted]);
      return true;
    },
  });
  // Before hasUnreadAfter runs, CHANNEL is undecided (never decided from thread).
  expect(evidenceReady(s5Source, s5)).toBe(false);
  r5.write(applied(2));
  r5.read({ rows: [], totals: null, marker: "100.6" });
  const c5 = createCarryover(s5Source, s5, () => 0);
  await c5.run();
  expect(afterCalls).toEqual([[CHANNEL, 41, broadcastMsg, false]]);
  expect(r5.writes()[0]?.body).toEqual({
    intents: [
      { type: "carry_unread", target: { channel_id: DM } },
      { type: "carry_unread", target: { channel_id: CHANNEL } },
    ],
  });
  c5.dispose();

  // Confirmed mutes (`confirmedMuted`) still govern evidenceReady/carryIntents/
  // ambiguousPreviews when `source.muted()` turns undefined after a failed
  // preferences refresh, AND a signal arriving while `carryover.run()` is in
  // flight triggers one re-check once the in-flight attempt finishes.
  const { relay: r6, store: s6 } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      muted: true,
      preview: hex("5"),
      createdAt: 60,
    }),
  ]);
  await s6.sync();
  let lookupPending = true;
  let ensureRelease: (() => void) | undefined;
  let ensureCalls = 0;
  const s6Source: CarryoverSource = {
    ...makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 1 }) },
      sharedChannelUnread: (_id, _dm, isMuted) => !isMuted,
      readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
    }),
    // Preferences refresh failed -> source.muted() is undefined, while
    // confirmedMuted still knows CHANNEL is muted.
    muted: () => undefined,
    lookupState: () => ({
      pending: lookupPending ? new Set([CHANNEL]) : new Set(),
      failed: new Set(),
    }),
    base: {
      snapshot: () => makeSnapshot(CHANNEL, { observedCount: 1 }),
      activity: (channelId: string): ThreadActivitySnapshot => ({
        channelId,
        coverage: "observed",
        freshness: "observed",
        items: [],
      }),
      sync: () => ({
        capability: "frontier-sync",
        status: "reconciled",
        completeness: "snapshot",
      }),
      subscribeSync: () => () => {},
      ensure: async () => {
        ensureCalls++;
        if (ensureCalls === 1) {
          await new Promise<void>((resolve) => {
            ensureRelease = resolve;
          });
        }
      },
    } as unknown as UnreadCapability,
  };
  const c6 = createCarryover(
    s6Source,
    s6,
    () => 0,
    undefined,
    () => new Set([CHANNEL]),
  );
  const firstRun = c6.run();
  // While first attempt is in flight, lookup finishes and fires run().
  lookupPending = false;
  void c6.run();
  ensureRelease?.();
  await firstRun;
  await vi.waitFor(() => expect(s6.isCarried).toBe(true));
  // CHANNEL stayed muted (ordinary post NOT carried) and mid-flight signal re-checked!
  expect(r6.writes()).toHaveLength(0);
  c6.dispose();

  // Receipt-only saved state (`msg:<id>` or `seen:msg:<id>` with no channel
  // frontier) still counts as stored state and carries the channel's remaining
  // unread post, while a channel with no stored state at all stays excluded.
  const chMsgReceipt = "77777777-7777-7777-7777-777777777701";
  const chSeenReceipt = "77777777-7777-7777-7777-777777777702";
  const chUnstored = "77777777-7777-7777-7777-777777777703";
  const { store: sReceipt } = makeStore([
    conversationRow(chMsgReceipt, { unread: false }),
    conversationRow(chSeenReceipt, { unread: false }),
    conversationRow(chUnstored, { unread: false }),
  ]);
  await sReceipt.sync();
  const receiptSource = makeSource({
    channels: [
      { id: chMsgReceipt, dm: false },
      { id: chSeenReceipt, dm: false },
      { id: chUnstored, dm: false },
    ],
    snapshots: {
      [chMsgReceipt]: makeSnapshot(chMsgReceipt, { observedCount: 1 }),
      [chSeenReceipt]: makeSnapshot(chSeenReceipt, { observedCount: 1 }),
      [chUnstored]: makeSnapshot(chUnstored, { observedCount: 1 }),
    },
    readState: {
      frontiers: {
        [`msg:${hex("1")}`]: 20,
        [`seen:msg:${hex("2")}`]: 20,
      },
      overrides: {},
    },
    hasChannelReceipt: (id) => id === chMsgReceipt || id === chSeenReceipt,
  });
  expect(evidenceReady(receiptSource, sReceipt)).toBe(true);
  expect(carryIntents(receiptSource, sReceipt)).toEqual([
    { type: "carry_unread", target: { channelId: chMsgReceipt } },
    { type: "carry_unread", target: { channelId: chSeenReceipt } },
  ]);

  // Cut-off channel with frontier 10 and latest preview at 100 covered by its
  // own `msg:` receipt stays undecided until `hasUnreadAfter` checks older
  // history after frontier 10, carrying the channel when an older unread exists.
  const receiptCoveredPreview = hex("7");
  const { relay: rReceiptCut, store: sReceiptCut } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: receiptCoveredPreview,
      createdAt: 100,
    }),
  ]);
  await sReceiptCut.sync();
  const receiptAfterCalls: [string, number, string, boolean][] = [];
  const receiptCutSource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    cutOff: new Set([CHANNEL]),
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    readState: {
      frontiers: {
        [CHANNEL]: 10,
        [`msg:${receiptCoveredPreview}`]: 100,
      },
      overrides: {},
    },
    hasUnreadAfter: async (ch, since, excludeId, muted) => {
      receiptAfterCalls.push([ch, since, excludeId, muted]);
      return true;
    },
  });
  expect(evidenceReady(receiptCutSource, sReceiptCut)).toBe(false);
  rReceiptCut.write(applied(1));
  rReceiptCut.read({ rows: [], totals: null, marker: "100.6" });
  const cReceiptCut = createCarryover(receiptCutSource, sReceiptCut, () => 0);
  await cReceiptCut.run();
  expect(receiptAfterCalls).toEqual([
    [CHANNEL, 10, receiptCoveredPreview, false],
  ]);
  expect(rReceiptCut.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });
  cReceiptCut.dispose();

  // Permanently absent preview (`resolvePreviews` succeeds with `[]` repeatedly):
  // settles conservatively as not unread after 3 empty reads instead of looping
  // forever and holding all marks indefinitely.
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const missingPreview = hex("6");
  const { relay: rMissing, store: sMissing } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      preview: missingPreview,
      createdAt: 25,
    }),
  ]);
  await sMissing.sync();
  let missingReads = 0;
  const missingSource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    cutOff: new Set([CHANNEL]),
    readState: {
      frontiers: { [CHANNEL]: 10, [`activity:${CHANNEL}`]: 30 },
      overrides: {},
    },
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    sharedPreviewUnread: () => undefined,
    resolvePreviews: async () => {
      missingReads++;
      return true;
    },
  });
  const cMissing = createCarryover(missingSource, sMissing, () => 0);
  await cMissing.run();
  expect(sMissing.isCarried).toBe(false);
  expect(missingReads).toBe(1);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sMissing.isCarried).toBe(false);
  expect(missingReads).toBe(2);
  await vi.advanceTimersByTimeAsync(4_000);
  await vi.waitFor(() => expect(sMissing.isCarried).toBe(true));
  expect(missingReads).toBe(3);
  expect(rMissing.writes()).toHaveLength(0);
  cMissing.dispose();
  vi.useRealTimers();

  // Replay-after-carry P2 end-to-end: while held, mark channel read then unread,
  // restart -> createCarryover carries CHANNEL and passes its scope to
  // settleCarryover(), dropping the restored mark_through so CHANNEL stays unread.
  const replayStorage = memoryStorage();
  const rReplay1 = scriptedRelay();
  rReplay1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const sReplay1 = createActivityStore({
    host: rReplay1.host,
    storage: replayStorage,
  });
  stores.push(sReplay1);
  await sReplay1.sync();
  await sReplay1.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: hex("a"),
    },
    { type: "mark_unread", target: { channelId: CHANNEL } },
  ]);
  sReplay1.dispose();

  const rReplay2 = scriptedRelay();
  rReplay2.read({ rows: [], totals: null, marker: "100.6" });
  rReplay2.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  rReplay2.read({ rows: [], totals: null, marker: "100.7" });
  const sReplay2 = createActivityStore({
    host: rReplay2.host,
    storage: replayStorage,
  });
  stores.push(sReplay2);
  await sReplay2.sync();
  expect(sReplay2.heldCount).toBe(2);
  const replaySource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { manual: "remote" }) },
    readState: {
      frontiers: { [CHANNEL]: 50 },
      overrides: { [CHANNEL]: { set: 100, clear: 0, baseline: 50 } },
    },
  });
  const cReplay = createCarryover(replaySource, sReplay2, () => 0);
  await cReplay.run();
  await sReplay2.whenFlushed();
  expect(sReplay2.isCarried).toBe(true);
  expect(sReplay2.heldCount).toBe(0);
  expect(rReplay2.writes()).toHaveLength(1);
  expect(rReplay2.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });
  expect(sReplay2.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);
  cReplay.dispose();

  // Cut-off muted non-DM channel whose unretained preview is an unread mention
  // resolves via resolvePreviews() and carries (while ordinary post stays read).
  const mutedMentionMsg = hex("4");
  const { relay: rMuted, store: sMuted } = makeStore([
    conversationRow(CHANNEL, {
      unread: false,
      muted: true,
      preview: mutedMentionMsg,
      createdAt: 60,
    }),
  ]);
  await sMuted.sync();
  const resolvedMuted = new Set<string>();
  const mutedSource = makeSource({
    channels: [{ id: CHANNEL, dm: false }],
    snapshots: { [CHANNEL]: makeSnapshot(CHANNEL, { observedCount: 0 }) },
    cutOff: new Set([CHANNEL]),
    muted: new Set([CHANNEL]),
    sharedChannelUnread: () => false,
    sharedUnreadThreads: {},
    readState: { frontiers: { [CHANNEL]: 50 }, overrides: {} },
    sharedPreviewUnread: (ch, msgId, _root, isMuted) =>
      ch === CHANNEL &&
      msgId === mutedMentionMsg &&
      isMuted &&
      resolvedMuted.has(msgId)
        ? true
        : undefined,
    resolvePreviews: async (targets) => {
      for (const t of targets) resolvedMuted.add(t.messageId);
      return true;
    },
  });
  rMuted.write(applied(1));
  rMuted.read({ rows: [], totals: null, marker: "100.6" });
  const mutedCarry = createCarryover(mutedSource, sMuted, () => 0);
  await mutedCarry.run();
  expect(rMuted.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });
  mutedCarry.dispose();

  // 2. Unmuting A while the first activity read is still pending (before sync)
  //    persists pendingMutes[A] = "default" immediately while leaving an
  //    unrelated remote-only mute untouched across restart.
  const remoteOnly = "88888888-8888-8888-8888-888888888888";
  const preSyncStorage = memoryStorage();
  const preSyncRelay = scriptedRelay();
  const preSyncStore = createActivityStore({
    host: preSyncRelay.host,
    storage: preSyncStorage,
  });
  stores.push(preSyncStore);
  let preSyncMuted = new Set([CHANNEL]);
  const preSyncSource: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: remoteOnly, dm: false },
      ],
      readState: EMPTY_READ_STATE,
    }),
    muted: () => preSyncMuted,
  };
  const preSyncCarry = createCarryover(preSyncSource, preSyncStore, () => 0);
  // Preferences loaded first (seeded baseline { CHANNEL }); now user unmutes CHANNEL before sync completes and quits.
  preSyncMuted = new Set();
  preSyncCarry.trackMutePreferences();
  expect(preSyncStore.pendingMutes.get(CHANNEL)).toBe("default");
  expect(preSyncStore.pendingMutes.has(remoteOnly)).toBe(false);
  preSyncCarry.dispose();
});
