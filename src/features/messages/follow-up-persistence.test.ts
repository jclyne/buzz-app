// @vitest-environment jsdom
import { cleanup as cleanupUI, render, screen } from "@testing-library/react";
import { QueuedFollowUps } from "./QueuedFollowUps";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { finalizeEvent, getPublicKey } from "nostr-tools";
import type { LocalWork } from "../agents/local-activity";
import type { RelaySession } from "../relay/session";
import {
  createOutbox,
  PublishRejected,
  type OutboxRecovery,
  type OutgoingEvent,
} from "../relay/outbox";
import { createMessages } from "../relay/messages";
import { followUpQueue } from "./follow-up-queue";
import { followUpMessage } from "./follow-up-message";
import {
  followUpRecovery,
  followUpStorage,
  type FollowUpMessage,
} from "./follow-up-storage";
import { messageTokenTags } from "./message-tokens";
import { readView, writeView } from "../../shared/view-state";

const secret = new Uint8Array(32).fill(7);
const viewer = getPublicKey(secret);
const agent = "a".repeat(64);
const scope = `https://relay.example:${viewer}`;
const message: FollowUpMessage = {
  channelId: "chat",
  text: "Remember this",
  recipients: [agent],
  attachments: [],
  references: [],
  picks: { [agent]: { model: "model", effort: "high" } },
};
const cleanup: (() => void)[] = [];
const journals = new Map<string, readonly OutgoingEvent[]>();
beforeEach(() => {
  localStorage.clear();
  journals.clear();
  const locks = new Map<string, Promise<unknown>>();
  vi.stubGlobal("navigator", {
    locks: {
      query: async () => ({
        held: [...locks.keys()].map((name) => ({ name })),
        pending: [],
      }),
      request(
        name: string,
        options: unknown,
        callback?: (lock: unknown) => unknown,
      ) {
        if (callback) {
          return Promise.resolve(callback(locks.has(name) ? null : {}));
        }
        const run = options as () => unknown;
        const next = (locks.get(name) ?? Promise.resolve()).then(run);
        const held = next.catch(() => {});
        locks.set(name, held);
        void held.then(() => {
          if (locks.get(name) === held) locks.delete(name);
        });
        return next;
      },
    },
  });
});
afterEach(() => {
  cleanupUI();
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function fixture(
  partition = scope,
  records: readonly OutgoingEvent[] = [],
  incremental = false,
) {
  let signGate: Promise<void> | undefined;
  const lifetime = new AbortController();
  let persisted = structuredClone(records);
  if (records.length || !journals.has(partition))
    journals.set(partition, persisted);
  const publish = vi.fn(async () => {});
  const save = vi.fn(
    async (value: readonly OutgoingEvent[], options?: { force?: string }) => {
      if (incremental) {
        const next = new Map(
          (journals.get(partition) ?? []).map((item) => [item.event.id, item]),
        );
        for (const item of value) {
          const old = persisted.find(
            (previous) => previous.event.id === item.event.id,
          );
          if (
            options?.force === item.event.id ||
            JSON.stringify(old) !== JSON.stringify(item)
          )
            next.set(item.event.id, structuredClone(item));
        }
        for (const old of persisted)
          if (!value.some((item) => item.event.id === old.event.id))
            next.delete(old.event.id);
        journals.set(partition, [...next.values()]);
      } else journals.set(partition, structuredClone(value));
      persisted = structuredClone(value);
    },
  );
  const owner = createOutbox(
    viewer,
    {
      sign: async (event) => {
        await signGate;
        return finalizeEvent(structuredClone(event), secret);
      },
      publish,
    },
    {
      lock: (id, run) =>
        navigator.locks.request(`outbox:${partition}:${id}`, run),
      forget: (id) => {
        persisted = persisted.filter((item) => item.event.id !== id);
      },
      load: (options) => {
        const records = journals.get(partition) ?? [];
        if (!options?.readOnly) persisted = structuredClone(records);
        return records;
      },
      save,
    },
  );
  const listeners = new Set<() => void>();
  let working = true;
  let complete = true;
  let selectable = [{ pubkey: agent }];
  let local: LocalWork[] = [];
  let observedRequest: string | undefined;
  let channel = {
    id: "chat",
    channelType: "solo",
    creator: viewer,
    members: [viewer, agent],
    archived: false,
  };
  let rosterStatus = "ready";
  let channelVisible = true;
  const channelListeners = new Set<() => void>();
  const refresh = vi.fn(async () => channel);
  const messages = createMessages(
    owner.outbox,
    viewer,
    () => undefined,
    () => [],
    () => {},
    () => true,
    "https://relay.example",
  );
  const send = vi.spyOn({ ...messages }, "send");
  const session = {
    scope: partition,
    viewer,
    channels: {
      list: () => ({
        status: rosterStatus,
        channels: channelVisible ? [channel] : [],
      }),
      subscribeList: (listener: () => void) => {
        channelListeners.add(listener);
        return () => channelListeners.delete(listener);
      },
    },
    channelWrites: { refreshMembership: refresh },
    agentChoices: {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot: () => ({
        identities: [{ pubkey: agent }],
        selectable,
        complete,
      }),
    },
    agentActivity: {
      activate: () => () => {},
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot: () => ({
        status: "listening",
        typing: [],
        local,
        turns: [
          {
            agent,
            channelId: "chat",
            turnId: "old",
            state: working ? "working" : "ended",
            ...(observedRequest
              ? { requests: [{ messageId: observedRequest, threadRootId: "" }] }
              : {}),
          },
        ],
      }),
    },
    messages: { ...messages, send },
    outbox: owner.outbox,
    lifetimeSignal: lifetime.signal,
  } as unknown as RelaySession;
  const queue = followUpQueue(session);
  cleanup.push(() => {
    for (const entry of queue.snapshot()) queue.remove(entry.id);
    owner.dispose();
  });
  return {
    session,
    queue,
    owner,
    save,
    publish,
    refresh,
    send,
    saved: () => persisted,
    holdSigning(gate: Promise<void>) {
      signGate = gate;
    },
    /** Closes the session and its Outbox, as an in-app reload does. */
    close() {
      lifetime.abort();
      owner.dispose();
    },
    roster(status: string, visible: boolean) {
      rosterStatus = status;
      channelVisible = visible;
      for (const listener of channelListeners) listener();
    },
    finish() {
      working = false;
      for (const listener of listeners) listener();
    },
    work(messageId: string, state: LocalWork["state"], worker = agent) {
      local = [
        ...local.filter((row) => row.messageId !== messageId),
        {
          scope: partition,
          agent: worker,
          channelId: "chat",
          messageId,
          threadRootId: "",
          startedAt: 1,
          state,
        },
      ];
      for (const listener of listeners) listener();
    },
    observe(messageId: string) {
      observedRequest = messageId;
      for (const listener of listeners) listener();
    },
    choices(ready: boolean, keys: string[]) {
      complete = ready;
      selectable = keys.map((pubkey) => ({ pubkey }));
      for (const listener of listeners) listener();
    },
    deny() {
      channel = { ...channel, members: [viewer] };
    },
    enqueue(value = message) {
      queue.submit({
        ...value,
        message: value,
        ...followUpMessage(session, value),
      });
      return queue.snapshot().at(-1)?.id ?? "missing";
    },
  };
}

it("restores ordered payloads in the same account/community without automatically publishing", async () => {
  const first = fixture();
  const attachment = {
    name: "note.wav",
    url: `https://relay.example/media/${"b".repeat(64)}.wav`,
    type: "audio/wav",
    size: 32,
    sha256: "b".repeat(64),
    voice: { duration: 2, waveform: [20, 80] },
  };
  first.enqueue({
    ...message,
    attachments: [attachment],
    references: ["c".repeat(64)],
  });
  first.enqueue({ ...message, text: "Second" });
  const restored = fixture();
  await restored.owner.ready;
  restored.finish();
  expect(restored.queue.snapshot().map((row) => row.text)).toEqual([
    "Remember this",
    "Second",
  ]);
  expect(restored.queue.snapshot()[0]?.message).toMatchObject({
    attachments: [attachment],
    references: ["c".repeat(64)],
    picks: message.picks,
  });
  expect(restored.queue.snapshot().every((row) => row.restored)).toBe(true);
  expect(restored.send).not.toHaveBeenCalled();
  expect(fixture(`https://other.example:${viewer}`).queue.snapshot()).toEqual(
    [],
  );
  expect(
    fixture("https://relay.example:another-viewer").queue.snapshot(),
  ).toEqual([]);
  const id = restored.queue.snapshot()[0]?.id ?? "missing";
  restored.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(
      restored.queue.snapshot().map(({ text, error }) => ({ text, error })),
    ).toEqual([{ text: "Second", error: undefined }]),
  );
  expect(restored.send).toHaveBeenCalledWith(
    "chat",
    "Remember this",
    [agent],
    [attachment],
    followUpRecovery(id),
    ["c".repeat(64)],
    message.picks,
  );
  expect(
    followUpStorage(scope)
      .load()
      .map((row) => row.text),
  ).toEqual(["Second"]);
});

it("restores a queued message's chips and signs them on the recovered send", async () => {
  const token = {
    kind: "folder" as const,
    id: "/example/repos/notes",
    label: "notes",
  };
  fixture().enqueue({ ...message, tokens: [token] });
  const restored = fixture();
  await restored.owner.ready;
  const row = restored.queue.snapshot()[0];
  if (!row) throw new Error("Queued message was not restored");
  expect(row.message?.tokens).toEqual([token]);
  restored.queue.sendNow(row.id);
  await vi.waitFor(() => expect(restored.publish).toHaveBeenCalledOnce());
  const [event] = restored.publish.mock.calls[0] as unknown as [
    { tags: string[][] },
  ];
  expect(event.tags).toContainEqual(messageTokenTags([token])[0]);
});

it("sends a queued message from a newer build with the chips this build knows", async () => {
  const token = {
    kind: "folder" as const,
    id: "/example/repos/notes",
    label: "notes",
  };
  const newer = { kind: "poll", id: "plan", label: "Plan", owner: "o" };
  followUpStorage(scope).save({
    ...message,
    id: "newer-tokens",
    createdAt: 1,
    tokens: [token, newer] as unknown as NonNullable<FollowUpMessage["tokens"]>,
  });
  const restored = fixture();
  await restored.owner.ready;
  const row = restored.queue.snapshot()[0];
  if (!row) throw new Error("Queued message was not restored");
  restored.queue.sendNow(row.id);
  await vi.waitFor(() => expect(restored.publish).toHaveBeenCalledOnce());
  const [event] = restored.publish.mock.calls[0] as unknown as [
    { tags: string[][] },
  ];
  expect(event.tags).toContainEqual(messageTokenTags([token])[0]);
});

it.each([
  {},
  [{ kind: "skill", id: "broken", label: "Broken", target: "agent" }],
  Array(33).fill({ kind: "folder", id: "/f", label: "f" }),
])(
  "keeps saved messages with invalid or oversized chips unsent and unchanged: %j",
  async (tokens) => {
    followUpStorage(scope).save({
      ...message,
      id: "invalid-tokens",
      createdAt: 1,
      tokens: tokens as unknown as NonNullable<FollowUpMessage["tokens"]>,
    });
    const key = `buzz-view.v1:${JSON.stringify([scope, "follow-up:invalid-tokens"])}`;
    const saved = localStorage.getItem(key);
    const restored = fixture();
    await restored.owner.ready.catch(() => {});
    expect(restored.queue.storageError()).toContain("could not be read");
    expect(restored.queue.snapshot()).toEqual([]);
    expect(restored.send).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(saved);
  },
);

it("refuses enqueue on save failure and leaves no in-memory-only queued row", () => {
  const h = fixture();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Disk full");
  });
  expect(() => h.enqueue()).toThrow("Could not save the queued message");
  expect(h.queue.snapshot()).toEqual([]);
  expect(h.send).not.toHaveBeenCalled();
});

it("durably removes a restored row, and retains it if removal fails", () => {
  const h = fixture();
  const id = h.enqueue();
  const restarted = fixture();
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new Error("Disk unavailable");
    });
  restarted.queue.remove(id);
  expect(restarted.queue.snapshot()[0]?.error).toBe("Disk unavailable");
  expect(followUpStorage(scope).load()).toHaveLength(1);
  remove.mockRestore();
  restarted.queue.remove(id);
  expect(fixture().queue.snapshot()).toEqual([]);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("revalidates restored recipients and retains the payload on denial", async () => {
  const h = fixture();
  const id = h.enqueue();
  const restarted = fixture();
  restarted.deny();
  restarted.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toContain(
      "no longer a member",
    ),
  );
  expect(restarted.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).load()).toHaveLength(1);
});

it("checks compaction again after fresh membership validation", async () => {
  const h = fixture();
  const id = h.enqueue();
  const restarted = fixture();
  restarted.queue.sendNow(id, () => {
    throw new Error("Compacting");
  });
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toBe("Compacting"),
  );
  expect(restarted.refresh).toHaveBeenCalledOnce();
  expect(restarted.send).not.toHaveBeenCalled();
});

it("keeps the queued payload until Outbox durability succeeds and recovers the same event", async () => {
  const h = fixture();
  await h.owner.ready;
  const id = h.enqueue();
  h.save.mockRejectedValue(new Error("Disk full"));
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(h.queue.snapshot()[0]?.error).toBeTruthy());
  expect(followUpStorage(scope).load()).toHaveLength(1);
  expect(h.send).toHaveBeenCalledOnce();
  h.save.mockImplementation(async () => {});
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  expect(h.send).toHaveBeenCalledOnce();
  expect(followUpStorage(scope).load()).toEqual([]);
});

it("does not create another message after restart between Outbox save and queue cleanup", async () => {
  const h = fixture();
  await h.owner.ready;
  const id = h.enqueue();
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new Error("Cleanup failed");
    });
  h.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(h.queue.snapshot()[0]?.error).toBe("Cleanup failed"),
  );
  expect(h.send).toHaveBeenCalledOnce();
  remove.mockRestore();
  const restarted = fixture(scope, h.saved());
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).load()).toEqual([]);
});

it("waits for a recovered unknown receipt before releasing the next resumed row", async () => {
  const first = fixture();
  const id = first.enqueue();
  first.enqueue({ ...message, text: "Second" });
  const event = finalizeEvent(
    {
      kind: 9,
      created_at: 1,
      content: message.text,
      tags: [
        ["h", "chat"],
        ["p", agent],
      ],
    },
    secret,
  );
  followUpStorage(scope).sending(id, true);
  const restarted = fixture(scope, [
    {
      event,
      signed: event,
      recovery: followUpRecovery(id),
      delivery: "unknown",
    },
  ]);
  await restarted.owner.ready;
  restarted.finish();
  restarted.queue.resumeAfter(agent, { original: "chat" });
  restarted.work("original", "done");
  // Wait for recovery, queue cleanup, and the finally-scheduled pump to settle.
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(restarted.queue.snapshot().map((row) => row.text)).toEqual(["Second"]);
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.owner.outbox.snapshot()[0]?.delivery).toBe("unknown");
  restarted.work(event.id, "working");
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work(event.id, "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
  expect(restarted.send.mock.calls[0]?.[1]).toBe("Second");
});

it("serializes competing releases from two windows", async () => {
  const h = fixture();
  const id = h.enqueue();
  const second = fixture();
  h.queue.sendNow(id);
  second.queue.sendNow(id);
  await vi.waitFor(() => {
    expect(h.queue.snapshot()).toEqual([]);
    expect(second.queue.snapshot()).toEqual([]);
  });
  expect(h.send.mock.calls.length + second.send.mock.calls.length).toBe(1);
});

it("keeps unreadable storage intact and reports it instead of overwriting", () => {
  const key = `buzz-view.v1:${JSON.stringify([scope, "follow-up:broken"])}`;
  localStorage.setItem(key, "not json");
  const h = fixture();
  expect(h.queue.storageError()).toContain("could not be read");
  expect(() => h.enqueue()).toThrow("could not be read");
  expect(localStorage.getItem(key)).toBe("not json");
});

it("does not republish from a stale window after the sending window fails queue cleanup", async () => {
  const first = fixture();
  const id = first.enqueue();
  const stale = fixture();
  await Promise.all([first.owner.ready, stale.owner.ready]);
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new Error("Cleanup failed");
    });
  first.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]?.error).toBe("Cleanup failed"),
  );
  remove.mockRestore();
  stale.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(stale.queue.snapshot()[0]?.error).toContain("Reload to recover"),
  );
  expect(stale.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).load()[0]?.sending).toBe(true);
  const refreshed = fixture(scope, first.saved());
  refreshed.queue.sendNow(id);
  await vi.waitFor(() => expect(refreshed.queue.snapshot()).toEqual([]));
  expect(refreshed.send).not.toHaveBeenCalled();
});

it("retains an interrupted handoff with no receipt for explicit inspection, never automatic resend", async () => {
  const first = fixture();
  const id = first.enqueue();
  followUpStorage(scope).sending(id, true);
  const restarted = fixture();
  restarted.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toBe(
      "Sending was interrupted. Check the conversation, then recover it.",
    ),
  );
  // The refusal offers Recover in this window too.
  expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true);
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.queue.snapshot()[0]?.text).toBe(message.text);
  restarted.queue.remove(id);
  await vi.waitFor(() => expect(followUpStorage(scope).load()).toEqual([]));
});

const upload = {
  name: "brief.pdf",
  url: `https://relay.example/media/${"b".repeat(64)}.pdf`,
  type: "application/pdf",
  size: 39,
  sha256: "b".repeat(64),
};
async function interruptedRow() {
  const first = fixture();
  const id = first.enqueue({ ...message, attachments: [upload] });
  followUpStorage(scope).sending(id, true);
  const restarted = fixture();
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true),
  );
  return { first, restarted, id };
}

it("recovers an interrupted send in place, then sends its upload only on Send", async () => {
  const { first, restarted, id } = await interruptedRow();
  const saved = followUpStorage(scope).load()[0];
  await restarted.queue.recover(id);
  const row = restarted.queue.snapshot()[0];
  expect(row).toMatchObject({ id, restored: true, recoveredSend: true });
  expect(row?.interrupted).toBeFalsy();
  expect(row?.error).toBeUndefined();
  // Only the row's sending mark changed; nothing else was written.
  expect(followUpStorage(scope).load()).toEqual([
    { ...saved, sending: undefined, held: true },
  ]);
  // On disk it keeps its sending mark, so earlier builds still hold it.
  const raw = Object.keys(localStorage).find((key) => key.includes(id));
  expect(JSON.parse(localStorage.getItem(raw ?? "") ?? "null")).toMatchObject({
    sending: true,
    held: true,
  });
  expect(followUpStorage(scope).isSending(id)).toBe(false);
  await Promise.resolve();
  expect(first.send).not.toHaveBeenCalled();
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(restarted.send).toHaveBeenCalledOnce();
  expect(JSON.stringify(restarted.send.mock.calls[0])).toContain(upload.sha256);
  expect(first.send).not.toHaveBeenCalled();
});

it("lets Edit change a recovered message's text before Send", async () => {
  const { restarted, id } = await interruptedRow();
  expect(() => restarted.queue.edit(id)).toThrow();
  await restarted.queue.recover(id);
  await restarted.queue.edit(id).save("Edited after recovery");
  expect(followUpStorage(scope).load()[0]).toMatchObject({
    text: "Edited after recovery",
    attachments: [upload],
  });
  expect(restarted.send).not.toHaveBeenCalled();
});

it("joins a repeated recover instead of reporting another window", async () => {
  const { restarted, id } = await interruptedRow();
  const first = restarted.queue.recover(id);
  const second = restarted.queue.recover(id);
  expect(second).toBe(first);
  expect(() => restarted.queue.edit(id)).toThrow();
  await Promise.all([first, second]);
  expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
});

it("keeps an interrupted row, with its error, when its mark cannot be cleared", async () => {
  const { restarted, id } = await interruptedRow();
  const setItem = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementationOnce(() => {
      throw new DOMException("Storage is full", "QuotaExceededError");
    });
  await expect(restarted.queue.recover(id)).rejects.toThrow(
    "Could not save queued message delivery",
  );
  setItem.mockRestore();
  expect(restarted.queue.snapshot()[0]).toMatchObject({
    interrupted: true,
    error: expect.stringContaining("Could not save queued message delivery"),
  });
  expect(followUpStorage(scope).isSending(id)).toBe(true);
  await restarted.queue.recover(id);
  expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy();
  expect(restarted.queue.snapshot()[0]?.error).toBeUndefined();
  expect(followUpStorage(scope).isSending(id)).toBe(false);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("waits for another window holding the row, then recovers it", async () => {
  const { restarted, id } = await interruptedRow();
  let release = () => {};
  const held = navigator.locks.request(
    `buzz-follow-up:${scope}:${id}`,
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const recovered = restarted.queue.recover(id);
  await new Promise((settled) => setTimeout(settled));
  expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true);
  expect(followUpStorage(scope).isSending(id)).toBe(true);
  release();
  await held;
  await recovered;
  expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy();
  expect(followUpStorage(scope).isSending(id)).toBe(false);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("shows another window's recovery without a reload", async () => {
  const { restarted, id } = await interruptedRow();
  cleanup.push(restarted.queue.subscribe(() => {}));
  // This window's refused Send left its reason on the row.
  restarted.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toBeTruthy(),
  );
  followUpStorage(scope).hold(id);
  window.dispatchEvent(new StorageEvent("storage"));
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy(),
  );
  expect(restarted.queue.snapshot()[0]).toMatchObject({
    restored: true,
    recoveredSend: true,
  });
  expect(restarted.queue.snapshot()[0]?.error).toBeUndefined();
  expect(restarted.send).not.toHaveBeenCalled();
});

it("holds a recovered row through Resume until its own Send", async () => {
  const { restarted, id } = await interruptedRow();
  await restarted.queue.recover(id);
  restarted.finish();
  restarted.queue.resumeAfter(agent, { original: "chat" });
  restarted.work("original", "working");
  restarted.work("original", "done");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.queue.snapshot()[0]).toMatchObject({ id, restored: true });
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(restarted.send).toHaveBeenCalledOnce());
});

it("holds a recovered row through Resume after a restart; a later ordinary row drains after its Send", async () => {
  const { restarted, id } = await interruptedRow();
  await restarted.queue.recover(id);
  await restarted.queue.edit(id).save("Checked");
  restarted.enqueue({ ...message, text: "Ordinary" });
  expect(followUpStorage(scope).load()[0]).toMatchObject({
    id,
    text: "Checked",
    held: true,
  });
  expect(followUpStorage(scope).load()[1]?.held).toBeUndefined();
  const again = fixture();
  again.finish();
  again.queue.resumeAfter(agent, { original: "chat" });
  again.work("original", "working");
  again.work("original", "done");
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Resume releases neither: the ordinary row keeps its place behind it.
  expect(again.send).not.toHaveBeenCalled();
  expect(again.queue.snapshot()[0]).toMatchObject({
    id,
    restored: true,
    recoveredSend: true,
  });
  expect(again.queue.snapshot()[1]?.restored).toBe(false);
  again.queue.sendNow(id);
  await vi.waitFor(() => expect(again.send).toHaveBeenCalledOnce());
  expect(JSON.stringify(again.send.mock.calls[0])).toContain(upload.sha256);
  const sentId = again.send.mock.results[0]?.value as string;
  again.work(sentId, "working");
  again.work(sentId, "done");
  await vi.waitFor(() => expect(again.send).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(again.send.mock.calls[1])).toContain("Ordinary");
});

it("keeps an interrupted row offering Recover through storage events", async () => {
  const { restarted } = await interruptedRow();
  cleanup.push(restarted.queue.subscribe(() => {}));
  window.dispatchEvent(new StorageEvent("storage"));
  expect(restarted.queue.snapshot()[0]).toMatchObject({ interrupted: true });
  expect(restarted.queue.snapshot()[0]?.sending).toBeFalsy();
});

it("keeps a recovered row's saved hold when its Send fails", async () => {
  const { restarted, id } = await interruptedRow();
  await restarted.queue.recover(id);
  restarted.send.mockImplementationOnce(() => {
    throw new Error("Publish unavailable");
  });
  restarted.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toBe("Publish unavailable"),
  );
  expect(followUpStorage(scope).load()[0]).toMatchObject({ id, held: true });
  expect(followUpStorage(scope).isSending(id)).toBe(false);
  const again = fixture();
  again.finish();
  again.queue.resumeAfter(agent, { original: "chat" });
  again.work("original", "working");
  again.work("original", "done");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(again.send).not.toHaveBeenCalled();
  expect(again.queue.snapshot()[0]).toMatchObject({ id, recoveredSend: true });
});

it("marks a recovered row's own Send as sending to other windows", async () => {
  const { restarted, id } = await interruptedRow();
  await restarted.queue.recover(id);
  followUpStorage(scope).sending(id, true);
  expect(followUpStorage(scope).isSending(id)).toBe(true);
  expect(followUpStorage(scope).load()[0]).toMatchObject({
    sending: true,
    held: "sending",
  });
  followUpStorage(scope).sending(id, false);
  expect(followUpStorage(scope).load()[0]).toMatchObject({ held: true });
  expect(followUpStorage(scope).isSending(id)).toBe(false);
});

it("finishes a recover that another window already made", async () => {
  const { restarted, id } = await interruptedRow();
  followUpStorage(scope).hold(id);
  await restarted.queue.recover(id);
  expect(restarted.queue.snapshot()[0]).toMatchObject({ restored: true });
  expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy();
  expect(restarted.send).not.toHaveBeenCalled();
});

it("leaves a send with an Outbox receipt to the Outbox instead of recovering it", async () => {
  const h = fixture();
  await h.owner.ready;
  const id = h.enqueue({ ...message, attachments: [upload] });
  const remove = vi
    .spyOn(Storage.prototype, "removeItem")
    .mockImplementation(() => {
      throw new Error("Cleanup failed");
    });
  h.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(h.queue.snapshot()[0]?.error).toBe("Cleanup failed"),
  );
  remove.mockRestore();
  const restarted = fixture(scope, h.saved());
  await expect(restarted.queue.recover(id)).rejects.toThrow();
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.deliveryId).toBeTruthy(),
  );
  expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy();
  expect(followUpStorage(scope).has(id)).toBe(true);
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(h.send).toHaveBeenCalledOnce();
  expect(restarted.send).not.toHaveBeenCalled();
});

it("tells the person to reload and use Retry when another window's Outbox has it", async () => {
  const { restarted, id } = await interruptedRow();
  // Another window's Outbox took the row while it was interrupted here.
  const receipt = {
    event: { id: "e".repeat(64) },
  } as unknown as OutgoingEvent;
  const outbox = {
    ...restarted.owner.outbox,
    recovery: async () => receipt,
    snapshot: () => [],
  };
  Object.assign(restarted.session, { outbox });
  const saved = followUpStorage(scope).load();
  await expect(restarted.queue.recover(id)).rejects.toThrow(
    "Reload to see it in the conversation",
  );
  const row = restarted.queue.snapshot()[0];
  expect(row).toMatchObject({
    id,
    sending: true,
    deliveryId: receipt.event.id,
  });
  expect(row?.interrupted).toBeFalsy();
  expect(row?.deliveryNotice).toContain("Reload to see it");
  expect(row?.deliveryNotice).toContain("use Retry there");
  // The row is left to the Outbox, unchanged and unsent.
  expect(followUpStorage(scope).load()).toEqual(saved);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("hands a row to this window's Outbox when Recover finds its receipt here", async () => {
  const { restarted, id } = await interruptedRow();
  const receipt = {
    event: { id: "e".repeat(64) },
  } as unknown as OutgoingEvent;
  const recover = vi.fn(
    async (_id: string, _recovery: OutboxRecovery, consume?: () => void) =>
      consume?.(),
  );
  Object.assign(restarted.session, {
    outbox: {
      ...restarted.owner.outbox,
      recovery: async () => receipt,
      snapshot: () => [receipt],
      recover,
    },
  });
  await restarted.queue.recover(id);
  // The timeline shows it with its delivery and Retry; the queue lets go.
  expect(recover).toHaveBeenCalledWith(
    receipt.event.id,
    expect.objectContaining({ key: `follow-up:${id}` }),
    expect.any(Function),
  );
  expect(followUpStorage(scope).has(id)).toBe(false);
  expect(restarted.queue.snapshot()).toEqual([]);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("refuses Recover while another window's Outbox still holds the unsaved send", async () => {
  const first = fixture();
  await first.owner.ready;
  const id = first.enqueue({ ...message, attachments: [upload] });
  // Its Outbox keeps the send, and its Retry, but cannot save it yet.
  first.save.mockRejectedValue(new Error("Disk full"));
  first.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]?.deliveryId).toBeTruthy(),
  );
  await followUpStorage(scope).lock(id, async () => {});
  const restarted = fixture();
  cleanup.push(restarted.queue.subscribe(() => {}));
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true),
  );
  const saved = followUpStorage(scope).load();
  await expect(restarted.queue.recover(id)).rejects.toThrow(
    "Another open window is still sending this message",
  );
  expect(followUpStorage(scope).load()).toEqual(saved);
  expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("refuses Recover while an older build's open window owns the row's handoff", async () => {
  const { restarted, id } = await interruptedRow();
  const owner = `buzz-follow-up-window:${crypto.randomUUID()}`;
  let close = () => {};
  await new Promise<void>((granted) => {
    void navigator.locks.request(
      owner,
      () =>
        new Promise<void>((done) => {
          close = done;
          granted();
        }),
    );
  });
  const saved = followUpStorage(scope).load();
  followUpStorage(scope).claim(saved[0]?.channelId ?? "", {
    id,
    recipients: saved[0]?.recipients ?? [],
    owner,
  });
  await expect(restarted.queue.recover(id)).rejects.toThrow(
    "Another open window is still sending this message",
  );
  expect(followUpStorage(scope).load()).toEqual(saved);
  close();
  await vi.waitFor(async () => {
    await restarted.queue.recover(id);
  });
  expect(restarted.queue.snapshot()[0]).toMatchObject({ recoveredSend: true });
  expect(restarted.send).not.toHaveBeenCalled();
});

it("lets Recover go ahead once the sending session closes on an in-app reload", async () => {
  const first = fixture();
  await first.owner.ready;
  const id = first.enqueue({ ...message, attachments: [upload] });
  first.save.mockRejectedValue(new Error("Disk full"));
  first.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]?.deliveryId).toBeTruthy(),
  );
  await followUpStorage(scope).lock(id, async () => {});
  // The reload keeps this document open, with only the new session in it.
  first.close();
  const restarted = fixture();
  cleanup.push(restarted.queue.subscribe(() => {}));
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true),
  );
  await restarted.queue.recover(id);
  expect(restarted.queue.snapshot()[0]).toMatchObject({ recoveredSend: true });
  expect(restarted.send).not.toHaveBeenCalled();
});

it("lets Recover go ahead once the sending window lets go of the row", async () => {
  const first = fixture();
  await first.owner.ready;
  const id = first.enqueue({ ...message, attachments: [upload] });
  first.holdSigning(new Promise<void>(() => {}));
  first.save.mockRejectedValue(new Error("Disk full"));
  first.queue.sendNow(id);
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]?.deliveryId).toBeTruthy(),
  );
  const restarted = fixture();
  cleanup.push(restarted.queue.subscribe(() => {}));
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true),
  );
  // The sender dismisses its unsaved send, so its Outbox no longer has it.
  first.save.mockResolvedValue(undefined);
  await first.owner.outbox.dismiss(first.queue.snapshot()[0]?.deliveryId ?? "");
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]?.deliveryId).toBeFalsy(),
  );
  await restarted.queue.recover(id);
  expect(restarted.queue.snapshot()[0]).toMatchObject({ recoveredSend: true });
  expect(restarted.send).not.toHaveBeenCalled();
});

it("keeps a row held by another window from sending automatically here", async () => {
  const first = fixture();
  const id = first.enqueue({ ...message, attachments: [upload] });
  // Another window recovered it; this one never saw the storage event.
  followUpStorage(scope).hold(id);
  const entry = first.queue.snapshot()[0];
  expect(entry?.recoveredSend).toBeFalsy();
  first.finish();
  await vi.waitFor(() =>
    expect(first.queue.snapshot()[0]).toMatchObject({
      recoveredSend: true,
      resumeCancelled: true,
    }),
  );
  expect(first.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).has(id)).toBe(true);
  first.queue.sendNow(id);
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(first.send).toHaveBeenCalledOnce();
});

/** Holds the row's lock, as a window in the middle of handling it would. */
async function holdRow(id: string) {
  let release = () => {};
  await new Promise<void>((granted) => {
    void navigator.locks.request(
      `buzz-follow-up:${scope}:${id}`,
      () =>
        new Promise<void>((done) => {
          release = done;
          granted();
        }),
    );
  });
  return release;
}

it("drops a Send pressed before another window recovered the row", async () => {
  const { restarted, id } = await interruptedRow();
  const release = await holdRow(id);
  restarted.queue.sendNow(id);
  // Another window recovers it; this one never saw the storage event.
  followUpStorage(scope).hold(id);
  release();
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]).toMatchObject({
      restored: true,
      recoveredSend: true,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(restarted.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).has(id)).toBe(true);
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(restarted.send).toHaveBeenCalledOnce());
});

it("drops a Send pressed while a recovered row was interrupted again", async () => {
  const { restarted, id } = await interruptedRow();
  cleanup.push(restarted.queue.subscribe(() => {}));
  await restarted.queue.recover(id);
  // Another window's Send of the recovered row was cut short.
  followUpStorage(scope).sending(id, true);
  window.dispatchEvent(new StorageEvent("storage"));
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBe(true),
  );
  const release = await holdRow(id);
  restarted.queue.sendNow(id);
  // A third window recovers it again, and this one sees that first.
  followUpStorage(scope).hold(id);
  window.dispatchEvent(new StorageEvent("storage"));
  release();
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.interrupted).toBeFalsy(),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.queue.snapshot()[0]).toMatchObject({ recoveredSend: true });
  restarted.queue.sendNow(id);
  await vi.waitFor(() => expect(restarted.send).toHaveBeenCalledOnce());
});

it("shows another window's recovery at once while this window's agent works", async () => {
  const first = fixture();
  cleanup.push(first.queue.subscribe(() => {}));
  const id = first.enqueue({ ...message, attachments: [upload] });
  // A peer window's Send of it was cut short, then another window recovers it.
  followUpStorage(scope).sending(id, true);
  window.dispatchEvent(new StorageEvent("storage"));
  expect(first.queue.snapshot()[0]?.sending).toBe(true);
  followUpStorage(scope).hold(id);
  window.dispatchEvent(new StorageEvent("storage"));
  // The agent is still working, so no automatic release reaches the row.
  expect(first.queue.snapshot()[0]).toMatchObject({
    restored: true,
    recoveredSend: true,
    sending: false,
  });
  expect(first.queue.snapshot()[0]?.error).toBeUndefined();
  expect(first.send).not.toHaveBeenCalled();
});

it("retires a row whose delivery was accepted while its failed Send held it", async () => {
  const h = fixture();
  await h.owner.ready;
  cleanup.push(h.queue.subscribe(() => {}));
  const id = h.enqueue({ ...message, attachments: [upload] });
  const accepted = () =>
    h.owner.outbox.snapshot().some((item) => item.delivery === "accepted");
  // The Outbox reports the acceptance while the Send still holds the row.
  const outbox = h.owner.outbox;
  Object.assign(h.session, {
    outbox: {
      ...outbox,
      async recover(...args: Parameters<typeof outbox.recover>) {
        await vi.waitFor(() => expect(accepted()).toBe(true));
        return outbox.recover(...args);
      },
    },
  });
  // Only the Send's own cleanup of the row fails.
  const removeItem = Storage.prototype.removeItem;
  let failed = false;
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
    this: Storage,
    key: string,
  ) {
    if (!failed && key.includes(id)) {
      failed = true;
      throw new Error("Cleanup failed");
    }
    removeItem.call(this, key);
  });
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(failed).toBe(true));
  // Its Send, Edit and Remove are off, so the queue retires it on its own.
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(h.queue.snapshot()).toEqual([]);
  expect(h.send).toHaveBeenCalledOnce();
});

it("keeps a Send pressed after another window's hold while this Recover waited", async () => {
  const { restarted, id } = await interruptedRow();
  cleanup.push(restarted.queue.subscribe(() => {}));
  const release = await holdRow(id);
  const recovered = restarted.queue.recover(id);
  // Another window recovers it first, and this window shows that.
  followUpStorage(scope).hold(id);
  window.dispatchEvent(new StorageEvent("storage"));
  expect(restarted.queue.snapshot()[0]).toMatchObject({
    restored: true,
    recoveredSend: true,
  });
  // The person presses the Send that is now enabled.
  restarted.queue.sendNow(id);
  release();
  await recovered;
  await vi.waitFor(() => expect(restarted.send).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
});

it("recovers only a send that was interrupted", async () => {
  const first = fixture();
  const id = first.enqueue();
  const restarted = fixture();
  await expect(restarted.queue.recover(id)).rejects.toThrow(
    "no longer available to recover",
  );
  expect(followUpStorage(scope).has(id)).toBe(true);
});

it("Resume waits for the restarted request, then drains restored rows one turn at a time", async () => {
  const first = fixture();
  first.enqueue();
  first.enqueue({ ...message, text: "Second" });
  const restarted = fixture();
  restarted.finish();
  restarted.queue.resumeAfter(agent, { original: "chat" });
  await Promise.resolve();
  expect(restarted.queue.snapshot().every((row) => !row.restored)).toBe(true);
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work("original", "working");
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work("original", "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toHaveLength(1));
  expect(restarted.send).toHaveBeenCalledOnce();
  const sentId = restarted.send.mock.results[0]?.value as string;
  restarted.work(sentId, "working");
  expect(restarted.send).toHaveBeenCalledOnce();
  restarted.work(sentId, "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledTimes(2);
});

it("does not let an old observer turn hold the queue after its resumed request completes", async () => {
  const first = fixture();
  first.enqueue();
  const restarted = fixture();
  restarted.observe("original");
  restarted.queue.resumeAfter(agent, { original: "chat" });
  restarted.work("original", "working");
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work("original", "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
});

it("keeps unrelated restored chats paused and uncertain resumed requests waiting", async () => {
  const first = fixture();
  first.enqueue();
  const restarted = fixture();
  restarted.finish();
  restarted.queue.resumeAfter(agent, { elsewhere: "other-chat" });
  await Promise.resolve();
  expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
  restarted.queue.resumeAfter(agent, { missing: "chat" });
  restarted.work("unrelated", "done");
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.queue.snapshot()).toHaveLength(1);
});

it("rechecks resumed automatic sends at the final publication boundary", async () => {
  const first = fixture();
  first.enqueue();
  const restarted = fixture();
  restarted.finish();
  const guard = vi.fn(() => {
    throw new Error("Compacting");
  });
  restarted.queue.resumeAfter(agent, { original: "chat" }, guard);
  restarted.work("original", "done");
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toBe("Compacting"),
  );
  expect(restarted.refresh).toHaveBeenCalledOnce();
  expect(guard).toHaveBeenCalledWith(
    expect.objectContaining({ channelId: "chat", recipients: [agent] }),
  );
  expect(restarted.send).not.toHaveBeenCalled();
  expect(
    followUpStorage(scope).isSending(
      restarted.queue.snapshot()[0]?.id ?? "missing",
    ),
  ).toBe(false);
});

it("waits for every resumed agent in a chat before releasing its first saved message", async () => {
  const first = fixture();
  first.enqueue();
  const restarted = fixture();
  restarted.finish();
  const otherAgent = "d".repeat(64);
  restarted.queue.resumeAfter(agent, { firstRequest: "chat" });
  restarted.queue.resumeAfter(otherAgent, { secondRequest: "chat" });
  restarted.work("firstRequest", "done");
  restarted.work("secondRequest", "working", otherAgent);
  await Promise.resolve();
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work("secondRequest", "done", otherAgent);
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
});

it("refuses Remove in either window while the Outbox handoff is pending", async () => {
  const first = fixture();
  const id = first.enqueue();
  const second = fixture();
  cleanup.push(second.queue.subscribe(() => {}));
  await first.owner.ready;
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  first.save.mockImplementationOnce(() => pending);
  try {
    first.queue.sendNow(id);
    await vi.waitFor(() => expect(first.send).toHaveBeenCalledOnce());
    window.dispatchEvent(new StorageEvent("storage"));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    render(
      createElement(QueuedFollowUps, {
        session: second.session,
        channelId: "chat",
        disabled: false,
        focusComposer() {},
      }),
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Remove queued message",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(first.queue.snapshot()[0]?.sending).toBe(true);
    expect(second.queue.snapshot()[0]?.sending).toBe(true);
    first.queue.remove(id);
    second.queue.remove(id);
    await Promise.resolve();
    expect(followUpStorage(scope).has(id)).toBe(true);
    expect(first.queue.snapshot()).toHaveLength(1);
    expect(second.queue.snapshot()).toHaveLength(1);
  } finally {
    finish();
  }
  await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
  expect(first.send).toHaveBeenCalledOnce();
});

it("keeps earlier rows draining when another window removes a later row", async () => {
  const first = fixture();
  const earlier = first.enqueue();
  const later = first.enqueue({ ...message, text: "Later" });
  cleanup.push(first.queue.subscribe(() => {}));
  const second = fixture();
  second.queue.remove(later);
  await vi.waitFor(() => expect(followUpStorage(scope).has(later)).toBe(false));
  window.dispatchEvent(new StorageEvent("storage"));
  expect(first.queue.snapshot()).toMatchObject([{ id: earlier }]);
  expect(first.queue.snapshot()[0]?.restored).not.toBe(true);
  first.finish();
  await vi.waitFor(() => expect(first.send).toHaveBeenCalledOnce());
});

it("cancels a local queued send while membership validation is pending", async () => {
  const first = fixture();
  const id = first.enqueue();
  const channel = await first.refresh();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  first.refresh.mockImplementationOnce(async () => {
    await held;
    return channel;
  });
  first.refresh.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    createElement(QueuedFollowUps, {
      session: first.session,
      channelId: "chat",
      disabled: false,
      focusComposer() {},
    }),
  );
  first.finish();
  try {
    await vi.waitFor(() => expect(first.refresh).toHaveBeenCalledOnce());
    screen.getByRole("button", { name: "Remove queued message" }).click();
    expect(first.queue.snapshot()).toEqual([]);
    expect(followUpStorage(scope).has(id)).toBe(false);
  } finally {
    release();
    // Acquiring the row lock proves the validation/release operation finished.
    await followUpStorage(scope).lock(id, async () => {});
  }
  expect(first.send).not.toHaveBeenCalled();
});

it("pauses newly discovered successors when predecessor storage events are coalesced", async () => {
  const first = fixture();
  const predecessor = first.enqueue();
  cleanup.push(first.queue.subscribe(() => {}));
  const second = fixture();
  const successor = second.enqueue({ ...message, text: "New successor" });
  second.queue.remove(predecessor);
  await vi.waitFor(() =>
    expect(followUpStorage(scope).has(predecessor)).toBe(false),
  );
  // This window never observed the successor while its predecessor existed.
  window.dispatchEvent(new StorageEvent("storage"));
  expect(first.queue.snapshot()).toMatchObject([
    {
      id: successor,
      restored: true,
      resumeCancelled: true,
      predecessorRemoved: true,
    },
  ]);
  first.queue.resumeAfter(agent, { original: "chat" });
  first.work("original", "done");
  first.finish();
  await followUpStorage(scope).lock(successor, async () => {});
  expect(first.send).not.toHaveBeenCalled();
  expect(first.queue.snapshot()[0]?.restored).toBe(true);
});

it("refuses removal while another window owns the row before setting its sending marker", async () => {
  const first = fixture();
  const id = first.enqueue();
  const second = fixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const acquired = new Promise<void>((resolve) => {
    started = resolve;
  });
  const lock = followUpStorage(scope).lock(id, async () => {
    started();
    await held;
  });
  try {
    await acquired;
    expect(followUpStorage(scope).isSending(id)).toBe(false);
    second.queue.remove(id);
    await Promise.resolve();
    expect(followUpStorage(scope).has(id)).toBe(true);
  } finally {
    release();
    await lock;
  }
  second.queue.remove(id);
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
});

it("pauses a later row when another window removes its handed-off predecessor", async () => {
  const first = fixture();
  const id = first.enqueue();
  const second = fixture();
  cleanup.push(second.queue.subscribe(() => {}));
  second.enqueue({ ...message, text: "Second" });
  second.finish();
  first.queue.sendNow(id);
  await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
  // The second window has no Outbox receipt or activity for the predecessor.
  window.dispatchEvent(new StorageEvent("storage"));
  expect(second.queue.snapshot()).toMatchObject([
    { text: "Second", restored: true },
  ]);
  expect(second.send).not.toHaveBeenCalled();
  second.queue.resumeAfter(agent, { original: "chat" });
  second.work("original", "done");
  expect(second.queue.snapshot()[0]?.restored).toBe(true);
  expect(second.send).not.toHaveBeenCalled();
  second.queue.sendNow(second.queue.snapshot()[0]?.id ?? "missing");
  await vi.waitFor(() => expect(second.send).toHaveBeenCalledOnce());
});

it("defers missing recipients in partial inventory, then drains when choices arrive", async () => {
  fixture().enqueue();
  const restarted = fixture();
  restarted.choices(false, []);
  restarted.finish();
  restarted.queue.resumeAfter(agent, { original: "chat" });
  restarted.work("original", "done");
  // Drain the current microtask work (including membership validation and release).
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(restarted.queue.snapshot()[0]?.error).toBeUndefined();
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.choices(true, [agent]);
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
});

it("retains an availability error once inventory confirms a missing recipient", async () => {
  fixture().enqueue();
  const restarted = fixture();
  restarted.choices(false, []);
  restarted.finish();
  restarted.queue.resumeAfter(agent, { original: "chat" });
  restarted.work("original", "done");
  restarted.choices(true, []);
  await vi.waitFor(() =>
    expect(restarted.queue.snapshot()[0]?.error).toContain(
      "no longer available",
    ),
  );
  expect(restarted.send).not.toHaveBeenCalled();
});

it("pauses forgotten resumes without discarding another agent's barrier", async () => {
  fixture().enqueue();
  const restarted = fixture();
  restarted.finish();
  const other = "d".repeat(64);
  restarted.queue.resumeAfter(agent, { missing: "chat" });
  restarted.queue.resumeAfter(other, { retained: "chat" });
  restarted.queue.pauseAfter(agent, { missing: "chat" });
  expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
  expect(restarted.send).not.toHaveBeenCalled();
  // Another runner arming this same chat must not undo an abandonment pause.
  restarted.queue.resumeAfter(agent, { newer: "chat" });
  restarted.work("newer", "done");
  await Promise.resolve();
  expect(restarted.send).not.toHaveBeenCalled();
  expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
  restarted.queue.remove(restarted.queue.snapshot()[0]?.id ?? "missing");
  restarted.enqueue({ ...message, text: "New follow-up" });
  expect(restarted.send).not.toHaveBeenCalled();
  restarted.work("retained", "done", other);
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
});

it("lets the user remove an abandoned sending marker without trying Send first", async () => {
  const first = fixture();
  const id = first.enqueue();
  followUpStorage(scope).sending(id, true);
  const restarted = fixture();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    createElement(QueuedFollowUps, {
      session: restarted.session,
      channelId: "chat",
      disabled: false,
      focusComposer() {},
    }),
  );
  const remove = screen.getByRole("button", {
    name: "Remove queued message",
  }) as HTMLButtonElement;
  await vi.waitFor(() => expect(remove.disabled).toBe(false));
  remove.click();
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  expect(restarted.send).not.toHaveBeenCalled();
});

it("retains a manual Send through partial discovery even while another turn works", async () => {
  const id = fixture().enqueue();
  const restarted = fixture();
  restarted.choices(false, []);
  const guard = vi.fn();
  restarted.queue.sendNow(id, guard);
  // The chat lock surrounds the release, including its row-lock acquisition.
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(restarted.send).not.toHaveBeenCalled();
  expect(guard).not.toHaveBeenCalled();
  restarted.choices(true, [agent]);
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
  expect(guard).toHaveBeenCalledOnce();
});

it("cancels a deferred manual Send when its row is removed", async () => {
  const id = fixture().enqueue();
  const restarted = fixture();
  restarted.choices(false, []);
  restarted.queue.sendNow(id);
  await followUpStorage(scope).lockChat("chat", async () => {});
  restarted.queue.remove(id);
  restarted.choices(true, [agent]);
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(restarted.queue.snapshot()).toEqual([]);
  expect(restarted.send).not.toHaveBeenCalled();
});

it("unlocks Remove in an already-open window after the sending window abandons its handoff", async () => {
  const first = fixture();
  const id = first.enqueue();
  const second = fixture();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    createElement(QueuedFollowUps, {
      session: second.session,
      channelId: "chat",
      disabled: false,
      focusComposer() {},
    }),
  );
  const remove = screen.getByRole("button", {
    name: "Remove queued message",
  }) as HTMLButtonElement;
  await first.owner.ready;
  let fail!: (error: Error) => void;
  const pending = new Promise<void>((_resolve, reject) => {
    fail = reject;
  });
  first.save.mockImplementation(() => pending);
  try {
    first.queue.sendNow(id);
    await vi.waitFor(() => expect(first.send).toHaveBeenCalledOnce());
    window.dispatchEvent(new StorageEvent("storage"));
    await vi.waitFor(() => expect(remove.disabled).toBe(true));
  } finally {
    fail(new Error("Outbox unavailable"));
  }
  // No storage event or remount follows the lock release.
  await vi.waitFor(() => expect(first.queue.snapshot()[0]?.error).toBeTruthy());
  await vi.waitFor(() => expect(remove.disabled).toBe(false));
  expect(followUpStorage(scope).isSending(id)).toBe(true);
  const next = second.enqueue();
  await followUpStorage(scope).lock(id, async () => {});
  await vi.waitFor(() => expect(remove.disabled).toBe(false));
  expect(followUpStorage(scope).isSending(id)).toBe(true);
  remove.click();
  await vi.waitFor(() =>
    expect(second.queue.snapshot().map((entry) => entry.id)).toEqual([next]),
  );
  expect(second.send).not.toHaveBeenCalled();
});

it.each([false, true])(
  "preserves in-flight cleanup and errors when a resume is abandoned (failure: %s)",
  async (failure) => {
    const id = fixture().enqueue();
    const restarted = fixture();
    restarted.queue.resumeAfter(agent, { missing: "chat" });
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const pending = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const outbox = { ...restarted.owner.outbox };
    const recover = vi
      .spyOn(outbox, "recover")
      .mockImplementationOnce((_id, _recovery, consume) =>
        pending.then(() => {
          consume?.();
        }),
      );
    Object.assign(restarted.session, { outbox });
    try {
      restarted.queue.sendNow(id);
      await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
      restarted.queue.pauseAfter(agent, { missing: "chat" });
      expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
    } finally {
      if (failure) fail(new Error("Recovery failed"));
      else finish();
    }
    // A failed cleanup of an accepted delivery retires the row once the Send
    // lets go, as the cleanup would have, without sending it again.
    await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
    expect(followUpStorage(scope).has(id)).toBe(false);
    expect(recover).toHaveBeenCalledTimes(failure ? 2 : 1);
    expect(restarted.send).toHaveBeenCalledOnce();
  },
);

it.each([false, true])(
  "respects a pause during membership validation except for explicit Send (manual: %s)",
  async (manual) => {
    const id = fixture().enqueue();
    const restarted = fixture();
    const channel = await restarted.refresh();
    restarted.refresh.mockClear();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    restarted.refresh.mockImplementationOnce(async () => {
      await pending;
      return channel;
    });
    restarted.finish();
    restarted.queue.resumeAfter(agent, { original: "chat" });
    try {
      if (manual) restarted.queue.sendNow(id);
      else restarted.work("original", "done");
      await vi.waitFor(() => expect(restarted.refresh).toHaveBeenCalledOnce());
      restarted.queue.pauseAfter(agent, { original: "chat" });
    } finally {
      finish();
    }
    await followUpStorage(scope).lock(id, async () => {});
    if (manual) {
      expect(restarted.send).toHaveBeenCalledOnce();
      expect(restarted.queue.snapshot()).toEqual([]);
    } else {
      expect(restarted.send).not.toHaveBeenCalled();
      expect(restarted.queue.snapshot()[0]?.restored).toBe(true);
    }
  },
);

it.each(["loading", "error"])(
  "keeps resumed saved rows when the empty roster is %s",
  async (status) => {
    const id = fixture().enqueue();
    const h = fixture();
    h.roster(status, false);
    h.queue.resumeAfter(agent, { original: "chat" });
    h.roster(status, false);
    await followUpStorage(scope).lock(id, async () => {});
    expect(h.queue.snapshot().map((row) => row.id)).toEqual([id]);
    expect(followUpStorage(scope).has(id)).toBe(true);
    expect(h.send).not.toHaveBeenCalled();
    h.roster("ready", true);
    h.work("original", "done");
    h.finish();
    await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
    expect(h.send).toHaveBeenCalledOnce();
  },
);

it.each([
  "accepted",
  "failed",
  "storage-error",
  "storage-error-remove",
  "other-handoff",
  "claim-only",
  "newer-event",
  "newer-receipt",
])(
  "keeps Remove fenced after recovery failure until delivery or failed dismissal (%s)",
  async (mode) => {
    const failed = mode !== "accepted";
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const h = fixture();
    await h.owner.ready;
    const id = h.enqueue();
    let release!: () => void;
    h.holdSigning(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    if (failed)
      h.publish.mockRejectedValue(new PublishRejected("Publish refused"));
    h.save
      .mockImplementationOnce(async () => {})
      .mockRejectedValueOnce(new Error("Recovery disk failure"));
    render(
      createElement(QueuedFollowUps, {
        session: h.session,
        channelId: "chat",
        disabled: false,
        focusComposer() {},
      }),
    );
    try {
      h.queue.sendNow(id);
      await vi.waitFor(() =>
        expect(h.queue.snapshot()[0]?.error).toBe("Recovery disk failure"),
      );
      await followUpStorage(scope).lock(id, async () => {});
      expect(
        (
          screen.getByRole("button", {
            name: "Remove queued message",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
      h.queue.remove(id);
      await followUpStorage(scope).lock(id, async () => {});
      expect(followUpStorage(scope).has(id)).toBe(true);
      // Restoring the row must not clear known Outbox ownership either.
      window.dispatchEvent(new StorageEvent("storage"));
      await followUpStorage(scope).lock(id, async () => {});
      expect(h.queue.snapshot()[0]?.sending).toBe(true);
    } finally {
      release();
    }
    await vi.waitFor(() => expect(h.publish).toHaveBeenCalledOnce());
    if (failed) {
      await vi.waitFor(() =>
        expect(h.owner.outbox.snapshot()[0]?.delivery).toBe("failed"),
      );
      const storage = followUpStorage(scope);
      if (mode === "other-handoff")
        storage.claim("chat", {
          id: "other-row",
          message: "other-event",
          recipients: [agent],
        });
      if (mode === "claim-only")
        storage.claim("chat", { id, recipients: [agent] });
      if (mode === "newer-event")
        storage.claim("chat", {
          id,
          message: "newer-event",
          recipients: [agent],
        });
      if (mode === "newer-receipt") {
        const receipt = h.owner.outbox.snapshot()[0];
        if (!receipt) throw new Error("Missing failed receipt");
        storage.retire("chat");
        Object.assign(h.session, {
          outbox: {
            ...h.owner.outbox,
            recovery: async () => ({
              ...receipt,
              event: { ...receipt.event, id: "f".repeat(64) },
            }),
          },
        });
      }
      const setItem = Storage.prototype.setItem;
      let rejectCleanup = mode.startsWith("storage-error");
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
        this: Storage,
        key,
        value,
      ) {
        if (rejectCleanup && key.includes(`follow-up:${id}`))
          throw new Error("Cleanup disk failure");
        setItem.call(this, key, value);
      });
      await h.owner.outbox.dismiss(
        h.owner.outbox.snapshot()[0]?.event.id ?? "missing",
      );
      await followUpStorage(scope).lockChat("chat", async () => {});
      if (mode === "newer-receipt") {
        expect(storage.isSending(id)).toBe(true);
        expect(h.queue.snapshot()[0]).toMatchObject({
          sending: true,
          deliveryId: "f".repeat(64),
        });
        return;
      }
      if (mode === "newer-event") {
        expect(storage.isSending(id)).toBe(true);
        expect(h.queue.snapshot()[0]?.sending).toBe(true);
        expect(storage.handoff("chat")?.message).toBe("newer-event");
        return;
      }
      if (mode.startsWith("storage-error")) {
        expect(storage.isSending(id)).toBe(true);
        expect(h.queue.snapshot()[0]?.error).toBe(
          "Could not save queued message delivery. Try again.",
        );
        expect(h.queue.snapshot()[0]?.sending).toBe(false);
        await vi.waitFor(() =>
          expect(
            (
              screen.getByRole("button", {
                name: "Remove queued message",
              }) as HTMLButtonElement
            ).disabled,
          ).toBe(false),
        );
        expect(
          screen.getByText(
            "Could not save queued message delivery. Try again.",
          ),
        ).not.toBeNull();
        window.dispatchEvent(new StorageEvent("storage"));
        await storage.lock(id, async () => {});
        expect(h.queue.snapshot()[0]?.sending).toBe(false);
        rejectCleanup = false;
        h.publish.mockResolvedValue(undefined);
        if (mode === "storage-error-remove") {
          h.enqueue({ ...message, text: "Successor" });
          h.finish();
          h.queue.remove(id);
        } else h.queue.sendNow(id);
        await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
        expect(h.send).toHaveBeenCalledTimes(2);
        return;
      }
      if (mode === "other-handoff")
        expect(storage.handoff("chat")).toMatchObject({
          id: "other-row",
          message: "other-event",
        });
      expect(
        (
          screen.getByRole("button", {
            name: "Remove queued message",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
      expect(followUpStorage(scope).isSending(id)).toBe(false);
      window.dispatchEvent(new StorageEvent("storage"));
      await followUpStorage(scope).lock(id, async () => {});
      expect(h.queue.snapshot()[0]?.sending).toBe(false);
      h.publish.mockResolvedValue(undefined);
      h.queue.sendNow(id);
    } else h.queue.sendNow(id);
    await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
    expect(h.send).toHaveBeenCalledTimes(failed ? 2 : 1);
  },
);

it("abandoning a gated resumed reread pauses only its saved rows, not fresh submissions", async () => {
  const id = fixture().enqueue();
  const h = fixture();
  h.finish();
  h.queue.resumeAfter(agent, { original: "chat" });
  let finishRead!: () => void;
  const read = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  const abandoned = read.then(() =>
    h.queue.pauseAfter(agent, { original: "chat" }),
  );
  const fresh = h.enqueue({ ...message, text: "Fresh follow-up" });
  finishRead();
  await abandoned;
  expect(h.queue.snapshot().find((row) => row.id === id)?.restored).toBe(true);
  expect(h.queue.snapshot().find((row) => row.id === fresh)?.restored).not.toBe(
    true,
  );
  h.queue.remove(id);
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  expect(h.send).toHaveBeenCalledOnce();
  expect(h.send.mock.calls[0]?.[1]).toBe("Fresh follow-up");
});

it.each(["together", "after handoff", "later row first"])(
  "coordinates distinct automatic rows with delayed storage notifications (%s)",
  async (order) => {
    const first = fixture();
    const firstId = first.enqueue({ ...message, text: "First" });
    const savedFirst = followUpStorage(scope).load()[0];
    if (!savedFirst) throw new Error("Missing first row");
    // Model two windows reading before either sees the other's save. No storage
    // event is delivered; both records are durable before the turn completes.
    followUpStorage(scope).remove(firstId);
    const second = fixture();
    const secondId = second.enqueue({ ...message, text: "Second" });
    followUpStorage(scope).save({
      ...savedFirst,
      createdAt: savedFirst.createdAt - 1,
    });
    expect(first.queue.snapshot().map((row) => row.id)).toEqual([firstId]);
    expect(second.queue.snapshot().map((row) => row.id)).toEqual([secondId]);
    if (order === "later row first") second.finish();
    first.finish();
    if (order === "after handoff")
      await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
    if (order !== "later row first") second.finish();
    await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
    await followUpStorage(scope).lock(secondId, async () => {});
    expect(first.send).toHaveBeenCalledOnce();
    expect(second.send).not.toHaveBeenCalled();
    expect(followUpStorage(scope).has(secondId)).toBe(true);
    expect(second.queue.snapshot()[0]?.restored).toBe(true);
    second.queue.sendNow(secondId);
    await vi.waitFor(() => expect(second.queue.snapshot()).toEqual([]));
    expect(second.send).toHaveBeenCalledOnce();
  },
);

it("resumes the saved successor after restart during a handed-off turn", async () => {
  const first = fixture();
  first.enqueue({ ...message, text: "First" });
  const secondId = first.enqueue({ ...message, text: "Second" });
  first.finish();
  await vi.waitFor(() => expect(first.send).toHaveBeenCalledOnce());
  await vi.waitFor(() =>
    expect(first.queue.snapshot().map((row) => row.id)).toEqual([secondId]),
  );
  const event = first.send.mock.results[0]?.value as string;
  first.owner.dispose();
  const restarted = fixture();
  restarted.finish();
  restarted.queue.resumeAfter(agent, { [event]: "chat" });
  restarted.work(event, "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send.mock.calls[0]?.[1]).toBe("Second");
});

it("keeps completed handoffs from blocking a fresh queue after restart", async () => {
  const first = fixture();
  first.enqueue();
  first.finish();
  await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
  const event = first.send.mock.results[0]?.value as string;
  first.work(event, "done");
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(followUpStorage(scope).handoff("chat")?.complete).toBe(true);
  first.owner.dispose();
  const restarted = fixture();
  restarted.enqueue({ ...message, text: "New turn follow-up" });
  restarted.finish();
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send).toHaveBeenCalledOnce();
});

it("does not publish when the shared handoff claim cannot be saved", async () => {
  const h = fixture();
  const id = h.enqueue();
  const set = Storage.prototype.setItem;
  const failing = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key.includes("follow-up-handoff:")) throw new Error("Disk full");
      set.call(this, key, value);
    });
  h.finish();
  await vi.waitFor(() =>
    expect(h.queue.snapshot()[0]?.error).toContain(
      "Could not save queued message ordering",
    ),
  );
  expect(h.send).not.toHaveBeenCalled();
  expect(followUpStorage(scope).has(id)).toBe(true);
  failing.mockRestore();
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  expect(h.send).toHaveBeenCalledOnce();
});

it("repairs a failed event claim before recovering the receipt and restarting", async () => {
  const h = fixture();
  const id = h.enqueue({ ...message, text: "First" });
  h.enqueue({ ...message, text: "Second" });
  const set = Storage.prototype.setItem;
  const failing = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key.includes("follow-up-handoff:") && JSON.parse(value).message)
        throw new Error("Event claim failed");
      set.call(this, key, value);
    });
  h.finish();
  await vi.waitFor(() =>
    expect(h.queue.snapshot()[0]?.error).toContain(
      "Could not save queued message ordering",
    ),
  );
  expect(h.send).toHaveBeenCalledOnce();
  failing.mockRestore();
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(followUpStorage(scope).has(id)).toBe(false));
  const event = h.send.mock.results[0]?.value as string;
  expect(followUpStorage(scope).handoff("chat")?.message).toBe(event);
  h.owner.dispose();
  const restarted = fixture();
  restarted.finish();
  restarted.queue.resumeAfter(agent, { [event]: "chat" });
  restarted.work(event, "done");
  await vi.waitFor(() => expect(restarted.queue.snapshot()).toEqual([]));
  expect(restarted.send.mock.calls[0]?.[1]).toBe("Second");
});

it("settles a claim when publication fails synchronously before handoff", async () => {
  const h = fixture();
  const id = h.enqueue();
  h.send.mockImplementationOnce(() => {
    throw new Error("Publish unavailable");
  });
  h.finish();
  await vi.waitFor(() =>
    expect(h.queue.snapshot()[0]?.error).toBe("Publish unavailable"),
  );
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(followUpStorage(scope).handoff("chat")?.complete).toBe(true);
  h.queue.remove(id);
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  const next = fixture();
  next.enqueue({ ...message, text: "Fresh" });
  next.finish();
  await vi.waitFor(() => expect(next.queue.snapshot()).toEqual([]));
  expect(next.send).toHaveBeenCalledOnce();
});

it("settles a newer completed handoff after an older completion write waits for its lock", async () => {
  const h = fixture();
  h.enqueue({ ...message, text: "First" });
  const next = h.enqueue({ ...message, text: "Second" });
  h.finish();
  await vi.waitFor(() =>
    expect(h.queue.snapshot().map((row) => row.id)).toEqual([next]),
  );
  const firstEvent = h.send.mock.results[0]?.value as string;
  const channel = await h.refresh();
  let releaseMembership!: () => void;
  const membership = new Promise<void>((resolve) => {
    releaseMembership = resolve;
  });
  h.refresh.mockImplementationOnce(async () => {
    await membership;
    return channel;
  });
  let releaseRecovery!: () => void;
  const recovery = new Promise<void>((resolve) => {
    releaseRecovery = resolve;
  });
  const recover = vi.fn(
    async (...args: Parameters<typeof h.owner.outbox.recover>) => {
      await h.owner.outbox.recover(...args);
      await recovery;
    },
  );
  Object.assign(h.session, { outbox: { ...h.owner.outbox, recover } });
  h.refresh.mockClear();
  try {
    h.queue.sendNow(next);
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledOnce());
    h.work(firstEvent, "done");
    releaseMembership();
    await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
    const secondEvent = h.send.mock.results[1]?.value as string;
    h.work(secondEvent, "done");
  } finally {
    releaseMembership();
    releaseRecovery();
  }
  await vi.waitFor(() =>
    expect(followUpStorage(scope).handoff("chat")).toMatchObject({
      id: next,
      complete: true,
    }),
  );
});

it("removes a manual send while another row holds the chat lock", async () => {
  const h = fixture();
  const first = h.enqueue({ ...message, text: "First" });
  const second = h.enqueue({ ...message, text: "Second" });
  const channel = await h.refresh();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  h.refresh.mockImplementationOnce(async () => {
    await gate;
    return channel;
  });
  h.refresh.mockClear();
  const locks = vi.spyOn(navigator.locks, "request");
  try {
    h.queue.sendNow(first);
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledOnce());
    h.queue.sendNow(second);
    await vi.waitFor(() =>
      expect(
        locks.mock.calls.filter(([name]) =>
          name.startsWith("buzz-follow-up-chat:"),
        ),
      ).toHaveLength(2),
    );
    h.queue.remove(second);
    await vi.waitFor(() =>
      expect(followUpStorage(scope).has(second)).toBe(false),
    );
  } finally {
    release();
    await followUpStorage(scope).lockChat("chat", async () => {});
    await followUpStorage(scope).lock(second, async () => {});
  }
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  expect(h.send).toHaveBeenCalledOnce();
  expect(h.send.mock.calls[0]?.[1]).toBe("First");
});

it("renders the automatic predecessor pause without another store update", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const h = fixture();
  await h.owner.ready;
  const id = h.enqueue();
  followUpStorage(scope).claim("chat", {
    id: "other-row",
    message: "other-message",
    recipients: [agent],
  });
  render(
    createElement(QueuedFollowUps, {
      session: h.session,
      channelId: "chat",
      disabled: false,
      focusComposer() {},
    }),
  );
  h.finish();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Another window may be handling an earlier queued message",
  );
  await followUpStorage(scope).lock(id, async () => {});
  expect(h.send).not.toHaveBeenCalled();
});

it("settles a resumed handoff without a saved successor before reopening", async () => {
  const event = "e".repeat(64);
  followUpStorage(scope).claim("chat", {
    id: "sent-row",
    message: event,
    recipients: [agent],
  });
  const h = fixture();
  // The old observer's replayed completion cannot finish the resumed request.
  h.observe(event);
  h.finish();
  h.queue.resumeAfter(agent, { [event]: "chat" });
  await Promise.resolve();
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(followUpStorage(scope).handoff("chat")?.complete).not.toBe(true);
  h.work(event, "done");
  await vi.waitFor(() =>
    expect(followUpStorage(scope).handoff("chat")?.complete).toBe(true),
  );
  h.owner.dispose();
  // A later session has no local or observer evidence for the old event.
  const reopened = fixture();
  reopened.enqueue({ ...message, text: "Fresh follow-up" });
  reopened.finish();
  await vi.waitFor(() => expect(reopened.queue.snapshot()).toEqual([]));
  expect(reopened.send).toHaveBeenCalledOnce();
});

it.each(["abandoned", "removed", "revoked"])(
  "retires resumed handoff tracking without a successor when %s",
  async (reason) => {
    const event = "e".repeat(64);
    followUpStorage(scope).claim("chat", {
      id: "sent-row",
      message: event,
      recipients: [agent],
    });
    const h = fixture();
    let removed!: (id: string) => void;
    Object.assign(h.session, {
      channelLifecycle: {
        observeRemoval(listener: (id: string) => void) {
          removed = listener;
          return () => {};
        },
      },
    });
    const deactivate = vi.fn();
    vi.spyOn(h.session.agentActivity, "activate").mockReturnValue(deactivate);
    h.finish();
    h.queue.resumeAfter(agent, { [event]: "chat" });
    await Promise.resolve();
    expect(deactivate).not.toHaveBeenCalled();
    if (reason === "abandoned") h.queue.pauseAfter(agent, { [event]: "chat" });
    else if (reason === "removed") removed("chat");
    else h.roster("ready", false);
    expect(deactivate).toHaveBeenCalledOnce();
    await followUpStorage(scope).lockChat("chat", async () => {});
    expect(followUpStorage(scope).handoff("chat")?.complete).not.toBe(true);
  },
);

it("keeps a restored mixed resume cohort paused when an unarmed request is abandoned", async () => {
  const other = "d".repeat(64);
  fixture().enqueue({ ...message, recipients: [agent, other] });
  const h = fixture();
  h.choices(true, [agent, other]);
  h.finish();
  h.queue.resumeAfter(agent, { original: "chat" });
  h.queue.pauseAfter(other, { unsupported: "chat" });
  h.work("original", "done");
  await followUpStorage(scope).lockChat("chat", async () => {});
  expect(h.queue.snapshot()[0]?.restored).toBe(true);
  expect(h.send).not.toHaveBeenCalled();
});

it.each(["liveness", "owner"])(
  "keeps a restored mixed resume cohort paused when abandonment races the %s check",
  async (check) => {
    const other = "d".repeat(64);
    fixture().enqueue({ ...message, recipients: [agent, other] });
    const h = fixture();
    await h.owner.ready;
    h.choices(true, [agent, other]);
    h.refresh.mockResolvedValue({
      ...(await h.refresh()),
      members: [viewer, agent, other],
    });
    h.finish();
    const storage = followUpStorage(scope);
    storage.claim("chat", {
      id: "earlier-row",
      message: "earlier-request",
      recipients: [agent],
      owner: "closed-window",
    });
    let reached!: () => void;
    const checking = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (check === "liveness") {
      vi.spyOn(navigator.locks, "query").mockImplementation(async () => {
        reached();
        await gate;
        return { held: [], pending: [] };
      });
    } else {
      const request = navigator.locks.request.bind(navigator.locks);
      vi.spyOn(navigator.locks, "request").mockImplementation((...args) => {
        if (args[0].startsWith("buzz-follow-up-window:")) {
          reached();
          return gate.then(() => request(...args));
        }
        return request(...args);
      });
    }
    h.queue.resumeAfter(agent, { original: "chat" });
    h.work("original", "done");
    try {
      await checking;
      h.queue.pauseAfter(other, { unsupported: "chat" });
      expect(h.queue.snapshot()[0]?.restored).toBe(true);
    } finally {
      release();
      await storage.lockChat("chat", async () => {});
    }
    expect(h.queue.snapshot()[0]?.restored).toBe(true);
    expect(h.send).not.toHaveBeenCalled();
  },
);

it.each(["completion", "activity"])(
  "keeps a successor automatic when predecessor %s precedes removal",
  async (evidence) => {
    const first = fixture();
    const id = first.enqueue();
    const second = fixture();
    cleanup.push(second.queue.subscribe(() => {}));
    second.enqueue({ ...message, text: "Second" });
    // Hold the second window busy until it receives the removal notification.
    first.queue.sendNow(id);
    await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
    const event = first.send.mock.results[0]?.value as string;
    if (evidence === "completion") {
      first.work(event, "done");
      await followUpStorage(scope).lockChat("chat", async () => {});
    } else second.work(event, "done");
    window.dispatchEvent(new StorageEvent("storage"));
    expect(second.queue.snapshot()[0]?.restored).not.toBe(true);
    second.finish();
    await vi.waitFor(() => expect(second.send).toHaveBeenCalledOnce());
  },
);

it.each(["completion", "activity"])(
  "pauses successors when %s belongs to an older handoff",
  async (evidence) => {
    const first = fixture();
    const completed = first.enqueue({ ...message, text: "A" });
    first.queue.sendNow(completed);
    await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
    const event = first.send.mock.results[0]?.value as string;
    if (evidence === "completion") {
      first.work(event, "done");
      await followUpStorage(scope).lockChat("chat", async () => {});
    }
    const observer = fixture();
    cleanup.push(observer.queue.subscribe(() => {}));
    if (evidence === "activity") observer.work(event, "done");
    const predecessor = observer.enqueue({ ...message, text: "B" });
    const successor = observer.enqueue({ ...message, text: "C" });
    const remover = fixture();
    remover.queue.remove(predecessor);
    await vi.waitFor(() =>
      expect(followUpStorage(scope).has(predecessor)).toBe(false),
    );
    window.dispatchEvent(new StorageEvent("storage"));
    expect(observer.queue.snapshot()).toMatchObject([
      { id: successor, restored: true, predecessorRemoved: true },
    ]);
    observer.finish();
    await followUpStorage(scope).lock(successor, async () => {});
    expect(observer.send).not.toHaveBeenCalled();
    observer.queue.sendNow(successor);
    await vi.waitFor(() => expect(observer.send).toHaveBeenCalledOnce());
  },
);

it("requires completion for every coalesced removed predecessor", async () => {
  const observer = fixture();
  cleanup.push(observer.queue.subscribe(() => {}));
  const unknown = observer.enqueue({ ...message, text: "B" });
  const completed = observer.enqueue({ ...message, text: "C" });
  const successor = observer.enqueue({ ...message, text: "D" });
  const storage = followUpStorage(scope);
  storage.claim("chat", { id: completed, recipients: [agent], complete: true });
  storage.remove(unknown);
  storage.remove(completed);
  window.dispatchEvent(new StorageEvent("storage"));
  expect(observer.queue.snapshot()).toMatchObject([
    { id: successor, restored: true, predecessorRemoved: true },
  ]);
  observer.finish();
  await storage.lock(successor, async () => {});
  expect(observer.send).not.toHaveBeenCalled();
});

it.each([false, true])(
  "drains fresh rows after an interrupted handoff is abandoned (resumed: %s)",
  async (resumed) => {
    const event = "e".repeat(64);
    followUpStorage(scope).claim("chat", {
      id: "old",
      message: event,
      recipients: [agent],
    });
    const h = fixture();
    if (resumed) h.queue.resumeAfter(agent, { [event]: "chat" });
    h.queue.pauseAfter(agent, { [event]: "chat" });
    await followUpStorage(scope).lockChat("chat", async () => {});
    h.enqueue();
    h.finish();
    await vi.waitFor(() => expect(h.send).toHaveBeenCalledOnce());
  },
);

it.each([false, true])(
  "does not let a closed window's incomplete handoff pause fresh rows (receipt retry: %s)",
  async (retry) => {
    const first = fixture();
    const id = first.enqueue();
    const set = Storage.prototype.setItem;
    const failing = retry
      ? vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
          this: Storage,
          key,
          value,
        ) {
          if (key.includes("follow-up-handoff:") && JSON.parse(value).message)
            throw new Error("Event claim failed");
          set.call(this, key, value);
        })
      : undefined;
    first.finish();
    if (failing) {
      await vi.waitFor(() =>
        expect(first.queue.snapshot()[0]?.error).toBeTruthy(),
      );
      failing.mockRestore();
      first.queue.sendNow(id);
    }
    await vi.waitFor(() => expect(first.queue.snapshot()).toEqual([]));
    first.owner.dispose();
    // A closed document releases its Web Locks, even after a crash.
    vi.spyOn(navigator.locks, "query").mockResolvedValue({
      held: [],
      pending: [],
    });
    const next = fixture();
    next.enqueue();
    next.finish();
    await vi.waitFor(() => expect(next.send).toHaveBeenCalledOnce());
  },
);

it("keeps cross-window Remove fenced by a receipt absent from the observer snapshot", async () => {
  const first = fixture();
  await first.owner.ready;
  const id = first.enqueue();
  const second = fixture();
  await second.owner.ready;
  cleanup.push(second.queue.subscribe(() => {}));
  let release!: () => void;
  first.holdSigning(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  first.save
    .mockImplementationOnce(async (value) => {
      journals.set(scope, structuredClone(value));
    })
    .mockRejectedValueOnce(new Error("Recovery disk failure"));
  try {
    first.queue.sendNow(id);
    await vi.waitFor(() =>
      expect(first.queue.snapshot()[0]?.error).toBe("Recovery disk failure"),
    );
    window.dispatchEvent(new StorageEvent("storage"));
    await followUpStorage(scope).lock(id, async () => {});
    expect(second.queue.snapshot()[0]?.sending).toBe(true);
    second.queue.remove(id);
    await followUpStorage(scope).lock(id, async () => {});
    expect(followUpStorage(scope).has(id)).toBe(true);
  } finally {
    release();
  }
  await vi.waitFor(() => expect(first.publish).toHaveBeenCalledOnce());
});

it.each([false, true])(
  "keeps another window behind a resumed handoff after original owner exits (partial abandonment: %s)",
  async (abandon) => {
    const other = "d".repeat(64);
    const event = "e".repeat(64);
    followUpStorage(scope).claim("chat", {
      id: "old",
      message: event,
      recipients: [agent, other],
      owner: "closed-window",
    });
    const recovering = fixture();
    recovering.queue.resumeAfter(agent, { [event]: "chat" });
    if (abandon) recovering.queue.pauseAfter(other, { [event]: "chat" });
    await followUpStorage(scope).lockChat("chat", async () => {});
    const next = fixture();
    next.enqueue();
    next.finish();
    await followUpStorage(scope).lockChat("chat", async () => {});
    expect(next.send).not.toHaveBeenCalled();
    expect(next.queue.snapshot()[0]?.restored).toBe(true);
    expect(followUpStorage(scope).handoff("chat")?.recipients).toContain(agent);
    if (abandon) {
      recovering.work(event, "done");
      await followUpStorage(scope).lockChat("chat", async () => {});
      expect(followUpStorage(scope).handoff("chat")?.complete).toBe(true);
    }
  },
);

it.each(["send", "storage", "after-lookup"])(
  "revalidates a stale hydrated failed receipt after another window dismisses it (%s)",
  async (trigger) => {
    const first = fixture(scope, [], true);
    await first.owner.ready;
    const id = first.enqueue();
    const event = finalizeEvent(
      {
        kind: 9,
        created_at: 1,
        content: message.text,
        tags: [
          ["h", "chat"],
          ["p", agent],
        ],
      },
      secret,
    );
    followUpStorage(scope).sending(id, true);
    const dismissing = fixture(
      scope,
      [
        {
          event,
          signed: event,
          recovery: followUpRecovery(id),
          delivery: "failed",
        },
      ],
      true,
    );
    const stale = fixture(scope, [], true);
    cleanup.push(stale.queue.subscribe(() => {}));
    await Promise.all([dismissing.owner.ready, stale.owner.ready]);
    const old = stale.owner.outbox.snapshot()[0];
    if (!old) throw new Error("Missing failed receipt");
    await followUpStorage(scope).lock(id, async () => {});
    expect(stale.queue.snapshot()[0]?.deliveryId).toBe(old.event.id);
    if (trigger === "after-lookup") {
      let reached!: () => void;
      const adopting = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      Object.assign(stale.session, {
        outbox: {
          ...stale.owner.outbox,
          recover: async (
            ...args: Parameters<typeof stale.owner.outbox.recover>
          ) => {
            reached();
            await gate;
            return stale.owner.outbox.recover(...args);
          },
        },
      });
      stale.queue.sendNow(id);
      await adopting;
      await dismissing.owner.outbox.dismiss(old.event.id);
      release();
      await followUpStorage(scope).lockChat("chat", async () => {});
      expect(followUpStorage(scope).has(id)).toBe(true);
      expect(stale.publish).not.toHaveBeenCalled();
      Object.assign(stale.session, { outbox: stale.owner.outbox });
    } else await dismissing.owner.outbox.dismiss(old.event.id);
    await followUpStorage(scope).lockChat("chat", async () => {});
    expect(journals.get(scope)).toEqual([]);
    expect(stale.owner.outbox.snapshot()[0]?.event.id).toBe(old.event.id);
    if (trigger === "storage") {
      window.dispatchEvent(new StorageEvent("storage"));
      await followUpStorage(scope).lock(id, async () => {});
      await vi.waitFor(() =>
        expect(stale.queue.snapshot()[0]?.deliveryId).toBeUndefined(),
      );
      expect(stale.queue.snapshot()[0]?.sending).toBe(false);
    }
    stale.queue.sendNow(id);
    await vi.waitFor(() => expect(stale.publish).toHaveBeenCalledOnce());
    expect(stale.send).toHaveBeenCalledOnce();
    expect(
      stale.owner.outbox
        .snapshot()
        .some((item) => item.event.id === old.event.id),
    ).toBe(false);
    await vi.waitFor(() => expect(stale.queue.snapshot()).toEqual([]));
    expect(followUpStorage(scope).has(id)).toBe(false);
    expect(
      journals
        .get(scope)
        ?.some(
          (item) =>
            item.event.content === message.text &&
            item.event.id !== old.event.id,
        ),
    ).toBe(true);
    if (trigger === "after-lookup") {
      const replacement = stale.send.mock.results[0]?.value as string;
      expect(replacement).not.toBe(old.event.id);
      stale.enqueue({ ...message, text: "Successor" });
      stale.finish();
      stale.work(replacement, "done");
      await vi.waitFor(() => expect(stale.send).toHaveBeenCalledTimes(2));
      expect(stale.send.mock.calls[1]?.[1]).toBe("Successor");
      await vi.waitFor(() => expect(stale.queue.snapshot()).toEqual([]));
    }
  },
);

it("durably adopts a locally owned failed receipt after another window dismisses it", async () => {
  const h = fixture(scope, [], true);
  await h.owner.ready;
  const id = h.enqueue();
  let release!: () => void;
  h.holdSigning(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  h.publish.mockRejectedValue(new PublishRejected("Refused"));
  h.save
    .mockImplementationOnce(async () => {})
    .mockRejectedValueOnce(new Error("Recovery disk failure"));
  h.queue.sendNow(id);
  try {
    await vi.waitFor(() =>
      expect(h.queue.snapshot()[0]?.error).toBe("Recovery disk failure"),
    );
  } finally {
    release();
  }
  await vi.waitFor(() =>
    expect(journals.get(scope)?.[0]?.delivery).toBe("failed"),
  );
  const receipt = h.owner.outbox.snapshot()[0];
  if (!receipt) throw new Error("Missing receipt");
  const peer = fixture(scope, [], true);
  await peer.owner.ready;
  await peer.owner.outbox.dismiss(receipt.event.id);
  expect(journals.get(scope)).toEqual([]);
  h.queue.sendNow(id);
  await vi.waitFor(() => expect(h.queue.snapshot()).toEqual([]));
  expect(followUpStorage(scope).has(id)).toBe(false);
  expect(journals.get(scope)?.[0]).toMatchObject({
    event: { id: receipt.event.id },
    recovery: followUpRecovery(id),
  });
  const reloaded = fixture(scope, [], true);
  await reloaded.owner.ready;
  expect(reloaded.owner.outbox.snapshot()[0]).toMatchObject({
    event: { id: receipt.event.id },
    recovery: followUpRecovery(id),
  });
  expect(h.send).toHaveBeenCalledOnce();
});

it("edits durable text in place and publishes that text from another window", async () => {
  const first = fixture();
  const id = first.enqueue(structuredClone(message));
  const second = fixture();
  cleanup.push(second.queue.subscribe(() => {}));
  const before = followUpStorage(scope).load()[0];
  const edit = first.queue.edit(id);
  await edit.save("Updated queued request");
  expect(followUpStorage(scope).load()[0]).toEqual({
    ...before,
    text: "Updated queued request",
  });
  second.queue.sendNow(id);
  await vi.waitFor(() => expect(second.send).toHaveBeenCalledOnce());
  expect(second.send.mock.calls[0]?.[1]).toBe("Updated queued request");
});

it("saves only the chips an edit kept, and ignores chips an older build's edit left behind", async () => {
  const folder = {
    kind: "folder" as const,
    id: "/example/repos/notes",
    label: "notes",
  };
  const plan = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Hidden notes",
  };
  const first = fixture();
  const id = first.enqueue({
    ...structuredClone(message),
    text: `${folder.id} Launch plan`,
    tokens: [folder, plan],
  });
  // Another window loaded the message before the edits.
  const second = fixture();
  cleanup.push(first.queue.subscribe(() => {}));
  cleanup.push(second.queue.subscribe(() => {}));
  await first.queue.edit(id).save(`${folder.id} only`, [folder]);
  window.dispatchEvent(new StorageEvent("storage"));
  expect(followUpStorage(scope).load()[0]?.tokens).toEqual([folder]);
  // An edit the message could no longer send with its chips is refused.
  const long = first.queue.edit(id);
  await expect(
    long.save(`${folder.id} ${"x".repeat(40_000)}`, [folder]),
  ).rejects.toThrow("too large to send together");
  long.cancel();
  // Chips another window removed without changing the text stay removed.
  const stale = first.queue.edit(id);
  await second.queue.edit(id).save(`${folder.id} only`);
  await expect(stale.save(`${folder.id} only`, [folder])).rejects.toThrow(
    "changed in another window",
  );
  stale.cancel();
  window.dispatchEvent(new StorageEvent("storage"));
  await first.queue.edit(id).save(`${folder.id} again`, [folder]);
  expect(followUpStorage(scope).load()[0]?.tokens).toEqual([folder]);
  // An older build edits the text and keeps every other field, chips too.
  const key = `follow-up:${id}`;
  const saved = readView<Record<string, unknown>>(scope, key, {});
  writeView(scope, key, { ...saved, text: "nothing left" });
  expect(followUpStorage(scope).load()[0]).not.toHaveProperty("tokens");
  second.queue.sendNow(id);
  await vi.waitFor(() => expect(second.publish).toHaveBeenCalledOnce());
  const [event] = second.publish.mock.calls[0] as unknown as [
    { tags: string[][] },
  ];
  expect(event.tags.some(([name]) => name === "buzz-tokens-v1")).toBe(false);
});

it("loads a queued message whose chips fit only the limit older builds wrote with", () => {
  // Quotes double when the tag is escaped into the signed event.
  const plans = ["a", "b"].map((id) => ({
    kind: "plugin" as const,
    id,
    label: `Plan ${id}`,
    owner: "example/plans",
    context: '"'.repeat(3_900),
  }));
  const id = "older-large";
  writeView(scope, `follow-up:${id}`, {
    ...structuredClone(message),
    text: "Ship Plan a and Plan b",
    tokens: plans,
    id,
    createdAt: 1,
  });
  expect(followUpStorage(scope).load()[0]?.tokens).toEqual(plans);
  // It can't send with them, but it can still be edited or removed.
  expect(() => messageTokenTags(plans)).toThrow("too large");
});

it("keeps the chips of a queued message an older build saved", () => {
  const plan = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Hidden notes",
  };
  const id = "older";
  writeView(scope, `follow-up:${id}`, {
    ...structuredClone(message),
    text: "Ship the Launch plan",
    tokens: [plan],
    id,
    createdAt: 1,
  });
  expect(followUpStorage(scope).load()[0]?.tokens).toEqual([plan]);
});

it("keeps a held row's chips bound to its text", () => {
  const plan = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Hidden notes",
  };
  const id = fixture().enqueue({
    ...structuredClone(message),
    text: "Ship the Launch plan",
    tokens: [plan],
  });
  const storage = followUpStorage(scope);
  const key = `follow-up:${id}`;
  const digest = readView<Record<string, unknown>>(scope, key, {}).tokensText;
  expect(digest).toEqual(expect.any(String));
  // Holding and sending a row keep the fingerprint of the text it was saved with.
  storage.hold(id);
  storage.sending(id, true);
  storage.sending(id, false);
  expect(readView<Record<string, unknown>>(scope, key, {})).toMatchObject({
    held: true,
    tokensText: digest,
  });
  expect(storage.load()[0]).toMatchObject({ held: true, tokens: [plan] });
  // An older build edits the held row's text: the chips no longer match it.
  const saved = readView<Record<string, unknown>>(scope, key, {});
  writeView(scope, key, { ...saved, text: "nothing left" });
  expect(storage.load()[0]).toMatchObject({ held: true, text: "nothing left" });
  expect(storage.load()[0]).not.toHaveProperty("tokens");
});

it("keeps the original text after cancelling and rejects a stale edit", async () => {
  const first = fixture();
  const id = first.enqueue(structuredClone(message));
  const cancelled = first.queue.edit(id);
  cancelled.cancel();
  await expect(cancelled.save("Discarded")).rejects.toThrow(
    "no longer available",
  );
  expect(followUpStorage(scope).load()[0]?.text).toBe(message.text);
  const second = fixture();
  const edit = first.queue.edit(id);
  const otherEdit = second.queue.edit(id);
  await otherEdit.save("Other window edit");
  await expect(edit.save("My stale edit")).rejects.toThrow(
    "changed in another window",
  );
  expect(followUpStorage(scope).load()[0]?.text).toBe("Other window edit");
  edit.cancel();
});

it("does not resurrect a removed queued message when saving an edit", async () => {
  const h = fixture();
  const id = h.enqueue(structuredClone(message));
  const edit = h.queue.edit(id);
  followUpStorage(scope).remove(id);
  await expect(edit.save("Keep my draft")).rejects.toThrow("sent or removed");
  expect(followUpStorage(scope).has(id)).toBe(false);
  edit.cancel();
});

it("keeps an edit open on blank text or storage failure", async () => {
  const h = fixture();
  const id = h.enqueue(structuredClone(message));
  const edit = h.queue.edit(id);
  await expect(edit.save("  ")).rejects.toThrow("Enter a message");
  const original = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Disk full");
  });
  await expect(edit.save("Changed")).rejects.toThrow("Could not save");
  expect(h.queue.snapshot()[0]?.text).toBe(message.text);
  Storage.prototype.setItem = original;
  await edit.save("Changed");
  expect(h.queue.snapshot()[0]?.text).toBe("Changed");
});

it("holds automatic release while editing, then sends the saved text", async () => {
  const h = fixture();
  const id = h.enqueue(structuredClone(message));
  const edit = h.queue.edit(id);
  h.finish();
  // Drain the same locks automatic release uses before asserting it was held.
  const storage = followUpStorage(scope);
  await storage.lockChat("chat", () => storage.lock(id, async () => {}));
  expect(h.send).not.toHaveBeenCalled();
  await edit.save("Saved before release");
  await vi.waitFor(() => expect(h.send).toHaveBeenCalledOnce());
  expect(h.send.mock.calls[0]?.[1]).toBe("Saved before release");
});

it("resolves queued agent mentions before publishing its snapshot with recovery", async () => {
  const h = fixture();
  const reference = {
    version: 1 as const,
    origin: "https://relay.example",
    channelId: "source",
    id: "c".repeat(64),
  };
  const saved = {
    ...message,
    forward: reference,
    id: "queued-forward",
    createdAt: 1,
  };
  followUpStorage(scope).save(saved);
  expect(followUpStorage(scope).load()[0]?.forward).toEqual(reference);
  const forward = vi
    .spyOn(h.session.messages, "forward")
    .mockReturnValue("forward-id");
  const row = {
    id: reference.id,
    channelId: "source",
    authorId: viewer,
    createdAt: 1,
    content: "Hello @Local Agent",
    mentions: [agent],
    participants: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
  };
  Object.assign(h.session, {
    profiles: { snapshot: () => new Map() },
    agentLibrary: {
      snapshot: () => ({
        identities: [{ pubkey: agent, name: "Local Agent" }],
      }),
    },
    thread: () => ({
      snapshot: () => ({
        status: "ready",
        targetStatus: "ready",
        target: row,
        replies: [],
        canLoadMore: false,
      }),
      subscribe: () => () => {},
      refresh: async () => {},
      dispose() {},
    }),
  });
  vi.spyOn(h.session.messages, "forwardProblem").mockReturnValue(undefined);
  const entry = followUpMessage(h.session, saved);
  await entry.beforeRelease();
  const recovery = followUpRecovery(saved.id);
  expect(entry.publish(recovery)).toBe("forward-id");
  expect(forward).toHaveBeenCalledWith(
    "chat",
    { ...row, mentionLabels: [{ id: agent, names: ["Local Agent"] }] },
    viewer.slice(0, 10),
    message.text,
    recovery,
    {
      mentions: message.recipients,
      attachments: [],
      references: [],
      picks: message.picks,
    },
  );
  expect(h.send).not.toHaveBeenCalled();
});

it("allows clearing a queued forward note and labels the remaining content", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const h = fixture();
  const forward = {
    version: 1 as const,
    origin: "https://relay.example",
    channelId: "source",
    id: "c".repeat(64),
  };
  const id = h.enqueue({ ...structuredClone(message), forward });
  await h.queue.edit(id).save("");
  expect(followUpStorage(scope).load()[0]).toMatchObject({ text: "", forward });
  render(
    createElement(QueuedFollowUps, {
      session: h.session,
      channelId: "chat",
      disabled: false,
      focusComposer() {},
    }),
  );
  expect(screen.getAllByText("Forwarded message").length).toBeGreaterThan(0);
});
