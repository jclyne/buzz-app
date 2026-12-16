import { afterEach, expect, it, vi } from "vitest";
import { bindRelayActivity } from "./activity-binding";
import { followMutes, type CarryoverSource } from "./activity-carryover";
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
import { EMPTY_READ_STATE } from "./read-state-model";
import type { UnreadCapability } from "./unread";

const stores: ActivityStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
});

async function setupFollower(
  rows: unknown[] = [
    conversationRow(CHANNEL, { unread: false, muted: false }),
    conversationRow(DM, { kind: "dm", unread: false, muted: true }),
  ],
  initialMuted: string[] = [],
  storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  }),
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
  const follow = followMutes(
    store,
    () => muted,
    () => 0,
  );
  follow(); // establish baseline
  return {
    relay,
    store,
    follow,
    setMuted(next: string[]) {
      muted = new Set(next);
      follow();
    },
  };
}

it("leaves a relay-muted channel untouched on startup when preferences never changed it", async () => {
  const h = await setupFollower();
  expect(h.relay.writes()).toEqual([]);
  h.follow.dispose();
});

it("sends set_state muted then default once each on mute and unmute without looping", async () => {
  vi.useFakeTimers();
  const h = await setupFollower();
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));
  expect(h.relay.writes()[0]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
    ],
  });

  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  h.relay.read({ rows: [], totals: null, marker: "100.7" });
  h.setMuted([]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });

  // Advancing timers must not resend set_state default.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.relay.writes()).toHaveLength(2);
  h.follow.dispose();
});

it("resends set_state default when an unmute reverses an unknown mute before the post-write since read lands", async () => {
  vi.useFakeTimers();
  const h = await setupFollower();

  // Hold the post-write since GET so the row stays unmuted (stale) during backoff.
  const realRequest = h.relay.host.request;
  let releaseSince: (() => void) | undefined;
  h.relay.host.request = async (path, body, signal) => {
    if (body === undefined && path.includes("since=")) {
      await new Promise<void>((resolve) => {
        releaseSince = resolve;
      });
    }
    return realRequest(path, body, signal);
  };

  // First mute write comes back unknown (relay actually applied it, client doesn't know).
  h.relay.write({ outcomes: ["unknown"], rows: [] });
  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: true })],
    totals: totals(),
    marker: "100.6",
  });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));

  // User immediately unmutes while the post-write since read is still held!
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  h.setMuted([]);

  // Backoff timer fires while the row is STILL stale (unmuted) -> must resend set_state default, NOT settle against stale row!
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });

  releaseSince?.();
  h.follow.dispose();
});

it("sends set_state default when an unmute reverses an applied mute with no echoed row before the post-write since read lands", async () => {
  const h = await setupFollower();

  // Hold the post-write since GET so the cached row stays muted: false after the applied mute.
  const realRequest = h.relay.host.request;
  const releaseSince: (() => void)[] = [];
  h.relay.host.request = async (path, body, signal) => {
    if (body === undefined && path.includes("since=")) {
      await new Promise<void>((resolve) => {
        releaseSince.push(resolve);
      });
    }
    return realRequest(path, body, signal);
  };

  // First mute write succeeds with applied but omits echoed rows.
  h.relay.write({ outcomes: ["applied"], rows: [] });
  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: true })],
    totals: totals(),
    marker: "100.6",
  });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));
  await vi.waitFor(() => expect(releaseSince).toHaveLength(1));
  // Cached row is still stale (muted: false).
  expect(h.store.snapshot().rows.get(`channel:${CHANNEL}`)?.muted).toBe(false);

  // User unmutes before the post-write since read returns: must still send set_state default.
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: false })],
    totals: totals(),
    marker: "100.7",
  });
  h.setMuted([]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });

  for (const release of releaseSince) release();
  h.follow.dispose();
});

it("does not settle an unknown mute against an overlapping pre-write since read that finishes after the write", async () => {
  vi.useFakeTimers();
  const h = await setupFollower();

  const realRequest = h.relay.host.request;
  let holdSince = true;
  const releaseSince: (() => void)[] = [];
  h.relay.host.request = async (path, body, signal) => {
    if (holdSince && body === undefined && path.includes("since=")) {
      await new Promise<void>((resolve) => {
        releaseSince.push(resolve);
      });
    }
    return realRequest(path, body, signal);
  };

  // Start a pre-write since read (R1) BEFORE the mute write.
  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: false })],
    totals: totals(),
    marker: "100.6",
  });
  const preWriteSync = h.store.sync();
  await vi.waitFor(() => expect(releaseSince).toHaveLength(1));

  // Mute write returns unknown (relay actually applied it).
  h.relay.write({ outcomes: ["unknown"], rows: [] });
  h.setMuted([CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));

  // Pre-write since read R1 completes now with stale muted: false, while post-write R2 is held!
  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: true })],
    totals: totals(),
    marker: "100.7",
  });
  releaseSince[0]?.();
  await vi.waitFor(() => expect(h.store.sinceReadCompleted).toBe(1));
  await vi.waitFor(() => expect(releaseSince).toHaveLength(2));

  // User unmutes while R2 is still in flight; backoff fires and must NOT settle against R1's stale row!
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  h.setMuted([]);
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });

  holdSince = false;
  h.relay.read({ rows: [], totals: null, marker: "100.8" });
  for (const release of releaseSince.slice(1)) release();
  await preWriteSync;
  h.follow.dispose();
});

it("sends set_state for unlisted channels, reconciles seeded initial-move mutes on immediate unmute, and retries after HTTP failure", async () => {
  vi.useFakeTimers();
  const h = await setupFollower();

  // 1. Muting an unlisted channel (not yet in cached relay rows) still sends set_state muted.
  const newlyJoined = "55555555-5555-5555-5555-555555555555";
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.setMuted([newlyJoined]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(1));
  expect(h.relay.writes()[0]?.body).toEqual({
    intents: [
      {
        type: "set_state",
        target: { channel_id: newlyJoined },
        state: "muted",
      },
    ],
  });

  // 2. Initial migration applied mute on CHANNEL (without echoing rows) + immediate unmute must send default.
  h.follow.seedApplied([
    { type: "set_state", target: { channelId: CHANNEL }, state: "muted" },
  ]);
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.7" });
  h.setMuted([newlyJoined]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(2));
  expect(h.relay.writes()[1]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });

  // 3. HTTP 500 failure on mute + immediate unmute retries with set_state default (never silently settled).
  h.relay.write({}, { status: 500 });
  h.setMuted([newlyJoined, CHANNEL]);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(3));
  h.relay.write(applied(1));
  h.relay.read({ rows: [], totals: null, marker: "100.8" });
  h.setMuted([newlyJoined]);
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(4));
  expect(h.relay.writes()[3]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });
  h.follow.dispose();
});

it("honours 429 Retry-After on mute follower writes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const h = await setupFollower();

  h.relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(1);

  // Nothing sent before the 60 s Retry-After elapses.
  await vi.advanceTimersByTimeAsync(59_000);
  expect(h.relay.writes()).toHaveLength(1);

  // At 60 s, hits a second 429 before succeeding at 120 s; writes.unknown must
  // increment only ONCE for the same unsettled mute across retries.
  h.relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(2);
  expect(h.store.healthSnapshot().writes.unknown).toBe(1);

  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(3);
  expect(h.store.healthSnapshot().writes.unknown).toBe(1);
  expect(h.store.healthSnapshot().writes.applied).toBe(1);
  h.follow.dispose();
});

it("persists an unsettled mute reversal across app restart and sends set_state default on reboot", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  const h = await setupFollower(
    [
      conversationRow(CHANNEL, { unread: false, muted: true }),
      conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ],
    [CHANNEL],
    storage,
  );

  // User unmutes CHANNEL, write fails with 429; during Retry-After backoff user
  // also mutes DM, then app quits before Retry-After expires.
  h.relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  h.setMuted([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(1);
  expect(h.follow.hasUnsettled()).toBe(true);

  h.setMuted([DM]);
  await vi.advanceTimersByTimeAsync(0);
  // Still inside backoff: no second network request sent yet, but DM is persisted.
  expect(h.relay.writes()).toHaveLength(1);
  expect(h.store.pendingMutes.get(CHANNEL)).toBe("default");
  expect(h.store.pendingMutes.get(DM)).toBe("muted");
  h.follow.dispose();

  // Restart with the same persisted flags and muted = { DM }:
  // MuteFollower must send BOTH CHANNEL: default AND DM: muted.
  const relay2 = scriptedRelay();
  relay2.read(
    firstPage([
      conversationRow(CHANNEL, { unread: false, muted: true }),
      conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ]),
  );
  relay2.write(
    applied(2, [
      conversationRow(CHANNEL, { unread: false, muted: false }),
      conversationRow(DM, { kind: "dm", unread: false, muted: true }),
    ]),
  );
  relay2.read({ rows: [], totals: null, marker: "100.6" });
  const store2 = createActivityStore({
    host: relay2.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store2);
  await store2.sync();
  const follow2 = followMutes(
    store2,
    () => new Set([DM]),
    () => 0,
  );
  follow2();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay2.writes()).toHaveLength(1);
  expect(relay2.writes()[0]?.body).toEqual({
    intents: expect.arrayContaining([
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
      { type: "set_state", target: { channel_id: DM }, state: "muted" },
    ]),
  });
  expect(store2.pendingMutes.size).toBe(0);
  follow2.dispose();
});

it("persists mute changes made while the activity list is stale so restart still syncs them", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  const h = await setupFollower(
    [conversationRow(CHANNEL, { unread: false, muted: false })],
    [],
    storage,
  );
  // Make the activity list stale via a failed refresh.
  h.relay.read({}, { status: 503 });
  await h.store.sync();
  expect(h.store.relayStatus).toBe("stale");

  // User mutes CHANNEL while reads are stale: persisted immediately, no POST yet.
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(0);
  expect(h.store.pendingMutes.get(CHANNEL)).toBe("muted");
  h.follow.dispose();

  // Restart with updated preferences { CHANNEL }: MuteFollower still sends set_state muted.
  const relay2 = scriptedRelay();
  relay2.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  relay2.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  relay2.read({ rows: [], totals: null, marker: "100.6" });
  const store2 = createActivityStore({
    host: relay2.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store2);
  await store2.sync();
  const follow2 = followMutes(
    store2,
    () => new Set([CHANNEL]),
    () => 0,
  );
  follow2();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay2.writes()).toHaveLength(1);
  expect(relay2.writes()[0]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
    ],
  });
  expect(store2.pendingMutes.size).toBe(0);
  follow2.dispose();
});

it("sends a restored pending mute only once when applied returns no rows and the follow-up since read is empty", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
    pendingMutes: { [CHANNEL]: "muted" },
  });
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  // Applied with no echoed rows, followed by two empty since reads.
  relay.write(applied(1));
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.read({ rows: [], totals: null, marker: "100.7" });
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);
  await store.sync();

  const follow = followMutes(
    store,
    () => new Set([CHANNEL]),
    () => 0,
  );
  follow();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay.writes()).toHaveLength(1);
  expect(store.pendingMutes.size).toBe(0);

  // An empty follow-up since read and repeated follow() must NOT send a second set_state.
  await store.sync();
  follow();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay.writes()).toHaveLength(1);
  follow.dispose();
});

it("clears a backoff-recorded pending mute if preferences revert back to baseline before retry", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  const h = await setupFollower(
    [
      conversationRow(CHANNEL, { unread: false, muted: false }),
      conversationRow(DM, { kind: "dm", unread: false, muted: false }),
    ],
    [],
    storage,
  );
  // Mute CHANNEL -> 429 enters Retry-After backoff.
  h.relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.store.pendingMutes.get(CHANNEL)).toBe("muted");

  // During backoff, mute DM (persisted), then immediately revert DM back to baseline.
  h.setMuted([CHANNEL, DM]);
  expect(h.store.pendingMutes.get(DM)).toBe("muted");
  h.setMuted([CHANNEL]);
  expect(h.store.pendingMutes.has(DM)).toBe(false);
  expect(h.store.pendingMutes.get(CHANNEL)).toBe("muted");
  h.follow.dispose();
});

it("bindRelayActivity uses followerMuted after a failed preferences refresh so confirmed mute writes still sync and survive restart", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);

  let prefListeners: (() => void)[] = [];
  let prefReady = true;
  let mutedIds: string[] = [];
  const base = {
    snapshot: () => ({
      target: { kind: "channel", channelId: CHANNEL },
      observedCount: 0,
      attentionCount: 0,
      coverage: "observed",
      freshness: "observed",
      manual: "none",
      sampled: true,
    }),
    activity: () => ({
      channelId: CHANNEL,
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
    ensure: async () => {},
  } as unknown as UnreadCapability;
  const source: CarryoverSource = {
    base,
    viewer: ME,
    sampled: () => true,
    cutOff: () => false,
    readFloor: () => 0,
    sharedChannelUnread: () => false,
    sharedPreviewUnread: () => undefined,
    resolvePreviews: async () => true,
    hasUnreadAfter: async () => false,
    hasChannelReceipt: () => false,
    sharedUnreadThreads: () => new Set(),
    manualThreads: () => new Set(),
    lookupState: () => ({ pending: new Set(), failed: new Set() }),
    subscribeEvidence: () => () => {},
    readState: () => EMPTY_READ_STATE,
    channels: () => [{ id: CHANNEL, dm: false }],
    confirmed: () => true,
    // Simulates `mutedPreference`: undefined while preferences status === "error".
    muted: () => (prefReady ? new Set(mutedIds) : undefined),
  };

  const binding = bindRelayActivity({
    store,
    source,
    // Simulates `followerMutedPreference`: still returns confirmed data on `status: "error", !cached`.
    followerMuted: () => new Set(mutedIds),
    subscribeRoster: () => () => {},
    subscribeMuted: (listener) => {
      prefListeners.push(listener);
      return () => {
        prefListeners = prefListeners.filter((l) => l !== listener);
      };
    },
    random: () => 0,
  });
  await vi.advanceTimersByTimeAsync(0);
  // Preferences refresh fails (`status: "error"`), then user confirms mute on CHANNEL;
  // relay write hits 429 and app restarts before retry.
  prefReady = false;
  mutedIds = [CHANNEL];
  relay.write({}, { status: 429, headers: { "retry-after": "60" } });
  for (const listener of prefListeners) listener();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay.writes()).toHaveLength(1);
  expect(store.pendingMutes.get(CHANNEL)).toBe("muted");
  binding.dispose();

  // Restart with updated preferences: MuteFollower sends set_state muted and clears pendingMutes.
  const relay2 = scriptedRelay();
  relay2.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  relay2.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  relay2.read({ rows: [], totals: null, marker: "100.6" });
  const store2 = createActivityStore({
    host: relay2.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store2);
  await store2.sync();
  const follow2 = followMutes(
    store2,
    () => new Set([CHANNEL]),
    () => 0,
  );
  follow2();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay2.writes()).toHaveLength(1);
  expect(store2.pendingMutes.size).toBe(0);
  follow2.dispose();
});

it("invalidates prior written confirmation after an unknown unmute so re-muting against a contrary row sends set_state muted", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const h = await setupFollower(
    [conversationRow(CHANNEL, { unread: false, muted: false })],
    [],
  );

  // 1. Mute succeeds -> written = "muted".
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(1);

  // 2. Unmute commits on relay (muted: false) but returns unknown; next since shows muted: false.
  h.relay.write({ outcomes: ["unknown"], rows: [] });
  h.setMuted([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.relay.writes()).toHaveLength(2);

  h.relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: false })],
    totals: totals(),
    marker: "100.7",
  });
  await h.store.sync();

  // 3. Re-mute during backoff; once backoff expires, follower sees contrary row (muted: false)
  //    and sends set_state muted instead of settling on stale written = "muted".
  h.setMuted([CHANNEL]);
  h.relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  h.relay.read({ rows: [], totals: null, marker: "100.8" });
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(h.relay.writes()).toHaveLength(3));
  expect(h.relay.writes()[2]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
    ],
  });
  expect(h.store.pendingMutes.size).toBe(0);
  h.follow.dispose();
});

it("preserves a restored pending mute when preferences arrive before the first activity-list sync", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
    pendingMutes: { [CHANNEL]: "muted" },
  });
  const relay = scriptedRelay();
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);

  let preSyncMuted = new Set([CHANNEL]);
  const follow = followMutes(
    store,
    () => preSyncMuted,
    () => 0,
  );
  // Preferences arrive before store.sync(): must NOT clear the restored pending mute,
  // even after a double toggle (unmute then re-mute) before first sync.
  follow();
  expect(store.pendingMutes.get(CHANNEL)).toBe("muted");
  preSyncMuted = new Set();
  follow();
  expect(store.pendingMutes.get(CHANNEL)).toBe("default");
  preSyncMuted = new Set([CHANNEL]);
  follow();
  expect(store.pendingMutes.get(CHANNEL)).toBe("muted");
  expect(relay.writes()).toHaveLength(0);

  // Once the first sync finishes showing an unmuted row, MuteFollower sends set_state muted.
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  relay.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  relay.read({ rows: [], totals: null, marker: "100.6" });
  await store.sync();
  follow();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay.writes()).toHaveLength(1);
  expect(relay.writes()[0]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "muted" },
    ],
  });
  expect(store.pendingMutes.size).toBe(0);
  follow.dispose();
});

it("persists an unmute reversal made while the initial mute POST is still in flight so restart sends default", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  const h = await setupFollower(
    [conversationRow(CHANNEL, { unread: false, muted: false })],
    [],
    storage,
  );
  // Delay the first mute POST response (relay committed muted: true, response delayed).
  const realRequest = h.relay.host.request;
  let releaseMute: (() => void) | undefined;
  h.relay.host.request = async (path, body, signal) => {
    if (body !== undefined) {
      await new Promise<void>((resolve) => {
        releaseMute = resolve;
      });
    }
    return realRequest(path, body, signal);
  };
  h.relay.write(applied(1));
  h.setMuted([CHANNEL]);
  await vi.advanceTimersByTimeAsync(0);
  expect(releaseMute).toBeDefined();

  // User confirms unmute while the mute POST is still in flight, then quits before response!
  h.setMuted([]);
  expect(h.store.pendingMutes.get(CHANNEL)).toBe("default");
  h.follow.dispose();
  releaseMute?.();

  // Restart with unmuted preferences and relay showing muted: true -> sends set_state default!
  const relay2 = scriptedRelay();
  relay2.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: true })]),
  );
  relay2.write(
    applied(1, [conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  relay2.read({ rows: [], totals: null, marker: "100.6" });
  const store2 = createActivityStore({
    host: relay2.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store2);
  await store2.sync();
  const follow2 = followMutes(
    store2,
    () => new Set(),
    () => 0,
  );
  follow2();
  await vi.advanceTimersByTimeAsync(0);
  expect(relay2.writes()).toHaveLength(1);
  expect(relay2.writes()[0]?.body).toEqual({
    intents: [
      { type: "set_state", target: { channel_id: CHANNEL }, state: "default" },
    ],
  });
  expect(store2.pendingMutes.size).toBe(0);
  follow2.dispose();
});

it("clears a stale restored pending mute when current preferences match the relay so a later remote mute is preserved", async () => {
  const storage = memoryStorage(undefined, {
    v: 1,
    carried: true,
    mutesMoved: true,
    pendingMutes: { [CHANNEL]: "muted" },
  });
  const relay = scriptedRelay();
  relay.read(
    firstPage([conversationRow(CHANNEL, { unread: false, muted: false })]),
  );
  const store = createActivityStore({
    host: relay.host,
    storage,
    nipRsSettled: true,
  });
  stores.push(store);
  await store.sync();
  const follow = followMutes(
    store,
    () => new Set(),
    () => 0,
  );
  follow();
  // Relay already matches current unmuted preference: sends nothing AND clears stale "muted".
  expect(relay.writes()).toHaveLength(0);
  expect(store.pendingMutes.size).toBe(0);

  // Another device later mutes CHANNEL on the relay: this device must NOT undo it.
  relay.read({
    rows: [conversationRow(CHANNEL, { unread: false, muted: true })],
    totals: totals(),
    marker: "100.6",
  });
  await store.sync();
  follow();
  expect(relay.writes()).toHaveLength(0);
  follow.dispose();
});
