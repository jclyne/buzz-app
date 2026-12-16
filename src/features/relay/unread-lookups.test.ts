import { verifiedSymbol } from "nostr-tools";
import { afterEach, assert, expect, it, vi } from "vitest";
import type { ChannelQueries } from "./contracts";
import { eventVisibility } from "./event-access";
import type { ReadFilter, RelayEvent } from "./events";
import { createReadState } from "./read-state";
import {
  newReadJournal,
  readJournal,
  type ReadJournal,
} from "./read-state-storage";
import { createUnread } from "./unread";

// Conversation lookups with thousands of events. Unread receives events the
// transport already verified, so this fixture marks them verified instead of
// signing them; signing takes seconds. Session-level tests in
// unread-startup.test.ts keep real signatures.
let next = 0;
function event(
  pubkey: string,
  kind: number,
  created_at: number,
  tags: string[][],
): RelayEvent {
  return {
    id: (next++).toString(16).padStart(64, "0"),
    pubkey,
    kind,
    created_at,
    content: "",
    tags: [["h", "c0"], ...tags],
    sig: "0".repeat(128),
    [verifiedSymbol]: true,
  };
}
const reply = (pubkey: string, time: number, parent: RelayEvent) =>
  event(pubkey, 9, time, [["e", parent.id, "", "reply"]]);
const viewer = "a".repeat(64),
  peer = "b".repeat(64);
const flood = (count: number, from: number) =>
  Array.from({ length: count }, (_, i) => event(peer, 9, from + i, []));

const owners: ReturnType<typeof createUnread>[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
});

async function setup(initial?: ReadJournal) {
  // A relay whose channel sample holds only the 500 newest rows, so older
  // conversation membership is reachable only by parent lookup.
  const store: RelayEvent[] = [];
  const asked: string[] = [];
  const reader = {
    read: vi.fn(async (filters: readonly ReadFilter[]) =>
      filters.flatMap((filter) => {
        if (filter.authors && filter["#e"]?.length === 1)
          asked.push(filter["#e"][0] ?? "");
        return store
          .filter(
            (item) =>
              (!filter.kinds || filter.kinds.includes(item.kind)) &&
              (!filter.ids || filter.ids.includes(item.id)) &&
              (!filter.authors || filter.authors.includes(item.pubkey)) &&
              (filter.until === undefined || item.created_at <= filter.until) &&
              (!filter["#e"] ||
                item.tags.some(
                  ([name, value]) =>
                    name === "e" && filter["#e"]?.includes(value ?? ""),
                )),
          )
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, filter.limit);
      }),
    ),
  };
  let journal: ReadJournal | undefined = initial;
  const reads = createReadState({
    floor: () => 0,
    viewer,
    reader,
    host: undefined,
    storage: {
      capture: async () => structuredClone(journal),
      async update(change) {
        journal = readJournal(change(journal), viewer);
        return journal;
      },
      close() {},
    },
  });
  await reads.ready;
  const channels: ChannelQueries = {
    list: () => ({
      status: "ready" as const,
      channels: [{ id: "c0", name: "Channel", members: [viewer] }],
    }),
    subscribeList: () => () => {},
    window() {
      throw new Error("Unread must not inspect windows");
    },
    subscribeWindow() {
      throw new Error("Unread must not subscribe to windows");
    },
    ensureList() {},
    ensure() {},
    loadOlder() {},
  };
  const owner = createUnread({ reads, channels, reader, viewer });
  owners.push(owner);
  const lookups = () =>
    reader.read.mock.calls.filter(
      ([[filter]]) => filter?.ids || filter?.authors,
    ).length;
  return { owner, store, asked, reader, lookups };
}

it("a lookup batch larger than the witness bound keeps every membership deletable", async () => {
  const { owner, store, asked, reader } = await setup();
  // Ten parents, each with 500 old replies of the viewer: one batch returns
  // 5,000 of the viewer's replies, more than the 4,096 witnesses unread keeps.
  const parents = Array.from({ length: 10 }, (_, i) =>
    event(peer, 9, 10 + i, []),
  );
  const mine = parents.map((parent) =>
    Array.from({ length: 500 }, (_, j) => reply(viewer, 20 + j, parent)),
  );
  const siblings = parents.map((parent, i) => reply(peer, 700 + i, parent));
  store.push(...parents, ...mine.flat());
  owner.accept(siblings);
  const attention = (i: number) => {
    const sibling = siblings[i];
    assert(sibling);
    return owner.capability.attention("c0", sibling.id);
  };
  // Ask for every parent in one turn, so they share one lookup batch.
  await vi.waitFor(() => {
    const states = parents.map((_, i) => attention(i));
    for (const state of states)
      expect(state).toMatchObject({ category: "thread", unread: true });
  });
  expect(
    reader.read.mock.calls.filter(([[filter]]) => filter?.ids),
  ).toHaveLength(1);
  // Witnessing every reply would evict the first-answered parent's replies
  // before the batch ends. Another client deletes all of them; like the
  // session, admit only deletions whose target unread can still show.
  const first = parents.findIndex((parent) => parent.id === asked[0]);
  const deleted = mine[first];
  assert(deleted);
  for (const item of deleted) store.splice(store.indexOf(item), 1);
  const visible = eventVisibility(
    () => true,
    (id) => owner.event(id),
  );
  owner.accept(
    deleted
      .map((item, i) => event(viewer, 5, 800 + i, [["e", item.id]]))
      .filter(visible),
  );
  await vi.waitFor(() => {
    expect(attention(first).pending).toBeUndefined();
    expect(attention(first)).toMatchObject({ unread: false });
  });
  expect(attention(first).category).toBeUndefined();
  for (const i of parents.keys())
    if (i !== first)
      expect(attention(i)).toMatchObject({ category: "thread", unread: true });
});

it("a later reply of the viewer outlives a negative lookup and a window reset", async () => {
  const { owner, store, lookups } = await setup();
  const root = event(peer, 9, 10, []);
  const answer = reply(peer, 700, root);
  store.push(root, answer, ...flood(499, 100));
  await owner.capability.ensure();
  const attention = () => owner.capability.attention("c0", answer.id);
  await vi.waitFor(() => {
    expect(attention().pending).toBeUndefined();
    expect(lookups()).toBeGreaterThan(0);
  });
  expect(attention().unread).toBe(false);
  // The viewer joins the conversation live, after the lookup said no.
  owner.accept([reply(viewer, 800, root)]);
  expect(attention()).toMatchObject({ category: "thread", unread: true });
  const count = lookups();
  // The overflow reset drops the live reply; the refreshed sample lacks it.
  owner.accept(flood(4096, 900));
  await owner.capability.refresh();
  expect(attention()).toMatchObject({ category: "thread", unread: true });
  expect(lookups()).toBe(count);
});

it("lookup results survive a full-window reset and refresh without asking again", async () => {
  const { owner, store, lookups } = await setup();
  const mine = event(viewer, 9, 10, []);
  const answer = reply(peer, 700, mine);
  store.push(mine, answer, ...flood(499, 100));
  await owner.capability.ensure();
  const attention = () => owner.capability.attention("c0", answer.id);
  await vi.waitFor(() => expect(attention().unread).toBe(true));
  expect(lookups()).toBeGreaterThan(0);
  const count = lookups();
  // An event larger than the whole window: every channel's evidence is dropped.
  owner.accept([
    { ...event(peer, 9, 800, []), content: "x".repeat(9 * 1024 * 1024) },
  ]);
  expect(
    owner.capability.snapshot({ kind: "channel", channelId: "c0" }).freshness,
  ).toBe("stale");
  expect(attention().status).toBe("unknown");
  await owner.capability.refresh();
  expect(attention()).toMatchObject({ category: "thread", unread: true });
  expect(lookups()).toBe(count);
});

it("Inbox-only demand resolves direct conversation participation without counting lookup witnesses", async () => {
  const { owner, store, reader, lookups } = await setup();
  const parent = event(peer, 9, 10, []);
  const mine = reply(viewer, 11, parent);
  const sibling = reply(peer, 20, parent);
  const nestedParent = reply(peer, 21, parent);
  const nested = reply(peer, 22, nestedParent);
  store.push(parent, mine, nestedParent);
  owner.accept([sibling, nested]);
  const published: string[][] = [];
  const stop = owner.capability.subscribeInbox(() => {
    published.push(
      owner.capability.inbox().items.flatMap((item) => item.messageIds),
    );
  });
  try {
    expect(owner.capability.inbox().items).toEqual([]);
    await vi.waitFor(() => {
      const items = owner.capability.inbox().items;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: `c0:${parent.id}`,
        messageId: sibling.id,
        messageIds: [sibling.id],
        rootId: parent.id,
        thread: true,
        unreadCount: 1,
        target: { kind: "message", channelId: "c0", messageId: sibling.id },
      });
      expect(published).toContainEqual([sibling.id]);
    });
    expect(lookups()).toBeGreaterThan(0);
    expect(
      reader.read.mock.calls.some(([[filter]]) =>
        filter?.authors?.includes(viewer),
      ),
    ).toBe(true);
    // A fetched parent is structural, not a counted message eligible for a
    // root-scoped manual action. The existing message fallback is actionable.
    const item = owner.capability.inbox().items[0];
    assert(item);
    expect(item.readThrough).toEqual([
      {
        target: { kind: "thread", channelId: "c0", rootId: parent.id },
        messageId: sibling.id,
      },
    ]);
    await owner.capability.markUnreadLocal(item.target);
    expect(owner.capability.inbox().items[0]?.manual).toBe(true);
    await owner.capability.clearUnreadLocal(item.target);
    expect(owner.capability.inbox().items[0]).toMatchObject({
      unreadCount: 1,
      manual: false,
    });
    // Fresh counted root evidence can safely promote the context-menu target.
    owner.accept([parent]);
    expect(owner.capability.inbox().items[0]?.target).toEqual({
      kind: "thread",
      channelId: "c0",
      rootId: parent.id,
    });
    // Background lookups update the Inbox in one window: these 51 parents
    // take two lookup batches but notify the Inbox once.
    const more = Array.from({ length: 51 }, (_, i) =>
      event(peer, 9, 100 + i, []),
    );
    store.push(...more, ...more.map((item, i) => reply(viewer, 200 + i, item)));
    const before = published.length;
    owner.accept(more.map((item, i) => reply(peer, 300 + i, item)));
    await vi.waitFor(() => {
      expect(owner.capability.inbox().items).toHaveLength(52);
      expect(published.length).toBeGreaterThan(before);
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(published.length - before).toBe(1);
  } finally {
    stop();
  }
});

it("Inbox retains a relevant direct reply as thread activity when the root cannot be fetched", async () => {
  const { owner, store } = await setup();
  const root = event(peer, 9, 10, []);
  const parent = reply(viewer, 11, root);
  const response = event(peer, 9, 20, [
    ["e", root.id, "", "root"],
    ["e", parent.id, "", "reply"],
  ]);
  store.push(parent); // Root genuinely unavailable, not another counted row.
  owner.accept([response]);
  const stop = owner.capability.subscribeInbox(() => {});
  try {
    await vi.waitFor(() =>
      expect(owner.capability.inbox().items).toHaveLength(1),
    );
    const item = owner.capability.inbox().items[0];
    assert(item);
    expect(item).toMatchObject({
      id: `c0:${response.id}`,
      messageIds: [response.id],
      thread: true,
      unreadCount: 1,
    });
    expect(item.rootId).toBeUndefined();
    expect(item.target).toEqual({
      kind: "message",
      channelId: "c0",
      messageId: response.id,
    });
  } finally {
    stop();
  }
});

it("Activity recovers the root of a joined thread the window dropped", async () => {
  const { owner, store } = await setup();
  const root = event(viewer, 9, 10, []);
  const thread = (pubkey: string, time: number) =>
    event(pubkey, 9, time, [
      ["e", root.id, "", "root"],
      ["e", root.id, "", "reply"],
    ]);
  const mine = thread(viewer, 20);
  const answer = thread(peer, 30);
  store.push(root);
  // The sampled window kept the thread's replies but not its root.
  owner.accept([mine, answer]);
  const stop = owner.capability.subscribeActivity("c0", () => {});
  try {
    expect(owner.capability.attention("c0", answer.id)).toMatchObject({
      category: "thread",
      unread: true,
    });
    await vi.waitFor(() =>
      expect(owner.capability.activity("c0").items).toEqual([
        expect.objectContaining({ rootId: root.id, unreadCount: 1 }),
      ]),
    );
  } finally {
    stop();
  }
});

it("Activity recovers the dropped root of a read reply marked unread", async () => {
  const root = event(viewer, 9, 10, []);
  const thread = (pubkey: string, time: number) =>
    event(pubkey, 9, time, [
      ["e", root.id, "", "root"],
      ["e", root.id, "", "reply"],
    ]);
  const mine = thread(viewer, 20);
  const answer = thread(peer, 30);
  const prior = newReadJournal();
  const { owner, store } = await setup({
    ...prior,
    state: { ...prior.state, frontiers: { [`msg:${answer.id}`]: 30 } },
  });
  store.push(root);
  owner.accept([mine, answer]);
  await owner.capability.markUnreadLocal({
    kind: "message",
    channelId: "c0",
    messageId: answer.id,
  });
  const stop = owner.capability.subscribeActivity("c0", () => {});
  try {
    expect(owner.capability.attention("c0", answer.id)).toMatchObject({
      category: "thread",
      unread: true,
    });
    await vi.waitFor(() =>
      expect(owner.capability.activity("c0").items).toEqual([
        expect.objectContaining({ rootId: root.id, unreadCount: 1 }),
      ]),
    );
  } finally {
    stop();
  }
});

it("replies keep their thread and its read state after the root leaves the window", async () => {
  const root = event(peer, 9, 10, []);
  const replies = [20, 21, 22].map((time) =>
    event(peer, 9, time, [
      ["e", root.id, "", "reply"],
      ["p", viewer],
    ]),
  );
  // The viewer read the thread through its second reply.
  const { owner, lookups } = await setup({
    ...newReadJournal(),
    state: { frontiers: { [`thread:${root.id}`]: 21 }, overrides: {} },
  });
  owner.accept([root, ...replies]);
  const rows = () =>
    owner.capability
      .inbox()
      .items.filter((item) =>
        item.messageIds.some((id) => replies.some((r) => r.id === id)),
      )
      .map(({ rootId, messageIds, unreadCount }) => ({
        rootId,
        messageIds,
        unreadCount,
      }));
  const thread = [
    {
      rootId: root.id,
      messageIds: replies.map((r) => r.id),
      unreadCount: 1,
    },
  ];
  // Older chatter fills the window before anything reads the Inbox: eviction
  // drops the root, which the relay cannot return, and keeps the replies.
  owner.accept(Array.from({ length: 4093 }, () => event(peer, 9, 15, [])));
  expect(rows()).toEqual(thread);
  // A reply arriving after the eviction joins the same read thread, and
  // nothing fetches the root again.
  const asked = lookups();
  const late = event(peer, 9, 21, [
    ["e", root.id, "", "reply"],
    ["p", viewer],
  ]);
  replies.splice(2, 0, late);
  owner.accept([late]);
  expect(rows()).toEqual([
    { rootId: root.id, messageIds: replies.map((r) => r.id), unreadCount: 1 },
  ]);
  expect(
    owner.capability.snapshot({
      kind: "thread",
      channelId: "c0",
      rootId: root.id,
    }).observedCount,
  ).not.toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(lookups()).toBe(asked);
  const target = {
    kind: "thread" as const,
    channelId: "c0",
    rootId: root.id,
  };
  expect(owner.capability.snapshot(target).observedCount).not.toBeNull();
  // Deleted replies prove nothing either.
  owner.accept(replies.map((r, i) => event(peer, 5, 40 + i, [["e", r.id]])));
  expect(owner.capability.snapshot(target)).toMatchObject({
    observedCount: null,
    coverage: "unknown",
  });
  // Once the replies leave too, nothing proves the thread any more.
  owner.accept(Array.from({ length: 4095 }, () => event(peer, 9, 30, [])));
  expect(
    owner.capability.snapshot({
      kind: "thread",
      channelId: "c0",
      rootId: root.id,
    }),
  ).toMatchObject({ observedCount: null, coverage: "unknown" });
});

it("a reply whose arrival evicts its own root keeps its thread", async () => {
  const root = event(peer, 9, 10, []);
  const replies = [20, 22].map((time) =>
    event(peer, 9, time, [
      ["e", root.id, "", "reply"],
      ["p", viewer],
    ]),
  );
  const { owner } = await setup({
    ...newReadJournal(),
    state: { frontiers: { [`thread:${root.id}`]: 21 }, overrides: {} },
  });
  owner.accept([
    root,
    ...Array.from({ length: 4095 }, () => event(peer, 9, 15, [])),
  ]);
  // The first reply fills the window: its arrival evicts the root.
  for (const reply of replies) owner.accept([reply]);
  const rows = owner.capability
    .inbox()
    .items.filter((item) =>
      item.messageIds.some((id) => replies.some((r) => r.id === id)),
    )
    .map(({ rootId, messageIds, unreadCount }) => ({
      rootId,
      messageIds,
      unreadCount,
    }));
  expect(rows).toEqual([
    { rootId: root.id, messageIds: replies.map((r) => r.id), unreadCount: 1 },
  ]);
});

it("replies delivered newest first behind an evicting post keep their thread", async () => {
  const root = event(peer, 9, 10, []);
  const replies = [20, 22].map((time) =>
    event(peer, 9, time, [
      ["e", root.id, "", "reply"],
      ["p", viewer],
    ]),
  );
  const { owner } = await setup({
    ...newReadJournal(),
    state: { frontiers: { [`thread:${root.id}`]: 21 }, overrides: {} },
  });
  owner.accept([
    root,
    ...Array.from({ length: 4095 }, () => event(peer, 9, 15, [])),
  ]);
  // A reconnect page, newest first: the unrelated post evicts the root before
  // either reply is held.
  owner.accept([event(peer, 9, 23, []), ...replies.slice().reverse()]);
  const rows = owner.capability
    .inbox()
    .items.filter((item) =>
      item.messageIds.some((id) => replies.some((r) => r.id === id)),
    )
    .map(({ rootId, messageIds, unreadCount }) => ({
      rootId,
      messageIds,
      unreadCount,
    }));
  expect(rows).toEqual([
    { rootId: root.id, messageIds: replies.map((r) => r.id), unreadCount: 1 },
  ]);
});

it("keeps quiet branch participation when unrelated lookups evict fetched parents", async () => {
  const { owner, store } = await setup();
  const root = event(viewer, 9, 1, []);
  const ask = (time: number) =>
    event(peer, 9, time, [
      ["e", root.id, "", "reply"],
      ["buzz:subthread-audience", "agents", "participants"],
    ]);
  const under = (parent: RelayEvent, time: number, author = peer) =>
    event(author, 9, time, [
      ["e", root.id, "", "root"],
      ["e", parent.id, "", "reply"],
    ]);
  const other = ask(2);
  const mine = ask(3);
  const answer = under(mine, 4);
  const joined = under(answer, 5, viewer);
  const quiet = under(other, 6);
  const update = under(mine, 7);
  store.push(other, answer, joined);
  owner.accept([root, mine, quiet, update]);
  const attention = (row: RelayEvent) =>
    owner.capability.attention("c0", row.id);
  const check = () => {
    expect(attention(quiet).pending).toBeUndefined();
    expect(attention(quiet).unread).toBe(false);
    expect(attention(update).unread).toBe(true);
  };
  await vi.waitFor(check);
  const parents = flood(1024, 10);
  store.push(...parents);
  const replies = parents.map((parent) => reply(peer, 2000, parent));
  owner.accept(replies);
  for (const row of replies) attention(row);
  await vi.waitFor(() =>
    expect(replies.some((row) => attention(row).pending)).toBe(false),
  );
  check();
  const sibling = under(other, 2001);
  owner.accept([sibling]);
  await vi.waitFor(() => {
    expect(attention(sibling).pending).toBeUndefined();
    expect(attention(sibling).unread).toBe(false);
  });
});

it("bounds ancestor recovery across a wide thread without alerting a parent-only follower", async () => {
  const { owner, store, reader } = await setup();
  const root = event(viewer, 9, 1, []);
  const ask = event(peer, 9, 2, [
    ["e", root.id, "", "reply"],
    ["buzz:subthread-audience", "agents", "participants"],
  ]);
  const under = (parent: RelayEvent, author: string, time: number) =>
    event(author, 9, time, [
      ["e", root.id, "", "root"],
      ["e", parent.id, "", "reply"],
    ]);

  const parents = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const parent = under(root, peer, 3 + i);
    parents.add(parent.id);
    store.push(parent, under(parent, viewer, 60 + i));
  }
  const update = under(ask, peer, 120);
  owner.accept([root, ask, update]);
  await vi.waitFor(() => {
    const state = owner.capability.attention("c0", update.id);
    expect(state.pending).toBeUndefined();
    expect(state.unread).toBe(false);
  });
  const reads = reader.read.mock.calls.flatMap(([filters]) =>
    filters.flatMap((f) => f.ids ?? []),
  );
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.filter((id) => parents.has(id)).length).toBeLessThanOrEqual(32);
});
