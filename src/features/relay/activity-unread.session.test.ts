import { afterEach, expect, it, vi } from "vitest";
import type { RelayEvent } from "./events";
import type { LiveCallbacks, LiveProvenance } from "./live";
import { readJournal, type ReadJournal } from "./read-state-storage";
import { createRelaySession } from "./session";
import { hasUnread } from "./inbox";
import type { ReadStateSigning } from "./read-state-host";
import { rowUnread } from "./unread";
import {
  applied,
  conversationRow,
  hex,
  memoryStorage,
  scriptedRelay,
  threadRow,
  totals,
} from "./activity-relay-fixture";
import { createShadowReportRegistry } from "./activity-shadow";
import { keypair, message, metadata, roster, signed } from "./testing";
import {
  decodeReadState,
  signReadState,
  // @ts-expect-error Test the production Node codec with disposable identities.
} from "../../../browser-host/read-state.mjs";

const owners: ReturnType<typeof createRelaySession>[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const CHANNEL = "other";
const CARRIED_FLAGS = { v: 1, carried: true, mutesMoved: true } as const;
const saved = (unread: boolean) => ({
  v: 1,
  marker: "100.5",
  rows: [conversationRow(CHANNEL, { unread, preview: hex("a") })],
  totals: totals({ channel: unread ? 1 : 0 }),
});

/** A session on a relay that serves `/buzz/v1`, started from a saved list,
 * in a build that takes unread from it unless `flag` says otherwise. */
function setup(
  storage = memoryStorage(saved(true), CARRIED_FLAGS),
  flag = "1",
  peer = keypair(),
  viewer = keypair(),
) {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", flag);
  const relayKey = keypair();
  const relay = scriptedRelay();
  let receive: (
    events: readonly RelayEvent[],
    provenance?: LiveProvenance,
  ) => void = () => {};
  let established: LiveCallbacks["established"] = () => {};
  let state: LiveCallbacks["state"] = () => {};
  let journal: ReadJournal | undefined;
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relayKey.pubkey,
      query: async () => [],
      media: () => undefined,
      activityApi: relay.host,
      readState: {
        decode: async (events: readonly RelayEvent[]) =>
          decodeReadState(events, viewer.secret),
        sign: async (intent: ReadStateSigning) =>
          signReadState(intent, viewer.secret),
        publish: async () => {},
      },
      subscribe(callbacks) {
        receive = callbacks.receive;
        established = callbacks.established;
        state = callbacks.state;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    {
      readStateFloor: () => 0,
      activityStorage: storage,
      ...(flag === "1" || flag === "on" ? { activityMode: "on" as const } : {}),
      readPublisherLock: async (_signal, work) => work(),
      readStateStorage: {
        capture: async () => structuredClone(journal),
        async update(change) {
          journal = readJournal(change(journal), viewer.pubkey);
          return journal;
        },
        close() {},
      },
    },
  );
  owners.push(owner);
  receive([
    roster(relayKey, CHANNEL, [viewer.pubkey], 10),
    metadata(relayKey, CHANNEL, CHANNEL, 10),
  ]);
  const snapshot = () =>
    owner.session.unread.snapshot({ kind: "channel", channelId: CHANNEL });
  return {
    ...owner,
    relay,
    peer,
    viewer,
    relayKey,
    receive,
    snapshot,
    establish: (...args: Parameters<LiveCallbacks["established"]>) =>
      established(...args),
    state: (snapshot: Parameters<LiveCallbacks["state"]>[0]) => state(snapshot),
  };
}

it("a cold start shows the saved relay row before any read", () => {
  const h = setup();
  // Unread on the relay (marked unread on another device), with no local
  // evidence at all.
  expect(rowUnread(h.snapshot(), false, false)).toBe(true);
  expect(h.session.relayActivity?.snapshot().totals?.channel).toBe(1);
});

it("a saved read row stays read whatever local evidence says", () => {
  const h = setup(memoryStorage(saved(false), CARRIED_FLAGS));
  expect(h.snapshot().row?.observedCount).toBe(0);
  expect(rowUnread(h.snapshot(), false, false)).toBe(false);
});

it("in on mode, row views stay on NIP-RS until carryover finishes so pre-migration unreads never flash as read", () => {
  // Relay lists CHANNEL read, carryover has NOT finished yet (`carried: false`),
  // and NIP-RS has an unread peer message -> UI must keep showing it unread.
  const preCarry = setup(memoryStorage(saved(false)), "on");
  preCarry.receive([message(preCarry.peer, CHANNEL, "pre-carry unread", 20)]);
  expect(rowUnread(preCarry.snapshot(), false, false)).toBe(true);

  // Once carryover has finished (`CARRIED_FLAGS`), on mode switches to relay rows.
  const postCarry = setup(memoryStorage(saved(false), CARRIED_FLAGS), "on");
  postCarry.receive([
    message(postCarry.peer, CHANNEL, "post-carry unread", 20),
  ]);
  expect(rowUnread(postCarry.snapshot(), false, false)).toBe(false);
});

it("marking a channel read shows at once in the store, and the mark waits for the NIP-RS carryover", async () => {
  const h = setup(memoryStorage(saved(true)));
  h.relay.write({ outcomes: ["applied"], rows: [] });
  h.relay.read({ rows: [], totals: null, marker: "100.6" });
  await h.session.unread.markChannelRead(CHANNEL);
  expect(
    h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)?.unread,
  ).toBe(false);
  expect(h.session.relayActivity?.snapshot().totals?.channel).toBe(0);
  // The relay closes the account's carryover on its first mark, and this
  // build runs no carryover, so no mark reaches it.
  await vi.waitFor(() => expect(h.relay.reads()).toHaveLength(1));
  expect(h.relay.writes()).toEqual([]);
});

it("a held mark followed by an empty since read does not overwrite the persisted relay list, and preserves the held mark across restart", async () => {
  const storage = memoryStorage(saved(true));
  const first = setup(storage, "1");
  first.relay.read({ rows: [], totals: null, marker: "100.6" });
  await first.session.unread.markChannelRead(CHANNEL);
  expect(
    first.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
      ?.unread,
  ).toBe(false);
  await vi.waitFor(() => expect(first.relay.reads()).toHaveLength(1));
  expect(first.relay.writes()).toEqual([]);
  first.dispose();

  // The persisted relay list itself was never overwritten as read.
  const listOnly = setup(memoryStorage(storage.value, CARRIED_FLAGS), "1");
  expect(rowUnread(listOnly.snapshot(), false, false)).toBe(true);
  expect(listOnly.session.relayActivity?.snapshot().totals?.channel).toBe(1);
  listOnly.dispose();

  // Restarting from full storage (with queue) preserves the held mark so a
  // quit while carryover waits never loses the user's read.
  const second = setup(storage, "1");
  expect(
    second.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
      ?.unread,
  ).toBe(false);
  expect(second.session.relayActivity?.snapshot().totals?.channel).toBe(0);
});

it.each(["shadow", "on"] as const)(
  "in %s mode, a newer live message after a held mark makes the relay row unread again",
  async (mode) => {
    const h = setup(memoryStorage(saved(true)), mode);
    await h.session.unread.markChannelRead(CHANNEL);
    expect(
      h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
        ?.unread,
    ).toBe(false);

    h.receive([message(h.peer, CHANNEL, "new after read", 30)], {
      phase: "live",
      channelId: CHANNEL,
    });
    expect(
      h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
        ?.unread,
    ).toBe(true);
    expect(h.session.relayActivity?.snapshot().totals?.channel).toBe(1);
  },
);

it.each(["shadow", "on"] as const)(
  "in %s mode, a since read returning the same live preview with a different relay at keeps a held mark read",
  async (mode) => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const h = setup(memoryStorage(saved(false)), mode);
    const live = message(h.peer, CHANNEL, "live msg", 30);
    h.relay.read({ rows: [], totals: null, marker: "100.6" });
    await vi.advanceTimersByTimeAsync(0);
    h.receive([live], { phase: "live", channelId: CHANNEL });
    expect(
      h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
        ?.unread,
    ).toBe(true);

    // Read the live message while writes are held.
    await h.session.unread.markChannelRead(CHANNEL);
    expect(
      h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
        ?.unread,
    ).toBe(false);

    // Reconnect since read redelivers that same message with a different relay `at`.
    h.relay.read({
      rows: [
        {
          ...conversationRow(CHANNEL, { unread: true, preview: live.id }),
          at: 1796742999,
        },
      ],
      totals: totals({ channel: 1 }),
      marker: "100.7",
    });
    h.state({ status: "retrying", routes: [] });
    h.state({ status: "connected", routes: [] });
    h.establish(undefined, { route: "membership", continuous: true });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(
      h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)
        ?.unread,
    ).toBe(false);
    expect(h.session.relayActivity?.snapshot().totals?.channel).toBe(0);
    if (mode === "on")
      expect(rowUnread(h.snapshot(), false, false)).toBe(false);
    vi.restoreAllMocks();
  },
);

const DM = "direct";
/** A saved list the relay shows read, with this device's evidence loaded. */
function markable() {
  const peer = keypair();
  const viewer = keypair();
  // The viewer's own thread, so its replies are Activity.
  const top = message(viewer, CHANNEL, "top", 11);
  const reply = message(peer, CHANNEL, "reply", 12, [
    ["e", top.id, "", "reply"],
  ]);
  const h = setup(
    memoryStorage(
      {
        v: 1,
        marker: "100.5",
        rows: [
          conversationRow(CHANNEL, { unread: false, preview: hex("a") }),
          conversationRow(DM, { kind: "dm", unread: false, preview: hex("b") }),
          threadRow(top.id, CHANNEL, { unread: false }),
        ],
        totals: totals(),
      },
      CARRIED_FLAGS,
    ),
    "1",
    peer,
    viewer,
  );
  h.receive([
    roster(h.relayKey, DM, [h.viewer.pubkey], 10),
    metadata(h.relayKey, DM, "DM", 10, [["t", "dm"]]),
  ]);
  const dm = message(peer, DM, "hello", 13);
  const plain = message(peer, CHANNEL, "plain", 14);
  h.receive([top, reply, dm, plain]);
  const { unread } = h.session;
  const mark = (channelId: string, messageId: string) =>
    unread.markUnreadLocal({ kind: "message", channelId, messageId });
  return { ...h, top, reply, dm, plain, unread, mark };
}

it("a message marked unread on this device stays unread in a channel the relay lists read, and sends nothing", async () => {
  const h = markable();
  await h.unread.reading(CHANNEL).catchUp(h.plain.id);
  expect(rowUnread(h.snapshot(), false, false)).toBe(false);
  await h.mark(CHANNEL, h.plain.id);
  expect(h.snapshot().row).toMatchObject({ markedCount: 1 });
  expect(rowUnread(h.snapshot(), false, false)).toBe(true);
  // Read here, it goes quiet again.
  await h.unread.markMessageRead(CHANNEL, h.plain.id);
  expect(rowUnread(h.snapshot(), false, false)).toBe(false);
  expect(
    h.relay
      .writes()
      .filter((r) => JSON.stringify(r.body).includes("mark_unread")),
  ).toEqual([]);
});

it("a DM message marked unread on this device stays in Activity and lights its row, though the relay lists the DM read", async () => {
  const h = markable();
  await h.unread.reading(DM).catchUp(h.dm.id);
  expect(h.unread.inbox().items.filter(hasUnread)).toEqual([]);
  await h.mark(DM, h.dm.id);
  expect(h.unread.inbox().items.filter(hasUnread)).toMatchObject([
    { channelId: DM, unreadCount: 1, manual: true },
  ]);
  const snapshot = h.unread.snapshot({ kind: "channel", channelId: DM });
  expect(snapshot.row).toMatchObject({ observedCount: 1, attentionCount: 1 });
  expect(rowUnread(snapshot, true, false)).toBe(true);
  // Reading it here ends the mark.
  await h.unread.markMessageRead(DM, h.dm.id);
  expect(h.unread.inbox().items.filter(hasUnread)).toEqual([]);
  expect(
    h.relay
      .writes()
      .filter((r) => JSON.stringify(r.body).includes("mark_unread")),
  ).toEqual([]);
});

it("a device-marked DM thread reply opens the reply even with a newer NIP-RS-unread top-level message", async () => {
  const h = markable();
  const dmRoot = message(h.viewer, DM, "dm root", 15);
  const dmReply = message(h.peer, DM, "dm thread reply", 16, [
    ["e", dmRoot.id, "", "reply"],
  ]);
  h.receive([dmRoot, dmReply]);
  await h.unread.reading(DM).catchUp(dmReply.id);
  // A newer top-level message still unread only in NIP-RS; the relay lists the DM read.
  const dmNewer = message(h.peer, DM, "newer top-level", 18);
  h.receive([dmNewer]);
  expect(h.unread.inbox().items.filter(hasUnread)).toEqual([]);
  // Mark the earlier thread reply unread on this device: Activity must open that thread.
  await h.mark(DM, dmReply.id);
  const [item] = h.unread.inbox().items.filter(hasUnread);
  expect(item).toMatchObject({
    channelId: DM,
    unreadCount: 1,
    manual: true,
    messageId: dmReply.id,
    rootId: dmRoot.id,
    threadOnly: true,
    preview: "dm thread reply",
    previewMessageId: dmReply.id,
    createdAt: 16,
  });
  // Marking the newer top-level message too clears threadOnly and shows the newer preview.
  await h.mark(DM, dmNewer.id);
  const [mixed] = h.unread.inbox().items.filter(hasUnread);
  expect(mixed).toMatchObject({
    channelId: DM,
    unreadCount: 2,
    manual: true,
    messageId: dmReply.id,
    rootId: dmRoot.id,
    preview: "newer top-level",
    previewMessageId: dmNewer.id,
    createdAt: 18,
  });
  expect(mixed?.threadOnly).toBeUndefined();
});

it("refreshes a device-marked DM reply preview and notifies inbox subscribers when edited after marking", async () => {
  const h = markable();
  const dmRoot = message(h.viewer, DM, "dm root", 15);
  const dmReply = message(h.peer, DM, "original marked reply", 16, [
    ["e", dmRoot.id, "", "reply"],
  ]);
  const dmNewer = message(h.peer, DM, "newer base preview", 18);
  h.receive([dmRoot, dmReply]);
  await h.unread.reading(DM).catchUp(dmReply.id);
  h.receive([dmNewer]);

  // Mark the older reply unread while the newer top-level DM remains the base preview.
  await h.mark(DM, dmReply.id);
  const before = h.unread.inbox().items.find((item) => item.channelId === DM);
  expect(before).toMatchObject({
    preview: "original marked reply",
    previewMessageId: dmReply.id,
  });

  const notified = vi.fn();
  const stop = h.unread.subscribeInbox(notified);
  // Deliver an edit (kind 40003) to the marked reply after Activity was already displayed.
  const edit = signed(h.peer, {
    kind: 40003,
    content: "edited marked reply",
    created_at: 19,
    tags: [
      ["h", DM],
      ["e", dmReply.id],
    ],
  });
  h.receive([edit], { phase: "live", channelId: DM });
  await vi.waitFor(() => expect(notified).toHaveBeenCalled());

  const after = h.unread.inbox().items.find((item) => item.channelId === DM);
  expect(after).toMatchObject({
    preview: "edited marked reply",
    previewMessageId: dmReply.id,
  });
  stop();
});

it("a device-marked DM preview reuses folded edits and image attachment labels, and rejects non-content thread roots", async () => {
  const h = markable();
  const dmRoot = message(h.viewer, DM, "dm root", 15);
  const dmReply = message(h.peer, DM, "old message", 16, [
    ["e", dmRoot.id, "", "reply"],
  ]);
  const replyEdit = signed(h.peer, {
    kind: 40003,
    content: "corrected message",
    created_at: 17,
    tags: [
      ["h", DM],
      ["e", dmReply.id],
    ],
  });
  const imageMsg = message(h.peer, DM, "", 18, [
    ["imeta", "url https://example.org/photo.png", "m image/png"],
  ]);
  const reaction = signed(h.peer, {
    kind: 7,
    content: "+",
    created_at: 19,
    tags: [
      ["h", DM],
      ["e", dmRoot.id],
    ],
  });
  const bogusReply = message(h.peer, DM, "reply to reaction", 20, [
    ["e", reaction.id, "", "root"],
    ["e", reaction.id, "", "reply"],
  ]);
  const newerTop = message(h.peer, DM, "newer top-level", 22);
  h.receive([dmRoot, dmReply, replyEdit, imageMsg, reaction, bogusReply]);
  await h.unread.reading(DM).catchUp(bogusReply.id);
  h.receive([newerTop]);

  // Edited marked reply shows the folded edited preview, not the superseded original.
  await h.mark(DM, dmReply.id);
  expect(h.unread.inbox().items.filter(hasUnread)[0]).toMatchObject({
    channelId: DM,
    messageId: dmReply.id,
    rootId: dmRoot.id,
    threadOnly: true,
    preview: "corrected message",
    previewMessageId: dmReply.id,
    previewMentions: { edited: true },
  });
  await h.unread.markMessageRead(DM, dmReply.id);

  // Image-only marked message shows "Image", not blank.
  await h.mark(DM, imageMsg.id);
  expect(h.unread.inbox().items.filter(hasUnread)[0]).toMatchObject({
    channelId: DM,
    messageId: imageMsg.id,
    preview: "Image",
    previewMessageId: imageMsg.id,
  });
  await h.unread.markMessageRead(DM, imageMsg.id);

  // A reply whose root tag points at a non-content event (reaction) fails closed.
  await h.mark(DM, bogusReply.id);
  const [bogus] = h.unread.inbox().items.filter(hasUnread);
  expect(bogus).toMatchObject({
    channelId: DM,
    messageId: bogusReply.id,
    rootUnknown: true,
    preview: "reply to reaction",
  });
  expect(bogus?.rootId).toBeUndefined();
  expect(bogus?.threadOnly).toBeUndefined();
});

it("a reply marked unread on this device keeps its thread in Activity, though the relay lists the thread read", async () => {
  const h = markable();
  await h.unread.reading(CHANNEL, h.top.id).catchUp(h.reply.id, h.top.id);
  expect(h.unread.activity(CHANNEL).items).toEqual([]);
  await h.mark(CHANNEL, h.reply.id);
  expect(h.unread.activity(CHANNEL).items?.map((item) => item.rootId)).toEqual([
    h.top.id,
  ]);
  await h.unread.markMessageRead(CHANNEL, h.reply.id);
  expect(h.unread.activity(CHANNEL).items).toEqual([]);
  expect(
    h.relay
      .writes()
      .filter((r) => JSON.stringify(r.body).includes("mark_unread")),
  ).toEqual([]);
});

/** Waits for startup to settle, as a view mounting later would find it: the
 * relay's start read has come back (unanswered here, so the saved list stays,
 * marked stale) and its retry waits out a backoff. */
const settle = (h: ReturnType<typeof markable>) =>
  vi.waitFor(() =>
    expect(h.session.relayActivity?.snapshot().status).toBe("stale"),
  );

it("a DM marked unread here, with no read and no relay refresh, reaches a subscribed Inbox", async () => {
  const h = markable();
  // The relay lists the DM read, but NIP-RS still counts the message.
  await settle(h);
  expect(h.unread.inbox().items.filter(hasUnread)).toEqual([]);
  const listener = vi.fn();
  const stop = h.unread.subscribeInbox(listener);
  // The DM's sidebar row, where a mention-like mark leaves its counts as they were.
  const row = vi.fn();
  const stopRow = h.unread.subscribe({ kind: "channel", channelId: DM }, row);
  const reads = h.relay.reads().length;
  await h.mark(DM, h.dm.id);
  expect(listener).toHaveBeenCalled();
  expect(row).toHaveBeenCalled();
  expect(h.unread.inbox().items.filter(hasUnread)).toMatchObject([
    { channelId: DM, unreadCount: 1, manual: true },
  ]);
  expect(h.relay.reads()).toHaveLength(reads);
  expect(h.relay.writes()).toEqual([]);
  // Read here, the subscribed Inbox hears that too.
  listener.mockClear();
  await h.unread.markMessageRead(DM, h.dm.id);
  expect(listener).toHaveBeenCalled();
  expect(h.unread.inbox().items.filter(hasUnread)).toEqual([]);
  stop();
  stopRow();
});

it("a reply marked unread here, with no read and no relay refresh, reaches a subscribed Activity view", async () => {
  const h = markable();
  await settle(h);
  expect(h.unread.activity(CHANNEL).items).toEqual([]);
  const listener = vi.fn();
  const stop = h.unread.subscribeActivity(CHANNEL, listener);
  const reads = h.relay.reads().length;
  await h.mark(CHANNEL, h.reply.id);
  expect(listener).toHaveBeenCalled();
  expect(h.unread.activity(CHANNEL).items?.map((item) => item.rootId)).toEqual([
    h.top.id,
  ]);
  expect(h.relay.reads()).toHaveLength(reads);
  expect(h.relay.writes()).toEqual([]);
  listener.mockClear();
  await h.unread.markMessageRead(CHANNEL, h.reply.id);
  expect(listener).toHaveBeenCalled();
  expect(h.unread.activity(CHANNEL).items).toEqual([]);
  stop();
});

it("a thread root marked unread here keeps its thread in Activity, with no read and no relay refresh", async () => {
  const h = markable();
  await settle(h);
  expect(h.unread.activity(CHANNEL).items).toEqual([]);
  const listener = vi.fn();
  const stop = h.unread.subscribeActivity(CHANNEL, listener);
  await h.mark(CHANNEL, h.top.id);
  expect(listener).toHaveBeenCalled();
  expect(h.unread.activity(CHANNEL).items?.map((item) => item.rootId)).toEqual([
    h.top.id,
  ]);
  expect(h.relay.writes()).toEqual([]);
  stop();
});

it("a message marked unread here reaches a subscribed sidebar row with no read", async () => {
  const h = markable();
  await settle(h);
  const listener = vi.fn();
  const stop = h.unread.subscribe(
    { kind: "channel", channelId: CHANNEL },
    listener,
  );
  expect(rowUnread(h.snapshot(), false, false)).toBe(false);
  await h.mark(CHANNEL, h.plain.id);
  expect(listener).toHaveBeenCalled();
  expect(rowUnread(h.snapshot(), false, false)).toBe(true);
  stop();
});

it("a build without the flag never reads or writes /buzz/v1, though the relay serves it", async () => {
  vi.useFakeTimers();
  const h = setup(memoryStorage(saved(true)), "");
  expect(h.session.relayActivity).toBeUndefined();
  expect(h.snapshot().row).toBeUndefined();
  // Starting, reading the channel and reconnecting touch nothing.
  await h.session.unread.markChannelRead(CHANNEL);
  h.state({ status: "connected", routes: [] });
  h.establish(undefined, { route: "membership", continuous: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.relay.sent).toEqual([]);
});

it.each([
  ["shadow", true],
  ["on", true],
  ["1", true],
  ["off", false],
] as const)(
  "session builds the relay activity store when mode is %s (%s)",
  (flag, built) => {
    const h = setup(memoryStorage(saved(true)), flag);
    expect(h.session.relayActivity !== undefined).toBe(built);
  },
);

it("shadow mode keeps UI unread on NIP-RS while loading relay state in the background", () => {
  const h = setup(memoryStorage(saved(true)), "shadow");
  expect(h.session.relayActivity?.mode).toBe("shadow");
  expect(h.session.relayActivity?.snapshot().totals?.channel).toBe(1);
  // Relay lists the channel unread, but NIP-RS has no unread evidence: UI shows read.
  expect(rowUnread(h.snapshot(), false, false)).toBe(false);
});

it("without /buzz/v1 the session has no relay list and unread is NIP-RS alone", () => {
  const viewer = keypair();
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: keypair().pubkey,
      query: async () => [],
      media: () => undefined,
      subscribe: () => ({ update() {}, retry() {}, dispose() {} }),
    },
    { readStateFloor: () => 0 },
  );
  owners.push(owner);
  expect(owner.session.relayActivity).toBeUndefined();
  expect(
    owner.session.unread.snapshot({ kind: "channel", channelId: CHANNEL }).row,
  ).toBeUndefined();
});

it("a live message from someone else makes the saved read row unread", () => {
  const h = setup(memoryStorage(saved(false)));
  h.receive([message(h.peer, CHANNEL, "hello", 20)], {
    phase: "live",
    channelId: CHANNEL,
  });
  expect(
    h.session.relayActivity?.snapshot().rows.get(`channel:${CHANNEL}`)?.unread,
  ).toBe(true);
});

// The roster reloads after a clear, and a joined channel reads the list.
it("clearing the cache reads the relay list from page one again", async () => {
  vi.useFakeTimers();
  const h = setup();
  await h.clearCache();
  expect(h.snapshot().row).toBeUndefined();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.relay.reads().at(-1)?.path).toBe("/me/activity?limit=500");
});

it("a reconnect reads the relay list `since`, even when the stream resumed", async () => {
  vi.useFakeTimers();
  const h = setup();
  for (let read = 0; read < 8; read++)
    h.relay.read({ rows: [], totals: null, marker: "100.5" });
  h.state({ status: "connected", routes: [] });
  h.establish(undefined, { route: "membership", continuous: false });
  await vi.advanceTimersByTimeAsync(10_000);
  const reads = h.relay.reads().length;
  // The stream drops and its replay resumes with no gap; the relay's rows
  // still owe a read.
  h.state({ status: "retrying", routes: [] });
  h.state({ status: "connected", routes: [] });
  h.establish(undefined, { route: "membership", continuous: true });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.relay.reads()).toHaveLength(reads + 1);
  expect(h.relay.reads().at(-1)?.path).toBe("/me/activity?since=100.5");
});

it("a session runs one-time NIP-RS carryover, opens the hold, persists carried, and sends later marks", async () => {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  const viewer = keypair();
  const peer = keypair();
  const relayKey = keypair();
  const relay = scriptedRelay();
  for (let i = 0; i < 6; i++)
    relay.read({ rows: [], totals: null, marker: `100.${6 + i}` });
  relay.write(applied(1)); // carry_unread
  relay.write(applied(1)); // post-carryover mark_through

  const unreadMsg = message(peer, CHANNEL, "unread before switch", 20);
  const rosterEvents = [
    roster(relayKey, CHANNEL, [viewer.pubkey], 10),
    metadata(relayKey, CHANNEL, CHANNEL, 10),
  ];
  const nipRsEvent = await signReadState(
    {
      slot: "a".repeat(32),
      createdAt: 15,
      blob: { v: 1, client_id: "device-1", contexts: { [CHANNEL]: 12 } },
    },
    viewer.secret,
    15,
  );
  const storage = memoryStorage(saved(false));
  const shadowReports = createShadowReportRegistry();
  let journal: ReadJournal | undefined;
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relayKey.pubkey,
      query: async (filters) => {
        const kinds = filters.flatMap((f) => f.kinds ?? []);
        if (kinds.includes(30078)) return [nipRsEvent];
        if (kinds.includes(39002) || kinds.includes(39000)) return rosterEvents;
        if (kinds.includes(9)) return [unreadMsg];
        return [];
      },
      media: () => undefined,
      activityApi: relay.host,
      readState: {
        decode: async (events: readonly RelayEvent[]) =>
          decodeReadState(events, viewer.secret),
        sign: async (intent: ReadStateSigning) =>
          signReadState(intent, viewer.secret),
        publish: async () => {},
      },
      subscribe: () => ({ update() {}, retry() {}, dispose() {} }),
    },
    {
      readStateFloor: () => 0,
      activityStorage: storage,
      shadowReports,
      readPublisherLock: async (_signal, work) => work(),
      readStateStorage: {
        capture: async () => structuredClone(journal),
        async update(change) {
          journal = readJournal(change(journal), viewer.pubkey);
          return journal;
        },
        close() {},
      },
    },
  );
  owners.push(owner);
  owner.session.channels.ensureList();
  await owner.session.unread.ensure();

  // Carryover runs end-to-end: sends carry_unread, persists carried, opens the hold.
  await vi.waitFor(() =>
    expect(shadowReports.snapshot()?.carryover).toBe("done"),
  );
  expect(storage.flagValue).toEqual({
    v: 1,
    carried: true,
    mutesMoved: true,
  });
  expect(relay.writes()[0]?.body).toEqual({
    intents: [{ type: "carry_unread", target: { channel_id: CHANNEL } }],
  });

  // With carryover settled and the hold open, a local read now POSTs mark_through.
  await owner.session.unread.markChannelRead(CHANNEL);
  await vi.waitFor(() => expect(relay.writes()).toHaveLength(2));
  expect(relay.writes()[1]?.body).toMatchObject({
    intents: [{ type: "mark_through", target: { channel_id: CHANNEL } }],
  });
  shadowReports.dispose();
});
