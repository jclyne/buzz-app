/** Test support: a relay that serves `/buzz/v1` from scripted answers, and
 * the wire rows it returns. */

import type { ActivityApiHost } from "./activity-api";
import {
  createActivityStore,
  type ActivityStore,
  type ActivityStoreOptions,
} from "./activity-store";
import type { ActivityFlagStorage, ActivityStorage } from "./activity-storage";

export const CHANNEL = "a5f83450-f4a9-41a6-8190-73d99d534a8e";
export const DM = "0d1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
export const ROOT = "d".repeat(64);
export const OTHER = "6".repeat(64);
export const ME = "8".repeat(64);
export const hex = (digit: string) => digit.repeat(64);

type WireRow = Record<string, unknown>;

export function conversationRow(
  id: string,
  fields: Partial<{
    kind: string;
    unread: boolean;
    muted: boolean;
    preview: string;
    /** The preview message's author and time. */
    author: string;
    createdAt: number;
  }> = {},
): WireRow {
  return {
    kind: fields.kind ?? "channel",
    id,
    channel_id: id,
    at: 1796742805,
    preview: {
      id: fields.preview ?? hex("a"),
      pubkey: fields.author ?? OTHER,
      created_at: fields.createdAt ?? 1796742805,
    },
    unread: fields.unread ?? true,
    state: fields.muted ? "muted" : "default",
  };
}

export function threadRow(
  root: string,
  channel: string,
  fields: Partial<{ unread: boolean; preview: string }> = {},
): WireRow {
  return {
    kind: "thread",
    id: root,
    channel_id: channel,
    root_id: root,
    at: 1796742805,
    preview: {
      id: fields.preview ?? hex("b"),
      pubkey: OTHER,
      created_at: 1796742805,
    },
    unread: fields.unread ?? true,
    state: "default",
  };
}

export const totals = (
  fields: Partial<
    Record<"channel" | "dm" | "solo" | "thread" | "mention", number>
  > = {},
) => ({ channel: 0, dm: 0, solo: 0, thread: 0, mention: 0, ...fields });

type Answer = Readonly<{
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}>;
export type Sent = Readonly<{ path: string; body: unknown }>;

/** Answers each request with the next scripted answer for its kind (`read`
 * or `write`); a missing answer is a 500. `sent` logs every request. */
export function scriptedRelay() {
  const sent: Sent[] = [];
  const answers = { read: [] as Answer[], write: [] as Answer[] };
  const host: ActivityApiHost = {
    async request(path, body) {
      sent.push({ path, body });
      const answer = answers[body === undefined ? "read" : "write"].shift();
      return new Response(JSON.stringify(answer?.body ?? {}), {
        status: answer ? (answer.status ?? 200) : 500,
        headers: answer?.headers ?? {},
      });
    },
  };
  return {
    host,
    sent,
    read(body: unknown, extra: Omit<Answer, "body"> = {}) {
      answers.read.push({ ...extra, body });
    },
    write(body: unknown, extra: Omit<Answer, "body"> = {}) {
      answers.write.push({ ...extra, body });
    },
    writes: () => sent.filter((request) => request.body !== undefined),
    reads: () => sent.filter((request) => request.body === undefined),
  };
}

/** Writes this many outcomes, each `applied`, with these rows. */
export const applied = (count: number, rows: WireRow[] = []) => ({
  outcomes: Array.from({ length: count }, () => "applied"),
  rows,
});

export function memoryStorage(
  initial?: unknown,
  initialFlags?: unknown,
  initialQueue?: unknown,
): ActivityStorage & {
  value: unknown;
  flagValue: unknown;
  queueValue: unknown;
  flags: ActivityFlagStorage;
  queue: ActivityFlagStorage;
} {
  const storage = {
    value: initial,
    flagValue: initialFlags,
    queueValue: initialQueue,
    load: () => storage.value,
    save: (value: unknown) => {
      storage.value = JSON.parse(JSON.stringify(value));
      return true;
    },
    clear: () => {
      storage.value = undefined;
    },
    flags: {
      load: () => storage.flagValue,
      save: (value: unknown) => {
        storage.flagValue = JSON.parse(JSON.stringify(value));
        return true;
      },
    },
    queue: {
      load: () => storage.queueValue,
      save: (value: unknown) => {
        storage.queueValue = JSON.parse(JSON.stringify(value));
        return true;
      },
    },
  };
  return storage;
}

export const firstPage = (
  rows: unknown[],
  extra: Record<string, unknown> = {},
) => ({
  rows,
  totals: totals({ channel: 1, thread: 1 }),
  next: null,
  marker: "100.5",
  ...extra,
});

/** Holds every write until `release`; `waiting` says one is held. */
export function holdWrites(relay: ReturnType<typeof scriptedRelay>) {
  const request = relay.host.request;
  const held: (() => void)[] = [];
  relay.host.request = async (path, body, signal) => {
    if (body !== undefined) await new Promise<void>((go) => held.push(go));
    return request(path, body, signal);
  };
  return {
    waiting: () => held.length > 0,
    release: () => {
      for (const go of held.splice(0)) go();
    },
  };
}

export const markUnread = {
  type: "mark_unread",
  target: { channelId: CHANNEL },
} as const;

const stores = new Set<ActivityStore>();

/** A store `disposeStores` disposes, so its retry timers stop with the test. */
export function createTestStore(options: ActivityStoreOptions) {
  const store = createActivityStore({
    writeCoalesceMs: 0,
    postWriteSyncDebounceMs: 0,
    ...options,
  });
  stores.add(store);
  return store;
}

/** Disposes every store `createTestStore` made; call it after each test. */
export function disposeStores() {
  for (const store of stores) store.dispose();
  stores.clear();
}

/** A store over a scripted relay that serves `rows` as its first page, with
 * the carryover settled, so marks go out. */
export function loaded(
  rows: unknown[] = [conversationRow(CHANNEL), threadRow(ROOT, CHANNEL)],
  options: { carried?: boolean; nipRsSettled?: boolean } = {
    carried: true,
    nipRsSettled: true,
  },
) {
  const relay = scriptedRelay();
  const storage = memoryStorage();
  relay.read(firstPage(rows));
  const store = createTestStore({
    host: relay.host,
    storage,
    ...options,
  });
  return { relay, storage, store };
}
