import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActivityRow, ActivityTotals } from "./activity-api";
import {
  CHANNEL,
  conversationRow,
  DM,
  firstPage,
  memoryStorage,
  ROOT,
  scriptedRelay,
  totals,
} from "./activity-relay-fixture";
import {
  aggregateShadowHealth,
  compareUnread,
  createShadowComparer,
  createShadowReportRegistry,
  emptyShadowSummary,
  formatShadowReportForCopy,
  SHADOW_DEBOUNCE_MS,
  SHADOW_PERSISTENCE_MS,
  type ShadowBase,
  type ShadowMember,
  type ShadowRelayState,
} from "./activity-shadow";
import { createActivityStore } from "./activity-store";
import type {
  ThreadActivitySnapshot,
  UnreadCapability,
  UnreadSnapshot,
} from "./unread";

afterEach(() => {
  vi.useRealTimers();
});

const SOLO = "solo-1";

function row(
  kind: ActivityRow["kind"],
  id: string,
  channelId: string,
  unread: boolean,
  muted = false,
): ActivityRow {
  return {
    kind,
    id,
    channelId,
    ...(kind === "thread" ? { rootId: id } : {}),
    at: 100,
    preview: null,
    unread,
    muted,
  };
}

function snap(
  channelId: string,
  observedCount: number,
  attentionCount = 0,
): UnreadSnapshot {
  return {
    target: { kind: "channel", channelId },
    observedCount,
    attentionCount,
    coverage: "observed",
    freshness: "observed",
    manual: "none",
    row: {
      observedCount,
      attentionCount,
      threadCount: 0,
      markedCount: 0,
    },
  };
}

function makeBase(
  snapshots: Record<string, UnreadSnapshot>,
  threads: Record<
    string,
    readonly { rootId: string; unreadCount: number }[]
  > = {},
): ShadowBase {
  return {
    snapshot: (target) =>
      snapshots[target.channelId] ?? snap(target.channelId, 0, 0),
    activity: (channelId): ThreadActivitySnapshot => ({
      channelId,
      coverage: "observed",
      freshness: "observed",
      items: (threads[channelId] ?? []).map((item) => ({
        channelId,
        rootId: item.rootId,
        latestMessageId: item.rootId,
        authorId: "author",
        createdAt: 1,
        preview: "",
        unreadCount: item.unreadCount,
      })),
    }),
  };
}

function relayState(
  rows: readonly ActivityRow[],
  t: ActivityTotals | null = null,
): ShadowRelayState {
  return {
    rows: new Map(rows.map((r) => [`${r.kind}:${r.id}`, r])),
    totals: t,
  };
}

describe("compareUnread", () => {
  it.each([
    {
      name: "all scopes agree",
      members: [
        { id: CHANNEL, kind: "channel", muted: false },
        { id: DM, kind: "dm", muted: false },
        { id: SOLO, kind: "solo", muted: false },
      ] satisfies ShadowMember[],
      base: makeBase(
        {
          [CHANNEL]: snap(CHANNEL, 2, 0),
          [DM]: snap(DM, 1, 1),
          [SOLO]: snap(SOLO, 0, 0),
        },
        { [CHANNEL]: [{ rootId: ROOT, unreadCount: 1 }] },
      ),
      relay: relayState(
        [
          row("channel", CHANNEL, CHANNEL, true),
          row("dm", DM, DM, true),
          row("solo", SOLO, SOLO, false),
          row("thread", ROOT, CHANNEL, true),
        ],
        totals({ channel: 1, dm: 1 }),
      ),
      compared: {
        channel: 1,
        dm: 1,
        solo: 1,
        attention: 3,
        thread: 1,
        badge: 1,
      },
      mismatch: {
        channel: { relayOnly: 0, nipRsOnly: 0 },
        dm: { relayOnly: 0, nipRsOnly: 0 },
        solo: { relayOnly: 0, nipRsOnly: 0 },
        attention: { relayOnly: 0, nipRsOnly: 0 },
        thread: { relayOnly: 0, nipRsOnly: 0 },
        badge: { relayOnly: 0, nipRsOnly: 0 },
      },
    },
    {
      name: "channel unread on relay only, DM unread in NIP-RS only, solo unread on relay only",
      members: [
        { id: CHANNEL, kind: "channel", muted: false },
        { id: DM, kind: "dm", muted: false },
        { id: SOLO, kind: "solo", muted: false },
      ] satisfies ShadowMember[],
      base: makeBase({
        [CHANNEL]: snap(CHANNEL, 0, 0),
        [DM]: snap(DM, 1, 1),
        [SOLO]: snap(SOLO, 0, 0),
      }),
      relay: relayState(
        [
          row("channel", CHANNEL, CHANNEL, true),
          row("dm", DM, DM, false),
          row("solo", SOLO, SOLO, true),
        ],
        totals({ channel: 1, solo: 1 }),
      ),
      compared: {
        channel: 1,
        dm: 1,
        solo: 1,
        attention: 3,
        thread: 0,
        badge: 1,
      },
      mismatch: {
        channel: { relayOnly: 1, nipRsOnly: 0 },
        dm: { relayOnly: 0, nipRsOnly: 1 },
        solo: { relayOnly: 1, nipRsOnly: 0 },
        attention: { relayOnly: 1, nipRsOnly: 1 },
        thread: { relayOnly: 0, nipRsOnly: 0 },
        badge: { relayOnly: 0, nipRsOnly: 0 },
      },
    },
    {
      name: "preference-muted channel unmuted on relay reports relayOnly channel mismatch",
      members: [
        { id: CHANNEL, kind: "channel", muted: true },
      ] satisfies ShadowMember[],
      base: makeBase({ [CHANNEL]: snap(CHANNEL, 3, 0) }),
      relay: relayState(
        [row("channel", CHANNEL, CHANNEL, true, false)],
        totals({ channel: 1 }),
      ),
      compared: {
        channel: 1,
        dm: 0,
        solo: 0,
        attention: 1,
        thread: 0,
        badge: 1,
      },
      mismatch: {
        channel: { relayOnly: 1, nipRsOnly: 0 },
        dm: { relayOnly: 0, nipRsOnly: 0 },
        solo: { relayOnly: 0, nipRsOnly: 0 },
        attention: { relayOnly: 0, nipRsOnly: 0 },
        thread: { relayOnly: 0, nipRsOnly: 0 },
        badge: { relayOnly: 1, nipRsOnly: 0 },
      },
    },
    {
      name: "thread mismatches in both directions and non-member threads are skipped",
      members: [
        { id: CHANNEL, kind: "channel", muted: false },
      ] satisfies ShadowMember[],
      base: makeBase(
        { [CHANNEL]: snap(CHANNEL, 0, 0) },
        { [CHANNEL]: [{ rootId: "t-niprs", unreadCount: 1 }] },
      ),
      relay: relayState(
        [
          row("channel", CHANNEL, CHANNEL, false),
          row("thread", "t-niprs", CHANNEL, false),
          row("thread", "t-relay", CHANNEL, true),
          row("thread", "t-other", "not-a-member", true),
        ],
        null,
      ),
      compared: {
        channel: 1,
        dm: 0,
        solo: 0,
        attention: 1,
        thread: 2,
        badge: 0,
      },
      mismatch: {
        channel: { relayOnly: 0, nipRsOnly: 0 },
        dm: { relayOnly: 0, nipRsOnly: 0 },
        solo: { relayOnly: 0, nipRsOnly: 0 },
        attention: { relayOnly: 0, nipRsOnly: 0 },
        thread: { relayOnly: 1, nipRsOnly: 1 },
        badge: { relayOnly: 0, nipRsOnly: 0 },
      },
    },
    {
      name: "channel mention unread in NIP-RS only flags channel, attention, and badge",
      members: [
        { id: CHANNEL, kind: "channel", muted: false },
      ] satisfies ShadowMember[],
      base: makeBase({ [CHANNEL]: snap(CHANNEL, 1, 1) }),
      relay: relayState([row("channel", CHANNEL, CHANNEL, false)], totals()),
      compared: {
        channel: 1,
        dm: 0,
        solo: 0,
        attention: 1,
        thread: 0,
        badge: 1,
      },
      mismatch: {
        channel: { relayOnly: 0, nipRsOnly: 1 },
        dm: { relayOnly: 0, nipRsOnly: 0 },
        solo: { relayOnly: 0, nipRsOnly: 0 },
        attention: { relayOnly: 0, nipRsOnly: 1 },
        thread: { relayOnly: 0, nipRsOnly: 0 },
        badge: { relayOnly: 0, nipRsOnly: 1 },
      },
    },
  ])("$name", ({ members, base, relay, compared, mismatch }) => {
    const summary = compareUnread(base, relay, members);
    expect(summary.compared).toEqual(compared);
    expect(summary.mismatch).toEqual(mismatch);
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.compared)).toBe(true);
    expect(Object.isFrozen(summary.mismatch)).toBe(true);
    expect(Object.isFrozen(summary.kinds)).toBe(true);
  });

  it("classifies mismatches into device-mark, pending-write, muted, quiet-agents, other-device-read, and unexplained", () => {
    const chMark = "ch-mark";
    const chPending = "ch-pending";
    const chMuted = "ch-muted";
    const chQuiet = "ch-quiet";
    const chOther = "ch-other";
    const chUnexplained = "ch-unexplained";

    const markedSnap: UnreadSnapshot = {
      ...snap(chMark, 1, 0),
      marked: { count: 1, attention: 0 },
      row: {
        observedCount: 1,
        attentionCount: 0,
        threadCount: 0,
        markedCount: 1,
      },
    };
    const base = makeBase({
      [chMark]: markedSnap,
      [chPending]: snap(chPending, 0, 0),
      [chMuted]: snap(chMuted, 2, 0),
      [chQuiet]: snap(chQuiet, 0, 0),
      [chOther]: snap(chOther, 0, 0),
      [chUnexplained]: snap(chUnexplained, 0, 0),
    });
    const relay = relayState([
      row("channel", chMark, chMark, false),
      row("channel", chPending, chPending, true),
      row("channel", chMuted, chMuted, true, false),
      row("channel", chQuiet, chQuiet, true),
      row("channel", chOther, chOther, true),
      row("channel", chUnexplained, chUnexplained, true),
    ]);
    const members: ShadowMember[] = [
      { id: chMark, kind: "channel", muted: false },
      { id: chPending, kind: "channel", muted: false, pendingWrite: true },
      { id: chMuted, kind: "channel", muted: true },
      { id: chQuiet, kind: "channel", muted: false, quietAgents: true },
      { id: chOther, kind: "channel", muted: false, otherDeviceRead: true },
      { id: chUnexplained, kind: "channel", muted: false },
    ];
    const summary = compareUnread(base, relay, members);
    expect(summary.kinds).toEqual({
      "device-mark": 1,
      "pending-write": 1,
      muted: 1,
      "quiet-agents": 1,
      "other-device-read": 1,
      unexplained: 1,
    });
  });
});

describe("createShadowComparer", () => {
  function setupComparer(initialLocalUnread = false) {
    const relay = scriptedRelay();
    relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
    const store = createActivityStore({
      host: relay.host,
      storage: memoryStorage(),
    });
    let localUnread = initialLocalUnread;
    const channelListeners = new Set<() => void>();
    const memberListeners = new Set<() => void>();
    const activitySubscriptions = new Map<string, number>();
    const base: ShadowBase &
      Pick<UnreadCapability, "subscribe" | "subscribeActivity"> = {
      snapshot: (target) => snap(target.channelId, localUnread ? 1 : 0, 0),
      activity: (channelId) => ({
        channelId,
        coverage: "observed",
        freshness: "observed",
        items: [],
      }),
      subscribe: (_target, listener) => {
        channelListeners.add(listener);
        return () => void channelListeners.delete(listener);
      },
      subscribeActivity: (channelId) => {
        activitySubscriptions.set(
          channelId,
          (activitySubscriptions.get(channelId) ?? 0) + 1,
        );
        return () => {
          const next = (activitySubscriptions.get(channelId) ?? 1) - 1;
          if (next <= 0) activitySubscriptions.delete(channelId);
          else activitySubscriptions.set(channelId, next);
        };
      },
    };
    const members: ShadowMember[] = [
      { id: CHANNEL, kind: "channel", muted: false },
    ];
    const comparer = createShadowComparer({
      base,
      store,
      members: () => members,
      subscribeMembers: (listener) => {
        memberListeners.add(listener);
        return () => void memberListeners.delete(listener);
      },
    });
    return {
      relay,
      store,
      comparer,
      activitySubscriptions,
      setLocalUnread(next: boolean) {
        localUnread = next;
        for (const fn of channelListeners) fn();
      },
      dispose() {
        comparer.dispose();
        store.dispose();
      },
    };
  }

  it("debounces by 2 s and counts a mismatch only after 30 s AND surviving a since read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(false);
    await h.store.sync(); // page 1 load (not a since read)

    // Before 2 s debounce, compared is still 0.
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS - 1);
    expect(h.comparer.snapshot().compared.channel).toBe(0);

    // At 2 s debounce, compared populates, mismatch is tracked but not yet confirmed.
    await vi.advanceTimersByTimeAsync(1);
    expect(h.comparer.snapshot().compared.channel).toBe(1);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // After 30 s with NO since read, still not confirmed.
    await vi.advanceTimersByTimeAsync(SHADOW_PERSISTENCE_MS + 5_000);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // A since read completes while mismatch still exists -> confirms after debounce.
    h.relay.read({ rows: [], totals: null, marker: "101.0" });
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(1);

    // Once resolved, drops back to 0 after debounce.
    h.setLocalUnread(true);
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    h.dispose();
  });

  it("confirms at the 30 s mark when a since read already succeeded earlier", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(false);
    await h.store.sync();

    // First observation at t = 2s.
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // Since read at t = 10s, mismatch persists.
    await vi.advanceTimersByTimeAsync(8_000);
    h.relay.read({ rows: [], totals: null, marker: "101.0" });
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    // Only 10s elapsed since firstSeenAt (2s -> 12s): still unconfirmed.
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // Advance to just before 30s from firstSeenAt (t = 31_999).
    await vi.advanceTimersByTimeAsync(SHADOW_PERSISTENCE_MS - 10_000 - 1);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // At 30s from firstSeenAt (t = 32_000), persistence timer confirms it.
    await vi.advanceTimersByTimeAsync(1);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(1);

    h.dispose();
  });

  it("never counts a mismatch that resolves on the since read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(false);
    await h.store.sync();

    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(SHADOW_PERSISTENCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // Since read brings the channel read -> mismatch disappears and never counts.
    h.relay.read({
      rows: [conversationRow(CHANNEL, { unread: false })],
      totals: totals(),
      marker: "101.0",
    });
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    h.dispose();
  });

  it("ignores a since read that was already in flight when the mismatch first appeared", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(true); // initially agrees (both unread)
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // Hold a since read in flight, then introduce the mismatch before it lands.
    const request = h.relay.host.request;
    let releaseRead: (() => void) | undefined;
    h.relay.host.request = async (path, body, signal) => {
      if (body === undefined && path.includes("since=")) {
        await new Promise<void>((resolve) => {
          releaseRead = resolve;
        });
      }
      return request(path, body, signal);
    };
    h.relay.read({ rows: [], totals: null, marker: "101.0" });
    const inFlight = h.store.sync();
    await vi.waitFor(() => expect(releaseRead).toBeDefined());

    // Mismatch appears while that since read is already in flight.
    h.setLocalUnread(false);
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    // In-flight since read completes now: must NOT count as surviving a fresh since read.
    releaseRead?.();
    await inFlight;
    await vi.advanceTimersByTimeAsync(
      SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
    );
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(0);

    // A fresh since read started after firstSeenAt confirms it.
    h.relay.host.request = request;
    h.relay.read({ rows: [], totals: null, marker: "102.0" });
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(1);

    h.dispose();
  });

  it("bounds debounce wait so continuous changes every 1.5 s never starve evaluation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(false);
    await h.store.sync();

    // 120 changes spaced 1.5 s apart (shorter than 2 s debounce) must still evaluate.
    for (let i = 0; i < 120; i++) {
      await vi.advanceTimersByTimeAsync(1_500);
      h.setLocalUnread(false);
    }
    expect(h.comparer.snapshot().compared.channel).toBe(1);

    h.dispose();
  });

  it("includes local-only unread threads absent from the relay list as nipRsOnly mismatches", () => {
    const summary = compareUnread(
      makeBase(
        { [CHANNEL]: snap(CHANNEL, 0, 0) },
        { [CHANNEL]: [{ rootId: "t-local-only", unreadCount: 2 }] },
      ),
      relayState([row("channel", CHANNEL, CHANNEL, false)], totals()),
      [{ id: CHANNEL, kind: "channel", muted: false }],
    );
    expect(summary.compared.thread).toBe(1);
    expect(summary.mismatch.thread).toEqual({ relayOnly: 0, nipRsOnly: 1 });
  });

  it("applies badgeAllows gate to local badge comparison and re-evaluates on gate changes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const relay = scriptedRelay();
    relay.read(
      firstPage(
        [
          conversationRow(DM, { kind: "dm", unread: true }),
          conversationRow(SOLO, { kind: "solo", unread: false }),
        ],
        { totals: totals({ dm: 1 }) },
      ),
    );
    const store = createActivityStore({
      host: relay.host,
      storage: memoryStorage(),
    });
    const base: ShadowBase &
      Pick<UnreadCapability, "subscribe" | "subscribeActivity"> = {
      snapshot: (target) =>
        target.channelId === DM ? snap(DM, 1, 1) : snap(SOLO, 0, 0),
      activity: (channelId) => ({
        channelId,
        coverage: "observed",
        freshness: "observed",
        items: [],
      }),
      subscribe: () => () => {},
      subscribeActivity: () => () => {},
    };
    let focusOn = true;
    const gateListeners = new Set<() => void>();
    const comparer = createShadowComparer({
      base,
      store,
      members: () => [
        { id: DM, kind: "dm", muted: false },
        { id: SOLO, kind: "solo", muted: false },
      ],
      subscribeMembers: () => () => {},
      badgeAllows: (channelId) => !focusOn || channelId === SOLO,
      subscribeBadgeGates: (listener) => {
        gateListeners.add(listener);
        return () => void gateListeners.delete(listener);
      },
    });

    await store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    relay.read({ rows: [], totals: null, marker: "101.0" });
    await store.sync();
    await vi.advanceTimersByTimeAsync(
      SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
    );
    // Focus hides the DM locally while relay totals still count it -> badge relayOnly mismatch.
    expect(comparer.snapshot().mismatch.badge).toEqual({
      relayOnly: 1,
      nipRsOnly: 0,
    });

    // Turning Focus off re-evaluates and clears the badge mismatch.
    focusOn = false;
    for (const fn of gateListeners) fn();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(comparer.snapshot().mismatch.badge).toEqual({
      relayOnly: 0,
      nipRsOnly: 0,
    });

    comparer.dispose();
    store.dispose();
  });

  it("coalesces bursts of live events into one debounced comparison update", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const h = setupComparer(true);
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    const changes = vi.fn();
    const stop = h.comparer.subscribe(changes);

    // Flip local read state and deliver 50 live messages inside the 2 s debounce window.
    h.setLocalUnread(false);
    for (let i = 0; i < 50; i++) {
      h.store.observe({
        channelId: CHANNEL,
        id: `${i}`.padStart(64, "a"),
        pubkey: "b".repeat(64),
        createdAt: 100 + i,
        broadcast: false,
        agents: false,
        own: false,
      });
    }
    expect(changes).not.toHaveBeenCalled();

    // After debounce + since read + persistence, the mismatch confirms cleanly.
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    h.relay.read({ rows: [], totals: null, marker: "101.0" });
    await h.store.sync();
    await vi.advanceTimersByTimeAsync(
      SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
    );
    expect(h.comparer.snapshot().mismatch.channel.relayOnly).toBe(1);
    stop();
    h.dispose();
  });

  it("skips unobserved channels from shadowState until local evidence arrives via dirty notifications", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const relay = scriptedRelay();
    relay.read(firstPage([conversationRow(CHANNEL, { unread: true })]));
    const store = createActivityStore({
      host: relay.host,
      storage: memoryStorage(),
    });
    const dirtyListeners = new Set<
      (channelIds?: ReadonlySet<string>) => void
    >();
    let observed = false;

    const comparer = createShadowComparer({
      base: {
        snapshot: () => snap(CHANNEL, 0, 0),
        activity: (channelId) => ({
          channelId,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: (channelId) =>
          observed
            ? {
                snapshot: snap(channelId, 0, 0),
                threads: new Map(),
              }
            : undefined,
        subscribeShadowDirty: (listener) => {
          dirtyListeners.add(listener);
          return () => void dirtyListeners.delete(listener);
        },
      },
      store,
      members: () => [{ id: CHANNEL, kind: "channel", muted: false }],
      subscribeMembers: () => () => {},
    });

    await store.sync();
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(comparer.snapshot().compared.channel).toBe(0);

    // Once local evidence arrives, dirty notification schedules comparison and counts the channel.
    observed = true;
    for (const fn of dirtyListeners) fn(new Set([CHANNEL]));
    await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
    expect(comparer.snapshot().compared.channel).toBe(1);
    expect(comparer.snapshot().compared.badge).toBe(1);

    comparer.dispose();
    store.dispose();
  });
  it("defers badge comparison while any member channel has no local evidence", () => {
    const summary = compareUnread(
      {
        snapshot: () => snap(CHANNEL, 0, 0),
        activity: (channelId) => ({
          channelId,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: (channelId) =>
          channelId === CHANNEL
            ? { snapshot: snap(CHANNEL, 0, 0), threads: new Map() }
            : undefined,
      },
      relayState(
        [row("channel", CHANNEL, CHANNEL, false), row("dm", DM, DM, true)],
        totals({ dm: 1 }),
      ),
      [
        { id: CHANNEL, kind: "channel", muted: false },
        { id: DM, kind: "dm", muted: false },
      ],
    );
    expect(summary.compared.channel).toBe(1);
    expect(summary.compared.dm).toBe(0);
    expect(summary.skipped.noEvidence).toBe(1);
    // Badge is deferred (not falsely mismatched against partial local sum).
    expect(summary.compared.badge).toBe(0);
    expect(summary.mismatch.badge).toEqual({ relayOnly: 0, nipRsOnly: 0 });

    // An unobserved empty READ channel does NOT prevent badge comparison when roster is ready.
    const withEmptyRead = compareUnread(
      {
        snapshot: () => snap(CHANNEL, 0, 0),
        activity: (channelId) => ({
          channelId,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: (channelId) =>
          channelId === CHANNEL
            ? { snapshot: snap(CHANNEL, 0, 0), threads: new Map() }
            : undefined,
      },
      relayState(
        [row("channel", CHANNEL, CHANNEL, false), row("dm", DM, DM, false)],
        totals(),
      ),
      [
        { id: CHANNEL, kind: "channel", muted: false },
        { id: DM, kind: "dm", muted: false },
      ],
    );
    expect(withEmptyRead.skipped.noEvidence).toBe(1);
    expect(withEmptyRead.compared.badge).toBe(1);
    expect(withEmptyRead.mismatch.badge).toEqual({
      relayOnly: 0,
      nipRsOnly: 0,
    });
  });

  it("compares marked threads on an unknown-coverage channel without comparing its unverified row or badge", () => {
    const summary = compareUnread(
      {
        snapshot: () => snap(CHANNEL, 0, 0),
        activity: (channelId) => ({
          channelId,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: (channelId) =>
          channelId === CHANNEL
            ? { snapshot: snap(CHANNEL, 0, 0), threads: new Map() }
            : {
                snapshot: {
                  target: { kind: "channel", channelId: DM },
                  observedCount: null,
                  attentionCount: null,
                  coverage: "unknown",
                  freshness: "unknown",
                  manual: "none",
                },
                threads: new Map([
                  ["t-marked", { unread: true, marked: false }],
                ]),
              },
      },
      relayState(
        [
          row("channel", CHANNEL, CHANNEL, false),
          row("dm", DM, DM, false),
          row("thread", "t-marked", DM, false),
          row("thread", "t-other-unobserved", DM, true),
        ],
        totals({ thread: 1 }),
      ),
      [
        { id: CHANNEL, kind: "channel", muted: false },
        { id: DM, kind: "dm", muted: false },
      ],
    );
    // DM has unknown coverage and no manual channel mark -> counted in skipped.noEvidence,
    // badge deferred, only t-marked compared (not t-other-unobserved).
    expect(summary.skipped.noEvidence).toBe(1);
    expect(summary.compared.dm).toBe(0);
    expect(summary.compared.badge).toBe(0);
    expect(summary.compared.thread).toBe(1);
    expect(summary.mismatch.thread).toEqual({ relayOnly: 0, nipRsOnly: 1 });
  });

  it("defers badge when a skipped, badge-eligible muted row could account for nonzero relay mentions", () => {
    const base: ShadowBase = {
      snapshot: () => snap(CHANNEL, 0, 0),
      activity: (channelId) => ({
        channelId,
        coverage: "observed",
        freshness: "observed",
        items: [],
      }),
      shadowState: (channelId) =>
        channelId === CHANNEL
          ? { snapshot: snap(CHANNEL, 0, 0), threads: new Map() }
          : undefined,
    };
    const mutedRow = row("channel", DM, DM, false, true);
    const members: ShadowMember[] = [
      { id: CHANNEL, kind: "channel", muted: false },
      { id: DM, kind: "channel", muted: true },
    ];

    // Muted row has unread: false, but totals.mention > 0 -> defer badge.
    const withMention = compareUnread(
      base,
      relayState(
        [row("channel", CHANNEL, CHANNEL, false), mutedRow],
        totals({ mention: 1 }),
      ),
      members,
    );
    expect(withMention.skipped.noEvidence).toBe(1);
    expect(withMention.compared.badge).toBe(0);

    // Same skipped muted row when totals.mention === 0 -> badge still compares.
    const withoutMention = compareUnread(
      base,
      relayState([row("channel", CHANNEL, CHANNEL, false), mutedRow], totals()),
      members,
    );
    expect(withoutMention.skipped.noEvidence).toBe(1);
    expect(withoutMention.compared.badge).toBe(1);
    expect(withoutMention.mismatch.badge).toEqual({
      relayOnly: 0,
      nipRsOnly: 0,
    });

    // Focus-excluded skipped muted row does NOT defer the badge even when totals.mention > 0.
    const focusExcluded = compareUnread(
      base,
      relayState(
        [row("channel", CHANNEL, CHANNEL, false), mutedRow],
        totals({ mention: 1 }),
      ),
      members,
      undefined,
      (channelId) => channelId === CHANNEL,
    );
    expect(focusExcluded.skipped.noEvidence).toBe(1);
    expect(focusExcluded.compared.badge).toBe(1);
    expect(focusExcluded.mismatch.badge).toEqual({
      relayOnly: 1,
      nipRsOnly: 0,
    });
  });

  it("classifies thread mismatches using thread mute and thread-scoped quietAgents, and keeps registry health counters monotonic when sessions leave", () => {
    const threadA = "t-muted";
    const threadB = "t-other";
    const summary = compareUnread(
      makeBase(
        { [CHANNEL]: snap(CHANNEL, 0, 0) },
        {
          [CHANNEL]: [
            { rootId: threadA, unreadCount: 1 },
            { rootId: threadB, unreadCount: 1 },
          ],
        },
      ),
      relayState(
        [
          row("channel", CHANNEL, CHANNEL, false, false),
          // threadA is muted on the relay while parent is unmuted on both sides -> "muted".
          row("thread", threadA, CHANNEL, false, true),
          // threadB is unmuted and read on the relay, unread locally, NOT matched by threadA's quiet rule -> "unexplained".
          row("thread", threadB, CHANNEL, false, false),
        ],
        null,
      ),
      [{ id: CHANNEL, kind: "channel", muted: false }],
      {
        quietAgents: (channelId, rootId) =>
          channelId === CHANNEL && rootId === threadA,
      },
    );
    expect(summary.kinds.muted).toBe(1);
    expect(summary.kinds.unexplained).toBe(1);
    expect(summary.kinds["quiet-agents"]).toBe(0);

    // Registry banks departing session counters so active totals stay monotonic.
    const registry = createShadowReportRegistry();
    let healthB = {
      writes: {
        applied: 100,
        blocked: 0,
        invalid: 0,
        unknown: 0,
        held: 0,
        dropped: 0,
      },
      reads: { since: 1, fill: 1, reset: 0, failures: 0, retryAfter: 0 },
      settleSamples: [] as readonly number[],
    };
    const listenersB = new Set<() => void>();
    const stopA = registry.register({
      snapshot: () => ({
        mode: "shadow",
        relay: "ready",
        carryover: "done",
        summary: emptyShadowSummary(),
        health: {
          writes: {
            applied: 1_000,
            blocked: 0,
            invalid: 0,
            unknown: 0,
            held: 0,
            dropped: 0,
          },
          reads: { since: 5, fill: 1, reset: 0, failures: 0, retryAfter: 0 },
          settleSamples: [],
        },
      }),
      subscribe: () => () => {},
    });
    const stopB = registry.register({
      snapshot: () => ({
        mode: "shadow",
        relay: "ready",
        carryover: "done",
        summary: emptyShadowSummary(),
        health: healthB,
      }),
      subscribe: (fn) => {
        listenersB.add(fn);
        return () => void listenersB.delete(fn);
      },
    });
    expect(registry.snapshot()?.health.writes.applied).toBe(1_100);

    // Disconnect session A and record 10 failures on session B: applied stays 1,100 (monotonic), unknown rises to 10.
    stopA();
    healthB = {
      ...healthB,
      writes: { ...healthB.writes, unknown: 10 },
    };
    for (const fn of listenersB) fn();
    expect(registry.snapshot()?.health.writes.applied).toBe(1_100);
    expect(registry.snapshot()?.health.writes.unknown).toBe(10);

    stopB();
    registry.dispose();
  });

  it("attributes device-mark only when removing marks resolves the mismatch for that scope", () => {
    // Channel has 1 device-marked ordinary message (marked.attention = 0) AND 1 genuine unread mention.
    // Relay lists the channel as read: neither channel unread nor attention mismatch is explained by the mark!
    const summary = compareUnread(
      makeBase({
        [CHANNEL]: {
          target: { kind: "channel", channelId: CHANNEL },
          observedCount: 2,
          attentionCount: 1,
          coverage: "observed",
          freshness: "observed",
          manual: "none",
          marked: { count: 1, attention: 0 },
          row: {
            observedCount: 2,
            attentionCount: 1,
            threadCount: 0,
            markedCount: 1,
          },
        },
      }),
      relayState([row("channel", CHANNEL, CHANNEL, false)], totals()),
      [{ id: CHANNEL, kind: "channel", muted: false }],
    );
    expect(summary.kinds["device-mark"]).toBe(0);
    // channel, attention, and badge are all unexplained (not hidden under device-mark).
    expect(summary.kinds.unexplained).toBe(3);

    // Thread with device-marked root (marked: true) AND a genuine unread reply
    // (unmarkedUnread: true) must NOT be attributed to device-mark when relay is read.
    const threadRoot = "t-marked-root-with-real-reply";
    const threadSummary = compareUnread(
      {
        snapshot: () => snap(CHANNEL, 0, 0),
        activity: () => ({
          channelId: CHANNEL,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: () => ({
          snapshot: snap(CHANNEL, 0, 0),
          threads: new Map([
            [threadRoot, { unread: true, marked: true, unmarkedUnread: true }],
          ]),
        }),
      },
      relayState(
        [
          row("channel", CHANNEL, CHANNEL, false),
          row("thread", threadRoot, CHANNEL, false),
        ],
        null,
      ),
      [{ id: CHANNEL, kind: "channel", muted: false }],
    );
    expect(threadSummary.kinds["device-mark"]).toBe(0);
    expect(threadSummary.kinds.unexplained).toBe(1);

    // Channel with BOTH a device-marked seen mention and a device-marked
    // seen ordinary message has sharedRow = { 0, 0 }: channel, attention, and
    // badge mismatches must ALL classify as device-mark (zero unexplained).
    const unionSummary = compareUnread(
      {
        snapshot: () => snap(CHANNEL, 2, 1),
        activity: () => ({
          channelId: CHANNEL,
          coverage: "observed",
          freshness: "observed",
          items: [],
        }),
        shadowState: () => ({
          snapshot: {
            target: { kind: "channel", channelId: CHANNEL },
            observedCount: 2,
            attentionCount: 1,
            coverage: "observed",
            freshness: "observed",
            manual: "none",
            marked: { count: 1, attention: 1 },
            row: {
              observedCount: 2,
              attentionCount: 1,
              threadCount: 0,
              markedCount: 1,
            },
          },
          threads: new Map(),
          sharedRow: { observedCount: 0, attentionCount: 0 },
        }),
      },
      relayState([row("channel", CHANNEL, CHANNEL, false)], totals()),
      [{ id: CHANNEL, kind: "channel", muted: false }],
    );
    expect(unionSummary.kinds["device-mark"]).toBe(3);
    expect(unionSummary.kinds.unexplained).toBe(0);
  });
});

it("aggregateShadowHealth sums write/read counters and computes p50/p95 settle_ms across sessions", () => {
  const health = aggregateShadowHealth([
    {
      writes: {
        applied: 3,
        blocked: 1,
        invalid: 0,
        unknown: 1,
        held: 2,
        dropped: 0,
      },
      reads: { since: 4, fill: 1, reset: 0, failures: 1, retryAfter: 1 },
      settleSamples: [100, 200, 300, 400, 500],
    },
    {
      writes: {
        applied: 7,
        blocked: 0,
        invalid: 2,
        unknown: 0,
        held: 1,
        dropped: 3,
      },
      reads: { since: 6, fill: 2, reset: 1, failures: 0, retryAfter: 0 },
      settleSamples: [600, 700, 800, 900, 1000],
    },
  ]);
  expect(health).toEqual({
    writes: {
      applied: 10,
      blocked: 1,
      invalid: 2,
      unknown: 1,
      held: 3,
      dropped: 3,
    },
    reads: { since: 10, fill: 3, reset: 1, failures: 1, retryAfter: 1 },
    settleMs: { count: 10, p50: 500, p95: 1000 },
  });
  expect(Object.isFrozen(health)).toBe(true);
});

it("formatShadowReportForCopy salts hashes per export, groups repeated ids within one export, and omits salt and local names", () => {
  const recent = [
    {
      at: 100,
      scope: "channel" as const,
      direction: "relayOnly" as const,
      kind: "unexplained" as const,
      channelId: "general",
      name: "General Chat",
    },
    {
      at: 200,
      scope: "attention" as const,
      direction: "relayOnly" as const,
      kind: "unexplained" as const,
      channelId: "general",
      rootId: ROOT,
      name: "General Chat",
    },
  ];
  const export1 = formatShadowReportForCopy(undefined, recent);
  const export2 = formatShadowReportForCopy(undefined, recent);
  // Two exports must not match (fresh per-export salt prevents cross-report correlation).
  expect(export1).not.toBe(export2);
  // Must not match unsalted sha256("general") or contain raw ids / local names.
  const unsaltedChannel = bytesToHex(sha256(utf8ToBytes("general"))).slice(
    0,
    16,
  );
  const unsaltedRoot = bytesToHex(sha256(utf8ToBytes(ROOT))).slice(0, 16);
  expect(export1).not.toContain(unsaltedChannel);
  expect(export1).not.toContain(unsaltedRoot);
  expect(export1).not.toContain("General Chat");
  expect(export1).not.toContain("general");
  expect(export1).not.toContain(ROOT);

  // Within a single export, repeated channelIds produce the same hash for grouping.
  const parsed = JSON.parse(export1) as {
    recentMismatches: { channelHash?: string; rootHash?: string }[];
  };
  expect(parsed.recentMismatches[0]?.channelHash).toMatch(/^[0-9a-f]{16}$/);
  expect(parsed.recentMismatches[0]?.channelHash).toBe(
    parsed.recentMismatches[1]?.channelHash,
  );
});
