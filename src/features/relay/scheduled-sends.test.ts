// @vitest-environment jsdom
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type EventTemplate,
} from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReadFilter, RelayEvent } from "./events";
import type { OwnFilter, OwnSink } from "./live";
import { PublishRejected } from "./outbox";
import {
  SCHEDULE_KIND,
  SCHEDULE_STATUS_KIND,
  SCHEDULED_SEND_EXTENSION,
  ScheduleConflict,
  ScheduleEnded,
  ScheduleUnconfirmed,
  createScheduledSends,
  deviceScheduledSends,
  isScheduledSendQuery,
  openScheduledInstruction,
  scheduledSendLimits,
  validScheduleInstructionTemplate,
  type ScheduledSendLimits,
  type ScheduledSendsStorage,
} from "./scheduled-sends";
import { mentionsScheduledSendKind } from "./scheduled-sends-protocol";

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

const authorSk = generateSecretKey();
const authorPk = getPublicKey(authorSk);
const relaySk = generateSecretKey();
const relayPk = getPublicKey(relaySk);
const otherSk = generateSecretKey();
const otherPk = getPublicKey(otherSk);

const signAs = (sk: Uint8Array, template: EventTemplate): RelayEvent =>
  finalizeEvent(template, sk);

const nowSec = () => Math.floor(Date.now() / 1000);

function validNip11(
  overrides: Partial<{
    self: unknown;
    supported_extensions: unknown;
    send_later: unknown;
    limitation: unknown;
  }> = {},
): Record<string, unknown> {
  return {
    self: relayPk,
    supported_extensions: [SCHEDULED_SEND_EXTENSION],
    limitation: { max_limit: 200 },
    send_later: {
      v: 1,
      accepting: true,
      kinds: [9],
      limitation: {
        max_not_before_delta: 120 * 86_400,
        max_pending: 100,
        release_window: 900,
        text_retention: 604_800,
        status_retention: 2_592_000,
        max_content_len: 393_216,
      },
    },
    ...overrides,
  };
}

function memoryStorage(initial: unknown = null): ScheduledSendsStorage & {
  value: unknown;
} {
  let value = initial;
  return {
    get value() {
      return value;
    },
    set value(next: unknown) {
      value = next;
    },
    read: () => (value === null ? null : structuredClone(value)),
    write: (next) => {
      value = next === null ? null : structuredClone(next);
      return true;
    },
  };
}

function requireLimits(info = validNip11()): ScheduledSendLimits {
  const limits = scheduledSendLimits(info);
  if (!limits) throw new Error("Expected valid NIP-SL limits");
  return limits;
}

function makeHarness(
  options: {
    limits?: ScheduledSendLimits;
    readLimits?: (
      signal: AbortSignal,
    ) => Promise<ScheduledSendLimits | undefined>;
    saved?: ScheduledSendsStorage;
    sign?: (template: EventTemplate) => Promise<RelayEvent>;
    publish?: (event: RelayEvent) => Promise<unknown>;
    query?: (filters: ReadFilter[]) => Promise<RelayEvent[]>;
    follow?: (
      filters: readonly OwnFilter[],
      sink: OwnSink,
    ) => (() => void) | undefined;
  } = {},
) {
  const limits = options.limits ?? requireLimits();
  const storedInstructions = new Map<string, RelayEvent>();
  const storedStatuses = new Map<string, RelayEvent>();
  const releasedMessages = new Map<string, RelayEvent>();
  const published: RelayEvent[] = [];
  const sinks = new Set<OwnSink>();
  let followOpens = 0;
  let followCloses = 0;
  const controller = new AbortController();

  const saved = options.saved ?? memoryStorage();
  const queryFn =
    options.query ??
    (async (filters: ReadFilter[]) => {
      const out: RelayEvent[] = [];
      for (const f of filters) {
        if (f.ids?.length) {
          for (const id of f.ids) {
            const found = releasedMessages.get(id);
            if (found) out.push(found);
          }
        }
        if (f.kinds?.includes(SCHEDULE_KIND)) {
          for (const [d, ev] of storedInstructions) {
            if (!f["#d"] || f["#d"].includes(d)) out.push(ev);
          }
        }
        if (f.kinds?.includes(SCHEDULE_STATUS_KIND)) {
          for (const [d, ev] of storedStatuses) {
            if (!f["#d"] || f["#d"].includes(d)) out.push(ev);
          }
        }
      }
      return out;
    });

  const publishFn =
    options.publish ??
    (async (event: RelayEvent) => {
      published.push(event);
      const d = event.tags.find(([k]) => k === "d")?.[1];
      if (d) storedInstructions.set(d, event);
    });

  const client = createScheduledSends({
    viewer: authorPk,
    limits,
    ...(options.readLimits ? { readLimits: options.readLimits } : {}),
    sign: options.sign ?? (async (template) => signAs(authorSk, template)),
    query: (filters) => queryFn(filters),
    follow:
      options.follow ??
      ((_filters: readonly OwnFilter[], sink: OwnSink) => {
        followOpens++;
        sinks.add(sink);
        queueMicrotask(() => sink.eose());
        return () => {
          if (sinks.delete(sink)) followCloses++;
        };
      }),
    publish: (event) => publishFn(event),
    saved,
    signal: controller.signal,
  });

  return {
    client,
    limits,
    storedInstructions,
    storedStatuses,
    releasedMessages,
    published,
    sinks,
    saved,
    abort: () => controller.abort(),
    followStats: () => ({
      opens: followOpens,
      closes: followCloses,
      active: sinks.size,
    }),
    emitLive: (event: RelayEvent) => {
      for (const sink of sinks) sink.event(event);
    },
  };
}

function makeInner(sk: Uint8Array, at: number, content: string): RelayEvent {
  return signAs(sk, {
    kind: 9,
    created_at: at,
    content,
    tags: [["h", "c1"]],
  });
}

function makeInstruction(
  sk: Uint8Array,
  d: string,
  generation: number,
  inner: RelayEvent,
): RelayEvent {
  return signAs(sk, {
    kind: SCHEDULE_KIND,
    created_at: nowSec(),
    content: JSON.stringify(inner),
    tags: [
      ["d", d],
      ["not_before", String(inner.created_at)],
      ["generation", String(generation)],
      ["alt", "Scheduled message"],
    ],
  });
}

function makeStatus(
  sk: Uint8Array,
  scheduleId: string,
  status: "sent" | "failed" | "missed" | "cancelled",
  extra: {
    generation?: number;
    e?: string;
    reason?: string;
    createdAt?: number;
  } = {},
): RelayEvent {
  const tags: string[][] = [
    ["d", `${authorPk}:${scheduleId}`],
    ["p", authorPk],
    ["status", status],
    ["generation", String(extra.generation ?? 1)],
  ];
  if (extra.e) tags.push(["e", extra.e]);
  if (extra.reason) tags.push(["reason", extra.reason]);
  tags.push(["expiration", String((extra.createdAt ?? nowSec()) + 2_592_000)]);
  return signAs(sk, {
    kind: SCHEDULE_STATUS_KIND,
    created_at: extra.createdAt ?? nowSec(),
    content: "",
    tags,
  });
}

describe("NIP-SL descriptor & plaintext wire contract", () => {
  it("accepts a complete v1 send_later descriptor with self and rejects legacy or incomplete ones", () => {
    const limits = scheduledSendLimits(validNip11());
    expect(limits).toEqual({
      accepting: true,
      maxAhead: 120 * 86_400,
      maxPending: 100,
      window: 900,
      textRetention: 604_800,
      statusRetention: 2_592_000,
      // 2 * max_pending instructions must fit one 16 MiB complete read.
      maxContentLen: 41_431,
      maxLimit: 200,
      relaySelf: relayPk,
    });
    const sized = (max_pending: number, max_content_len: number) => {
      const later = validNip11().send_later as {
        limitation: Record<string, number>;
      };
      return scheduledSendLimits(
        validNip11({
          limitation: { max_limit: 2 * max_pending },
          send_later: {
            ...later,
            limitation: { ...later.limitation, max_pending, max_content_len },
          },
        }),
      );
    };
    expect(sized(100, 4096)?.maxContentLen).toBe(4096);
    expect(sized(8192, 393_216)).toBeUndefined();

    // Legacy pre-rename extension / field names must be rejected.
    expect(
      scheduledSendLimits({
        ...validNip11(),
        supported_extensions: ["buzz-scheduled-send"],
      }),
    ).toBeUndefined();
    expect(
      scheduledSendLimits({
        self: relayPk,
        supported_extensions: [SCHEDULED_SEND_EXTENSION],
        limitation: { max_limit: 200 },
        scheduled_send: validNip11().send_later,
      }),
    ).toBeUndefined();
    // Missing or invalid NIP-11 `self` must be rejected.
    expect(
      scheduledSendLimits(validNip11({ self: undefined })),
    ).toBeUndefined();
    expect(
      scheduledSendLimits(validNip11({ self: "not-hex" })),
    ).toBeUndefined();
    // Limit invariants: max_limit >= 2 * max_pending, status_retention > text_retention, release_window > 60.
    expect(
      scheduledSendLimits(validNip11({ limitation: { max_limit: 199 } })),
    ).toBeUndefined();
    expect(
      scheduledSendLimits(
        validNip11({
          send_later: {
            ...(validNip11().send_later as Record<string, unknown>),
            limitation: {
              ...(
                validNip11().send_later as {
                  limitation: Record<string, unknown>;
                }
              ).limitation,
              status_retention: 604_800,
            },
          },
        }),
      ),
    ).toBeUndefined();
    expect(
      scheduledSendLimits(
        validNip11({
          send_later: {
            ...(validNip11().send_later as Record<string, unknown>),
            limitation: {
              ...(
                validNip11().send_later as {
                  limitation: Record<string, unknown>;
                }
              ).limitation,
              release_window: 60,
            },
          },
        }),
      ),
    ).toBeUndefined();
    expect(
      scheduledSendLimits(
        validNip11({
          send_later: {
            ...(validNip11().send_later as Record<string, unknown>),
            limitation: {
              ...(
                validNip11().send_later as {
                  limitation: Record<string, unknown>;
                }
              ).limitation,
              release_window: Number.MAX_SAFE_INTEGER,
            },
          },
        }),
      ),
    ).toBeUndefined();
  });

  it("emits plaintext 7-member JSON kind:30360 without exec tag and opens/validates strictly", async () => {
    const h = makeHarness();
    const at = nowSec() + 3600;
    const id = await h.client.schedule(
      { kind: 9, content: "see you Monday", tags: [["h", "c1"]] },
      at,
    );
    expect(h.published).toHaveLength(1);
    const instruction = h.published[0];
    if (!instruction) throw new Error("Expected published instruction");
    expect(instruction.kind).toBe(SCHEDULE_KIND);
    expect(instruction.tags.map(([k]) => k)).toEqual([
      "d",
      "not_before",
      "generation",
      "alt",
    ]);
    expect(instruction.tags.some(([k]) => k === "exec")).toBe(false);
    const inner = JSON.parse(instruction.content) as Record<string, unknown>;
    expect(Object.keys(inner).sort()).toEqual([
      "content",
      "created_at",
      "id",
      "kind",
      "pubkey",
      "sig",
      "tags",
    ]);
    expect(inner.created_at).toBe(at);
    expect(inner.pubkey).toBe(authorPk);
    expect(
      validScheduleInstructionTemplate(instruction, authorPk, h.limits),
    ).toBe(true);
    expect(openScheduledInstruction(instruction, authorPk)?.d).toBe(id);

    // Reject legacy `exec` tag, extra inner members, and foreign inner author.
    const withExec = signAs(authorSk, {
      kind: SCHEDULE_KIND,
      created_at: nowSec(),
      content: instruction.content,
      tags: [...instruction.tags, ["exec", "k1"]],
    });
    expect(openScheduledInstruction(withExec, authorPk)).toBeUndefined();

    const withExtraMember = signAs(authorSk, {
      kind: SCHEDULE_KIND,
      created_at: nowSec(),
      content: JSON.stringify({ ...inner, extra: 1 }),
      tags: instruction.tags,
    });
    expect(openScheduledInstruction(withExtraMember, authorPk)).toBeUndefined();

    const foreignInner = signAs(otherSk, {
      kind: 9,
      created_at: at,
      content: "forged",
      tags: [["h", "c1"]],
    });
    const forged = signAs(authorSk, {
      kind: SCHEDULE_KIND,
      created_at: nowSec(),
      content: JSON.stringify(foreignInner),
      tags: instruction.tags,
    });
    expect(openScheduledInstruction(forged, authorPk)).toBeUndefined();
    expect(validScheduleInstructionTemplate(forged, authorPk, h.limits)).toBe(
      false,
    );

    const duplicateH = signAs(authorSk, {
      kind: 9,
      created_at: at,
      content: "two channels",
      tags: [
        ["h", ""],
        ["h", "c1"],
      ],
    });
    const badChannels = signAs(authorSk, {
      kind: SCHEDULE_KIND,
      created_at: nowSec(),
      content: JSON.stringify(duplicateH),
      tags: instruction.tags,
    });
    expect(openScheduledInstruction(badChannels, authorPk)).toBeUndefined();
  });
});

describe("NIP-SL status trust, NIP-11 refresh, live delivery & refusals", () => {
  it("keeps live follow open across idle and pending states so sends from other devices and releases arrive live", async () => {
    const h = makeHarness();
    await h.client.refresh();
    // Live follow stays open once read so sends scheduled from another device arrive live.
    expect(h.followStats().active).toBe(1);

    const otherDeviceAt = nowSec() + 600;
    const otherDeviceId = "c".repeat(32);
    const otherInner = makeInner(authorSk, otherDeviceAt, "from phone");
    h.emitLive(makeInstruction(authorSk, otherDeviceId, 1, otherInner));
    await vi.waitFor(() => {
      expect(
        h.client.snapshot().schedules.find((s) => s.id === otherDeviceId),
      ).toMatchObject({ state: "pending" });
    });

    const at = nowSec() + 300;
    const id = await h.client.schedule(
      { kind: 9, content: "hello later", tags: [["h", "c1"]] },
      at,
    );
    expect(h.followStats().active).toBe(1);
    const innerId = h.client.snapshot().schedules.find((s) => s.id === id)
      ?.message?.id;
    if (!innerId) throw new Error("Expected scheduled message id");

    // Relay releases and delivers kind:30361 signed by NIP-11 `self`.
    h.emitLive(makeStatus(relaySk, id, "sent", { generation: 1, e: innerId }));
    await vi.waitFor(() => {
      const row = h.client.snapshot().schedules.find((s) => s.id === id);
      expect(row?.state).toBe("sent");
      expect(row?.sentId).toBe(innerId);
    });
    expect(h.followStats().active).toBe(1);

    h.abort();
    expect(h.followStats().active).toBe(0);
  });

  it("re-reads NIP-11 on refresh, coalesces unknown-signer bursts on both read and live paths, and accepts rotated self", async () => {
    const rotatedSk = generateSecretKey();
    const rotatedPk = getPublicKey(rotatedSk);
    const baseLimits = requireLimits();
    let currentLimits: ScheduledSendLimits | undefined = baseLimits;
    const readLimits = vi.fn(async () => currentLimits);
    const h = makeHarness({ limits: baseLimits, readLimits });
    await h.client.refresh();
    expect(readLimits).toHaveBeenCalledTimes(1);
    // Initial completeRead opens exactly one live REQ with no premature REQ/CLOSE.
    expect(h.followStats()).toEqual({ opens: 1, closes: 0, active: 1 });
    const id = await h.client.schedule(
      { kind: 9, content: "check rotation", tags: [["h", "c1"]] },
      nowSec() + 300,
    );

    // Relay rotates self key and delivers a live status signed by the new key.
    currentLimits = { ...baseLimits, relaySelf: rotatedPk };
    const status = makeStatus(rotatedSk, id, "failed", {
      generation: 1,
      reason: "archived",
    });
    h.emitLive(status);
    await vi.waitFor(() => {
      expect(
        h.client.snapshot().schedules.find((s) => s.id === id),
      ).toMatchObject({
        state: "failed",
        reason: "archived",
      });
    });
    expect(readLimits).toHaveBeenCalledTimes(2);

    // Reconnect opens exactly one replacement live REQ (no extra REQ/CLOSE).
    const opensBefore = h.followStats().opens;
    h.client.reconnected();
    await vi.waitFor(() => expect(h.client.snapshot().status).toBe("ready"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.followStats().opens).toBe(opensBefore + 1);
    expect(h.followStats().active).toBe(1);

    // Live stream flood of 70 distinct unknown-signer statuses (both synchronous
    // burst and sequential turns) triggers at most ONE NIP-11 re-read.
    const liveReadLimits = vi.fn(async () => baseLimits);
    const hLive = makeHarness({
      limits: baseLimits,
      readLimits: liveReadLimits,
    });
    await hLive.client.refresh();
    liveReadLimits.mockClear();
    for (let i = 0; i < 40; i++) {
      const sk = generateSecretKey();
      const fakeId = i.toString(16).padStart(32, "0");
      hLive.emitLive(makeStatus(sk, fakeId, "sent", { e: "1".repeat(64) }));
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    for (let i = 40; i < 70; i++) {
      const sk = generateSecretKey();
      const fakeId = i.toString(16).padStart(32, "0");
      hLive.emitLive(makeStatus(sk, fakeId, "sent", { e: "1".repeat(64) }));
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(liveReadLimits).toHaveBeenCalledTimes(1);

    // Query batch of 70 distinct unknown-signer statuses also triggers at most
    // ONE coalesced NIP-11 re-read.
    liveReadLimits.mockClear();
    for (let i = 0; i < 70; i++) {
      const sk = generateSecretKey();
      const fakeId = (100 + i).toString(16).padStart(32, "0");
      hLive.storedStatuses.set(
        `${authorPk}:${fakeId}`,
        makeStatus(sk, fakeId, "sent", { e: "1".repeat(64) }),
      );
    }
    await hLive.client.refresh();
    // 1 call at start of completeRead; cooldown suppresses extra unknown-signer reads.
    expect(liveReadLimits).toHaveBeenCalledTimes(1);
    expect(
      hLive.client.snapshot().schedules.find((s) => s.id === "0".repeat(32)),
    ).toBeUndefined();
    hLive.abort();
  });

  it("refreshes accepting flips and plain descriptor loss/restoration on completeRead and disabled refusal", async () => {
    const baseLimits = requireLimits();
    let current: ScheduledSendLimits | undefined = baseLimits;
    const readLimits = vi.fn(async () => current);
    const h = makeHarness({ limits: baseLimits, readLimits });
    await h.client.refresh();
    const id = await h.client.schedule(
      { kind: 9, content: "will lose descriptor", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    expect(h.client.snapshot().schedules[0]?.state).toBe("pending");

    // Plain flip to accepting: false (no unknown signer) is observed on refresh.
    current = { ...baseLimits, accepting: false };
    await h.client.refresh();
    expect(h.client.limits.accepting).toBe(false);
    expect(h.client.snapshot().unavailable).toBeUndefined();
    expect(h.client.snapshot().schedules[0]?.state).toBe("pending");

    // Plain flip back to accepting: true re-enables scheduling.
    current = baseLimits;
    await h.client.refresh();
    expect(h.client.limits.accepting).toBe(true);

    // Plain descriptor withdrawal marks pending rows unknown and stops live follow.
    current = undefined;
    await h.client.refresh();
    expect(h.client.limits.accepting).toBe(false);
    expect(h.client.snapshot().unavailable).toBe(true);
    expect(h.followStats().active).toBe(0);
    expect(h.client.snapshot().schedules.find((s) => s.id === id)?.state).toBe(
      "unknown",
    );

    // When the descriptor returns on a subsequent refresh while every row is
    // unknown, pending state clears unavailable and live follow resumes.
    current = baseLimits;
    await h.client.refresh();
    expect(h.client.limits.accepting).toBe(true);
    expect(h.client.snapshot().unavailable).toBeUndefined();
    expect(h.followStats().active).toBe(1);
    expect(h.client.snapshot().schedules.find((s) => s.id === id)?.state).toBe(
      "pending",
    );

    // Live unknown-signer refresh discovering descriptor loss closes follow immediately.
    current = undefined;
    h.emitLive(
      makeStatus(generateSecretKey(), id, "sent", { e: "2".repeat(64) }),
    );
    await vi.waitFor(() => {
      expect(h.client.snapshot().unavailable).toBe(true);
      expect(h.followStats().active).toBe(0);
    });
  });

  it("refreshes limits after a restricted: send later disabled refusal", async () => {
    const baseLimits = requireLimits();
    let accepting = true;
    const readLimits = vi.fn(async () => ({ ...baseLimits, accepting }));
    const h = makeHarness({
      limits: baseLimits,
      readLimits,
      publish: async () => {
        accepting = false;
        throw new PublishRejected(
          "restricted: send later disabled",
          "restricted: send later disabled",
        );
      },
    });
    await expect(
      h.client.schedule(
        { kind: 9, content: "paused mid-session", tags: [["h", "c1"]] },
        nowSec() + 300,
      ),
    ).rejects.toThrow(/turned off/i);
    expect(h.client.limits.accepting).toBe(false);
  });

  it("maps sign failure after a pause without reconnect to the disabled message and rethrows other sign errors", async () => {
    const baseLimits = requireLimits();
    let accepting = true;
    const readLimits = vi.fn(async () => ({ ...baseLimits, accepting }));
    const h = makeHarness({
      limits: baseLimits,
      readLimits,
      sign: async (template) => {
        if (template.kind === SCHEDULE_KIND)
          throw new Error("Signing failed (400)");
        return signAs(authorSk, template);
      },
    });
    // While still accepting, a raw sign error is rethrown unchanged.
    await expect(
      h.client.schedule(
        { kind: 9, content: "transient error", tags: [["h", "c1"]] },
        nowSec() + 300,
      ),
    ).rejects.toThrow("Signing failed (400)");

    // When NIP-11 has flipped to accepting: false with no reconnect, the first
    // schedule attempt refreshes limits and reports the disabled copy.
    accepting = false;
    await expect(
      h.client.schedule(
        { kind: 9, content: "paused without reconnect", tags: [["h", "c1"]] },
        nowSec() + 300,
      ),
    ).rejects.toThrow("Scheduling is turned off in this community right now.");
    expect(h.client.limits.accepting).toBe(false);
  });

  it("avoids redundant NIP-11 reads on pre-rotation stored statuses and rechecks after failed refresh cooldown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    const baseLimits = requireLimits();
    const rotatedSk = generateSecretKey();
    const rotatedPk = getPublicKey(rotatedSk);
    let currentLimits: ScheduledSendLimits | undefined = baseLimits;
    let failRead = false;
    const readLimits = vi.fn(async () => {
      if (failRead) throw new Error("temporary nip-11 failure");
      return currentLimits;
    });
    const h = makeHarness({ limits: baseLimits, readLimits });
    // Pre-rotation stored status present before the first completeRead.
    const oldStatusId = "f".repeat(32);
    h.storedStatuses.set(
      `${authorPk}:${oldStatusId}`,
      makeStatus(otherSk, oldStatusId, "sent", { e: "1".repeat(64) }),
    );
    await h.client.refresh();
    // completeRead already refreshed NIP-11; accept() must not issue a second read.
    expect(readLimits).toHaveBeenCalledTimes(1);

    const id = await h.client.schedule(
      { kind: 9, content: "cooldown retry", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    readLimits.mockClear();

    // First live unknown-signer frame triggers a failing refresh; signer stays unchecked.
    failRead = true;
    const status = makeStatus(rotatedSk, id, "sent", {
      generation: 1,
      e: "2".repeat(64),
    });
    h.emitLive(status);
    await vi.advanceTimersByTimeAsync(10);
    expect(readLimits).toHaveBeenCalledTimes(1);
    expect(h.client.snapshot().schedules.find((s) => s.id === id)?.state).toBe(
      "pending",
    );

    // Within the 30 s cooldown, another frame from the same signer does not re-read.
    failRead = false;
    currentLimits = { ...baseLimits, relaySelf: rotatedPk };
    h.emitLive(status);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(readLimits).toHaveBeenCalledTimes(1);

    // After the 30 s cooldown expires, the same signer triggers a fresh NIP-11 read and is accepted.
    await vi.advanceTimersByTimeAsync(2_000);
    h.emitLive(status);
    await vi.advanceTimersByTimeAsync(10);
    expect(readLimits).toHaveBeenCalledTimes(2);
    expect(h.client.snapshot().schedules.find((s) => s.id === id)?.state).toBe(
      "sent",
    );
    h.abort();
  });

  it("runs a follow-up completeRead when reconnected arrives while an in-flight read is about to fail", async () => {
    let queryCalls = 0;
    let releaseFirstQuery: (() => void) | undefined;
    let closedSink: OwnSink | undefined;
    const h = makeHarness({
      follow: (_filters, sink) => {
        closedSink = sink;
        queueMicrotask(() => sink.eose());
        return () => {};
      },
      query: async () => {
        queryCalls++;
        if (queryCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstQuery = resolve;
          });
        }
        return [];
      },
    });
    const first = h.client.refresh();
    await vi.waitFor(() => expect(releaseFirstQuery).toBeDefined());
    // Socket drops while the first read is in its query phase, then reconnects before it settles.
    closedSink?.closed("disconnected: test");
    h.client.reconnected();
    releaseFirstQuery?.();
    await first;
    // Follow-up completeRead runs after the failed first read settles.
    await vi.waitFor(() => expect(queryCalls).toBeGreaterThanOrEqual(4));
    expect(h.client.snapshot().status).toBe("ready");
    expect(h.client.snapshot().error).toBeUndefined();
  });

  it("edits a pending send past T + 60 by re-signing at now instead of failing check 9", async () => {
    const h = makeHarness();
    const pastT = nowSec() - 120;
    const id = "d".repeat(32);
    const inner = makeInner(authorSk, pastT, "original");
    h.storedInstructions.set(id, makeInstruction(authorSk, id, 1, inner));
    await h.client.refresh();
    expect(h.client.snapshot().schedules[0]?.state).toBe("pending");

    const beforeEdit = nowSec();
    await h.client.edit(id, {
      kind: 9,
      content: "updated while in release window",
      tags: inner.tags,
    });
    const updated = h.published.at(-1);
    if (!updated) throw new Error("Expected edited instruction");
    const opened = openScheduledInstruction(updated, authorPk);
    expect(opened?.sendAt).toBeGreaterThanOrEqual(beforeEdit);
    expect(opened?.message?.content).toBe("updated while in release window");
  });

  it("shows a send as sent when a cancel finds it ended and its message readable", async () => {
    let ended = false;
    const h = makeHarness({
      publish: async () => {
        if (ended)
          throw new PublishRejected(
            "invalid: send ended",
            "invalid: send ended",
          );
      },
    });
    const id = "c".repeat(32);
    const inner = makeInner(authorSk, nowSec() + 3600, "posted early");
    h.storedInstructions.set(id, makeInstruction(authorSk, id, 1, inner));
    await h.client.refresh();
    // Released: the relay dropped the instruction and no status arrived yet.
    ended = true;
    h.storedInstructions.delete(id);
    h.releasedMessages.set(inner.id, inner);
    await expect(h.client.cancel(id)).rejects.toBeInstanceOf(ScheduleEnded);
    expect(h.client.snapshot().schedules[0]).toMatchObject({
      state: "sent",
      sentId: inner.id,
    });
  });

  it("keeps a scheduled message's attachments and reply parent through an edit", async () => {
    const h = makeHarness();
    const id = "f".repeat(32);
    const root = "1".repeat(64);
    const parent = "2".repeat(64);
    const imeta = ["imeta", "url https://example.org/a.png", "m image/png"];
    const other = [
      "imeta",
      "url https://example.org/b.pdf",
      "m application/pdf",
    ];
    const tags = [
      ["h", "c1"],
      ["e", root, "", "root"],
      ["e", parent, "", "reply"],
      imeta,
      other,
    ];
    const inner = signAs(authorSk, {
      kind: 9,
      created_at: nowSec() + 3600,
      content: "![a.png](https://example.org/a.png)",
      tags,
    });
    h.storedInstructions.set(id, makeInstruction(authorSk, id, 1, inner));
    await h.client.refresh();

    await h.client.edit(id, {
      kind: 9,
      content: "edited ![a.png](https://example.org/a.png)",
      tags: tags.filter((value) => value[0] !== "imeta"),
    });
    const edited = h.published.at(-1);
    if (!edited) throw new Error("Expected edited instruction");
    expect(
      openScheduledInstruction(edited, authorPk)?.message?.tags,
    ).toContainEqual(imeta);

    // The composer removed one file: it goes, and the kept one stays as it was.
    await h.client.edit(
      id,
      {
        kind: 9,
        content: "edited ![a.png](https://example.org/a.png)",
        tags: tags.filter((value) => value[0] !== "imeta"),
      },
      ["https://example.org/a.png"],
    );
    const removed = h.published.at(-1);
    if (!removed) throw new Error("Expected edited instruction");
    expect(
      openScheduledInstruction(removed, authorPk)?.message?.tags.filter(
        ([name]) => name === "imeta",
      ),
    ).toEqual([imeta]);

    // The composer added a file: its imeta joins the kept one, which stays as it was.
    const added = ["imeta", "url https://example.org/c.txt", "m text/plain"];
    await h.client.edit(
      id,
      {
        kind: 9,
        content: "edited",
        tags: [
          ...tags.filter((value) => value[0] !== "imeta"),
          ["imeta", "url https://example.org/a.png", "m changed"],
          added,
        ],
      },
      ["https://example.org/a.png", "https://example.org/c.txt"],
    );
    const joined = h.published.at(-1);
    if (!joined) throw new Error("Expected edited instruction");
    expect(
      openScheduledInstruction(joined, authorPk)?.message?.tags.filter(
        ([name]) => name === "imeta",
      ),
    ).toEqual([imeta, added]);

    await expect(
      h.client.edit(id, {
        kind: 9,
        content: "moved",
        tags: [
          ["h", "c1"],
          ["e", root, "", "reply"],
        ],
      }),
    ).rejects.toThrow("An edit can't move a scheduled message.");
  });

  it("keeps a scheduled message's mentions through a text-only edit and takes only its emoji from the new text", async () => {
    const h = makeHarness();
    const id = "e".repeat(32);
    const mention = ["p", otherPk];
    const inner = signAs(authorSk, {
      kind: 9,
      created_at: nowSec() + 3600,
      content: "@Agent do X :old:",
      tags: [
        ["h", "c1"],
        mention,
        ["emoji", "old", "https://example.org/old.png"],
      ],
    });
    h.storedInstructions.set(id, makeInstruction(authorSk, id, 1, inner));
    await h.client.refresh();

    // The edit text carries no recipients, as the composer builds it.
    const added = ["emoji", "new", "https://example.org/new.png"];
    await h.client.edit(id, {
      kind: 9,
      content: "[@Agent](nostr:npub) do Y :new:",
      tags: [["h", "c1"], added],
    });
    const edited = h.published.at(-1);
    if (!edited) throw new Error("Expected edited instruction");
    expect(openScheduledInstruction(edited, authorPk)?.message?.tags).toEqual([
      ["h", "c1"],
      mention,
      added,
    ]);
  });

  it("schedules plugin chips without their hidden context, and takes an edit's chips from the edit", async () => {
    const h = makeHarness();
    const id = "f".repeat(32);
    const chip = (id: string, context: string) => ({
      kind: "plugin",
      id,
      label: id,
      owner: "example/plans",
      context,
    });
    const inner = signAs(authorSk, {
      kind: 9,
      created_at: nowSec() + 3600,
      content: "Ship A",
      tags: [
        ["h", "c1"],
        ["buzz-tokens-v1", JSON.stringify([chip("A", "secret A")])],
        ["buzz-tokens-text", "a".repeat(64)],
      ],
    });
    h.storedInstructions.set(id, makeInstruction(authorSk, id, 1, inner));
    await h.client.refresh();

    // An older build keeps a scheduled message's chip tag when it replaces
    // the text, so a scheduled message never carries hidden context.
    const { context: _hidden, ...labelOnly } = chip("B", "secret B");
    const folder = { kind: "folder", id: "/notes", label: "notes" };
    const created = await h.client.schedule(
      {
        kind: 9,
        content: "Ship B",
        tags: [
          ["h", "c1"],
          ["buzz-tokens-v1", JSON.stringify([chip("B", "secret B"), folder])],
        ],
      },
      nowSec() + 3600,
    );
    const scheduled = h.published.at(-1);
    if (!scheduled) throw new Error("Expected scheduled instruction");
    expect(
      openScheduledInstruction(scheduled, authorPk)?.message?.tags,
    ).toEqual([
      ["h", "c1"],
      ["buzz-tokens-v1", JSON.stringify([labelOnly, folder])],
    ]);
    expect(created).toBeTruthy();

    // Replaced by chip B: only B is signed, bound to the new text.
    const replaced = ["buzz-tokens-v1", JSON.stringify([labelOnly])];
    const bound = ["buzz-tokens-text", "b".repeat(64)];
    await h.client.edit(id, {
      kind: 9,
      content: "Ship B",
      tags: [
        ["h", "c1"],
        ["buzz-tokens-v1", JSON.stringify([chip("B", "secret B")])],
        bound,
      ],
    });
    const edited = h.published.at(-1);
    if (!edited) throw new Error("Expected edited instruction");
    expect(openScheduledInstruction(edited, authorPk)?.message?.tags).toEqual([
      ["h", "c1"],
      replaced,
      bound,
    ]);

    // An edit opened before another device changed the chips refuses.
    await expect(
      h.client.edit(
        id,
        { kind: 9, content: "Ship B!", tags: [["h", "c1"]] },
        undefined,
        JSON.stringify([chip("A", "secret A")]),
      ),
    ).rejects.toThrow("changed on another device");
    expect(h.published.at(-1)).toBe(edited);

    // Deleted: no chips are signed.
    await h.client.edit(id, {
      kind: 9,
      content: "Ship it",
      tags: [["h", "c1"]],
    });
    const deleted = h.published.at(-1);
    if (!deleted) throw new Error("Expected edited instruction");
    expect(openScheduledInstruction(deleted, authorPk)?.message?.tags).toEqual([
      ["h", "c1"],
    ]);
  });

  it("reads everything again when the connection ends its live follow, and not otherwise", async () => {
    let follows = 0;
    let sink: OwnSink | undefined;
    let queries = 0;
    const h = makeHarness({
      follow: (_filters, next) => {
        follows++;
        sink = next;
        queueMicrotask(() => next.eose());
        return () => {};
      },
      query: async () => {
        queries++;
        return [];
      },
    });
    await h.client.refresh();
    const afterRead = queries;
    expect(follows).toBe(1);

    // A renewal ends the live follow without a reconnect.
    sink?.closed("disconnected: live connection lost");
    await vi.waitFor(() => expect(follows).toBe(2));
    await vi.waitFor(() => expect(queries).toBeGreaterThan(afterRead));
    await vi.waitFor(() => expect(h.client.snapshot().status).toBe("ready"));

    const settled = queries;
    sink?.closed("error: own sync capacity reached");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(follows).toBe(2);
    expect(queries).toBe(settled);
    h.abort();
  });

  it("enforces viewer binding, key allowlist, #d format, and maxLimit on isScheduledSendQuery", () => {
    const limits = { maxLimit: 1000 };
    const id = "a".repeat(32);
    expect(
      isScheduledSendQuery(
        [
          {
            kinds: [SCHEDULE_KIND],
            authors: [authorPk],
            limit: 1000,
            consistency: "strong",
          },
        ],
        authorPk,
        limits,
      ),
    ).toBe(true);
    expect(
      isScheduledSendQuery(
        [
          {
            kinds: [SCHEDULE_STATUS_KIND],
            "#p": [authorPk],
            "#d": [`${authorPk}:${id}`],
            limit: 1,
            consistency: "strong",
          },
        ],
        authorPk,
        limits,
      ),
    ).toBe(true);
    // Rejects missing descriptor, non-viewer pubkey, extra keys, oversized limit, or >2 filters.
    expect(
      isScheduledSendQuery(
        [{ kinds: [SCHEDULE_KIND], authors: [authorPk], limit: 1000 }],
        authorPk,
        undefined,
      ),
    ).toBe(false);
    expect(
      isScheduledSendQuery(
        [{ kinds: [SCHEDULE_KIND], authors: [otherPk], limit: 1000 }],
        authorPk,
        limits,
      ),
    ).toBe(false);
    expect(
      isScheduledSendQuery(
        [
          {
            kinds: [SCHEDULE_KIND],
            authors: [authorPk],
            limit: 1000,
            search: "secret",
          },
        ],
        authorPk,
        limits,
      ),
    ).toBe(false);
    expect(
      isScheduledSendQuery(
        [
          {
            kinds: [SCHEDULE_STATUS_KIND],
            "#p": [authorPk],
            limit: 1000,
            include_aux: true,
          },
        ],
        authorPk,
        limits,
      ),
    ).toBe(false);
    expect(
      isScheduledSendQuery(
        [{ kinds: [SCHEDULE_KIND], authors: [authorPk], limit: 1001 }],
        authorPk,
        limits,
      ),
    ).toBe(false);
    // A wrapped query still counts as a scheduled-send read, so it is checked.
    const wrapped = [
      {
        artifact: "summary",
        query: { kinds: [SCHEDULE_KIND], authors: [otherPk], limit: 1 },
      },
    ];
    expect(mentionsScheduledSendKind(wrapped)).toBe(true);
    expect(isScheduledSendQuery(wrapped, authorPk, limits)).toBe(false);
  });

  it("does not let a foreign kind:30360 with a held d stand in for the viewer's instruction", async () => {
    const h = makeHarness();
    const id = "e".repeat(32);
    const at = nowSec() + 3600;
    h.storedInstructions.set(
      id,
      makeInstruction(authorSk, id, 1, makeInner(authorSk, at, "mine")),
    );
    await h.client.refresh();
    expect(h.client.snapshot().schedules[0]?.state).toBe("pending");
    h.storedInstructions.set(
      id,
      makeInstruction(otherSk, id, 1, makeInner(otherSk, at, "theirs")),
    );
    await h.client.refresh();
    expect(h.client.snapshot().schedules[0]?.state).toBe("unknown");
  });

  it("maps NIP-SL refusal prefixes", async () => {
    const cases: [string, unknown][] = [
      ["invalid: send ended", ScheduleEnded],
      ["invalid: stale generation", ScheduleConflict],
      ["invalid: stale replacement", ScheduleConflict],
      ["invalid: no such send", ScheduleConflict],
      [
        "restricted: send later quota exceeded",
        "You have the most scheduled messages this community allows.",
      ],
      [
        "invalid: not_before too far",
        "That time is further ahead than this community allows.",
      ],
      ["invalid: not_before in the past", "Choose a time in the future."],
      [
        "restricted: send later disabled",
        "Scheduling is turned off in this community right now.",
      ],
      [
        "restricted: authorization denied",
        "Your session is no longer authorized to schedule messages here.",
      ],
      [
        "invalid: malformed not_before",
        "Choose a valid time to schedule this message.",
      ],
      ["invalid: malformed instruction", "This scheduled message is invalid."],
      ["invalid: message: empty", "This message can't be scheduled."],
      [
        "restricted: message: archived",
        "You can't post in this conversation right now.",
      ],
    ];
    for (const [reason, expected] of cases) {
      const h = makeHarness({
        publish: async () => {
          throw new PublishRejected(reason, reason);
        },
      });
      const call = h.client.schedule(
        { kind: 9, content: "test", tags: [["h", "c1"]] },
        nowSec() + 300,
      );
      if (typeof expected === "string") {
        await expect(call).rejects.toThrow(expected);
      } else {
        await expect(call).rejects.toBeInstanceOf(expected as new () => Error);
      }
    }
  });

  it("refuses active writes when accepting is false but still permits cancel", async () => {
    const h = makeHarness();
    const id = await h.client.schedule(
      { kind: 9, content: "keep cancellable", tags: [["h", "c1"]] },
      nowSec() + 600,
    );
    const paused = makeHarness({
      limits: { ...h.limits, accepting: false },
      query: async (filters) => {
        if (filters.some((f) => f.kinds?.includes(SCHEDULE_KIND)))
          return [...h.storedInstructions.values()];
        return [];
      },
    });
    await paused.client.refresh();
    await expect(
      paused.client.schedule(
        { kind: 9, content: "blocked", tags: [["h", "c1"]] },
        nowSec() + 600,
      ),
    ).rejects.toThrow(/turned off/i);
    await expect(
      paused.client.edit(id, {
        kind: 9,
        content: "edited",
        tags: [["h", "c1"]],
      }),
    ).rejects.toThrow(/turned off/i);
    await expect(paused.client.cancel(id)).resolves.toBeUndefined();
    const cancel = paused.published.at(-1);
    if (!cancel) throw new Error("Expected cancel instruction");
    expect(cancel.content).toBe("");
    expect(cancel.tags.some(([k]) => k === "not_before")).toBe(false);
    expect(cancel.tags.find(([k]) => k === "generation")?.[1]).toBe("2");
  });

  it("dismisses a failed message on this device, across a restart, until it is restored", async () => {
    const saved = memoryStorage();
    const h = makeHarness({ saved });
    await h.client.refresh();
    const at = nowSec() + 300;
    const id = await h.client.schedule(
      { kind: 9, content: "never went", tags: [["h", "c1"]] },
      at,
    );
    // A waiting message is cancelled, not dismissed.
    expect(() => h.client.dismiss(id)).toThrow(/can't be dismissed/);
    h.emitLive(makeStatus(relaySk, id, "failed", { reason: "archived" }));
    const find = () => h.client.snapshot().schedules.find((s) => s.id === id);
    await vi.waitFor(() => expect(find()?.state).toBe("failed"));
    const published = h.published.length;

    const before = nowSec();
    h.client.dismiss(id);
    expect(find()).toMatchObject({ state: "failed", recovered: true });
    // Only this device forgets it: nothing goes to the relay.
    expect(h.published).toHaveLength(published);
    // The mark is kept on this device, so it outlasts a restart, and as
    // long as the relay may hold the status, so the row doesn't come back
    // once its text expires.
    const until = (saved.read() as { recovered: Record<string, number> })
      .recovered[id];
    expect(until).toBeGreaterThanOrEqual(before + h.limits.statusRetention);
    expect(until).toBeLessThanOrEqual(nowSec() + h.limits.statusRetention);
    // Once dismissed, it is not scheduled again.
    await expect(h.client.scheduleAgain(id, nowSec() + 600)).rejects.toThrow(
      /already scheduled again/,
    );

    h.client.restore(id);
    expect(find()?.recovered).toBeUndefined();
    // Restore lifts only a dismissal, not a later schedule-again.
    await h.client.scheduleAgain(id, nowSec() + 600);
    expect(find()?.recovered).toBe(true);
    h.client.restore(id);
    expect(find()?.recovered).toBe(true);
  });

  it("dismisses a message whose send time is longer ago than the status lasts", async () => {
    const saved = memoryStorage();
    const h = makeHarness({ saved });
    await h.client.refresh();
    const id = await h.client.schedule(
      { kind: 9, content: "long ago", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    h.emitLive(makeStatus(relaySk, id, "failed", { reason: "archived" }));
    const find = () => h.client.snapshot().schedules.find((s) => s.id === id);
    await vi.waitFor(() => expect(find()?.state).toBe("failed"));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const later =
        nowSec() + 300 + h.limits.window + h.limits.statusRetention + 60;
      vi.setSystemTime(later * 1000);
      h.client.dismiss(id);
      expect(find()?.recovered).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a dismissal no longer than a year and a bit, whatever the relay retains", async () => {
    const saved = memoryStorage();
    const h = makeHarness({
      saved,
      limits: { ...requireLimits(), statusRetention: Number.MAX_SAFE_INTEGER },
    });
    await h.client.refresh();
    const id = await h.client.schedule(
      { kind: 9, content: "kept forever?", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    h.emitLive(makeStatus(relaySk, id, "failed", { reason: "archived" }));
    const find = () => h.client.snapshot().schedules.find((s) => s.id === id);
    await vi.waitFor(() => expect(find()?.state).toBe("failed"));
    h.client.dismiss(id);
    expect(find()?.recovered).toBe(true);
    const until = (saved.read() as { recovered: Record<string, number> })
      .recovered[id];
    expect(until).toBeLessThanOrEqual(nowSec() + 400 * 86_400);
  });

  it("rolls a dismissal back when this device can't keep it", async () => {
    let full = false;
    let unreadable = false;
    const backing = memoryStorage();
    const saved = {
      read: () => {
        if (unreadable) throw new Error("unreadable");
        return backing.read();
      },
      write: (value: unknown) => !full && backing.write(value),
    };
    const h = makeHarness({ saved });
    await h.client.refresh();
    const id = await h.client.schedule(
      { kind: 9, content: "nowhere to keep", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    h.emitLive(makeStatus(relaySk, id, "failed", { reason: "archived" }));
    const find = () => h.client.snapshot().schedules.find((s) => s.id === id);
    await vi.waitFor(() => expect(find()?.state).toBe("failed"));
    const marks = () =>
      (backing.read() as { recovered?: Record<string, number> } | null)
        ?.recovered ?? {};

    full = true;
    expect(() => h.client.dismiss(id)).toThrow(/couldn't keep track/);
    expect(find()?.recovered).toBeUndefined();
    // Once storage has room, the failed attempt isn't saved behind its back.
    full = false;
    h.emitLive(makeStatus(relaySk, id, "failed", { reason: "archived" }));
    await vi.waitFor(() => expect(find()?.state).toBe("failed"));
    expect(marks()).not.toHaveProperty(id);

    unreadable = true;
    expect(() => h.client.dismiss(id)).toThrow(/couldn't keep track/);
    unreadable = false;
    expect(find()?.recovered).toBeUndefined();
    expect(marks()).not.toHaveProperty(id);

    // Undo while storage can't be read lifts nothing, then or later.
    h.client.dismiss(id);
    unreadable = true;
    h.client.restore(id);
    unreadable = false;
    // The next save, here by scheduling another.
    await h.client.schedule(
      { kind: 9, content: "next save", tags: [["h", "c1"]] },
      nowSec() + 900,
    );
    expect(marks()).toHaveProperty(id);
    expect(find()?.recovered).toBe(true);
  });

  it("leaves another window's schedule-again mark alone when a stale window dismisses and restores", async () => {
    const saved = memoryStorage();
    const a = makeHarness({ saved });
    await a.client.refresh();
    const id = await a.client.schedule(
      { kind: 9, content: "two windows", tags: [["h", "c1"]] },
      nowSec() + 300,
    );
    const failed = makeStatus(relaySk, id, "failed", { reason: "archived" });
    a.storedStatuses.set(`${authorPk}:${id}`, failed);
    a.emitLive(failed);
    // A second window on the same device reads the same relay and storage.
    const b = makeHarness({
      saved,
      query: async (filters) =>
        filters.flatMap((f) => [
          ...(f.kinds?.includes(SCHEDULE_KIND)
            ? [...a.storedInstructions.values()]
            : []),
          ...(f.kinds?.includes(SCHEDULE_STATUS_KIND)
            ? [...a.storedStatuses.values()]
            : []),
        ]),
    });
    await b.client.refresh();
    const row = (h: typeof a) =>
      h.client.snapshot().schedules.find((s) => s.id === id);
    await vi.waitFor(() => expect(row(a)?.state).toBe("failed"));
    await vi.waitFor(() => expect(row(b)?.state).toBe("failed"));

    await b.client.scheduleAgain(id, nowSec() + 600);
    // A hasn't saved since: its own marks are stale.
    expect(row(a)?.recovered).toBeUndefined();
    // Already handled elsewhere: no "dismissed" with an Undo that does nothing.
    expect(() => a.client.dismiss(id)).toThrow(/already handled/);
    a.client.restore(id);
    const marks = () =>
      (saved.read() as { recovered: Record<string, number> }).recovered;
    expect(marks()).toHaveProperty(id);
    expect(row(a)?.recovered).toBe(true);
    await expect(a.client.scheduleAgain(id, nowSec() + 600)).rejects.toThrow(
      /already scheduled again/,
    );
  });

  it("persists unconfirmed sends across restart and refuses duplicate recovery when storage is unreadable", async () => {
    const saved = deviceScheduledSends("test-scope");
    let failPublish = true;
    const h1 = makeHarness({
      saved,
      publish: async (event) => {
        if (failPublish) throw new Error("network lost");
        h1.published.push(event);
      },
      query: async () => {
        throw new Error("still offline");
      },
    });
    await expect(
      h1.client.schedule(
        { kind: 9, content: "survive restart", tags: [["h", "c1"]] },
        nowSec() + 600,
      ),
    ).rejects.toBeInstanceOf(ScheduleUnconfirmed);

    // Persisted records must strip signatures and duplicated instruction content.
    const rawSaved = saved.read() as {
      kept: Array<{
        event: Record<string, unknown>;
        message: Record<string, unknown>;
      }>;
    };
    expect(rawSaved.kept).toHaveLength(1);
    expect(rawSaved.kept[0]?.event).not.toHaveProperty("sig");
    expect(rawSaved.kept[0]?.event).not.toHaveProperty("content");
    expect(rawSaved.kept[0]?.message).not.toHaveProperty("sig");

    // After restart, the unconfirmed send returns with its text; once a complete
    // read finds neither instruction nor status, it stays `unknown` with its text.
    failPublish = false;
    const h2 = makeHarness({ saved });
    expect(h2.client.snapshot().schedules[0]?.unconfirmed).toBe(true);
    await h2.client.refresh();
    const unknownRow = h2.client.snapshot().schedules[0];
    if (!unknownRow) throw new Error("Expected restored unknown row");
    expect(unknownRow.state).toBe("unknown");
    expect(unknownRow.message?.content).toBe("survive restart");

    // If storage cannot be read during scheduleAgain, refuse with 0 publishes.
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
    await expect(
      h2.client.scheduleAgain(unknownRow.id, nowSec() + 1200),
    ).rejects.toThrow(/couldn't keep track/i);
    spy.mockRestore();
    expect(h2.published).toHaveLength(0);

    // Once storage is readable, scheduleAgain succeeds once and blocks a second try.
    await expect(
      h2.client.scheduleAgain(unknownRow.id, nowSec() + 1200),
    ).resolves.toMatch(/^[0-9a-f]{32}$/);
    expect(h2.published).toHaveLength(1);
    await expect(
      h2.client.scheduleAgain(unknownRow.id, nowSec() + 1200),
    ).rejects.toBeInstanceOf(ScheduleEnded);
  });

  it("loads old-shape storage records containing signatures and instruction content, then rewrites them stripped", () => {
    const legacyId = "e".repeat(32);
    const sendAt = nowSec() + 600;
    const inner = makeInner(authorSk, sendAt, "legacy stored send");
    const instruction = makeInstruction(authorSk, legacyId, 1, inner);
    const saved = memoryStorage({
      v: 1,
      kept: [
        {
          d: legacyId,
          event: instruction,
          message: inner,
          generation: 1,
          lost: false,
        },
      ],
      marks: [],
    });
    const h = makeHarness({ saved });
    expect(h.client.snapshot().schedules).toHaveLength(1);
    expect(h.client.snapshot().schedules[0]?.message?.content).toBe(
      "legacy stored send",
    );
    const rewritten = saved.value as {
      kept: Array<{
        event: Record<string, unknown>;
        message: Record<string, unknown>;
      }>;
    };
    expect(rewritten.kept[0]?.event).not.toHaveProperty("sig");
    expect(rewritten.kept[0]?.event).not.toHaveProperty("content");
    expect(rewritten.kept[0]?.message).not.toHaveProperty("sig");
  });
});
