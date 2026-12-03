import { openChannelDetails } from "./channel-details.mjs";
import { test, expect } from "./fixture.mjs";
import { open, edge, settle } from "./timeline.mjs";

// These journeys cover real document boot, IndexedDB reload, React session
// replacement and DOM continuity. Failure/corruption matrices live in Vitest.
test.use({
  launchAnimation: true,
  productionBroker: true,
  pluginFixtures: true,
  savedSidebar: true,
  historyCounts: { alpha: 1, beta: 40 },
});
const held = () => {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
};
async function cached(page) {
  return page.evaluate(async () => {
    async function read(name, version, stores) {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, version);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(stores);
          const requests = stores.map((store) =>
            tx.objectStore(store).getAll(),
          );
          tx.oncomplete = () => resolve(requests.map(({ result }) => result));
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }
    const [[heads, startup], [roster, manifest]] = await Promise.all([
      read("buzz-channel-heads-v1", 2, ["heads", "startup"]),
      read("buzz-channel-roster-v1", 3, ["channels", "manifest"]),
    ]);
    return {
      heads,
      startup,
      roster: roster.filter(({ events }) => events),
      manifest,
    };
  });
}
async function openLegacyCachePage(page, origin) {
  // A downgraded build edits storage after the newer document has closed.
  const url = new URL("/legacy-startup-cache", origin).href;
  await page.route(url, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto(url);
}
test("reload restores the selected conversation/groups before handshake and updates without replacing its DOM", async ({
  page,
  app,
}) => {
  const beta = app.histories.get("primary/beta");
  const last = beta.at(-1);
  const image = "https://primary.example/media/startup.svg";
  beta[beta.length - 1] = app.sign({
    kind: 9,
    content: last.content,
    created_at: last.created_at,
    tags: [
      ...last.tags,
      ["imeta", `url ${image}`, "m image/svg+xml", "dim 640x400"],
    ],
  });
  // Relay media needs the connection's proxy on web, so the cached session
  // shows a sized placeholder until the handshake completes.
  await page.route(
    (url) =>
      url.pathname.endsWith("/media") && url.searchParams.get("url") === image,
    (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="teal"/></svg>',
      }),
  );
  await open(page, app);
  await page.getByRole("button", { name: "Beta", exact: true }).click();
  const history = page.getByRole("region", { name: "Channel message history" });
  await expect(history).toContainText("primary beta message 39");
  await expect(page.getByText("Work", { exact: true })).toBeVisible();
  // Beta reads ahead; the reload leaves that read unanswered.
  await expect.poll(() => app.pending.length).toBe(1);
  const [unanswered] = app.pending.splice(0);
  expect(unanswered.channel).toBe("beta");
  const composer = page.getByRole("textbox", {
    name: "Message #Beta",
    exact: true,
  });
  await composer.fill("Keep this draft");
  await expect
    .poll(async () =>
      (await cached(page)).heads.some((h) => h.channelId === "beta"),
    )
    .toBe(true);
  await expect
    .poll(async () => {
      const { startup, roster } = await cached(page);
      return startup.some((r) => r.data.preferences) && roster.length > 0;
    })
    .toBe(true);
  const gate = held();
  let requested = false;
  await page.route("**/api/relay/*/session", async (route) => {
    requested = true;
    await gate.promise;
    await route.fallback();
  });
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => requested).toBe(true);
    await expect(history).toContainText("primary beta message 39");
    await expect(page.getByText("Work", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Loading your sidebar…", { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Reconnecting…")).toHaveCount(0);
    await expect(composer).toBeDisabled();
    await expect(composer).toHaveText("Keep this draft");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Unread channel visit expired" }),
    ).toHaveCount(0);
    const placeholder = history.locator(
      '[class*="attachmentImage"][aria-hidden="true"]',
    );
    await expect(placeholder).toBeVisible();
    await expect(placeholder).toBeEmpty();
    await settle(page);
    const cachedImage = await placeholder.boundingBox();
    const cachedHistory = await history.boundingBox();
    const retained = await history.elementHandle();
    await page.evaluate(() => {
      window.startupFrames = [];
      window.startupObserving = true;
      const frame = () => {
        if (!window.startupObserving) return;
        const history = document.querySelector(
          '[aria-label="Channel message history"]',
        );
        window.startupFrames.push(
          history?.textContent?.includes("primary beta message 39") ?? false,
        );
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    gate.release();
    await expect(page.getByText("Reconnecting…")).toHaveCount(0);
    await expect(composer).toHaveText("Keep this draft");
    await expect(composer).toBeEditable();
    const image = history.getByRole("link", {
      name: "Open image attachment",
      exact: true,
    });
    await expect(image).toBeVisible();
    await settle(page);
    const liveImage = await image.boundingBox();
    const liveHistory = await history.boundingBox();
    expect(Math.abs(liveImage.height - cachedImage.height)).toBeLessThan(1);
    expect(Math.abs(liveImage.width - cachedImage.width)).toBeLessThan(1);
    expect(Math.abs(liveHistory.height - cachedHistory.height)).toBeLessThan(1);
    await expect
      .poll(() => retained.evaluate((node) => node.isConnected))
      .toBe(true);
    const frames = await page.evaluate(() => {
      window.startupObserving = false;
      return window.startupFrames;
    });
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every(Boolean)).toBe(true);
    await expect.poll(() => app.relay.hasRoute("primary", "beta")).toBe(true);
    const live = app.append("primary", "beta", "Live after cached promotion");
    await expect(
      history.locator(`[data-message-id="${live.id}"]`),
    ).toBeVisible();
    expect(await retained.evaluate((node) => node.isConnected)).toBe(true);
    // Visible appended content can precede Virtua's final follow-to-bottom
    // measurement. Establish that layout before measuring a wheel distance.
    await settle(page);
    // The reloaded session reads ahead, or the top edge asks.
    await edge(page, -1);
    await expect.poll(() => app.pending.length).toBe(1);
    const older = app.pending.shift();
    expect(older.channel).toBe("beta");
    expect(
      older.events.some((event) =>
        event.content.startsWith("primary beta message 1\n"),
      ),
    ).toBe(true);
    await expect(
      history.getByRole("button", { name: "Loading older…", exact: true }),
    ).toBeVisible();
    older.release();
    await expect(
      history.getByRole("button", { name: "Loading older…", exact: true }),
    ).toHaveCount(0);
    await settle(page);
    await expect(history).toContainText("primary beta message 1");
    // A missed live event is learned only by the current session's explicit refresh.
    const missed = app.append(
      "primary",
      "beta",
      "Fetched by successor refresh",
      false,
    );
    await openChannelDetails(page);
    await page.getByText("Diagnostics", { exact: true }).click();
    await page
      .getByRole("button", { name: "Refresh messages", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Close Channel settings tab", exact: true })
      .click();
    await settle(page);
    await edge(page, 1);
    await expect(
      history.locator(`[data-message-id="${missed.id}"]`),
    ).toBeAttached();
    expect(await retained.evaluate((node) => node.isConnected)).toBe(true);
    await retained.dispose();
  } finally {
    gate.release();
  }
});

test("fresh roster omission removes cached conversation and its next-launch record", async ({
  page,
  app,
}) => {
  await open(page, app);
  await expect
    .poll(async () =>
      (await cached(page)).heads.some((h) => h.channelId === "alpha"),
    )
    .toBe(true);
  const gate = held();
  let requested = false;
  await page.route("**/api/relay/*/session", async (route) => {
    requested = true;
    await gate.promise;
    await route.fallback();
  });
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => requested).toBe(true);
    await expect(
      page.getByRole("region", { name: "Channel message history" }),
    ).toContainText("primary alpha message 0");
    app.omitChannel("alpha");
    gate.release();
    await expect(page.locator('[data-channel-id="alpha"]')).toHaveCount(0);
    await expect(
      page.getByText("primary alpha message 0", { exact: false }),
    ).toHaveCount(0);
    await expect
      .poll(async () => {
        const { heads, roster } = await cached(page);
        return (
          heads.every((head) => head.channelId !== "alpha") &&
          roster.every((row) => row.channelId !== "alpha")
        );
      })
      .toBe(true);
  } finally {
    gate.release();
  }
});

test.describe("one saved community", () => {
  // The reloaded page's session requests share this harness's HTTP/1.1 origin
  // with the old page's streams, which WebKit releases late; a second
  // community's streams can then queue them past the paint deadline. Native
  // streams use IPC, not this pool.
  test.use({ savedCommunities: ["primary"] });
  test("offline reload remains readable and recovers in place on the browser online signal", async ({
    page,
    app,
  }) => {
    await open(page, app);
    await expect
      .poll(async () =>
        (await cached(page)).heads.some((h) => h.channelId === "alpha"),
      )
      .toBe(true);
    await page.route("**/api/relay/*/session", async (route) => {
      app.report.startupFailures ??= [];
      app.report.startupFailures.push(route.request().url());
      await route.fulfill({ status: 502, json: { error: "Fixture offline" } });
    });
    await page.clock.install();
    const failedSession = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith("/session") &&
        response.status() === 502,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await failedSession;
    await expect
      .poll(() =>
        page.evaluate(() => window.fixtureRelay.snapshot().retrying),
      )
      .toBe(true);
    const history = page.getByRole("region", {
      name: "Channel message history",
    });
    await expect(history).toContainText("primary alpha message 0");
    await expect(
      page.getByRole("button", { name: /Retry connection|Try again/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
    ).toBeDisabled();
    const retained = await history.elementHandle();
    await page.unroute("**/api/relay/*/session");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(
      page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
    ).toBeEditable();
    await expect
      .poll(() =>
        page.evaluate(() => !!window.fixtureRelay.snapshot().retrying),
      )
      .toBe(false);
    await expect(history).toContainText("primary alpha message 0");
    await expect(
      page.getByRole("button", { name: /Retry connection|Try again/ }),
    ).toHaveCount(0);
    expect(await retained.evaluate((node) => node.isConnected)).toBe(true);
    await retained.dispose();
  });
});

// One theme: the light/dark colors are styling; dark also covers the mark filter.
for (const theme of ["dark"]) {
  test(`document launch uses ${theme} background and a centered logo before React`, async ({
    page,
    app,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(
      (theme) => localStorage.setItem("buzz-appearance.v1", theme),
      theme,
    );
    const gate = held();
    let requested = false;
    await page.route("**/assets/*.js", async (route) => {
      requested = true;
      await gate.promise;
      await route.continue();
    });
    try {
      await page.goto(app.origin, { waitUntil: "commit" });
      await expect.poll(() => requested).toBe(true);
      const launch = page.getByRole("status", { name: "Opening Buzz" });
      await expect(launch).toBeVisible();
      await expect(launch).toHaveCSS(
        "background-color",
        theme === "dark" ? "rgb(16, 16, 16)" : "rgb(241, 241, 242)",
      );
      await expect(launch.getByRole("img", { name: "Buzz" })).toHaveCSS(
        "filter",
        theme === "dark" ? "invert(1)" : "none",
      );
      const image = launch.getByRole("img", { name: "Buzz" });
      const displayedAsset = () =>
        image.evaluate((element) =>
          element.currentSrc ? new URL(element.currentSrc).pathname : "",
        );
      await expect(image).toHaveAttribute("src", "/buzz-loading-mark.svg");
      await expect.poll(displayedAsset).toBe("/buzz-loading-mark.svg");
      await expect(launch).toHaveAttribute("data-started-at", /^\d+(\.\d+)?$/);
      await expect(
        launch.locator('source[media="(prefers-reduced-motion: reduce)"]'),
      ).toHaveAttribute("srcset", "/buzz-mark.svg");
      const mark = await image.boundingBox();
      const viewport = page.viewportSize();
      expect(
        Math.abs(mark.x + mark.width / 2 - viewport.width / 2),
      ).toBeLessThan(1);
      expect(
        Math.abs(mark.y + mark.height / 2 - viewport.height / 2),
      ).toBeLessThan(1);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect.poll(displayedAsset).toBe("/buzz-mark.svg");
    } finally {
      gate.release();
    }
    await expect(
      page.getByRole("status", { name: "Opening Buzz" }),
    ).toHaveCount(0);
  });
}

test("launch waits for the initial sidebar and message history before revealing the workspace", async ({
  page,
  app,
}) => {
  const now = new Date();
  // Make the launch settling budget independent of how fast the runner is.
  await page.clock.install({ time: new Date(now.getTime() - 60_000) });
  await page.clock.pauseAt(now);
  app.relay.holdUnread();
  const head = held();
  let requested = false;
  await page.route("**/api/relay/primary/query", async (route) => {
    if (
      route
        .request()
        .postDataJSON()
        .some((filter) => filter.top_level && filter["#h"]?.includes("alpha"))
    ) {
      requested = true;
      await head.promise;
    }
    await route.continue().catch(() => {});
  });
  try {
    await page.goto(app.origin, { waitUntil: "domcontentloaded" });
    const launch = page.getByRole("status", { name: "Opening Buzz" });
    await expect(launch).toBeVisible();
    await expect(page.locator("#root")).toHaveAttribute("inert", "");
    await expect(page.locator("#root")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator("#buzz-toast-root")).toHaveAttribute("inert", "");
    await expect(page.locator("#buzz-toast-root")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(
      page.locator('[aria-label="Sidebar"][data-buzz-launch-pending]'),
    ).toBeAttached();
    await page.clock.runFor(1900);
    await expect(launch).toBeVisible();

    app.relay.releaseUnread();
    await expect.poll(() => requested).toBe(true);
    await expect(
      page.locator('[aria-label="Sidebar"][data-buzz-launch-pending]'),
    ).toHaveCount(0);
    const composer = page.locator(
      '#root [role="textbox"][contenteditable="true"]',
    );
    await expect(composer).toBeAttached();
    await expect(composer).not.toBeFocused();
    await expect(page.locator("[data-buzz-launch-pending]")).toBeAttached();
    await page.clock.runFor(1000);
    await expect(launch).toBeVisible();

    head.release();
    await page.clock.resume();
    await expect(
      page.getByRole("region", { name: "Channel message history" }),
    ).toContainText("primary alpha message 0");
    await expect(page.locator("[data-buzz-launch-pending]")).toHaveCount(0);
    await expect(launch).toHaveCount(0);
    await expect(composer).toBeFocused();
    await expect(page.locator("#root")).not.toHaveAttribute("inert");
    await expect(page.locator("#root")).not.toHaveAttribute("aria-hidden");
    await expect(page.locator("#buzz-toast-root")).not.toHaveAttribute("inert");
    await expect(page.locator("#buzz-toast-root")).not.toHaveAttribute(
      "aria-hidden",
    );
  } finally {
    app.relay.releaseUnread();
    head.release();
  }
});

test("cached workspace remains usable when live reconnect stalls", async ({
  page,
  app,
}) => {
  await open(page, app);
  await expect
    .poll(async () =>
      (await cached(page)).heads.some((head) => head.channelId === "alpha"),
    )
    .toBe(true);
  const connection = held();
  let requested = false;
  await page.route("**/api/relay/*/session", async (route) => {
    requested = true;
    await connection.promise;
    await route.fallback();
  });
  await page.clock.install();
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => requested).toBe(true);
    await expect(
      page.getByRole("region", {
        name: "Channel message history",
        includeHidden: true,
      }),
    ).toContainText("primary alpha message 0");
    // Cached content mounts behind the launch overlay. Advance its settling
    // budget, next animation cycle, and fade before requiring accessible UI.
    await page.clock.runFor(3 * 1760 + 240);
    await expect(
      page.getByRole("region", { name: "Channel message history" }),
    ).toContainText("primary alpha message 0");
    await expect(
      page.getByRole("status", { name: "Opening Buzz" }),
    ).toHaveCount(0);
  } finally {
    connection.release();
  }
});

test.describe("populated device cache", () => {
  const channels = [
    "alpha",
    ...Array.from({ length: 63 }, (_, i) => `saved-${i}`),
  ];
  test.use({
    channelIds: channels,
    historyCounts: Object.fromEntries(channels.map((id) => [id, 20])),
  });
  test("selected conversation paints with 64 saved heads while handshake is held", async ({
    page,
    app,
  }, info) => {
    await open(page, app);
    await expect
      .poll(async () => (await cached(page)).roster.length > 0)
      .toBe(true);
    const input = app.startupCache();
    expect(input.heads).toHaveLength(64);
    expect(input.discovery).toHaveLength(128);
    await page.evaluate(async (input) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("buzz-channel-heads-v1", 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["heads", "startup"], "readwrite");
        const request = tx.objectStore("startup").getAll();
        request.onsuccess = () => {
          const row = request.result.find((r) => r.data.rosterEpoch);
          delete row.data.rosterEpoch;
          row.data.discovery = {
            savedAt: Date.now(),
            relayAuthor: input.discovery[0].pubkey,
            events: input.discovery,
          };
          tx.objectStore("startup").put(row);
          for (const head of input.heads)
            tx.objectStore("heads").put({
              ...head,
              scope: row.key,
              key: `${row.key}:${head.channelId}`,
              bytes: JSON.stringify(head).length,
            });
        };
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, input);
    await page.addInitScript(() => {
      window.startupMeasure = { loadingFrames: [], firstHistoryMs: null };
      const frame = () => {
        const body = document.body?.textContent ?? "";
        if (
          /Connecting to relay|Loading your sidebar|Loading channels/.test(body)
        )
          window.startupMeasure.loadingFrames.push(body);
        if (
          document
            .querySelector('[aria-label="Channel message history"]')
            ?.textContent?.includes("primary alpha message 19")
        ) {
          window.startupMeasure.firstHistoryMs = performance.now();
          return;
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const gate = held();
    let requested = false;
    await page.route("**/api/relay/*/session", async (route) => {
      requested = true;
      await gate.promise;
      await route.fallback();
    });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect.poll(() => requested).toBe(true);
      await expect
        .poll(() => page.evaluate(() => window.startupMeasure.firstHistoryMs))
        .not.toBeNull();
      const measured = await page.evaluate(() => window.startupMeasure);
      expect(measured.loadingFrames).toEqual([]);
      const result = {
        engine: info.project.name,
        heads: input.heads.length,
        events: input.heads.reduce((n, h) => n + h.events.length, 0),
        discoveryEvents: input.discovery.length,
        bytes: JSON.stringify(input).length,
        firstHistoryMs: measured.firstHistoryMs,
      };
      console.log("STARTUP_SCALE", JSON.stringify(result));
      await info.attach("startup-scale.json", {
        body: JSON.stringify(result),
        contentType: "application/json",
      });
    } finally {
      gate.release();
    }
  });
});

test.describe("saved DM labels", () => {
  test.use({ dmLabels: true });
  test("restores the sidebar name even when the DM was never opened", async ({
    page,
    app,
  }) => {
    await open(page, app);
    const dm = page.getByRole("button", { name: "Alice Fixture", exact: true });
    await expect(dm).toBeVisible();
    await expect
      .poll(async () =>
        (await cached(page)).startup.some(
          (r) =>
            Array.isArray(r.data) &&
            r.data.some((p) => p.pubkey === app.participants[0]),
        ),
      )
      .toBe(true);
    const gate = held();
    let requested = false;
    await page.route("**/api/relay/*/session", async (route) => {
      requested = true;
      await gate.promise;
      await route.fallback();
    });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect.poll(() => requested).toBe(true);
      await expect(dm).toBeVisible();
      app.relay.holdProfiles(app.participants);
      gate.release();
      await expect(
        page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
      ).toBeEditable();
      await expect(dm).toBeVisible();
    } finally {
      app.relay.releaseProfiles();
      gate.release();
    }
  });
});

test.describe("pending startup navigation", () => {
  test("cold conversation access stays behind launch until resolution fails", async ({
    page,
    app,
  }) => {
    const gate = held();
    let requested = false;
    await page.route("**/api/relay/primary/query", async (route) => {
      if (
        route
          .request()
          .postDataJSON()
          .some(
            (filter) =>
              filter.kinds?.includes(39002) &&
              filter["#d"]?.includes("outside-roster"),
          )
      ) {
        requested = true;
        await gate.promise;
      }
      await route.continue().catch(() => {});
    });
    try {
      await page.clock.install();
      const target = {
        version: 1,
        kind: "conversation",
        channelId: "outside-roster",
        scope: {
          viewer: app.viewer,
          communityOrigin: "https://primary.example",
        },
      };
      await page.goto(
        `${app.origin}/#buzz=${encodeURIComponent(JSON.stringify(target))}`,
      );
      await expect.poll(() => requested).toBe(true);
      const checking = page.getByText("Checking conversation access…", {
        exact: true,
      });
      await expect(checking).toBeVisible();
      await expect(checking).toHaveAttribute(
        "data-buzz-launch-pending",
        "required",
      );
      await page.clock.runFor(3700);
      await expect(page.locator("#buzz-launch")).toBeVisible();
      gate.release();
      await expect(page.locator("#buzz-launch")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "This page isn’t available" }),
      ).toBeVisible();
    } finally {
      gate.release();
    }
  });

  test("waits for a conversation absent from the saved roster, then opens it live", async ({
    page,
    app,
  }) => {
    await open(page, app);
    const scope = `${app.viewer}:https://primary.example`;
    await expect
      .poll(async () =>
        (await cached(page)).roster.some(
          (row) => row.scope === scope && row.channelId === "beta",
        ),
      )
      .toBe(true);
    // An older build writes its roster from before Beta was joined.
    await openLegacyCachePage(page, app.origin);
    const { discovery } = app.startupCache();
    await page.evaluate(
      ({ events, relayAuthor, scope }) =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open("buzz-channel-heads-v1", 2);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction("startup", "readwrite");
            const store = tx.objectStore("startup");
            const found = store.get(scope);
            found.onsuccess = () => {
              const row = found.result;
              row.data.discovery = { savedAt: Date.now(), relayAuthor, events };
              store.put(row);
            };
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
          };
        }),
      {
        scope,
        relayAuthor: discovery[0].pubkey,
        events: discovery.filter(
          (event) =>
            !event.tags.some(([key, value]) => key === "d" && value === "beta"),
        ),
      },
    );
    const gate = held();
    let requested = false;
    await page.route("**/api/relay/*/session", async (route) => {
      requested = true;
      await gate.promise;
      await route.fallback();
    });
    try {
      await page.goto(app.origin, { waitUntil: "domcontentloaded" });
      await expect.poll(() => requested).toBe(true);
      await expect(
        page.getByRole("button", { name: "Alpha", exact: true }),
      ).toBeVisible();
      await expect
        .poll(async () => {
          const disk = await cached(page);
          return {
            hasBeta: disk.roster.some(
              (row) => row.scope === scope && row.channelId === "beta",
            ),
            hasLegacyRoster: disk.startup.some(
              (row) => row.key === scope && "discovery" in row.data,
            ),
            hasPreferences: disk.startup.some(
              (row) => row.key === scope && row.data.preferences,
            ),
          };
        })
        .toEqual({
          hasBeta: false,
          hasLegacyRoster: false,
          hasPreferences: true,
        });
      await expect(page.getByText("Reconnecting…")).toHaveCount(0);
      await page.evaluate((viewer) => {
        window.startupNavigation = undefined;
        void window.fixtureNavigation
          .open({
            version: 1,
            kind: "conversation",
            channelId: "beta",
            scope: { viewer, communityOrigin: "https://primary.example" },
          })
          .then((result) => {
            window.startupNavigation = result;
          });
      }, app.viewer);
      await expect(
        page.getByText("Checking conversation access…", { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => window.startupNavigation ?? null),
      ).toBeNull();
      gate.release();
      await expect(
        page.getByRole("textbox", { name: "Message #Beta", exact: true }),
      ).toBeEditable();
      await expect
        .poll(() => page.evaluate(() => window.startupNavigation))
        .toEqual({ status: "opened" });
    } finally {
      gate.release();
    }
  });
});

test("an older build's cache clear invalidates and removes the saved roster", async ({
  page,
  app,
}) => {
  await open(page, app);
  const scope = `${app.viewer}:https://primary.example`;
  await expect
    .poll(async () =>
      (await cached(page)).roster.some((row) => row.scope === scope),
    )
    .toBe(true);
  // The older clear knows only about the legacy database.
  await openLegacyCachePage(page, app.origin);
  await page.evaluate(async (scope) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("buzz-channel-heads-v1", 2);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("startup", "readwrite");
        const startup = tx.objectStore("startup");
        startup.delete(scope);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, scope);
  const gate = held();
  await page.route("**/api/relay/*/session", async (route) => {
    await gate.promise;
    await route.fallback();
  });
  try {
    await page.goto(app.origin, { waitUntil: "domcontentloaded" });
    await expect
      .poll(async () => {
        const disk = await cached(page);
        return [
          disk.roster.some((row) => row.scope === scope),
          disk.manifest.some((row) => row.scope === scope),
        ];
      })
      .toEqual([false, false]);
    await expect(page.locator('[data-channel-id="alpha"]')).toHaveCount(0);
  } finally {
    gate.release();
  }
});

test.describe("unavailable startup roster storage", () => {
  test.use({ savedCommunities: ["primary"] });

  for (const fault of ["blocked open", "corrupt row"]) {
    test(`loads live conversations when roster storage has a ${fault}`, async ({
      page,
      app,
    }) => {
      if (fault === "blocked open") {
        await page.addInitScript(() => {
          const open = IDBFactory.prototype.open;
          const holding = open.call(indexedDB, "buzz-channel-roster-v1", 2);
          holding.onsuccess = () => {
            holding.result.onversionchange = () => {
              window.rosterFault = true;
            };
          };
        });
      } else {
        await open(page, app);
        await expect
          .poll(async () => (await cached(page)).roster.length)
          .toBeGreaterThan(0);
        await page.evaluate(async () => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("buzz-channel-roster-v1");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            await new Promise((resolve, reject) => {
              const tx = db.transaction("channels", "readwrite");
              const request = tx.objectStore("channels").openCursor();
              request.onsuccess = () =>
                request.result.update({
                  ...request.result.value,
                  events: null,
                });
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
          } finally {
            db.close();
          }
        });
        const gate = held();
        let requested = false;
        await page.route("**/api/relay/*/session", async (route) => {
          requested = true;
          await gate.promise;
          await route.fallback();
        });
        try {
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect.poll(() => requested).toBe(true);
          await expect(page.locator('[data-channel-id="alpha"]')).toHaveCount(
            0,
          );
        } finally {
          gate.release();
        }
        await expect(
          page.getByRole("textbox", { name: "Message #Alpha" }),
        ).toBeEditable();
        return;
      }
      await open(page, app);
      await expect
        .poll(() => page.evaluate(() => window.rosterFault))
        .toBe(true);
      await expect(
        page.getByRole("textbox", { name: "Message #Alpha" }),
      ).toBeEditable();
    });
  }
});

test.describe("startup roster writes", () => {
  const channels = [
    "alpha",
    ...Array.from({ length: 95 }, (_, i) => `roster-${i}`),
  ];
  test.use({ channelIds: channels, savedCommunities: ["primary"] });

  test("20 live updates in 10 seconds write only the changed channel and manifest", async ({
    page,
    app,
  }) => {
    const members = Array.from({ length: 40 }, (_, i) =>
      (i + 1).toString(16).padStart(64, "0"),
    );
    for (const id of channels) app.serveMembers(id, members);
    await page.clock.install();
    await open(page, app);
    await expect
      .poll(async () => {
        const { roster } = await cached(page);
        return roster.filter(({ events }) => events.length === 2).length;
      })
      .toBe(channels.length);
    await page.clock.pauseAt(new Date(Date.now() + 2_000));
    const { manifest } = await cached(page);
    expect(manifest[0].bytes).toBeGreaterThan(300_000);

    await page.evaluate(() => {
      const probe = { commits: [], fullReads: [], reads: [] };
      window.rosterProbe = probe;
      const transactions = new WeakMap();
      for (const method of [
        "getAll",
        "getAllKeys",
        "openCursor",
        "openKeyCursor",
      ]) {
        const original = IDBIndex.prototype[method];
        IDBIndex.prototype[method] = function (...args) {
          if (this.objectStore.transaction.db.name === "buzz-channel-roster-v1")
            probe.fullReads.push(method);
          return original.apply(this, args);
        };
      }
      for (const method of ["get", "getAll", "getAllKeys", "put", "delete"]) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
          if (this.transaction.db.name === "buzz-channel-roster-v1") {
            if (this.name === "channels" && method === "get")
              probe.reads.push(args[0][1]);
            if (
              this.name === "channels" &&
              (method === "getAll" || method === "getAllKeys")
            )
              probe.fullReads.push(method);
            if (method === "put" || method === "delete") {
              let writes = transactions.get(this.transaction);
              if (!writes) {
                writes = [];
                transactions.set(this.transaction, writes);
                this.transaction.addEventListener("complete", () =>
                  probe.commits.push(writes),
                );
              }
              const [value] = args;
              writes.push({
                store: this.name,
                method,
                channel: method === "put" ? value.channelId : value[1],
                bytes:
                  method === "put"
                    ? new TextEncoder().encode(JSON.stringify(value)).length
                    : 0,
              });
            }
          }
          return original.apply(this, args);
        };
      }
    });

    const start = Math.floor(Date.now() / 1000);
    for (let i = 1; i <= 20; i++) {
      const name = `Alpha ${i}`;
      app.relay.publish(
        "primary",
        app.signRelay({
          kind: 39000,
          created_at: start + i,
          tags: [["d", "alpha"], ["name", name], ["t", "stream"], ["public"]],
          content: "",
        }),
      );
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeVisible();
      await page.clock.runFor(500);
      await expect
        .poll(() => page.evaluate(() => window.rosterProbe.commits.length))
        .toBe(i);
    }
    const probe = await page.evaluate(() => window.rosterProbe);
    expect(probe.fullReads).toEqual([]);
    expect(probe.reads).toEqual(Array(20).fill("alpha"));
    for (const writes of probe.commits) {
      expect(writes).toEqual([
        {
          store: "channels",
          method: "put",
          channel: "alpha",
          bytes: expect.any(Number),
        },
        {
          store: "manifest",
          method: "put",
          channel: undefined,
          bytes: expect.any(Number),
        },
      ]);
      expect(writes[0].bytes).toBeLessThan(8_192);
      expect(writes[1].bytes).toBeLessThan(512);
    }

    console.log(
      "STARTUP_ROSTER_WRITES",
      JSON.stringify({
        rosterBytes: manifest[0].bytes,
        updates: probe.commits.length,
        maxChannelBytes: Math.max(...probe.commits.map(([row]) => row.bytes)),
        maxManifestBytes: Math.max(
          ...probe.commits.map(([, row]) => row.bytes),
        ),
        fullReads: probe.fullReads.length,
      }),
    );

    // The browser clock stays paused. The regular delayed save cannot run.
    app.removeViewer("alpha");
    await expect
      .poll(() =>
        page.evaluate(
          (count) => window.rosterProbe.commits.slice(count),
          probe.commits.length,
        ),
      )
      .toEqual([
        [
          {
            store: "channels",
            method: "put",
            channel: "alpha",
            bytes: expect.any(Number),
          },
          {
            store: "manifest",
            method: "put",
            channel: undefined,
            bytes: expect.any(Number),
          },
        ],
      ]);
    expect(
      (await cached(page)).roster.some(
        ({ channelId }) => channelId === "alpha",
      ),
    ).toBe(false);
  });
});
