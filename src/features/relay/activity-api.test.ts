import { expect, test } from "vitest";
import {
  activityApiSupported,
  activityFailure,
  activityQuery,
  intentWire,
  parseActivityPage,
  parseIntentResponse,
  parseIntentWire,
} from "./activity-api";

const channel = "a5f83450-f4a9-41a6-8190-73d99d534a8e";
const root = "d".repeat(64);
const other = "6".repeat(64);
const me = "8".repeat(64);
// The shape a version 2 relay returns for a first page.
const page = {
  rows: [
    {
      kind: "thread",
      id: root,
      channel_id: channel,
      root_id: root,
      at: 1796742805,
      preview: {
        id: "b".repeat(64),
        pubkey: other,
        created_at: 1796742805,
        text: "reply",
      },
      unread: true,
      state: "default",
    },
    {
      kind: "channel",
      id: channel,
      channel_id: channel,
      at: 1796742805,
      preview: { id: root, pubkey: me, created_at: 1796742805, text: "root" },
      unread: false,
      state: "muted",
    },
    { kind: "board", id: "x", at: 1, unread: true, state: "default" },
  ],
  removed: [{ kind: "dm", id: "left-dm" }],
  totals: { channel: 0, dm: 0, solo: 0, thread: 1, mention: 1 },
  next: null,
  marker: "5.1796742943249314",
  reset: false,
};

test("reads a version 2 page, ignoring row kinds this client does not know", () => {
  const parsed = parseActivityPage(page);
  expect(parsed.rows).toEqual([
    {
      kind: "thread",
      id: root,
      channelId: channel,
      rootId: root,
      at: 1796742805,
      preview: { id: "b".repeat(64), pubkey: other, createdAt: 1796742805 },
      unread: true,
      muted: false,
    },
    {
      kind: "channel",
      id: channel,
      channelId: channel,
      at: 1796742805,
      preview: { id: root, pubkey: me, createdAt: 1796742805 },
      unread: false,
      muted: true,
    },
  ]);
  expect(parsed.totals).toEqual(page.totals);
  expect(parsed.removed).toEqual([{ kind: "dm", id: "left-dm" }]);
  expect(parsed.marker).toBe("5.1796742943249314");
  // A read that found no change has no totals: the caller keeps its own.
  expect(parseActivityPage({ ...page, totals: null }).totals).toBeNull();
  expect(parseActivityPage({ ...page, reset: null }).reset).toBe(false);
  // Anything unreadable fails the read, so it is never taken for "no more
  // pages", "unchanged" or a row that went away.
  for (const broken of [
    { rows: "none" },
    { ...page, next: "MTc5Ng==" },
    { ...page, marker: "five" },
    { ...page, totals: { channel: 1, dm: 0, solo: 0, thread: 0 } },
    { ...page, rows: [{ ...page.rows[1], preview: undefined }] },
    { ...page, rows: [{ ...page.rows[0], root_id: "e".repeat(64) }] },
    { ...page, removed: [{ kind: "dm", id: 42 }] },
    { ...page, reset: "true" },
    { ...page, removed: { kind: "dm", id: "x" } },
    { ...page, removed: [{ kind: "thread", id: "" }] },
    { ...page, rows: ["row"] },
    { ...page, removed: ["chan-1"] },
    { ...page, removed: [{ id: "chan-1" }] },
  ])
    expect(() => parseActivityPage(broken)).toThrow();
});

test("a row with no string kind fails a list read, as a removed entry does", () => {
  const row = {
    id: channel,
    channel_id: channel,
    at: 1796742805,
    preview: null,
    unread: false,
    state: "default",
  };
  for (const kindless of [row, { ...row, kind: 7 }]) {
    expect(() => parseActivityPage({ ...page, rows: [kindless] })).toThrow();
    // A write's echoed rows are only a hint, so there it is skipped.
    expect(
      parseIntentResponse({ outcomes: [], rows: [kindless] }, 0).rows,
    ).toEqual([]);
  }
});

test("a conversation row whose channel_id names another channel fails a list read", () => {
  const row = {
    kind: "channel",
    id: channel,
    at: 1796742805,
    preview: null,
    unread: false,
    state: "default",
  };
  const elsewhere = { ...row, channel_id: "another-channel" };
  expect(() => parseActivityPage({ ...page, rows: [elsewhere] })).toThrow();
  // The relay never sends a null channel_id, so one is malformed too.
  expect(() =>
    parseActivityPage({ ...page, rows: [{ ...row, channel_id: null }] }),
  ).toThrow();
  // A write's echoed rows are only a hint, so there it is skipped.
  expect(
    parseIntentResponse({ outcomes: [], rows: [elsewhere] }, 0).rows,
  ).toEqual([]);
  // Without a channel_id the row is still its own channel.
  expect(parseActivityPage({ ...page, rows: [row] }).rows).toEqual([
    expect.objectContaining({
      kind: "channel",
      id: channel,
      channelId: channel,
    }),
  ]);
});

test("a /buzz/v1 error keeps its code and request id, and says who refused", () => {
  const headers = new Headers();
  const body = (code: unknown) => ({
    error: { code, request_id: "6f1c2c3e-5b0a-4a8e-9d7e-2f1b0c9a8d7e" },
  });
  expect(activityFailure(body("unauthorized"), 401, headers)).toEqual({
    error: "unauthorized",
    code: "unauthorized",
    requestId: "6f1c2c3e-5b0a-4a8e-9d7e-2f1b0c9a8d7e",
    denied: true,
  });
  expect(activityFailure(body("forbidden"), 403, headers)?.denied).toBe(true);
  expect(activityFailure(body("invalid_request"), 400, headers)).toEqual({
    error: "invalid_request",
    code: "invalid_request",
    requestId: "6f1c2c3e-5b0a-4a8e-9d7e-2f1b0c9a8d7e",
  });
  // A rate limit pauses the shared lane for the relay's Retry-After, or its
  // usual 60 s when the header is missing or unreadable.
  expect(
    activityFailure(
      body("rate_limited"),
      429,
      new Headers({ "Retry-After": "5" }),
    ),
  ).toMatchObject({ quota: "api", retryAfterMs: 6000 });
  for (const value of [undefined, "soon", "1.5"])
    expect(
      activityFailure(
        body("rate_limited"),
        429,
        new Headers(value ? { "Retry-After": value } : {}),
      ),
    ).toMatchObject({ quota: "api", retryAfterMs: 61000 });
  expect(activityFailure(body("unavailable"), 503, headers)).not.toHaveProperty(
    "quota",
  );
  // A code that disagrees with the status is not the relay's own denial.
  for (const [code, status] of [
    ["invalid_request", 403],
    ["forbidden", 401],
    ["unauthorized", 403],
  ] as const)
    expect(activityFailure(body(code), status, headers)).not.toHaveProperty(
      "denied",
    );
  // Anything else is not the relay's v2 answer and keeps the generic reading.
  for (const other of [
    body("teapot"),
    body(401),
    { error: "unauthorized" },
    { error: { request_id: "x" } },
    "<html>",
    null,
  ])
    expect(activityFailure(other, 401, headers)).toBeUndefined();
  // A malformed request id is dropped, not forwarded.
  expect(
    activityFailure(
      { error: { code: "forbidden", request_id: "<script>" } },
      403,
      headers,
    ),
  ).not.toHaveProperty("requestId");
});

test("an outcome the relay did not settle is unknown, so the caller retries it", () => {
  const response = parseIntentResponse(
    {
      outcomes: [
        { status: "applied" },
        "blocked",
        { status: "unknown", retryable: true },
      ],
      // A malformed echoed row does not cost the write its outcomes.
      rows: [{ ...page.rows[0], root_id: "e".repeat(64) }],
    },
    4,
  );
  expect(response.rows).toEqual([]);
  expect(response.outcomes).toEqual([
    "applied",
    "blocked",
    "unknown",
    "unknown",
  ]);
  expect(
    intentWire({
      type: "mark_unread",
      target: { channelId: channel, rootId: root },
      messageId: "e".repeat(64),
    }),
  ).toEqual({
    type: "mark_unread",
    target: { channel_id: channel, root_id: root },
    message_id: "e".repeat(64),
  });
});

test("only version 2 at /buzz/v1 turns the API on", () => {
  const info = (buzz_v1: unknown) => ({ name: "relay", buzz_v1 });
  expect(
    activityApiSupported(info({ version: 2, base_path: "/buzz/v1" })),
  ).toBe(true);
  expect(
    activityApiSupported(info({ version: 3, base_path: "/buzz/v1" })),
  ).toBe(false);
  expect(
    activityApiSupported(info({ version: 2, base_path: "/buzz/v2" })),
  ).toBe(false);
  expect(activityApiSupported({ name: "older relay" })).toBe(false);
  expect(activityQuery({})).toBe("/me/activity?limit=500");
  expect(activityQuery({ before: "MTc5Ng" })).toBe(
    "/me/activity?limit=500&before=MTc5Ng",
  );
  expect(activityQuery({ since: "5.17967" })).toBe(
    "/me/activity?since=5.17967",
  );
});

test("hosts accept only exact version 2 intents, without extra fields", () => {
  const target = { channel_id: channel };
  const read = { type: "mark_read", target, message_id: root, pad: "x" };
  const typed = parseIntentWire(read);
  expect(typed && intentWire(typed)).toEqual({
    type: "mark_read",
    target,
    message_id: root,
  });
  const mute = {
    type: "set_state",
    target: { channel_id: channel, root_id: root },
    state: "muted",
  };
  const muted = parseIntentWire(mute);
  expect(muted && intentWire(muted)).toEqual(mute);
  for (const rejected of [
    { type: "mark_read", target },
    { type: "mark_through", target, message_id: "short" },
    { type: "set_state", target, state: "loud" },
    { type: "carry_unread", target, message_id: root },
    { type: "mark_unread", target: { channel_id: channel, root_id: "x" } },
    { type: "mark_everything", target },
    { type: "carry_unread", target, state: { any: [1] } },
    { type: "mark_through", target, message_id: root, state: "muted" },
    { type: "toString", target },
  ])
    expect(parseIntentWire(rejected)).toBeUndefined();
  // More outcomes than intents cannot be matched to them.
  expect(
    parseIntentResponse({ outcomes: ["applied", "applied"] }, 1).outcomes,
  ).toEqual(["unknown"]);
});

test("parseActivityPage and parseIntentResponse enforce per-page change bounds", () => {
  const row = {
    kind: "channel",
    id: "ch",
    channel_id: "ch",
    at: 1,
    preview: null,
    unread: false,
    state: "default",
  };
  const tooManyRows = Array.from({ length: 1_001 }, () => row);
  expect(() => parseActivityPage({ rows: tooManyRows })).toThrow();
  const tooManyRemoved = Array.from({ length: 1_001 }, () => ({
    kind: "channel",
    id: "ch",
  }));
  expect(() =>
    parseActivityPage({ rows: [], removed: tooManyRemoved }),
  ).toThrow();
  expect(
    parseIntentResponse({ outcomes: ["applied"], rows: tooManyRows }, 1).rows,
  ).toHaveLength(1_000);
});
