import { assert, expect, it, vi } from "vitest";
import {
  createChannelActivity,
  CHANNEL_ACTIVITY_KINDS,
} from "./channel-activity";
import { httpReadError, ReadError } from "./errors";
import { flush, keypair, message, signed } from "./testing";

const forumActivity = (
  key: ReturnType<typeof keypair>,
  channelId: string,
  kind: 45001 | 45003,
  created_at: number,
) =>
  signed(key, { kind, created_at, content: "forum", tags: [["h", channelId]] });

function deferredReader() {
  const pending: {
    ids: readonly string[];
    signal: AbortSignal;
    resolve(events: readonly import("./events").RelayEvent[]): void;
    reject(error: unknown): void;
  }[] = [];
  return {
    pending,
    read(ids: readonly string[], signal: AbortSignal) {
      return new Promise<readonly import("./events").RelayEvent[]>(
        (resolve, reject) => pending.push({ ids, signal, resolve, reject }),
      );
    },
  };
}

it("reads authoritative activity in 128-channel batches across message and forum kinds", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const changed = vi.fn();
  const activity = createChannelActivity(wire.read);
  activity.subscribe(changed);
  const ids = Array.from({ length: 257 }, (_, index) => `room-${index}`);
  const refresh = activity.refresh(ids);
  await flush();
  for (const [index, size] of [128, 128, 1].entries()) {
    const request = take(wire.pending);
    expect(request.ids).toEqual(ids.slice(index * 128, index * 128 + size));
    expect(CHANNEL_ACTIVITY_KINDS).toEqual([9, 40002, 40008, 45001, 45003]);
    const channelId = ids[index * 128];
    assert.exists(channelId);
    request.resolve([forumActivity(peer, channelId, 45003, 100 + index)]);
    await flush();
    // Nothing applies or publishes until the last batch lands with readiness.
    expect(activity.known(channelId)).toBe(index === 2);
    expect(changed).toHaveBeenCalledTimes(index < 2 ? 1 : 2);
  }
  await refresh;
  expect(activity.last(ids[0] ?? "")).toBe(100);
  expect(activity.last(ids[128] ?? "")).toBe(101);
  expect(activity.last(ids[256] ?? "")).toBe(102);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(activity.status()).toBe("ready");
});

it("keeps the last good projection on failure and never rolls back newer live activity", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read, vi.fn());
  activity.accept([message(peer, "alpha", "seed", 50)]);

  const failed = activity.refresh(["alpha"]);
  await flush();
  take(wire.pending).reject(new Error("offline"));
  await expect(failed).rejects.toThrow("offline");
  expect(activity.last("alpha")).toBe(50);

  const refresh = activity.refresh(["alpha", "quiet"]);
  await flush();
  activity.accept([message(peer, "alpha", "live", 90)]);
  take(wire.pending).resolve([message(peer, "alpha", "stale query", 60)]);
  await refresh;
  expect(activity.last("alpha")).toBe(90);
  expect(activity.last("quiet")).toBeUndefined();
});

it("never lets agents-audience coordination advance recency", async () => {
  const agent = keypair();
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read, vi.fn());
  const quiet = [["audience", "agents"]];
  activity.accept([message(agent, "alpha", "visible", 50)]);
  activity.accept([message(agent, "alpha", "coordination", 90, quiet)]);
  expect(activity.last("alpha")).toBe(50);

  const empty = activity.refresh(["alpha", "empty"]);
  await flush();
  take(wire.pending).resolve([message(agent, "alpha", "visible", 50)]);
  await empty;
  activity.accept([message(agent, "empty", "coordination", 110, quiet)]);

  const refresh = activity.refresh(["alpha", "empty", "fresh"]);
  await flush();
  take(wire.pending).resolve([
    message(agent, "alpha", "coordination", 95, quiet),
    message(agent, "empty", "coordination", 110, quiet),
    message(agent, "fresh", "coordination", 70, quiet),
  ]);
  await refresh;
  expect(activity.last("alpha")).toBe(50);
  expect(activity.known("empty")).toBe(true);
  expect(activity.last("empty")).toBeUndefined();
  // With nothing known yet, the newest read event still places the channel,
  // and reclassifying never takes that placement back.
  expect(activity.last("fresh")).toBe(70);
  activity.reclassify();
  expect(activity.last("fresh")).toBe(70);
});

it("steps recency back when the agent message behind it turns quiet later", async () => {
  const person = keypair();
  const agent = keypair();
  const wire = deferredReader();
  const known = keypair();
  const quietSenders = new Set<string>([known.pubkey]);
  // Older activity retained evidence knows of, apart from quiet messages.
  const retained = new Map([["gamma", message(person, "gamma", "older", 20)]]);
  const changed = vi.fn();
  const activity = createChannelActivity(
    wire.read,
    undefined,
    (event) => quietSenders.has(event.pubkey),
    (channelId) => retained.get(channelId),
  );
  activity.subscribe(changed);
  activity.accept([message(person, "alpha", "person", 50)]);
  // Its sender isn't known to be an agent yet, so it counts for now.
  activity.accept([message(agent, "alpha", "agent", 60)]);
  activity.accept([message(agent, "beta", "agent", 40)]);
  expect(activity.last("alpha")).toBe(60);

  const refresh = activity.refresh(["alpha", "beta", "gamma", "delta"]);
  await flush();
  take(wire.pending).resolve([
    message(agent, "alpha", "agent", 60),
    message(agent, "beta", "agent", 70),
    message(agent, "gamma", "agent", 30),
    message(known, "delta", "known agent", 90),
  ]);
  await refresh;
  expect(activity.last("beta")).toBe(70);
  // A read whose newest message is already known quiet places nothing.
  expect(activity.last("delta")).toBeUndefined();
  changed.mockClear();

  quietSenders.add(agent.pubkey);
  activity.reclassify();
  expect(activity.last("alpha")).toBe(50);
  // Live and read evidence both step back; with nothing known before, to
  // older retained activity or nowhere.
  expect(activity.known("beta")).toBe(false);
  expect(activity.last("gamma")).toBe(20);
  expect(changed).toHaveBeenCalledTimes(1);
  activity.reclassify();
  expect(changed).toHaveBeenCalledTimes(1);
  // A person's later message moves it forward again as usual.
  activity.accept([message(person, "alpha", "person", 80)]);
  expect(activity.last("alpha")).toBe(80);
});

it("steps back past more unclassified agent messages than it keeps", () => {
  const person = keypair();
  const agent = keypair();
  const quietSenders = new Set<string>();
  const activity = createChannelActivity(
    undefined,
    undefined,
    (event) => quietSenders.has(event.pubkey),
    () => older,
  );
  const older = message(person, "alpha", "person", 50);
  activity.accept([older]);
  for (let at = 51; at <= 60; at++)
    activity.accept([message(agent, "alpha", `agent ${at}`, at)]);
  quietSenders.add(agent.pubkey);
  activity.reclassify();
  expect(activity.last("alpha")).toBe(50);
});

it("steps back to newer retained activity than the value saved, and up when a mention starts counting", () => {
  const person = keypair();
  const agent = keypair();
  const quietSenders = new Set<string>();
  // What unread retains apart from quiet messages, newest per channel.
  const retained = new Map<string, ReturnType<typeof message>>();
  // Agents' mentions their list counts, which are not quiet.
  const counted = new Set<string>();
  const activity = createChannelActivity(
    undefined,
    undefined,
    (event) => quietSenders.has(event.pubkey) && !counted.has(event.id),
    (channelId) => retained.get(channelId),
  );
  activity.accept([message(person, "alpha", "person", 10)]);
  activity.accept([message(agent, "alpha", "agent", 20)]);
  // An older reply on replay can't advance past the agent's message.
  const replayed = message(person, "alpha", "replayed", 15);
  activity.accept([replayed]);
  retained.set("alpha", replayed);
  quietSenders.add(agent.pubkey);
  activity.reclassify();
  expect(activity.last("alpha")).toBe(15);

  // An agent's mention its list now counts moves its channel up.
  const mention = message(agent, "alpha", "@you", 30);
  retained.set("alpha", mention);
  counted.add(mention.id);
  activity.reclassify(["alpha"]);
  expect(activity.last("alpha")).toBe(30);

  // A person's message in the same second as an agent's that turns quiet
  // keeps the channel there.
  const other = keypair();
  activity.accept([message(other, "beta", "agent", 20)]);
  const sameSecond = message(person, "beta", "person", 20);
  activity.accept([sameSecond]);
  retained.set("beta", sameSecond);
  quietSenders.add(other.pubkey);
  activity.reclassify();
  expect(activity.last("beta")).toBe(20);
});

it("classifies a refresh's newest events when it merges them, and can revisit a fallback", async () => {
  const person = keypair();
  const listed = keypair();
  const late = keypair();
  const known = keypair();
  const wire = deferredReader();
  const quietSenders = new Set<string>([known.pubkey]);
  const retained = new Map([
    ["room-0", message(person, "room-0", "older", 10)],
    // An agent's message whose sender isn't known yet.
    ["room-1", message(late, "room-1", "unclassified agent", 40)],
    ["room-2", message(person, "room-2", "older", 5)],
  ]);
  const activity = createChannelActivity(
    wire.read,
    undefined,
    (event) => quietSenders.has(event.pubkey),
    (channelId) =>
      [retained.get(channelId)].find(
        (event) => event && !quietSenders.has(event.pubkey),
      ),
  );
  const ids = Array.from({ length: 129 }, (_, i) => `room-${i}`);
  const refresh = activity.refresh(ids);
  await flush();
  take(wire.pending).resolve([
    message(listed, "room-0", "agent", 50),
    message(known, "room-1", "known agent", 60),
    // A quiet agent's agents-only post places nothing either.
    message(known, "room-2", "coordination", 70, [["audience", "agents"]]),
  ]);
  await flush();
  // A list makes room-0's agent quiet while the second batch is pending.
  quietSenders.add(listed.pubkey);
  activity.reclassify();
  take(wire.pending).resolve([]);
  await refresh;
  expect(activity.last("room-0")).toBe(10);
  expect(activity.last("room-2")).toBe(5);
  // room-1 falls back to the agent's retained message, which turns quiet
  // once its profile arrives.
  expect(activity.last("room-1")).toBe(40);
  quietSenders.add(late.pubkey);
  activity.reclassify();
  expect(activity.known("room-1")).toBe(true);
  expect(activity.last("room-1")).toBeUndefined();
});

it("authoritative absence clears unchanged recency but cache clear rejects late settlement", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read, vi.fn());
  activity.accept([forumActivity(peer, "forum", 45001, 70)]);
  const absent = activity.refresh(["forum"]);
  await flush();
  take(wire.pending).resolve([]);
  await absent;
  expect(activity.last("forum")).toBeUndefined();

  activity.accept([message(peer, "forum", "again", 80)]);
  const stale = activity.refresh(["forum"]);
  await flush();
  activity.clear();
  take(wire.pending).resolve([message(peer, "forum", "late", 100)]);
  await stale;
  expect(activity.last("forum")).toBeUndefined();
});

it("retires an older roster refresh before it can erase newer results", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  const older = activity.refresh(["old"]);
  const first = take(wire.pending);
  const newer = activity.refresh(["new"]);
  const second = take(wire.pending);
  second.resolve([message(peer, "new", "new roster", 90)]);
  await newer;
  first.resolve([message(peer, "old", "stale roster", 100)]);
  await older;
  expect(activity.last("new")).toBe(90);
  expect(activity.last("old")).toBeUndefined();
  expect(first.signal.aborted).toBe(true);
  activity.dispose();
});

it("cache clear aborts active batches and disposal ignores late live input", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  const pending = activity.refresh(["alpha"]);
  const first = take(wire.pending);
  activity.clear();
  first.resolve([message(peer, "alpha", "late", 90)]);
  await pending;
  expect(first.signal.aborted).toBe(true);
  expect(activity.last("alpha")).toBeUndefined();
  activity.dispose();
  activity.accept([message(peer, "alpha", "retired", 100)]);
  expect(activity.last("alpha")).toBeUndefined();
});

it("a later batch failure keeps landed batches and never rolls back live activity", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const changed = vi.fn();
  const activity = createChannelActivity(wire.read);
  activity.accept([message(peer, "room-0", "seed", 50)]);
  activity.accept([message(peer, "room-128", "seed", 60)]);
  activity.subscribe(changed);
  const ids = Array.from({ length: 257 }, (_, i) => `room-${i}`);
  const pending = activity.refresh(ids);
  const failed = expect(pending).rejects.toThrow("offline");
  take(wire.pending).resolve([message(peer, "room-0", "landed", 90)]);
  await flush();
  // Live activity during the second batch outlives its older and empty rows.
  activity.accept([message(peer, "room-128", "live", 70)]);
  activity.accept([message(peer, "room-129", "live", 80)]);
  take(wire.pending).resolve([message(peer, "room-128", "older", 65)]);
  await flush();
  expect(activity.last("room-0")).toBe(50);
  expect(activity.known("room-1")).toBe(false);
  const published = changed.mock.calls.length;
  take(wire.pending).reject(new Error("offline"));
  await failed;
  // Landed batches apply in the failure's single publish.
  expect(changed).toHaveBeenCalledTimes(published + 1);
  expect(activity.status()).toBe("error");
  expect(activity.last("room-0")).toBe(90);
  expect(activity.known("room-1")).toBe(true);
  expect(activity.last("room-1")).toBeUndefined();
  expect(activity.last("room-128")).toBe(70);
  expect(activity.last("room-129")).toBe(80);
  expect(activity.known("room-256")).toBe(false);
  activity.dispose();
});

it("a retired multi-batch read publishes and keeps nothing", async () => {
  const peer = keypair();
  const wire = deferredReader();
  const changed = vi.fn();
  const activity = createChannelActivity(wire.read);
  activity.subscribe(changed);
  const ids = Array.from({ length: 129 }, (_, i) => `room-${i}`);
  const retired = activity.refresh(ids);
  take(wire.pending).resolve([message(peer, "room-0", "landed", 90)]);
  await flush();
  const second = take(wire.pending);
  activity.cancel();
  expect(second.signal.aborted).toBe(true);
  const published = changed.mock.calls.length;
  second.reject(new DOMException("Aborted", "AbortError"));
  await retired;
  expect(changed).toHaveBeenCalledTimes(published);
  expect(activity.status()).toBe("idle");
  expect(activity.known("room-0")).toBe(false);
  expect(activity.known("room-128")).toBe(false);
  activity.dispose();
});

function take<T>(pending: T[]): T {
  const next = pending.shift();
  assert.exists(next, "Expected a pending operation");
  return next;
}

it("ignores unsupported kinds, ambiguous scopes and out-of-batch activity", async () => {
  const peer = keypair();
  const valid = message(peer, "alpha", "visible", 40);
  const ambiguous = signed(peer, {
    kind: 9,
    created_at: 100,
    content: "ambiguous",
    tags: [
      ["h", "alpha"],
      ["h", "beta"],
    ],
  });
  const unsupported = signed(peer, {
    kind: 7,
    created_at: 200,
    content: "reaction",
    tags: [["h", "alpha"]],
  });
  const other = message(peer, "beta", "unrequested", 300);
  const owner = createChannelActivity(async () => [
    valid,
    ambiguous,
    unsupported,
    other,
  ]);
  await owner.refresh(["alpha"]);
  expect(owner.last("alpha")).toBe(40);
  expect(owner.last("beta")).toBeUndefined();
  owner.accept([ambiguous, unsupported]);
  expect(owner.last("alpha")).toBe(40);
  owner.dispose();
});

it("publishes settled readiness even for empty activity and failure without changing values", async () => {
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  const settled = vi.fn();
  activity.subscribeSettled(settled);
  expect(activity.status()).toBe("idle");
  const empty = activity.refresh(["quiet"]);
  expect(activity.status()).toBe("loading");
  take(wire.pending).resolve([]);
  await empty;
  expect(activity.status()).toBe("ready");
  expect(settled).toHaveBeenCalledTimes(2);
  activity.accept([message(keypair(), "quiet", "hello", 50)]);
  expect(activity.last("quiet")).toBe(50);
  expect(settled).toHaveBeenCalledTimes(2);
  const failure = activity.refresh(["quiet"]);
  const rejected = expect(failure).rejects.toThrow("offline");
  take(wire.pending).reject(new Error("offline"));
  await rejected;
  expect(activity.status()).toBe("error");
  expect(activity.transient()).toBe(false);
  activity.clear();
  expect(activity.status()).toBe("idle");
  activity.dispose();
});

it("flags a connectivity failure as transient so session recovery owns the retry", async () => {
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  const failure = activity.refresh(["quiet"]);
  const rejected = expect(failure).rejects.toThrow("Load failed");
  take(wire.pending).reject(new TypeError("Load failed"));
  await rejected;
  expect(activity.status()).toBe("error");
  expect(activity.transient()).toBe(true);
  const again = activity.refresh(["quiet"]);
  take(wire.pending).resolve([]);
  await again;
  expect(activity.transient()).toBe(false);
  // The relay answering is not an outage: only a status that clears by itself
  // (408, 429, 5xx) is recovery's to retry. A 404 keeps its own warning.
  for (const [status, expected] of [
    [503, true],
    [429, true],
    [404, false],
    [422, false],
  ] as const) {
    const refused = activity.refresh(["quiet"]);
    const settled = expect(refused).rejects.toThrow(`(${status})`);
    take(wire.pending).reject(httpReadError(status));
    await settled;
    expect(activity.status()).toBe("error");
    expect(activity.transient()).toBe(expected);
  }
  activity.dispose();
});

it("includes diff messages in both historical and live recency", async () => {
  const peer = keypair();
  const diff = (created_at: number) =>
    signed(peer, {
      kind: 40008,
      created_at,
      content: "diff --git a/file b/file",
      tags: [["h", "alpha"]],
    });
  const activity = createChannelActivity(async () => [diff(50)]);
  await activity.refresh(["alpha"]);
  expect(activity.last("alpha")).toBe(50);
  activity.accept([diff(90)]);
  expect(activity.last("alpha")).toBe(90);
  activity.dispose();
});

it("retains known inactivity through refresh failure, prunes removed rows and resets on clear", async () => {
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  expect(activity.known("quiet")).toBe(false);
  const initial = activity.refresh(["quiet"]);
  take(wire.pending).resolve([]);
  await initial;
  expect(activity.known("quiet")).toBe(true);
  expect(activity.last("quiet")).toBeUndefined();
  const refresh = activity.refresh(["quiet", "new"]);
  expect(activity.known("quiet")).toBe(true);
  expect(activity.known("new")).toBe(false);
  take(wire.pending).reject(new Error("offline"));
  await expect(refresh).rejects.toThrow("offline");
  expect(activity.known("quiet")).toBe(true);
  expect(activity.known("new")).toBe(false);
  activity.cancel();
  expect(activity.known("quiet")).toBe(true);
  const replacement = activity.refresh(["new"]);
  take(wire.pending).resolve([]);
  await replacement;
  expect(activity.known("quiet")).toBe(false);
  expect(activity.known("new")).toBe(true);
  activity.clear();
  expect(activity.known("new")).toBe(false);
  activity.dispose();
});

it("marks a failure relay recovery can clear, and only while it shows", async () => {
  const wire = deferredReader();
  const activity = createChannelActivity(wire.read);
  const unreachable = activity.refresh(["room"]);
  take(wire.pending).reject(new TypeError("Load failed"));
  await expect(unreachable).rejects.toThrow("Load failed");
  expect(activity.status()).toBe("error");
  expect(activity.transient()).toBe(true);
  const denied = activity.refresh(["room"]);
  expect(activity.transient()).toBe(false);
  take(wire.pending).reject(new ReadError("denied", "Not a member"));
  await expect(denied).rejects.toThrow("Not a member");
  expect(activity.status()).toBe("error");
  expect(activity.transient()).toBe(false);
  activity.dispose();
});
