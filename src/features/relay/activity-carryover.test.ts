import { afterEach, expect, it, vi } from "vitest";
import type { ActivityTarget } from "./activity-api";
import {
  carryBackoff,
  createCarryover,
  muteIntents,
  nipRsSettled,
  type CarryoverSource,
} from "./activity-carryover";
import { createActivityStore, type ActivityStore } from "./activity-store";
import {
  browserActivityStorage,
  forgetActivityList,
  purgeActivityStorage,
} from "./activity-storage";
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

it("muteIntents sends set_state muted for listed and unlisted valid channels not already muted, and never sends default", async () => {
  const unlisted = "33333333-3333-3333-3333-333333333333";
  const { store } = makeStore([
    conversationRow(CHANNEL, { muted: false }),
    conversationRow(DM, { kind: "dm", muted: true }),
  ]);
  await store.sync();

  expect(
    muteIntents(new Set([CHANNEL, DM, unlisted, "bad id!"]), store),
  ).toEqual([
    { type: "set_state", target: { channelId: CHANNEL }, state: "muted" },
    { type: "set_state", target: { channelId: unlisted }, state: "muted" },
  ]);
  // Preferences without DM never emit `default` (remote-only mutes stay intact).
  expect(muteIntents(new Set(), store)).toEqual([]);
});

it("carryover sends mutes first, then carry_unread in <=100 batches, retries unknowns, drops pre-carry marks on carried scopes, and flushes non-carried marks strictly after carry_unread", async () => {
  vi.useFakeTimers();
  const channelIds = Array.from({ length: 105 }, (_, i) => `ch-${i}`);
  const rows = [
    conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ...channelIds.map((id) => conversationRow(id, { unread: false })),
  ];
  const storage = memoryStorage();
  const { relay, store } = makeStore(rows, storage);
  await store.sync();

  // Hold both a mark on a carried channel (ch-0: must be dropped so it never
  // erases the carried unread) and a mark on an uncarried channel (DM: must
  // flush strictly after carry_unread).
  await store.send([
    {
      type: "mark_through",
      target: { channelId: "ch-0" },
      messageId: hex("9"),
    },
    { type: "mark_through", target: { channelId: DM }, messageId: hex("a") },
  ]);
  expect(store.heldCount).toBe(2);
  expect(relay.writes()).toEqual([]);

  const source = makeSource({
    channels: [
      { id: DM, dm: true },
      ...channelIds.map((id) => ({ id, dm: false })),
    ],
    muted: new Set([DM]),
    targets: channelIds.map((channelId) => ({ channelId })),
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
  // 4. Held mark_through on DM flushes AFTER carryover opens the hold (ch-0 was dropped).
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
  expect(relay.writes()[4]?.body).toEqual({
    intents: [
      {
        type: "mark_through",
        target: { channel_id: DM },
        message_id: hex("a"),
      },
    ],
  });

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

it("keeps a mark_through queued AFTER carry was computed (while carry_unread was in flight)", async () => {
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: true }),
  ]);
  await store.sync();

  // Queue a pre-carry read (dropped) and inject a post-carry read while
  // carry_unread is in flight (must survive and flush after carryover).
  await store.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: hex("1"),
    },
  ]);

  let sentPostCarry = false;
  const realRequest = relay.host.request;
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined && !sentPostCarry) {
      sentPostCarry = true;
      await store.send([
        {
          type: "mark_through",
          target: { channelId: CHANNEL },
          messageId: hex("2"),
        },
      ]);
    }
    return realRequest(path, body, signal);
  };
  relay.write(applied(1)); // carry_unread
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.write(applied(1)); // post-carry mark_through hex("2")
  relay.read({ rows: [], totals: null, marker: "100.7" });

  const carryover = createCarryover(
    makeSource({ targets: [{ channelId: CHANNEL }] }),
    store,
    () => 0,
  );
  await carryover.run();
  await store.whenFlushed();

  expect(relay.writes().map((w) => w.body)).toEqual([
    { intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }] },
    {
      intents: [
        {
          type: "mark_through",
          target: { channel_id: CHANNEL },
          message_id: hex("2"),
        },
      ],
    },
  ]);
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
  const carryover = createCarryover(source, store, () => 0);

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

  const carryover = createCarryover(
    makeSource({ targets: [] }),
    store,
    () => 0,
  );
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

it("forgetActivityList keeps carryover flags while purgeActivityStorage removes list, flags, and queue", async () => {
  const backing = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => backing.set(key, value),
    removeItem: (key: string) => backing.delete(key),
  });
  const storage = browserActivityStorage("part-1");
  await storage.save({ v: 1, marker: "1.0", rows: [], totals: totals() });
  storage.flags?.save({ v: 1, carried: true, mutesMoved: true });
  storage.queue?.save({ v: 1, pendingMutes: { [CHANNEL]: "muted" } });

  await forgetActivityList("part-1");
  expect(await storage.load()).toBeNull();
  expect(storage.flags?.load()).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  expect(storage.queue?.load()).toEqual({
    v: 1,
    pendingMutes: { [CHANNEL]: "muted" },
  });

  await purgeActivityStorage("part-1");
  expect(storage.flags?.load()).toBeNull();
  expect(storage.queue?.load()).toBeNull();
});

it("reconciles mid-flight mute reversals and new mutes before settling mutes, and persists pre-sync unmutes without touching remote-only mutes", async () => {
  vi.useFakeTimers();
  const extra = "44444444-4444-4444-4444-444444444444";
  const remoteOnly = "88888888-8888-8888-8888-888888888888";
  const storage = memoryStorage();
  const { relay, store } = makeStore(
    [
      conversationRow(CHANNEL, { muted: false }),
      conversationRow(DM, { kind: "dm", muted: false }),
      conversationRow(extra, { muted: false }),
      conversationRow(remoteOnly, { muted: true }),
    ],
    storage,
  );
  await store.sync();

  // Start with CHANNEL muted; first write returns 503 (backoff), user
  // unmutes CHANNEL and mutes DM during backoff -> next attempt reverses
  // CHANNEL to "default" and mutes DM, never touching remoteOnly.
  let mutedSet = new Set([CHANNEL]);
  relay.write({}, { status: 503 });
  relay.write(applied(2)); // CHANNEL -> default, DM -> muted
  relay.read({ rows: [], totals: null, marker: "100.6" });

  const source: CarryoverSource = {
    ...makeSource({
      channels: [
        { id: CHANNEL, dm: false },
        { id: DM, dm: true },
        { id: extra, dm: false },
        { id: remoteOnly, dm: false },
      ],
      targets: [],
    }),
    muted: () => mutedSet,
  };
  const carryover = createCarryover(source, store, () => 0);
  await carryover.run();
  expect(store.isMutesMoved).toBe(false);

  mutedSet = new Set([DM]);
  carryover.trackMutePreferences();
  expect(store.pendingMutes.get(CHANNEL)).toBe("default");

  await vi.advanceTimersByTimeAsync(carryBackoff(0, () => 0));
  await vi.waitFor(() => expect(store.isCarried).toBe(true));
  expect(store.isMutesMoved).toBe(true);
  expect(store.pendingMutes.size).toBe(0);
  const lastBody = relay.writes().at(-1)?.body as {
    intents: { type: string; target: { channel_id: string }; state?: string }[];
  };
  expect(lastBody.intents).toEqual(
    expect.arrayContaining([
      {
        type: "set_state",
        target: { channel_id: CHANNEL },
        state: "default",
      },
      {
        type: "set_state",
        target: { channel_id: DM },
        state: "muted",
      },
    ]),
  );
  expect(lastBody.intents.some((i) => i.target.channel_id === remoteOnly)).toBe(
    false,
  );
  carryover.dispose();
});

it("drops restored mark_through on a carried scope after restart while keeping the row unread", async () => {
  const replayStorage = memoryStorage();
  const r1 = scriptedRelay();
  r1.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
  const s1 = createActivityStore({ host: r1.host, storage: replayStorage });
  stores.push(s1);
  await s1.sync();
  await s1.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: hex("a"),
    },
    { type: "mark_unread", target: { channelId: CHANNEL } },
  ]);
  s1.dispose();

  const r2 = scriptedRelay();
  r2.read({ rows: [], totals: null, marker: "100.6" });
  r2.write(applied(1, [conversationRow(CHANNEL, { unread: true })]));
  r2.read({ rows: [], totals: null, marker: "100.7" });
  const s2 = createActivityStore({ host: r2.host, storage: replayStorage });
  stores.push(s2);
  await s2.sync();
  expect(s2.heldCount).toBe(2);

  const c = createCarryover(
    makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      targets: [{ channelId: CHANNEL }],
    }),
    s2,
    () => 0,
  );
  await c.run();
  await s2.whenFlushed();
  expect(s2.isCarried).toBe(true);
  expect(s2.heldCount).toBe(0);
  expect(r2.writes()).toHaveLength(1);
  expect(r2.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });
  expect(s2.snapshot().rows.get(`channel:${CHANNEL}`)?.unread).toBe(true);
  c.dispose();
});

it("keeps a mark_through queued while planCarryover is suspended awaiting network I/O", async () => {
  const { relay, store } = makeStore([
    conversationRow(CHANNEL, { unread: true }),
  ]);
  await store.sync();
  relay.write(applied(1)); // carry_unread
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.write(applied(1)); // mark_through queued while planning was suspended
  relay.read({ rows: [], totals: null, marker: "100.7" });

  let resolvePlan: ((res: CarryoverPlanResult) => void) | undefined;
  const c = createCarryover(
    makeSource({
      channels: [{ id: CHANNEL, dm: false }],
      planCarryover: () =>
        new Promise<CarryoverPlanResult>((resolve) => {
          resolvePlan = resolve;
        }),
    }),
    store,
    () => 0,
  );
  const runP = c.run();
  await vi.waitFor(() => expect(resolvePlan).toBeDefined());
  // User reads CHANNEL while planCarryover is in flight.
  await store.send([
    {
      type: "mark_through",
      target: { channelId: CHANNEL },
      messageId: hex("e"),
    },
  ]);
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
          message_id: hex("e"),
        },
      ],
    },
  ]);
  c.dispose();
});
