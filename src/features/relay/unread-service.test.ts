import { Context as CordisContext } from "@deepseek-ai/cordis";
import { afterEach, expect, it, vi } from "vitest";
import { PluginRuntime } from "../../plugins/runtime";
import type { PluginInfo } from "../../plugins/types";
import {
  CHANNEL,
  conversationRow,
  DM,
  hex,
  memoryStorage,
  scriptedRelay,
  threadRow,
  totals,
} from "./activity-relay-fixture";
import {
  SHADOW_DEBOUNCE_MS,
  SHADOW_PERSISTENCE_MS,
  type ShadowReport,
} from "./activity-shadow";
import { RECONNECT_JITTER_MS } from "./activity-binding";
import type { LiveCallbacks } from "./live";
import { readJournal, type ReadJournal } from "./read-state-storage";
import { createRelaySession } from "./session";
import {
  decodeReadState,
  signReadState,
  // @ts-expect-error Test the production Node codec with disposable identities.
} from "../../../browser-host/read-state.mjs";
import { keypair, metadata, roster, signed } from "./testing";
import { type BundledUnread, provideUnread } from "./unread-service";

const owners: ReturnType<typeof createRelaySession>[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ALLOWED_ENUM_STRINGS: Readonly<Record<string, readonly string[]>> = {
  mode: ["shadow", "on"],
  relay: ["unsupported", "empty", "loading", "ready", "stale"],
  carryover: ["held", "done"],
};

function assertOnlyEnumsAndNumbers(value: unknown, path = ""): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} should be finite`).toBe(true);
    return;
  }
  if (typeof value === "string") {
    const allowed = ALLOWED_ENUM_STRINGS[path];
    expect(
      allowed,
      `unexpected string field at ${path}: ${value}`,
    ).toBeDefined();
    expect(allowed).toContain(value);
    return;
  }
  expect(
    typeof value === "object" && value !== null,
    `${path} should be object`,
  ).toBe(true);
  expect(Object.isFrozen(value), `${path || "root"} should be frozen`).toBe(
    true,
  );
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    assertOnlyEnumsAndNumbers(entry, path ? `${path}.${key}` : key);
  }
}

function makeRoot() {
  const root = new CordisContext();
  root.provide("pluginStatus", {
    isReady: () => true,
    subscribe: () => () => {},
  });
  return root;
}

function makeSession(
  shadowReports: ReturnType<typeof provideUnread>["shadowReports"],
  options: {
    channelId: string;
    channelKind?: "channel" | "dm";
    withActivityApi?: boolean;
    flag?: string;
    loadRoster?: boolean;
  },
) {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", options.flag ?? "shadow");
  const viewer = keypair();
  const relayKey = keypair();
  const relay = scriptedRelay();
  // Script read answers BEFORE session startup so the initial bind sync never
  // hits an unscripted 500 and enters retry backoff.
  for (let i = 0; i < 6; i++)
    relay.read({ rows: [], totals: null, marker: `100.${6 + i}` });
  let receive: (events: readonly ReturnType<typeof roster>[]) => void =
    () => {};
  let established: LiveCallbacks["established"] = () => {};
  let state: LiveCallbacks["state"] = () => {};
  const kind = options.channelKind ?? "channel";
  const channelEvents = [
    roster(relayKey, options.channelId, [viewer.pubkey], 10),
    metadata(
      relayKey,
      options.channelId,
      options.channelId,
      10,
      kind === "dm" ? [["t", "dm"]] : [],
    ),
  ];
  const saved = {
    v: 1,
    marker: "100.5",
    rows: [
      conversationRow(options.channelId, {
        kind,
        unread: true,
        preview: hex("a"),
      }),
    ],
    totals: totals(kind === "dm" ? { dm: 1 } : { channel: 1 }),
  };
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relayKey.pubkey,
      query: async () => channelEvents,
      media: () => undefined,
      ...(options.withActivityApi === false ? {} : { activityApi: relay.host }),
      subscribe(callbacks) {
        receive = callbacks.receive as typeof receive;
        established = callbacks.established;
        state = callbacks.state;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    {
      readStateFloor: () => 0,
      activityStorage: memoryStorage(saved),
      shadowReports,
    },
  );
  owners.push(owner);
  if (options.loadRoster !== false) owner.session.channels.ensureList();
  receive(channelEvents);
  // Seed one self-authored message so NIP-RS has observed local evidence (read)
  // for this channel while the relay lists it unread.
  receive([
    signed(viewer, {
      kind: 9,
      content: "seeded",
      created_at: 11,
      tags: [["h", options.channelId]],
    }),
  ]);
  return {
    owner,
    relay,
    reconnect() {
      state({ status: "retrying", routes: [] });
      state({ status: "connected", routes: [] });
      established(undefined, { route: "membership", continuous: true });
    },
  };
}

it("aggregates two sessions, removes disposed sessions, and exposes only enums and numbers", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.spyOn(Math, "random").mockReturnValue(0);
  const root = makeRoot();
  const { shadowReports } = provideUnread(root);
  expect(shadowReports.snapshot()).toBeUndefined();

  const changes = vi.fn();
  const stop = shadowReports.subscribe(changes);

  const first = makeSession(shadowReports, { channelId: CHANNEL });
  const second = makeSession(shadowReports, {
    channelId: DM,
    channelKind: "dm",
  });

  // Initial sync completes + 2 s debounced observation records firstSeenAt.
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  const firstReads = first.relay.reads().length;
  const secondReads = second.relay.reads().length;
  // Trigger a fresh since read on both sessions after firstSeenAt via reconnect.
  first.reconnect();
  second.reconnect();
  await vi.advanceTimersByTimeAsync(RECONNECT_JITTER_MS);
  expect(first.relay.reads().length).toBeGreaterThan(firstReads);
  expect(second.relay.reads().length).toBeGreaterThan(secondReads);
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS + SHADOW_PERSISTENCE_MS);

  const combined = shadowReports.snapshot() as ShadowReport;
  expect(combined).toBeDefined();
  expect(combined.mode).toBe("shadow");
  expect(combined.relay).toBe("ready");
  expect(combined.carryover).toBe("done");
  expect(combined.compared).toEqual({
    channel: 1,
    dm: 1,
    solo: 0,
    attention: 2,
    thread: 0,
    badge: 2,
  });
  expect(combined.mismatch.channel.relayOnly).toBe(1);
  expect(combined.mismatch.dm.relayOnly).toBe(1);
  expect(combined.mismatch.badge.relayOnly).toBe(2);
  assertOnlyEnumsAndNumbers(combined);
  expect(changes).toHaveBeenCalled();

  // Disposing one session drops its counts from the aggregate.
  first.owner.dispose();
  const remaining = shadowReports.snapshot() as ShadowReport;
  expect(remaining.compared).toEqual({
    channel: 0,
    dm: 1,
    solo: 0,
    attention: 1,
    thread: 0,
    badge: 1,
  });
  expect(remaining.mismatch.channel.relayOnly).toBe(0);
  expect(remaining.mismatch.dm.relayOnly).toBe(1);
  assertOnlyEnumsAndNumbers(remaining);

  // Disposing the last session clears the report to undefined.
  second.owner.dispose();
  expect(shadowReports.snapshot()).toBeUndefined();

  stop();
  await root.fiber.dispose();
});

it("reports relay unsupported when /buzz/v1 is absent in shadow mode and undefined when mode is off", async () => {
  const root = makeRoot();
  const { shadowReports } = provideUnread(root);

  const off = makeSession(shadowReports, {
    channelId: CHANNEL,
    flag: "off",
  });
  expect(shadowReports.snapshot()).toBeUndefined();
  off.owner.dispose();

  const unsupported = makeSession(shadowReports, {
    channelId: CHANNEL,
    flag: "shadow",
    withActivityApi: false,
  });
  const report = shadowReports.snapshot() as ShadowReport;
  expect(report).toMatchObject({
    mode: "shadow",
    relay: "unsupported",
    carryover: "held",
  });
  assertOnlyEnumsAndNumbers(report);
  unsupported.owner.dispose();
  expect(shadowReports.snapshot()).toBeUndefined();

  await root.fiber.dispose();
});

it("hides shadow diagnostics from external plugins while exposing a frozen read-only surface to bundled plugins", async () => {
  const root = new CordisContext();
  const scopes = new Map<string, CordisContext>();
  const runtime = new PluginRuntime(root, async ({ manifest }) => ({
    apply: (ctx) => void scopes.set(manifest.id, ctx),
  }));
  const { shadowReports } = provideUnread(root);
  const externalPlugin: PluginInfo = {
    manifest: { id: "example.observer", name: "observer", apiVersion: 1 },
    source: "external",
    enabled: true,
    revision: "one",
    previous: null,
    reloadable: true,
    error: null,
  };
  const bundledPlugin: PluginInfo = {
    manifest: { id: "example.bundled", name: "bundled", apiVersion: 1 },
    source: "bundled",
    enabled: true,
    revision: "bundled",
    previous: null,
    reloadable: false,
    error: null,
  };
  runtime.reconcile([externalPlugin, bundledPlugin]);
  await vi.waitFor(() => expect(scopes.size).toBe(2));

  const externalProxy = scopes.get("example.observer")?.reflect.get("unread") as
    | (BundledUnread & Record<string, unknown>)
    | undefined;
  expect(externalProxy).toBeDefined();
  expect(externalProxy?.shadowReports).toBeUndefined();
  expect(externalProxy?.quietAgents).toBeUndefined();
  expect(externalProxy?.contributions).toBeUndefined();
  expect(externalProxy?.shadow).toBeUndefined();
  expect(externalProxy?.subscribeShadow).toBeUndefined();

  // Even clearing pluginOwner via ctx.extend cannot bypass positive bundled provenance.
  const forgedScope = scopes
    .get("example.observer")
    ?.extend({ pluginOwner: undefined });
  const forgedProxy = forgedScope?.reflect.get("unread") as
    | (BundledUnread & Record<string, unknown>)
    | undefined;
  expect(forgedProxy?.shadow).toBeUndefined();
  expect(forgedProxy?.subscribeShadow).toBeUndefined();

  const proxy = scopes.get("example.bundled")?.reflect.get("unread") as
    | (BundledUnread & Record<string, unknown>)
    | undefined;
  expect(proxy).toBeDefined();
  expect(proxy?.shadowReports).toBeUndefined();
  expect(proxy?.quietAgents).toBeUndefined();
  expect(proxy?.contributions).toBeUndefined();
  expect(() => {
    (proxy as Record<string, unknown>).shadow = () => undefined;
  }).toThrow(TypeError);
  expect(() => {
    Object.getPrototypeOf(proxy).shadow = () => undefined;
  }).toThrow(TypeError);
  expect(() => {
    Object.defineProperty(proxy, "shadow", { value: () => undefined });
  }).toThrow(TypeError);

  const session = makeSession(shadowReports, {
    channelId: CHANNEL,
    flag: "shadow",
    withActivityApi: false,
  });
  const report = proxy?.shadow();
  expect(report?.relay).toBe("unsupported");
  expect(() => {
    (report as { relay: string }).relay = "ready";
  }).toThrow(TypeError);

  session.owner.dispose();
  await runtime.dispose();
  await root.fiber.dispose();
});

it("isolates throwing subscribeShadow listeners during session setup and teardown, and supports duplicate subscriptions", async () => {
  const reported: unknown[] = [];
  vi.stubGlobal("reportError", (error: unknown) => {
    reported.push(error);
  });
  const root = new CordisContext();
  const scopes = new Map<string, CordisContext>();
  const runtime = new PluginRuntime(root, async ({ manifest }) => ({
    apply: (ctx) => void scopes.set(manifest.id, ctx),
  }));
  const { shadowReports } = provideUnread(root);
  const plugin: PluginInfo = {
    manifest: { id: "example.bad-listener", name: "bad", apiVersion: 1 },
    source: "bundled",
    enabled: true,
    revision: "bundled",
    previous: null,
    reloadable: false,
    error: null,
  };
  runtime.reconcile([plugin]);
  await vi.waitFor(() => expect(scopes.size).toBe(1));

  const proxy = scopes
    .get("example.bad-listener")
    ?.reflect.get("unread") as BundledUnread;
  const healthy = vi.fn();
  const stopBad = proxy.subscribeShadow(() => {
    throw new Error("plugin listener failed");
  });
  // Subscribing the exact same function twice must not collide on unsubscribe.
  const stopHealthyA = proxy.subscribeShadow(healthy);
  const stopHealthyB = proxy.subscribeShadow(healthy);

  // Session creation succeeds both with and without activityApi despite the throwing callback.
  const unsupported = makeSession(shadowReports, {
    channelId: CHANNEL,
    flag: "shadow",
    withActivityApi: false,
  });
  expect(proxy.shadow()?.relay).toBe("unsupported");
  expect(healthy).toHaveBeenCalledTimes(2);
  expect(reported).toHaveLength(1);

  // Unsubscribing one copy of `healthy` keeps the second active.
  stopHealthyA();
  healthy.mockClear();
  const supported = makeSession(shadowReports, {
    channelId: DM,
    channelKind: "dm",
    flag: "shadow",
    withActivityApi: true,
  });
  expect(proxy.shadow()?.relay).toBe("ready");
  expect(healthy).toHaveBeenCalledTimes(1);

  // Teardown finishes cleanly for both sessions even when the bad listener throws.
  expect(() => supported.owner.dispose()).not.toThrow();
  expect(() => unsupported.owner.dispose()).not.toThrow();
  expect(proxy.shadow()).toBeUndefined();

  stopBad();
  stopHealthyB();
  await runtime.dispose();
  await root.fiber.dispose();
});

it("includes manual whole-thread marks (Undo) in shadow comparison whether the relay lists the thread or omits it", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  const root = makeRoot();
  const { shadowReports } = provideUnread(root);

  const viewer = keypair();
  const peer = keypair();
  const relayKey = keypair();
  const rootEvent = signed(viewer, {
    kind: 9,
    content: "root",
    created_at: 11,
    tags: [["h", CHANNEL]],
  });
  const replyEvent = signed(peer, {
    kind: 9,
    content: "reply",
    created_at: 12,
    tags: [
      ["h", CHANNEL],
      ["e", rootEvent.id, "", "root"],
    ],
  });
  const relay = scriptedRelay();
  const saved = {
    v: 1,
    marker: "100.5",
    rows: [
      conversationRow(CHANNEL, { unread: false }),
      threadRow(rootEvent.id, CHANNEL, { unread: false }),
    ],
    totals: totals(),
  };
  // 1 for initial bind sync, 1 for Step 1 reconnect (plus 1 if roster-join triggers sync).
  relay.read({ rows: [], totals: null, marker: "100.6" });
  relay.read({ rows: [], totals: null, marker: "100.7" });
  relay.read({ rows: [], totals: null, marker: "100.8" });
  let receive!: (events: ReturnType<typeof signed>[]) => void;
  let established!: LiveCallbacks["established"];
  let state!: LiveCallbacks["state"];
  const channelEvents = [
    roster(relayKey, CHANNEL, [viewer.pubkey, peer.pubkey], 10),
    metadata(relayKey, CHANNEL, CHANNEL, 10, []),
  ];
  let journal: ReadJournal | undefined;
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relayKey.pubkey,
      query: async () => channelEvents,
      media: () => undefined,
      activityApi: relay.host,
      readState: {
        decode: async (events) => decodeReadState(events, viewer.secret),
        sign: async (intent) => signReadState(intent, viewer.secret),
        publish: async () => {},
      },
      subscribe(callbacks) {
        receive = callbacks.receive as typeof receive;
        established = callbacks.established;
        state = callbacks.state;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    {
      readStateFloor: () => 0,
      readPublisherLock: async (_signal, work) => work(),
      readStateStorage: {
        capture: async () => (journal ? structuredClone(journal) : undefined),
        async update(change) {
          journal = readJournal(change(journal), viewer.pubkey);
          return journal;
        },
        close() {},
      },
      activityStorage: memoryStorage(saved),
      shadowReports,
    },
  );
  owners.push(owner);
  receive(channelEvents);
  receive([rootEvent, replyEvent]);

  // Read the thread, then choose Undo (manual whole-thread mark while replies stay read).
  await owner.session.unread
    .reading(CHANNEL, rootEvent.id)
    .catchUp(replyEvent.id);
  await owner.session.unread.markUnreadLocal({
    kind: "thread",
    channelId: CHANNEL,
    rootId: rootEvent.id,
  });

  // 1. With the relay thread row listed (and held mark_unread overlaying unread: true), both sides agree.
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  expect(shadowReports.snapshot()?.compared.thread).toBe(1);
  expect(shadowReports.snapshot()?.mismatch.thread).toEqual({
    relayOnly: 0,
    nipRsOnly: 0,
  });

  // 2. When the relay omits/removes the thread row, the manual thread mark still compares as nipRsOnly.
  relay.read({
    rows: [],
    removed: [{ kind: "thread", id: rootEvent.id }],
    totals: totals(),
    marker: "101.0",
  });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(RECONNECT_JITTER_MS + SHADOW_DEBOUNCE_MS);
  relay.read({ rows: [], totals: null, marker: "101.1" });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  expect(shadowReports.snapshot()?.compared.thread).toBe(1);
  expect(shadowReports.snapshot()?.mismatch.thread).toEqual({
    relayOnly: 0,
    nipRsOnly: 1,
  });

  // 3. Marking a second unobserved channel unread before any local messages arrive
  //    keeps channel and badge agreement instead of reporting a false relayOnly badge.
  const second = "66666666-6666-6666-6666-666666666666";
  receive([
    roster(relayKey, second, [viewer.pubkey, peer.pubkey], 13),
    metadata(relayKey, second, second, 13, []),
  ]);
  relay.read({
    rows: [conversationRow(second, { unread: false })],
    totals: totals(),
    marker: "101.2",
  });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(RECONNECT_JITTER_MS);
  await owner.session.unread.markUnreadLocal({
    kind: "channel",
    channelId: second,
  });
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  relay.read({ rows: [], totals: null, marker: "101.3" });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  expect(shadowReports.snapshot()?.compared.channel).toBe(2);
  expect(shadowReports.snapshot()?.mismatch.channel).toEqual({
    relayOnly: 0,
    nipRsOnly: 0,
  });
  expect(shadowReports.snapshot()?.mismatch.badge).toEqual({
    relayOnly: 0,
    nipRsOnly: 0,
  });

  // 4. Migration helpers stay private (never exposed on session.unread / UnreadCapability),
  //    and a thread with a marked root + a real unread reply classifies as unexplained (not device-mark).
  expect("manualThreads" in owner.session.unread).toBe(false);
  expect("pendingLookups" in owner.session.unread).toBe(false);
  expect("sharedUnreadThreads" in owner.session.unread).toBe(false);

  const root2 = signed(viewer, {
    kind: 9,
    content: "root2",
    created_at: 20,
    tags: [["h", CHANNEL]],
  });
  const reply2 = signed(peer, {
    kind: 9,
    content: "real unread reply2",
    created_at: 21,
    tags: [
      ["h", CHANNEL],
      ["e", root2.id, "", "root"],
    ],
  });
  receive([root2, reply2]);
  await owner.session.unread.markUnreadLocal({
    kind: "message",
    channelId: CHANNEL,
    messageId: root2.id,
  });
  relay.read({
    rows: [threadRow(root2.id, CHANNEL, { unread: false })],
    totals: totals(),
    marker: "101.4",
  });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(RECONNECT_JITTER_MS + SHADOW_DEBOUNCE_MS);
  relay.read({ rows: [], totals: null, marker: "101.5" });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  // Real unread reply on root2 is NOT masked as device-mark despite root2 being marked.
  expect(shadowReports.snapshot()?.kinds.unexplained).toBeGreaterThanOrEqual(1);

  // 5. Marking an already-unread reply (after the read position) still classifies
  //    as unexplained rather than device-mark; marking a read reply classifies as device-mark.
  const unexplainedBefore = shadowReports.snapshot()?.kinds.unexplained ?? 0;
  await owner.session.unread.markUnreadLocal({
    kind: "message",
    channelId: CHANNEL,
    messageId: reply2.id,
  });
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  expect(shadowReports.snapshot()?.kinds.unexplained).toBe(unexplainedBefore);
  expect(shadowReports.snapshot()?.kinds["device-mark"]).toBe(0);

  // Catch up past reply2 (so reply2 is now before the read position), then mark reply2:
  // now its unreadness is solely from the device mark -> device-mark.
  await owner.session.unread.reading(CHANNEL, root2.id).catchUp(reply2.id);
  await owner.session.unread.markUnreadLocal({
    kind: "message",
    channelId: CHANNEL,
    messageId: reply2.id,
  });
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  relay.read({ rows: [], totals: null, marker: "101.6" });
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  expect(shadowReports.snapshot()?.kinds["device-mark"]).toBeGreaterThanOrEqual(
    1,
  );

  owner.dispose();
  await root.fiber.dispose();
});

it("defers badge comparison while rosterAsOf is absent, then compares badge once complete roster loads", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.spyOn(Math, "random").mockReturnValue(0);
  const root = makeRoot();
  const { shadowReports } = provideUnread(root);

  const session = makeSession(shadowReports, {
    channelId: CHANNEL,
    loadRoster: false,
  });
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  // Channel row is compared, but badge stays deferred until a complete roster read commits rosterAsOf.
  expect(shadowReports.snapshot()?.compared.channel).toBe(1);
  expect(shadowReports.snapshot()?.compared.badge).toBe(0);

  session.owner.session.channels.ensureList();
  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  expect(shadowReports.snapshot()?.compared.badge).toBe(1);

  session.owner.dispose();
  await root.fiber.dispose();
});

it("ignores display-only cached mutes in shadow row comparison when preference refresh fails", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  const root = makeRoot();
  const { shadowReports } = provideUnread(root);
  const viewer = keypair();
  const peer = keypair();
  const relayKey = keypair();
  const relay = scriptedRelay();
  for (let i = 0; i < 6; i++)
    relay.read({ rows: [], totals: null, marker: `100.${6 + i}` });
  let receive: (events: readonly ReturnType<typeof roster>[]) => void =
    () => {};
  let established: LiveCallbacks["established"] = () => {};
  let state: LiveCallbacks["state"] = () => {};
  const channelEvents = [
    roster(relayKey, CHANNEL, [viewer.pubkey, peer.pubkey], 10),
    metadata(relayKey, CHANNEL, CHANNEL, 10, []),
  ];
  const saved = {
    v: 1,
    marker: "100.5",
    rows: [
      conversationRow(CHANNEL, {
        kind: "channel",
        unread: true,
        muted: false,
        preview: hex("a"),
      }),
    ],
    totals: totals({ channel: 1 }),
  };
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relayKey.pubkey,
      decodeSidebarPreferences: async () => {
        throw new Error("preference refresh failed");
      },
      query: async (filters) => {
        if (
          filters.some((f) => f.kinds?.some((k) => k === 30078 || k === 30000))
        )
          throw new Error("preference query failed");
        return channelEvents;
      },
      media: () => undefined,
      activityApi: relay.host,
      subscribe(callbacks) {
        receive = callbacks.receive as typeof receive;
        established = callbacks.established;
        state = callbacks.state;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    {
      readStateFloor: () => 0,
      activityStorage: memoryStorage(saved),
      shadowReports,
      persistence: {
        readStartup: async () => ({
          preferences: {
            savedAt: Date.now(),
            data: {
              sections: [],
              assignments: {},
              starred: [],
              muted: [CHANNEL],
            },
          },
        }),
        writeStartup: async () => {},
        read: async () => [],
        write: async () => {},
        remove: async () => {},
        retain: async () => {},
        clear: async () => {},
        close: () => {},
      },
    },
  );
  owners.push(owner);
  owner.session.channels.ensureList();
  await owner.session.sidebarPreferences.refresh();
  const prefAfterRefresh = owner.session.sidebarPreferences.snapshot();
  expect(prefAfterRefresh.cached).toBe(true);
  expect(prefAfterRefresh.status).toBe("error");
  expect(prefAfterRefresh.data?.muted).toContain(CHANNEL);
  receive(channelEvents);
  // Ordinary unread post from peer in the unmuted relay channel.
  receive([
    signed(peer, {
      kind: 9,
      content: "hello",
      created_at: 11,
      tags: [["h", CHANNEL]],
    }),
  ]);

  await vi.advanceTimersByTimeAsync(SHADOW_DEBOUNCE_MS);
  state({ status: "retrying", routes: [] });
  state({ status: "connected", routes: [] });
  established(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(
    RECONNECT_JITTER_MS + SHADOW_PERSISTENCE_MS + SHADOW_DEBOUNCE_MS,
  );
  const report = shadowReports.snapshot() as ShadowReport;
  expect(report.compared.channel).toBe(1);
  // Cached mute must not suppress local row unread -> zero channel.relayOnly mismatch.
  expect(report.mismatch.channel).toEqual({ relayOnly: 0, nipRsOnly: 0 });
  // Badge stays deferred while preferences are still cached/unconfirmed.
  expect(report.compared.badge).toBe(0);

  owner.dispose();
  await root.fiber.dispose();
});
