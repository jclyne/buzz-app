import { afterEach, expect, it, vi } from "vitest";
import { bindRelayActivity } from "./activity-binding";
import { MuteSync, type CarryoverSource } from "./activity-carryover";
import {
  applied,
  CHANNEL,
  conversationRow,
  DM,
  firstPage,
  ME,
  memoryStorage,
  scriptedRelay,
  totals,
} from "./activity-relay-fixture";
import { type ActivityStore, createActivityStore } from "./activity-store";
import type { UnreadCapability } from "./unread";

const stores: ActivityStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
});

const movedStorage = (pendingMutes?: Record<string, "muted" | "default">) =>
  memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
    ...(pendingMutes ? { pendingMutes } : {}),
  });

const mutedRow = (id: string, muted: boolean, kind = "channel") =>
  conversationRow(id, { kind, unread: false, muted });

/** A store whose mute move is done and a `MuteSync` over `muted`; `setMuted`
 * changes the preferences the way the sidebar does. */
async function setup(
  rows: unknown[] = [mutedRow(CHANNEL, false), mutedRow(DM, true, "dm")],
  initialMuted: string[] = [],
  storage = movedStorage(),
) {
  const relay = scriptedRelay();
  relay.read(firstPage(rows));
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);
  await store.sync();
  let muted = new Set(initialMuted);
  const mutes = new MuteSync(
    store,
    () => muted,
    () => 0,
  );
  return {
    relay,
    store,
    mutes,
    setMuted(next: string[]) {
      muted = new Set(next);
      mutes.follow();
    },
  };
}

/** The app started again on the same saved flags. */
async function restart(
  storage: ReturnType<typeof movedStorage>,
  rows: unknown[],
  muted: string[],
) {
  const relay = scriptedRelay();
  relay.read(firstPage(rows));
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);
  await store.sync();
  const mutes = new MuteSync(
    store,
    () => new Set(muted),
    () => 0,
  );
  return { relay, store, mutes };
}

const setState = (channelId: string, state: "muted" | "default") => ({
  type: "set_state",
  target: { channel_id: channelId },
  state,
});

it("sends each change once, for unlisted channels too, and never touches a mute set elsewhere", async () => {
  vi.useFakeTimers();
  const h = await setup();
  const joined = "55555555-5555-4555-8555-555555555555";

  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.setMuted([joined]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));

  // Muted and unmuted again before any read echoes the row: the stale cached
  // row (unmuted) must not hide the reversal.
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.7" });
  h.setMuted([joined, CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.8" });
  h.setMuted([joined]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(3));

  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.relay.writes().map((w) => w.body)).toEqual([
    { intents: [setState(joined, "muted")] },
    { intents: [setState(CHANNEL, "muted")] },
    { intents: [setState(CHANNEL, "default")] },
  ]);
  h.mutes.dispose();
});

it("does not resend an unknown mute that a later since read confirms", async () => {
  vi.useFakeTimers();
  const h = await setup();
  h.relay.write({ outcomes: ["unknown"], rows: [] });
  h.relay.read({
    rows: [mutedRow(CHANNEL, true)],
    totals: totals(),
    marker: "100.6",
  });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.store.sinceReadCompleted).toBe(1));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.relay.writes()).toHaveLength(1);
  expect(h.store.pendingMutes.size).toBe(0);
  h.mutes.dispose();
});

it("resends default when an unmute reverses an unknown mute before the since read lands", async () => {
  vi.useFakeTimers();
  const h = await setup();
  // Hold the post-write since read so the cached row stays stale.
  const realRequest = h.relay.host.request;
  let releaseSince: (() => void) | undefined;
  h.relay.host.request = async (path, body, signal) => {
    if (body === undefined && path.includes("since="))
      await new Promise<void>((resolve) => {
        releaseSince = resolve;
      });
    return realRequest(path, body, signal);
  };
  h.relay.write({ outcomes: ["unknown"], rows: [] });
  h.relay.read({
    rows: [mutedRow(CHANNEL, true)],
    totals: totals(),
    marker: "100.6",
  });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));

  h.relay.write(applied(1));
  h.setMuted([]);
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [setState(CHANNEL, "default")],
  });
  releaseSince?.();
  h.mutes.dispose();
});

it("waits out Retry-After before resending a mute", async () => {
  vi.useFakeTimers();
  const h = await setup();
  h.relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(h.relay.writes()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [setState(CHANNEL, "muted")],
  });
  h.mutes.dispose();
});

it("keeps changes made while the list is stale and sends them after a restart", async () => {
  vi.useFakeTimers();
  const storage = movedStorage();
  const rows = [mutedRow(CHANNEL, true), mutedRow(DM, false, "dm")];
  const h = await setup(rows, [CHANNEL], storage);
  h.relay.read({}, { status: 503 });
  await h.store.sync();
  expect(h.store.relayStatus).toBe("stale");

  h.setMuted([DM]);
  expect(h.relay.writes()).toHaveLength(0);
  h.mutes.dispose();
  h.store.dispose();

  const next = await restart(storage, rows, [DM]);
  next.relay.write(applied(2));
  next.relay.read({ rows: [], totals: null, marker: "100.6" });
  next.mutes.follow();
  await vi.waitFor(() => expect(next.relay.writes()).toHaveLength(1));
  expect(next.relay.writes()[0]?.body).toEqual({
    intents: expect.arrayContaining([
      setState(CHANNEL, "default"),
      setState(DM, "muted"),
    ]),
  });
  expect(next.store.pendingMutes.size).toBe(0);
  next.mutes.dispose();
});

it("keeps an unmute made while its mute is still in flight, so a restart sends default", async () => {
  vi.useFakeTimers();
  const storage = movedStorage();
  const h = await setup([mutedRow(CHANNEL, false)], [], storage);
  const realRequest = h.relay.host.request;
  let releaseMute: (() => void) | undefined;
  h.relay.host.request = async (path, body, signal) => {
    if (body !== undefined)
      await new Promise<void>((resolve) => {
        releaseMute = resolve;
      });
    return realRequest(path, body, signal);
  };
  h.relay.write(applied(1));
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(releaseMute).toBeDefined();

  // The relay committed the mute; the app quits before its response.
  h.setMuted([]);
  h.mutes.dispose();
  releaseMute?.();

  const next = await restart(storage, [mutedRow(CHANNEL, true)], []);
  next.relay.write(applied(1));
  next.relay.read({ rows: [], totals: null, marker: "100.6" });
  next.mutes.follow();
  await vi.waitFor(() => expect(next.relay.writes()).toHaveLength(1));
  expect(next.relay.writes()[0]?.body).toEqual({
    intents: [setState(CHANNEL, "default")],
  });
  next.mutes.dispose();
});

it("drops a restored pending mute the relay already matches, so a later mute from another device stays", async () => {
  const h = await restart(
    movedStorage({ [CHANNEL]: "muted" }),
    [mutedRow(CHANNEL, false)],
    [],
  );
  h.mutes.follow();
  expect(h.relay.writes()).toHaveLength(0);
  expect(h.store.pendingMutes.size).toBe(0);

  h.relay.read({
    rows: [mutedRow(CHANNEL, true)],
    totals: totals(),
    marker: "100.6",
  });
  await h.store.sync();
  h.mutes.follow();
  expect(h.relay.writes()).toHaveLength(0);
  h.mutes.dispose();
});

it("bindRelayActivity sends a confirmed mute after a failed preferences refresh", async () => {
  vi.useFakeTimers();
  const relay = scriptedRelay();
  relay.read(firstPage([mutedRow(CHANNEL, false)]));
  const store = createActivityStore({
    host: relay.host,
    storage: movedStorage(),
    nipRsSettled: true,
  });
  stores.push(store);

  let listeners: (() => void)[] = [];
  let preferencesReady = true;
  let mutedIds: string[] = [];
  const source: CarryoverSource = {
    base: {
      sync: () => ({
        capability: "frontier-sync",
        status: "reconciled",
        completeness: "snapshot",
      }),
      subscribeSync: () => () => {},
      ensure: async () => {},
    } as unknown as UnreadCapability,
    viewer: ME,
    planCarryover: async () => ({ kind: "ready", targets: [] }),
    subscribeEvidence: () => () => {},
    channels: () => [{ id: CHANNEL, dm: false }],
    confirmed: () => true,
    // `undefined` while the preferences status is "error".
    muted: () => (preferencesReady ? new Set(mutedIds) : undefined),
  };
  const binding = bindRelayActivity({
    store,
    source,
    followerMuted: () => new Set(mutedIds),
    subscribeRoster: () => () => {},
    subscribeMuted: (listener) => {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((l) => l !== listener);
      };
    },
    random: () => 0,
  });
  await vi.advanceTimersByTimeAsync(0);

  preferencesReady = false;
  mutedIds = [CHANNEL];
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  for (const listener of listeners) listener();
  await vi.waitFor(() => expect(relay.writes()).toHaveLength(1));
  expect(relay.writes()[0]?.body).toEqual({
    intents: [setState(CHANNEL, "muted")],
  });
  binding.dispose();
});
