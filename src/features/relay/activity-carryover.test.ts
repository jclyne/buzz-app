import { afterEach, expect, it, vi } from "vitest";
import type { ActivityTarget } from "./activity-api";
import {
  carryBackoff,
  createCarryover,
  MuteSync,
  nipRsSettled,
  type CarryoverSource,
} from "./activity-carryover";
import type { ActivityStore } from "./activity-store";
import {
  applied,
  CHANNEL,
  conversationRow,
  createTestStore,
  DM,
  firstPage,
  hex,
  ME,
  memoryStorage,
  ROOT,
  scriptedRelay,
  totals,
} from "./activity-relay-fixture";
import type { ReadSyncSnapshot } from "./read-state";
import type { CarryoverPlanResult } from "./unread";

const stores: ActivityStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SETTLED_SYNC: ReadSyncSnapshot = {
  capability: "frontier-sync",
  status: "reconciled",
  completeness: "snapshot",
};

function makeSource(
  overrides: {
    channels?: readonly { id: string; dm: boolean }[];
    muted?: ReadonlySet<string> | undefined;
    confirmed?: boolean;
    sync?: ReadSyncSnapshot;
    planCarryover?: CarryoverSource["planCarryover"];
    targets?: readonly ActivityTarget[];
  } = {},
): CarryoverSource {
  const base: CarryoverSource["base"] = {
    sync: () => overrides.sync ?? SETTLED_SYNC,
    subscribeSync: () => () => {},
    ensure: async () => {},
  };
  return {
    base,
    viewer: ME,
    channels: () =>
      overrides.channels ?? [
        { id: CHANNEL, dm: false },
        { id: DM, dm: true },
      ],
    confirmed: () => overrides.confirmed ?? true,
    muted: () => ("muted" in overrides ? overrides.muted : new Set<string>()),
    planCarryover:
      overrides.planCarryover ??
      (async () => ({
        kind: "ready",
        targets: overrides.targets ?? [],
      })),
    subscribeEvidence: () => () => {},
  };
}

function makeStore(
  rows: unknown[],
  storage = memoryStorage(),
  options: { carried?: boolean; nipRsSettled?: boolean } = {},
) {
  const relay = scriptedRelay();
  relay.read(firstPage(rows));
  const store = createTestStore({
    host: relay.host,
    storage,
    ...options,
  });
  stores.push(store);
  return { relay, storage, store };
}

it("nipRsSettled holds until completeness is known or unsupported", () => {
  expect(
    nipRsSettled({
      capability: "frontier-sync",
      status: "loading",
      completeness: "unknown",
    }),
  ).toBe(false);
  expect(
    nipRsSettled({
      capability: "frontier-sync",
      status: "pending",
      completeness: "unknown",
    }),
  ).toBe(false);
  expect(
    nipRsSettled({
      capability: "frontier-sync",
      status: "reconciled",
      completeness: "snapshot",
    }),
  ).toBe(true);
  expect(
    nipRsSettled({
      capability: "unsupported",
      status: "local",
      completeness: "unknown",
    }),
  ).toBe(true);
});

/** The carryover as `bindRelayActivity` wires it. */
function start(source: CarryoverSource, store: ActivityStore) {
  const mutes = new MuteSync(store, source.muted, () => 0);
  const carryover = createCarryover(source, store, mutes, () => 0);
  return { mutes, carryover };
}

const OTHER_CHANNEL = "77777777-7777-4777-8777-777777777777";
const REMOTE_ONLY = "88888888-8888-4888-8888-888888888888";

it("moves mutes first, then carries unread, then flushes marks held on uncarried channels", async () => {
  const storage = memoryStorage();
  const { relay, store } = makeStore(
    [
      conversationRow(CHANNEL, { unread: false, muted: false }),
      conversationRow(DM, { kind: "dm", unread: false, muted: true }),
      conversationRow(REMOTE_ONLY, { unread: false, muted: true }),
      conversationRow(OTHER_CHANNEL, { unread: false }),
    ],
    storage,
  );
  await store.sync();
  // A mark on the carried channel must never erase the carried unread; a mark
  // on any other channel flushes once carryover opens the hold.
  await store.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: hex("9"),
    },
    {
      type: "mark_through",
      target: { channelId: OTHER_CHANNEL },
      messageId: hex("a"),
    },
  ]);
  expect(relay.writes()).toEqual([]);

  relay.write(applied(1)); // mute CHANNEL
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.write(applied(1)); // carry_unread CHANNEL
  relay.read({ rows: [], totals: null, marker: "100.7" });
  relay.write(applied(1)); // held mark on OTHER_CHANNEL
  relay.read({ rows: [], totals: null, marker: "100.8" });

  const { carryover } = start(
    makeSource({
      muted: new Set([CHANNEL, DM]),
      targets: [{ channelId: CHANNEL }],
    }),
    store,
  );
  await carryover.run();
  await store.whenFlushed();

  // DM is already muted on the relay, REMOTE_ONLY was muted elsewhere: neither
  // is sent, and nothing is ever reset to `default`.
  expect(relay.writes().map((w) => w.body)).toEqual([
    {
      intents: [
        { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
      ],
    },
    { intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }] },
    {
      intents: [
        {
          type: "mark_through",
          target: { channel_id: OTHER_CHANNEL },
          message_id: hex("a"),
        },
      ],
    },
  ]);
  expect(store.isCarried).toBe(true);
  expect(storage.flagValue).toEqual({ v: 1, carried: true, mutesMoved: true });
  carryover.dispose();
});

it("resends only the carry_unread intents whose outcome is unknown", async () => {
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
    conversationRow(OTHER_CHANNEL, { unread: false }),
  ]);
  await store.sync();
  relay.write({ outcomes: ["applied", "unknown"], rows: [] });
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });

  const { carryover } = start(
    makeSource({
      targets: [{ channelId: CHANNEL }, { channelId: OTHER_CHANNEL }],
    }),
    store,
  );
  await carryover.run();

  expect(relay.writes().map((w) => w.body)).toEqual([
    {
      intents: [
        { type: "carry_unread", target: { channel_id: CHANNEL } },
        { type: "carry_unread", target: { channel_id: OTHER_CHANNEL } },
      ],
    },
    {
      intents: [
        { type: "carry_unread", target: { channel_id: OTHER_CHANNEL } },
      ],
    },
  ]);
  expect(store.isCarried).toBe(true);
  carryover.dispose();
});

it("waits passively on planCarryover 'wait', retries with backoff on 'retry', and honours Retry-After on HTTP 429", async () => {
  vi.useFakeTimers();
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: false }),
  ]);
  await store.sync();

  const results: CarryoverPlanResult[] = [
    { kind: "wait" },
    { kind: "retry" },
    {
      kind: "ready",
      targets: [{ channelId: CHANNEL }, { channelId: CHANNEL, rootId: ROOT }],
    },
  ];
  let planCalls = 0;
  const source = makeSource({
    planCarryover: async () =>
      results[planCalls++] ?? { kind: "ready", targets: [] },
  });
  const { carryover } = start(source, store);

  // 1. "wait": does NOT schedule a retry timer; stays passively waiting.
  await carryover.run();
  expect(planCalls).toBe(1);
  expect(store.isCarried).toBe(false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(planCalls).toBe(1);

  // 2. Next signal gets "retry" -> schedules carryBackoff retry, which gets "ready",
  //    hits HTTP 429 Retry-After: 30, then succeeds after 30 s.
  relay.write({}, { status: 429, headers: { "retry-after": "30" } });
  relay.write(applied(2));
  relay.read({ rows: [], totals: null, marker: "100.6" });

  await carryover.run();
  expect(planCalls).toBe(2);
  expect(store.isCarried).toBe(false);

  // Backoff retry runs planCarryover #3 ("ready"), sends batch, hits 429.
  await vi.advanceTimersByTimeAsync(carryBackoff(0, () => 0));
  expect(planCalls).toBe(3);
  expect(relay.writes()).toHaveLength(1);
  expect(store.isCarried).toBe(false);

  // Not yet at 29 s; succeeds at 30 s without re-calling planCarryover.
  await vi.advanceTimersByTimeAsync(29_000);
  expect(relay.writes()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(planCalls).toBe(3);
  expect(relay.writes()).toHaveLength(2);

  carryover.dispose();
});

it("retries failed flags save on the next persist so carryover does not rerun after quota recovery", async () => {
  let allowFlagSave = false;
  const storage = memoryStorage();
  const realSave = storage.flags.save;
  storage.flags.save = (value) => (allowFlagSave ? realSave(value) : false);
  const { relay, store } = makeStore(
    [conversationRow(CHANNEL, { unread: false })],
    storage,
  );
  await store.sync();

  const { carryover } = start(makeSource({ targets: [] }), store);
  await carryover.run();
  expect(store.isCarried).toBe(true);
  expect(storage.flagValue).toBeUndefined();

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

it("reverses a mute the move dispatched when it is unmuted before the retry, and mutes a channel added meanwhile", async () => {
  vi.useFakeTimers();
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { muted: false }),
    conversationRow(DM, { kind: "dm", muted: false }),
    conversationRow(REMOTE_ONLY, { muted: true }),
  ]);
  await store.sync();

  let mutedSet = new Set([CHANNEL]);
  relay.write({}, { status: 503 });
  relay.write(applied(2)); // CHANNEL -> default, DM -> muted
  relay.read({ rows: [], totals: null, marker: "100.6" });

  const source: CarryoverSource = {
    ...makeSource({ targets: [] }),
    muted: () => mutedSet,
  };
  const { mutes, carryover } = start(source, store);
  await carryover.run();
  expect(store.isMutesMoved).toBe(false);

  mutedSet = new Set([DM]);
  mutes.follow();
  expect(store.pendingMutes.get(CHANNEL)).toBe("default");
  expect(store.pendingMutes.get(DM)).toBe("muted");

  await vi.advanceTimersByTimeAsync(carryBackoff(0, () => 0));
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(store.pendingMutes.size).toBe(0);
  expect(relay.writes().at(-1)?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
      { type: "set_state", target: { channel_id: DM }, state: "muted" },
    ],
  });
  carryover.dispose();
});

it("drops a mark the final plan pass reflected, and keeps one made after it", async () => {
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: true }),
  ]);
  await store.sync();
  relay.write(applied(1)); // carry_unread
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.write(applied(1)); // the mark made after the final pass
  relay.read({ rows: [], totals: null, marker: "100.7" });

  let resolvePlan: ((res: CarryoverPlanResult) => void) | undefined;
  let pass: (() => void) | undefined;
  const { carryover: c } = start(
    makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      planCarryover: ({ onPass }) =>
        new Promise<CarryoverPlanResult>((resolve) => {
          pass = onPass;
          pass?.();
          resolvePlan = resolve;
        }),
    }),
    store,
  );
  const runP = c.run();
  await vi.waitFor(() => expect(resolvePlan).toBeDefined());
  const read = (messageId: string) =>
    store.send([
      { type: "mark_through", target: { channelId: CHANNEL }, messageId },
    ]);
  // Read while the plan awaits I/O; a recompute pass then pins read state
  // that includes it.
  await read(hex("e"));
  pass?.();
  // Read after the final pass: the plan does not reflect it.
  await read(hex("f"));
  resolvePlan?.({ kind: "ready", targets: [{ channelId: CHANNEL }] });
  await runP;
  await store.whenFlushed();
  expect(relay.writes().map((w) => w.body)).toEqual([
    { intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }] },
    {
      intents: [
        {
          type: "mark_through",
          target: { channel_id: CHANNEL },
          message_id: hex("f"),
        },
      ],
    },
  ]);
  c.dispose();
});

it("plans again when mutes change while the plan awaits I/O", async () => {
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: true }),
  ]);
  await store.sync();
  relay.write(applied(1)); // carry_unread from the second plan
  relay.read({ rows: [], totals: null, marker: "100.6" });

  let muted = new Set<string>([CHANNEL]);
  const plannedWith: string[][] = [];
  let resolveFirst: ((res: CarryoverPlanResult) => void) | undefined;
  const source = {
    ...makeSource({ channels: [{ id: CHANNEL, dm: false }] }),
    muted: () => new Set(muted),
    planCarryover: ({ muted: planned }: { muted: ReadonlySet<string> }) => {
      plannedWith.push([...planned]);
      if (plannedWith.length > 1)
        return Promise.resolve<CarryoverPlanResult>({
          kind: "ready",
          targets: [{ channelId: CHANNEL }],
        });
      return new Promise<CarryoverPlanResult>((resolve) => {
        resolveFirst = resolve;
      });
    },
  } satisfies CarryoverSource;
  const { carryover: c } = start(source, store);
  store.settleMutes();
  const runP = c.run();
  await vi.waitFor(() => expect(resolveFirst).toBeDefined());
  // Unmuted while the first plan is fetching: its verdict (muted, so not
  // carried) is stale and must not complete the move.
  muted = new Set();
  void c.run();
  resolveFirst?.({ kind: "ready", targets: [] });
  await runP;
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(plannedWith).toEqual([[CHANNEL], []]);
  expect(relay.writes().map((w) => w.body)).toEqual([
    { intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }] },
  ]);
  c.dispose();
});

it("plans again when mutes change before a failed carry batch is resent", async () => {
  vi.useFakeTimers();
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: true }),
    conversationRow(DM, { kind: "dm", unread: true }),
  ]);
  await store.sync();
  relay.write({}, { status: 503 }); // first carry batch fails
  relay.write(applied(2)); // the replanned batch
  relay.read({ rows: [], totals: null, marker: "100.6" });

  let muted = new Set<string>([DM]);
  const plannedWith: string[][] = [];
  const source = {
    ...makeSource(),
    muted: () => new Set(muted),
    planCarryover: async ({
      muted: planned,
    }: {
      muted: ReadonlySet<string>;
    }) => {
      plannedWith.push([...planned]);
      const targets: ActivityTarget[] = [{ channelId: CHANNEL }];
      if (!planned.has(DM)) targets.push({ channelId: DM });
      return { kind: "ready" as const, targets };
    },
  } satisfies CarryoverSource;
  const { carryover: c } = start(source, store);
  store.settleMutes();
  await c.run();
  expect(store.isCarried).toBe(false);
  muted = new Set();
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(plannedWith).toEqual([[DM], []]);
  expect(relay.writes().at(-1)?.body).toEqual({
    intents: [
      { type: "carry_unread", target: { channel_id: CHANNEL } },
      { type: "carry_unread", target: { channel_id: DM } },
    ],
  });
  c.dispose();
});
