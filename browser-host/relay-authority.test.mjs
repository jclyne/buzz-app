import { fixtureRelayUrl } from "../tests/relay-config.ts";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools";
import { relayBrokerPlugin } from "./relay-broker.mjs";
import { createRelaySession } from "../src/features/relay/session.ts";
import { connectBrokerTransport } from "../src/features/relay/transport.ts";

const self = getPublicKey(generateSecretKey());
const contact = getPublicKey(generateSecretKey());
async function harness(info, identity = generateSecretKey()) {
  let handler;
  const requests = [];
  const server = createServer((req, res) => {
    req.headers.origin = `http://${req.headers.host}`;
    handler(req, res);
  });
  await relayBrokerPlugin({
    archiveFile: ":memory:",
    relayUrl: fixtureRelayUrl,
    identity: () => identity,
    // Exercise real NIP-11 parsing, broker /session and browser transport.
    upstreamFetch: async (url, init) => {
      requests.push([url, init]);
      return info(url, init);
    },
  }).configureServer({
    httpServer: server,
    config: { logger: { info() {}, error() {} } },
    middlewares: {
      use(fn) {
        handler = fn;
      },
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    requests,
    connect: () => connectBrokerTransport(base),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
it.each([
  [undefined, false],
  [null, false],
  [[], false],
  [["nip-cl"], false],
  ["nip-ar", false],
  [["nip-ar"], true],
])(
  "offers artifact writes only with a NIP-AR advertisement: %j",
  async (supported_extensions, supported) => {
    const h = await harness(() =>
      Response.json({ self, supported_extensions }),
    );
    try {
      const transport = await h.connect();
      expect(transport.writer.kinds.includes(45010)).toBe(supported);
      expect(transport.configArtifacts !== undefined).toBe(supported);
      if (supported) {
        const event = await transport.configArtifacts.sign(
          {
            kind: 45010,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["ar", "1"]],
            content: "{}",
          },
          new AbortController().signal,
        );
        expect(event.kind).toBe(45010);
        expect(event.pubkey).toBe(transport.viewer);
      }
      expect(h.requests).toHaveLength(1);
    } finally {
      await h.close();
    }
  },
);
it.each([
  [{ self }, true],
  [{ self, supported_extensions: ["nip-ar"] }, true],
  // Without `self` no list can be verified.
  [{ pubkey: self }, false],
])(
  "offers pin commands where the relay names itself: %j",
  async (nip11, supported) => {
    const h = await harness(() => Response.json(nip11));
    try {
      const transport = await h.connect();
      expect(transport.writer.kinds.includes(40010)).toBe(supported);
      expect(transport.writer.kinds.includes(40011)).toBe(supported);
    } finally {
      await h.close();
    }
  },
);
it.each([
  [undefined, undefined],
  [["buzz-search-sort"], undefined],
  [["buzz-search-from"], true],
])(
  "propagates searchFrom through the relay broker only with buzz-search-from: %j",
  async (supported_extensions, expected) => {
    const h = await harness(() =>
      Response.json({ self, supported_extensions }),
    );
    try {
      const transport = await h.connect();
      expect(transport.searchFrom).toBe(expected);
    } finally {
      await h.close();
    }
  },
);
it.each([
  [undefined, undefined],
  [["buzz-group-agents"], undefined],
  [["buzz-groups"], true],
])(
  "propagates groups through the relay broker only with buzz-groups: %j",
  async (supported_extensions, expected) => {
    const h = await harness(() =>
      Response.json({ self, supported_extensions }),
    );
    try {
      const transport = await h.connect();
      expect(transport.groups).toBe(expected);
    } finally {
      await h.close();
    }
  },
);
it.each([
  ["explicit self", { self, pubkey: contact }, self, self],
  ["self without contact", { self }, self, self],
  ["contact only", { pubkey: contact }, contact, undefined],
  ["null self", { self: null, pubkey: contact }, contact, undefined],
])(
  "preserves archive authority only from %s",
  async (_label, info, author, archiveAuthority) => {
    const h = await harness(() => Response.json(info));
    try {
      const transport = await h.connect();
      expect(transport.relayAuthor).toBe(author);
      expect(transport.archiveAuthority).toBe(archiveAuthority);
      expect(h.requests).toHaveLength(1);
      expect(h.requests[0][0]).toBe(transport.scope);
      expect(h.requests[0][1].headers.Accept).toBe("application/nostr+json");
      expect(h.requests[0][1].redirect).toBe("error");
    } finally {
      await h.close();
    }
  },
);
it.each([
  null,
  [],
  {},
  { self: "", pubkey: contact },
  { self: self.toUpperCase(), pubkey: contact },
  { self: 42, pubkey: contact },
])("rejects malformed NIP-11 identity without fallback: %j", async (info) => {
  const h = await harness(() => Response.json(info));
  try {
    await expect(h.connect()).rejects.toThrow();
  } finally {
    await h.close();
  }
});
it("does not accept an identity from a failed HTTP response or cache that failure", async () => {
  let fail = true;
  const h = await harness(() =>
    Response.json({ self }, { status: fail ? 503 : 200 }),
  );
  try {
    await expect(h.connect()).rejects.toThrow();
    fail = false;
    expect((await h.connect()).archiveAuthority).toBe(self);
    expect(h.requests).toHaveLength(2);
  } finally {
    await h.close();
  }
});

it("actual broker → verified transport → session rejects a corrupted archive envelope", async () => {
  const secret = generateSecretKey();
  const author = getPublicKey(secret);
  const event = finalizeEvent(
    { kind: 13535, created_at: 1, tags: [["-"], ["p", contact]], content: "" },
    secret,
  );
  let corrupt = true;
  const h = await harness((url) =>
    String(url).endsWith("/query")
      ? Response.json([
          { ...event, sig: corrupt ? "0".repeat(128) : event.sig },
        ])
      : Response.json({ self: author, pubkey: contact }),
  );
  // Finite read contract only; do not open an upstream WebSocket in this test.
  const { subscribe: _live, ...transport } = await h.connect();
  const owner = createRelaySession(transport);
  try {
    await owner.session.archives.refresh();
    expect(owner.session.archives.snapshot().status).toBe("error");
    expect(owner.session.archives.state(contact)).toBe("unknown");
    corrupt = false;
    await owner.session.archives.refresh();
    expect(owner.session.archives.state(contact)).toBe("archived");
  } finally {
    owner.dispose();
    await h.close();
  }
});

it.each([Infinity, 100.5])(
  "raw HTTP profile time %s fails the entire read, not just the malformed row",
  async (created_at) => {
    const key = generateSecretKey();
    const author = getPublicKey(key);
    const older = finalizeEvent(
      { kind: 0, created_at: 1, content: "{}", tags: [] },
      key,
    );
    const invalid = finalizeEvent(
      { kind: 0, created_at, content: "{}", tags: [] },
      key,
    );
    let malformed = true;
    const filter = { authors: [author], kinds: [0], limit: 500 };
    const h = await harness((url, init) => {
      if (!String(url).endsWith("/query")) return Response.json({ self });
      expect(JSON.parse(init.body)).toEqual([filter]);
      return new Response(
        JSON.stringify(malformed ? [older, invalid] : [older]).replace(
          '"created_at":null',
          '"created_at":1e400',
        ),
        { headers: { "Content-Type": "application/json" } },
      );
    });
    const transport = await h.connect();
    try {
      await expect(transport.query([filter])).rejects.toThrow();
      malformed = false;
      expect(await transport.query([filter])).toEqual([older]);
    } finally {
      await h.close();
    }
  },
);
it("raw HTTP overflow archive cannot poison the ordering fence across clear and valid retry", async () => {
  const key = generateSecretKey(),
    author = getPublicKey(key);
  const bad = finalizeEvent(
    {
      kind: 13535,
      created_at: Infinity,
      content: "",
      tags: [["-"], ["p", contact]],
    },
    key,
  );
  const good = finalizeEvent(
    { kind: 13535, created_at: 200, content: "", tags: [["-"]] },
    key,
  );
  let malformed = true;
  const h = await harness((url) =>
    !String(url).endsWith("/query")
      ? Response.json({ self: author })
      : new Response(
          JSON.stringify([malformed ? bad : good]).replace(
            '"created_at":null',
            '"created_at":1e400',
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
  );
  const { subscribe: _live, ...transport } = await h.connect();
  const owner = createRelaySession(transport);
  try {
    await owner.session.archives.refresh();
    expect(owner.session.archives.snapshot().status).toBe("error");
    expect(owner.session.archives.state(contact)).toBe("unknown");
    await owner.clearCache();
    malformed = false;
    await owner.session.archives.refresh();
    expect(owner.session.archives.snapshot()).toMatchObject({
      status: "ready",
      createdAt: 200,
    });
    expect(owner.session.archives.state(contact)).toBe("not-archived");
  } finally {
    owner.dispose();
    await h.close();
  }
});

it("refreshes NIP-SL authority across session/sign/send-later-info, coalesces concurrent reads, and enforces query & finalized-size guardrails", async () => {
  const key = generateSecretKey();
  const viewer = getPublicKey(key);
  const other = getPublicKey(generateSecretKey());
  const d = "a".repeat(32);
  let nip11Calls = 0;
  let releaseNip11;
  let mode = "accepting"; // accepting | paused | withdrawn | oversized
  const makeInfo = (accepting) => ({
    self,
    supported_extensions: ["nip-sl"],
    limitation: { max_limit: 1000 },
    send_later: {
      v: 1,
      accepting,
      kinds: [9],
      limitation: {
        max_not_before_delta: 10_368_000,
        // Few enough that a full read still holds max_content_len.
        max_pending: 4,
        release_window: 900,
        text_retention: 604_800,
        status_retention: 2_592_000,
        max_content_len: 524_288,
      },
    },
  });
  const h = await harness(async (url) => {
    if (String(url).endsWith("/query")) return Response.json([]);
    nip11Calls++;
    if (releaseNip11) await releaseNip11;
    if (mode === "oversized")
      return new Response(
        JSON.stringify({ self, pad: "x".repeat(1024 * 1024 + 64) }),
        { headers: { "Content-Type": "application/nostr+json" } },
      );
    if (mode === "withdrawn") return Response.json({ self });
    return Response.json(makeInfo(mode === "accepting"));
  }, key);
  const post = (path, body) =>
    fetch(`${h.base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: h.base },
      body: JSON.stringify(body),
    });
  const now = Math.floor(Date.now() / 1000);
  const activeTemplate = (contentText = "hello") => {
    const inner = finalizeEvent(
      {
        kind: 9,
        created_at: now + 600,
        tags: [["h", "c1"]],
        content: contentText,
      },
      key,
    );
    return {
      kind: 30360,
      created_at: now,
      content: JSON.stringify(inner),
      tags: [
        ["d", d],
        ["not_before", String(now + 600)],
        ["generation", "1"],
        ["alt", "Scheduled message"],
      ],
    };
  };
  try {
    // 1. Initial /session advertises accepting: true; signing active 30360 succeeds.
    const t1 = await h.connect();
    expect(t1.scheduledSends?.limits.accepting).toBe(true);
    expect((await post("/api/relay/sign", activeTemplate())).status).toBe(200);

    // 2. Query guardrails apply uniformly across all limits (including <= 500):
    // viewer-bound within max_limit passes; non-viewer, extra keys, mixed kinds,
    // and over-limit are rejected regardless of limit.
    for (const limit of [1, 500, 1000]) {
      expect(
        (
          await post("/api/relay/query", [
            {
              kinds: [30360],
              authors: [viewer],
              limit,
              consistency: "strong",
            },
          ])
        ).status,
      ).toBe(200);
    }
    for (const badFilter of [
      [{ kinds: [30360], authors: [other], limit: 500 }],
      [{ kinds: [30360], authors: [other], limit: 1000 }],
      [
        {
          kinds: [30360],
          authors: [viewer],
          limit: 500,
          search: "secret",
          include_aux: true,
        },
      ],
      [{ kinds: [30360], authors: [viewer], limit: 1000, search: "secret" }],
      [{ kinds: [30361], "#p": [viewer], limit: 500, include_aux: true }],
      [{ kinds: [30361], "#p": [viewer], limit: 1000, thread_window: true }],
      [{ kinds: [9, 30360], authors: [viewer], limit: 10 }],
      [{ kinds: [30360], authors: [viewer], limit: 1001 }],
    ]) {
      expect((await post("/api/relay/query", badFilter)).status).toBe(400);
    }

    // 3. Finalized kind:30360 size check on /sign rejects events over 512 KiB - 16
    // even when the unsigned template body itself fits within the limit.
    const probe = activeTemplate("a");
    const overhead = Buffer.byteLength(JSON.stringify(probe)) - 1;
    const bigTemplate = activeTemplate("a".repeat(524_272 - overhead - 100));
    expect(Buffer.byteLength(JSON.stringify(bigTemplate))).toBeLessThanOrEqual(
      524_272,
    );
    const bigRes = await post("/api/relay/sign", bigTemplate);
    expect(bigRes.status).toBe(400);
    expect(await bigRes.json()).toMatchObject({
      error: "Relay event is too large",
    });

    // 4. Flipping upstream to accepting: false immediately blocks /sign for active
    // 30360 and updates /session on reload, while cancel still signs.
    mode = "paused";
    expect((await post("/api/relay/sign", activeTemplate())).status).toBe(400);
    expect(
      (
        await post("/api/relay/sign", {
          kind: 30360,
          created_at: now,
          content: "",
          tags: [
            ["d", d],
            ["generation", "2"],
          ],
        })
      ).status,
    ).toBe(200);
    const t2 = await h.connect();
    expect(t2.scheduledSends?.limits.accepting).toBe(false);

    // 5. Withdrawing descriptor removes scheduledSends on /session and blocks
    // scheduled-send queries at every limit (both <= 500 and > 500).
    mode = "withdrawn";
    const t3 = await h.connect();
    expect(t3.scheduledSends).toBeUndefined();
    for (const limit of [1, 500, 1000]) {
      expect(
        (
          await post("/api/relay/query", [
            { kinds: [30360], authors: [viewer], limit },
          ])
        ).status,
      ).toBe(400);
    }

    // 6. Restoring descriptor re-enables /session and /sign.
    mode = "accepting";
    const t4 = await h.connect();
    expect(t4.scheduledSends?.limits.accepting).toBe(true);

    // 7. 15 concurrent /send-later-info calls coalesce into 1 upstream NIP-11 fetch.
    nip11Calls = 0;
    let unblock;
    releaseNip11 = new Promise((resolve) => {
      unblock = resolve;
    });
    const burst = Promise.all(
      Array.from({ length: 15 }, () =>
        fetch(`${h.base}/api/relay/send-later-info`),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    unblock();
    releaseNip11 = undefined;
    const responses = await burst;
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(nip11Calls).toBe(1);

    // 8. Oversized NIP-11 (> 1 MiB) is rejected by the byte cap.
    mode = "oversized";
    const oversizedRes = await fetch(`${h.base}/api/relay/send-later-info`);
    expect(oversizedRes.status).toBe(502);
  } finally {
    await h.close();
  }
});

it("caps scheduled-send query bodies at 16 MiB across limits and error statuses, evicts aborted authority flights, and falls back to cached authority on /session outages", async () => {
  const key = generateSecretKey();
  const viewer = getPublicKey(key);
  let queryMode = "ok"; // ok | oversized-200 | oversized-500
  let infoMode = "ok"; // ok | slow-abort | down | rate-limit
  let nip11Calls = 0;
  let firstFlightStarted;
  const firstStarted = new Promise((resolve) => {
    firstFlightStarted = resolve;
  });
  const infoPayload = () => ({
    self,
    supported_extensions: ["nip-sl"],
    limitation: { max_limit: 1000 },
    send_later: {
      v: 1,
      accepting: true,
      kinds: [9],
      limitation: {
        max_not_before_delta: 10_368_000,
        max_pending: 100,
        release_window: 900,
        text_retention: 604_800,
        status_retention: 2_592_000,
        max_content_len: 524_288,
      },
    },
  });
  const bigChunk = "x".repeat(1024 * 1024);
  const oversizedStream = () =>
    new ReadableStream({
      start(controller) {
        const encoded = new TextEncoder().encode(bigChunk);
        for (let i = 0; i < 17; i++) controller.enqueue(encoded);
        controller.close();
      },
    });
  const h = await harness(async (url, init) => {
    if (String(url).endsWith("/query")) {
      if (queryMode === "oversized-200")
        return new Response(oversizedStream(), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      if (queryMode === "oversized-500")
        return new Response(oversizedStream(), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      return Response.json([]);
    }
    nip11Calls++;
    if (infoMode === "slow-abort" && nip11Calls === 2) {
      firstFlightStarted();
      await new Promise((resolve) => setTimeout(resolve, 40));
      init.signal?.throwIfAborted();
    }
    if (infoMode === "down") {
      const err = new Error("connect ECONNREFUSED");
      err.code = "ECONNREFUSED";
      throw err;
    }
    if (infoMode === "rate-limit") {
      return new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "15" },
      });
    }
    if (infoMode === "http-500") {
      return new Response("upstream error", { status: 500 });
    }
    if (infoMode === "oversized-nip11") {
      return new Response("x".repeat(2 * 1024 * 1024), {
        status: 200,
        headers: { "Content-Type": "application/nostr+json" },
      });
    }
    if (infoMode === "no-identity") {
      return Response.json({ supported_extensions: ["nip-sl"] });
    }
    return Response.json(infoPayload());
  }, key);
  const post = (path, body) =>
    fetch(`${h.base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: h.base },
      body: JSON.stringify(body),
    });
  try {
    // Seed authority cache via /session.
    const initial = await h.connect();
    expect(initial.scheduledSends?.limits.accepting).toBe(true);

    // 1. 16 MiB cap applies to limit <= 500 AND non-200 responses.
    queryMode = "oversized-200";
    for (const limit of [1, 500, 1000]) {
      const res = await post("/api/relay/query", [
        { kinds: [30360], authors: [viewer], limit },
      ]);
      expect(res.status).toBe(500);
    }
    queryMode = "oversized-500";
    for (const limit of [500, 1000]) {
      const res = await post("/api/relay/query", [
        { kinds: [30360], authors: [viewer], limit },
      ]);
      expect(res.status).toBe(500);
      expect((await res.text()).length).toBeLessThan(128);
    }
    queryMode = "ok";

    // 2. Aborting caller 1 while upstream is unwinding must not poison caller 2.
    infoMode = "slow-abort";
    const ac1 = new AbortController();
    const caller1 = fetch(`${h.base}/api/relay/send-later-info`, {
      signal: ac1.signal,
    }).catch(() => {});
    await firstStarted;
    ac1.abort();
    // Yield just long enough for the broker to see caller 1 disconnect while
    // upstream is still inside its 40 ms unwind.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const caller2 = await fetch(`${h.base}/api/relay/send-later-info`);
    await caller1;
    expect(caller2.status).toBe(200);
    expect(nip11Calls).toBe(3);

    // 3. /api/relay/session falls back to cached authority with accepting=false
    // on transient outages / rate-limit pauses, and fails closed on non-transient errors.
    infoMode = "http-500";
    expect((await fetch(`${h.base}/api/relay/session`)).status).toBe(500);
    infoMode = "oversized-nip11";
    expect((await fetch(`${h.base}/api/relay/session`)).status).toBe(500);
    infoMode = "no-identity";
    expect((await fetch(`${h.base}/api/relay/session`)).status).toBe(500);

    infoMode = "down";
    const duringOutage = await h.connect();
    expect(duringOutage.scheduledSends?.limits.accepting).toBe(false);

    infoMode = "rate-limit";
    const duringRateLimit = await h.connect();
    expect(duringRateLimit.scheduledSends?.limits.accepting).toBe(false);
    // Second call during active 429 admission pause also falls back with accepting=false.
    const duringPause = await h.connect();
    expect(duringPause.scheduledSends?.limits.accepting).toBe(false);
  } finally {
    await h.close();
  }
});
