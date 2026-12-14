import { pauseClock } from "./clock.mjs";
import { openPage } from "./navigation.mjs";
import { test, expect } from "./fixture.mjs";
import {
  anchor,
  edge,
  toOlder,
  expectAnchor,
  frames,
  open,
  settle,
  upper,
  wheel,
} from "./timeline.mjs";

// Each journey owns its app and relay state; let workers share this long suite.
test.describe.configure({ mode: "parallel" });

test.use({
  enabledPlugins: ["buzz.workflows"],
  productionBroker: true,
  historyCounts: { alpha: 640, beta: 20 },
});
const history = (page) =>
  page.getByRole("region", { name: "Channel message history" });

const tall = test.extend({ tallMessages: true });
const recoveryTest = test.extend({ pluginFixtures: true });

tall(
  "automatic history starts before the top in a production broker session",
  async ({ page, app }) => {
    await open(page, app, { cold: true });
    await expect(
      page.getByText(
        "Buzz is having trouble connecting. Retrying automatically.",
        {
          exact: true,
        },
      ),
    ).toHaveCount(0);
    await history(page).hover();
    // Distance from the bottom: rows above that measure taller raise
    // scrollTop by their growth while the reader's row stays put.
    const fromBottom = () =>
      history(page).evaluate((e) => e.scrollHeight - e.scrollTop);
    for (let i = 0; i < 100 && !app.pending.length; i++) {
      const before = await fromBottom();
      await page.mouse.wheel(0, -450);
      // Each wheel step must land (scroll moves or the older page is
      // requested) before the next one.
      await expect
        .poll(
          async () => app.pending.length > 0 || (await fromBottom()) > before,
        )
        .toBe(true);
      if (
        await history(page)
          .getByRole("button", { name: "Loading older…", exact: true })
          .count()
      )
        break;
    }
    await expect.poll(() => app.pending.length).toBe(1);
    const top = await history(page).evaluate((e) => e.scrollTop);
    app.report.measurements.push({ automaticRequestTop: top });
    expect(top).toBeGreaterThan(1000);
    app.pending.shift().release();
    await settle(page);
  },
);

test("landed pages keep reading ahead of a reader who stops at the top", async ({
  page,
  app,
}) => {
  // Hold the opening's read: the top is then a short scroll away.
  await open(page, app, { cold: true, hold: true });
  await expect(
    page.getByText(
      "Buzz is having trouble connecting. Retrying automatically.",
      {
        exact: true,
      },
    ),
  ).toHaveCount(0);
  await toOlder(page, app);
  // No more input: each landed page asks for the next while the reader is
  // still within reach of the top, then reading stops.
  const reads = [];
  for (;;) {
    const read = app.pending.shift();
    reads.push(read);
    read.release();
    // Wait for the page to land, not only for the geometry to rest: a
    // released page can still be on its way, showing "Loading older…".
    // Its aux closure is read once it has landed.
    await expect
      .poll(() =>
        app.report.queries.some(
          ({ filter }) =>
            filter.include_aux &&
            !filter.include_summaries &&
            filter.until === read.filter.until,
        ),
      )
      .toBe(true);
    await settle(page);
    if (!(await history(page).getByText("Loading older…").count())) break;
    await expect.poll(() => app.pending.length).toBe(1);
  }
  // One full page can already put the reader past reach; either way reading
  // stops only with the prefetch distance above them.
  expect(reads.length).toBeGreaterThanOrEqual(1);
  expect(app.pending).toHaveLength(0);
  const { top, viewport } = await history(page).evaluate((e) => ({
    top: e.scrollTop,
    viewport: e.clientHeight,
  }));
  expect(top).toBeGreaterThanOrEqual(Math.max(3000, viewport * 4));
  expect(
    new Set(reads.flatMap(({ events }) => events.map(({ id }) => id))).size,
    "history is read ahead, not downloaded whole",
  ).toBeLessThan(620);
});

test.describe("past the history budget", () => {
  // More rows than one window keeps (2,400), short enough to mount around
  // the reader at the sizes of the rows they replace.
  test.use({ historyCounts: { alpha: 2700, beta: 20 }, shortMessages: true });
  test("paging older slides the window to the channel start, and Jump to latest returns", async ({
    page,
    app,
  }) => {
    test.setTimeout(240_000);
    await open(page, app, { cold: true });
    const latestId = await history(page)
      .locator("[data-message-id]")
      .last()
      .getAttribute("data-message-id");
    const [first] = app.histories.get("primary/alpha");
    const seen = new Set();
    while (!seen.has(first.id)) {
      // A landed page reads ahead while the reader is within the app's reach
      // of the top; past it, reaching the top reads the next page.
      await toOlder(page, app, { top: false });
      const before = await anchor(page);
      const pending = app.pending.shift();
      for (const { id } of pending.events) seen.add(id);
      pending.release();
      // The page landed: its aux closure is read next. Its rows can be
      // mounted far above a reader who did not reach the top.
      await expect
        .poll(() =>
          app.report.queries.some(
            ({ filter }) =>
              filter.include_aux &&
              !filter.include_summaries &&
              filter.until === pending.filter.until,
          ),
        )
        .toBe(true);
      await settle(page);
      // Dropping the newest rows below the reader does not move them.
      await expectAnchor(page, before);
      await expect(
        history(page).getByText("History window limit reached"),
      ).toHaveCount(0);
    }
    expect(seen.size, "paged past the window budget").toBeGreaterThan(2400);
    await edge(page, -1);
    await expect(
      history(page).locator(`[data-message-id="${first.id}"]`),
    ).toBeAttached();
    // The newest rows went to make room; the reader returns to them.
    await expect(
      history(page).locator(`[data-message-id="${latestId}"]`),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Jump to latest" }).click();
    await expect(
      history(page).locator(`[data-message-id="${latestId}"]`),
    ).toBeInViewport();
  });
});

test("returning to a read in flight continues history loading on wheel without a button", async ({
  page,
  app,
}) => {
  await open(page, app, { cold: true });
  await expect(
    page.getByText(
      "Buzz is having trouble connecting. Retrying automatically.",
      {
        exact: true,
      },
    ),
  ).toHaveCount(0);
  // Take the reader's read where it starts: the top can be a long scroll away.
  await toOlder(page, app, { top: false });
  await settle(page);
  // Navigate away while a real cursor request is in flight, then return to the
  // saved place before releasing it; this must remain an ordinary scroll journey.
  await page.getByRole("button", { name: "Beta", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #Beta", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
  ).toBeVisible();
  app.pending.shift().release();
  await settle(page);
  await toOlder(page, app, { top: false });
  app.pending.shift().release();
});

test("a read-ahead the reader scrolls up to survives leaving the channel", async ({
  page,
  app,
}) => {
  await open(page, app, { cold: true, hold: true });
  const [ahead] = app.pending;
  await toOlder(page, app);
  await page.getByRole("button", { name: "Beta", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #Beta", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
  ).toBeVisible();
  expect(app.pending, "the reader's read is still in flight").toEqual([ahead]);
  app.pending.shift().release();
  await settle(page);
});

test("saved top resumes automatic history on an upward gesture after remount", async ({
  page,
  app,
}) => {
  // The saved top stays in the head the reload reads.
  await open(page, app, { cold: true, hold: true });
  await expect(
    page.getByText(
      "Buzz is having trouble connecting. Retrying automatically.",
      {
        exact: true,
      },
    ),
  ).toHaveCount(0);
  await history(page).hover();
  // Establish the saved top with real input; remeasurement can consume part
  // of a gesture. Each settled gesture must make progress toward the top.
  while (true) {
    const before = await history(page).evaluate((e) => e.scrollTop);
    if (before <= 0) break;
    await wheel(page, -before);
    expect(
      await history(page).evaluate((e) => e.scrollTop),
      "saved-top setup retains upward progress",
    ).toBeLessThan(before);
  }
  await expect.poll(() => app.pending.length).toBe(1);
  await settle(page);
  await expect.poll(() => history(page).evaluate((e) => e.scrollTop)).toBe(0);
  await openPage(page, "Workflows");
  // Remounting Channels captures the normal reading anchor in localStorage.
  // Reload gives a new session/finite head but preserves that user-owned anchor.
  await page.reload();
  // The reload cancelled the older read in flight.
  await expect.poll(() => app.pending.length).toBe(0);
  await openPage(page, "Messages");
  await expect(history(page)).toBeVisible();
  await expect(
    page.getByText(
      "Buzz is having trouble connecting. Retrying automatically.",
      {
        exact: true,
      },
    ),
  ).toHaveCount(0);
  await settle(page);
  await expect.poll(() => history(page).evaluate((e) => e.scrollTop)).toBe(0);
  expect(app.pending).toHaveLength(0);
  await history(page).hover();
  await page.mouse.wheel(0, -500);
  await expect.poll(() => app.pending.length).toBe(1);
  app.pending.shift().release();
});

test.describe("quota recovery without scrolling request storms", () => {
  test.use({ tallMessages: true });
  test("older-page quota errors recover automatically after admission reopens", async ({
    page,
    app,
  }) => {
    await open(page, app, { cold: true });
    await expect(
      page.getByText(
        "Buzz is having trouble connecting. Retrying automatically.",
        {
          exact: true,
        },
      ),
    ).toHaveCount(0);
    // An older page's aux closure, read apart from its rows, is not a page.
    const olderAlpha = (filter) =>
      filter.until !== undefined &&
      filter["#h"]?.includes("alpha") &&
      filter.kinds?.some((kind) => kind === 9 || kind === 40002) &&
      !(filter.include_aux && !filter.include_summaries);
    // Observe before broker admission: a bad retry may be rejected locally.
    // Unrelated background reads (including unread repair) must not count.
    const browserCursors = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/relay/primary/query"
      ) {
        const filters = request.postDataJSON();
        if (filters.some(olderAlpha)) browserCursors.push(filters);
      }
    });
    // Keep the refusal beyond recovery's first timers. Freeze before the read
    // can fail, so neither the client nor recovery can outrun these assertions.
    await page.clock.install();
    await pauseClock(page);
    app.relay.quotaNextOlder("alpha", 6);
    const cursors = () =>
      app.report.queries.filter(({ filter }) => olderAlpha(filter));
    // Opening already read ahead. This journey tests admission, not native
    // scrolling (covered above): position at the edge and dispatch upward
    // intent explicitly, without waiting on native gestures under a fake clock.
    const opened = cursors().length;
    const refused = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/relay/primary/query" &&
        response.status() === 429 &&
        response.request().postDataJSON().some(olderAlpha),
    );
    await history(page).evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -500, bubbles: true }),
      );
    });
    await page.clock.runFor(100);
    await (await refused).finished();
    const loading = history(page).getByRole("status").filter({
      hasText: "Loading older…",
    });
    await expect(loading).toBeVisible();
    await settle(page);
    await expect.poll(() => history(page).evaluate((e) => e.scrollTop)).toBe(0);
    await expect(history(page).getByRole("alert")).toHaveCount(0);
    await expect(
      history(page).getByRole("button", {
        name: "Retry older messages",
        exact: true,
      }),
    ).toHaveCount(0);
    const count = cursors().length;
    expect(count).toBe(opened + 1);
    expect(browserCursors).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      await history(page).dispatchEvent("wheel", { deltaY: -500 });
      await page.clock.runFor(100);
    }
    // Cross the 1 s and 3 s recovery attempts, but not the admission deadline.
    // Rejected recovery attempts must retain the failure, not clear it and
    // let scrolling enqueue more reads (even ones the broker would refuse).
    await page.clock.runFor(3_000);
    await settle(page);
    await expect(loading).toBeVisible();
    expect(cursors()).toHaveLength(count);
    expect(browserCursors).toHaveLength(count - opened);
    expect(app.pending).toHaveLength(0);
    // The broker uses real time. Open its lane first, while the paused client
    // still owes its cooldown, then cross the client's deadline separately.
    await expect
      .poll(() => app.relay.brokerCooldownOver(), { timeout: 10_000 })
      .toBe(true);
    expect(cursors()).toHaveLength(count);
    expect(browserCursors).toHaveLength(count - opened);
    await page.clock.runFor(app.relay.rejected[0].retryAfterMs);
    // No click or further gesture: the retained failure retries automatically.
    await expect.poll(() => app.pending.length).toBe(1);
    expect(cursors()).toHaveLength(count + 1);
    expect(browserCursors).toHaveLength(count - opened + 1);
    expect(app.relay.rejected).toHaveLength(1);
    const retry = app.pending.shift();
    await page.clock.resume();
    retry.release();
    await expect(history(page).getByRole("alert")).toHaveCount(0);
    // The landed page reads ahead while the reader is within the app's reach
    // of the top, as any landed page does: each read older than the last. The
    // retry enqueues nothing more.
    const older = (read, than) =>
      read.filter.until < than.filter.until ||
      (read.filter.until === than.filter.until &&
        read.filter.before_id < than.filter.before_id);
    let last = retry;
    let ahead = 0;
    for (;;) {
      await settle(page);
      await expect
        .poll(() => app.pending.length, { timeout: 1000 })
        .toBeGreaterThan(0)
        .catch(() => {});
      const read = app.pending.shift();
      if (!read) break;
      expect(older(read, last), "read ahead is older than the last read").toBe(
        true,
      );
      last = read;
      read.release();
      ahead++;
    }
    // At most the visit's five fill pages, stopping with the prefetch
    // distance above the reader.
    expect(ahead).toBeLessThanOrEqual(5);
    expect(
      await history(page).evaluate((e) => e.scrollTop),
    ).toBeGreaterThanOrEqual(3000);
    await expect(
      history(page).getByRole("button", {
        name: "Load older messages",
        exact: true,
      }),
    ).toBeEnabled(); // Still more history.
    expect(cursors()).toHaveLength(count + 1 + ahead);
    expect(browserCursors).toHaveLength(count - opened + 1 + ahead);
    expect(app.pending).toHaveLength(0);
  });
});

test.describe("pages inside one second", () => {
  // More rows share a second than a page holds. Relay pages break ties by id,
  // rows by send time, so the next page lands among the loaded rows of that second.
  test.use({ historyRowsPerSecond: 30 });
  // Hold the read ahead on open while reading `depth` px above the newest rows
  // (or at the top edge when `depth` is "top").
  async function reading(page, app, depth) {
    await open(page, app, { cold: true, hold: true });
    await history(page).hover();
    if (depth === "top") await edge(page, -1);
    else {
      // A single wheel gesture can end short on Linux WebKit when newly
      // rendered rows above measure differently from their estimate; keep
      // wheeling until the reader reaches `depth` above the bottom or the top.
      const position = () =>
        history(page).evaluate((element) => ({
          top: element.scrollTop,
          fromBottom:
            element.scrollHeight - element.scrollTop - element.clientHeight,
        }));
      for (let gesture = 0; gesture < 8; gesture++) {
        const before = await position();
        if (before.top < 4 || before.fromBottom >= depth - 4) break;
        const step = Math.min(before.top, depth - before.fromBottom);
        await wheel(page, -step);
        const after = await position();
        expect(
          after.fromBottom,
          "reading gesture moves away from bottom",
        ).toBeGreaterThan(before.fromBottom);
      }
      const final = await position();
      expect(
        final.top < 4 || final.fromBottom >= depth - 4,
        `reading position reaches ${depth}px above bottom or the top`,
      ).toBe(true);
    }
    expect(app.pending).toHaveLength(1);
    const pending = app.pending.shift();
    // The page starts among the loaded rows of that second.
    expect(pending.events[0].created_at).toBe(pending.filter.until);
    return pending;
  }
  const latest = (page) =>
    page.getByRole("button", { name: /^(Jump to latest|\d+ new messages?)$/ });
  for (const depth of [250, 1400])
    test(`an older page among the loaded rows keeps a reader ${depth}px up`, async ({
      page,
      app,
    }) => {
      const pending = await reading(page, app, depth);
      const before = await anchor(page);
      const height = await history(page).evaluate((e) => e.scrollHeight);
      // A live append can arrive before the older page's deferred row
      // measurements. Hold that boundary explicitly instead of racing frames.
      const deferred = depth === 1400;
      if (deferred) await holdFrames(page);
      try {
        pending.release();
        await expect
          .poll(() => history(page).evaluate((e) => e.scrollHeight))
          .toBeGreaterThan(height);
        if (!deferred) await settle(page);
        await expectAnchor(page, before);
        // History is not new; a live message still is.
        await expect(latest(page)).toHaveText("Jump to latest");
        app.append("primary", "alpha", undefined, true, false);
        await expect(latest(page)).toHaveText("1 new message");
      } finally {
        if (deferred) await page.evaluate(() => window.releaseFrames());
      }
      await settle(page);
      await expectAnchor(page, before);
    });

  test.describe("split before the first loaded row", () => {
    // With these keys and send times, the next page lands above the first
    // loaded row and takes its day divider, byline and group spacing.
    test.use({ historyRowsPerSecond: 27, fixedKeys: true });
    test("an older page keeps a reader on the first loaded row", async ({
      page,
      app,
    }) => {
      const pending = await reading(page, app, "top");
      const before = await anchor(page);
      const first = history(page).locator("[data-message-id]").first();
      await expect(first).toHaveAttribute("data-message-id", before.id);
      const height = await history(page).evaluate((e) => e.scrollHeight);
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await expect(first).not.toHaveAttribute("data-message-id", before.id);
      await settle(page);
      await expectAnchor(page, before);
    });
    // A reader 1400px up keeps their rows to the end, so the page shifts them
    // and holds no row. The first hold starts at the live message, after the
    // reader's input ended.
    test(
      "a drag released before the first render that holds its row ends the hold",
      endedBeforeHold("drag"),
    );
    test(
      "a wheel ended before the first render that holds its row ends the hold",
      endedBeforeHold("wheel"),
    );
    // Rows measure after the hold's own frames; a press released then waits
    // for them rather than releasing the hold.
    test("a press released while rows measure keeps the reader's row", async ({
      page,
      app,
    }) => {
      await page.addInitScript(() => {
        const Native = window.ResizeObserver;
        const held = [];
        window.ResizeObserver = class extends Native {
          constructor(callback) {
            super((entries, observer) => {
              const rows = window.holdRowSizes
                ? entries.filter(({ target }) => target.tagName === "LI")
                : [];
              const rest = entries.filter((entry) => !rows.includes(entry));
              if (rows.length) held.push(() => callback(rows, observer));
              if (rest.length) callback(rest, observer);
            });
          }
        };
        window.releaseRowSizes = () => {
          window.holdRowSizes = false;
          const delivered = held.length;
          for (const deliver of held.splice(0)) deliver();
          return delivered;
        };
      });
      const pending = await reading(page, app, 3000);
      const before = await anchor(page);
      const box = await history(page).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const height = await history(page).evaluate((e) => e.scrollHeight);
      await page.evaluate(() => (window.holdRowSizes = true));
      let delivered = 0;
      try {
        pending.release();
        await expect
          .poll(() => history(page).evaluate((e) => e.scrollHeight))
          .toBeGreaterThan(height);
        // Past the hold's own frames, with the page's row sizes still held.
        await frames(page, 4);
        await page.mouse.up();
        // Virtua corrects every row in view until its shift ends, when it
        // restores the list's pointer events; past that, the rows below the
        // edge are the hold's alone.
        await expect(history(page).locator("ol")).toHaveCSS(
          "pointer-events",
          "auto",
        );
      } finally {
        delivered = await page.evaluate(() => window.releaseRowSizes());
      }
      expect(delivered, "row sizes held through the press").toBeGreaterThan(0);
      await settle(page);
      await expectAnchor(page, before);
    });
  });

  test("input after the page lands starts from the reader's row", async ({
    page,
    app,
  }) => {
    const pending = await reading(page, app, 1400);
    const before = await anchor(page);
    const height = await history(page).evaluate((e) => e.scrollHeight);
    await holdFrames(page);
    try {
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await expectAnchor(page, before);
      // Linux WebKit animates a wheel over several frames, and any scroll
      // write ends it there. A row measuring meanwhile moves nothing above
      // the reader, so it must not cost them the rest of the wheel.
      const wheeled = await history(page).evaluateHandle((e) => {
        const state = { wheel: false };
        e.addEventListener(
          "wheel",
          () => {
            state.wheel = true;
            const rows = e.querySelectorAll("[data-message-id]");
            rows[rows.length - 1].style.paddingBottom = "10px";
          },
          { once: true, passive: true },
        );
        return state;
      });
      await page.mouse.wheel(0, -40);
      await expect
        .poll(() => wheeled.evaluate((state) => state.wheel))
        .toBe(true);
      await expectAnchor(page, { ...before, y: before.y + 40 });
    } finally {
      await page.evaluate(() => window.releaseFrames());
    }
  });

  // Hold every animation frame: input can arrive before any deferred work.
  async function holdFrames(page) {
    await page.evaluate(() => {
      const { requestAnimationFrame: request, cancelAnimationFrame: cancel } =
        window;
      const held = new Map();
      let id = 0;
      window.requestAnimationFrame = (callback) => {
        held.set(--id, callback);
        return id;
      };
      window.cancelAnimationFrame = (id) =>
        id < 0 ? held.delete(id) : cancel(id);
      window.releaseFrames = () => {
        Object.assign(window, {
          requestAnimationFrame: request,
          cancelAnimationFrame: cancel,
        });
        for (const callback of held.values()) request(callback);
      };
    });
  }
  // A pause in geometry is not completion of the deferred page measurements.
  // Wait for Virtua's offsets to reflect the mounted rows' actual heights
  // before taking an independent baseline for growth.
  async function measured(page) {
    await expect
      .poll(() =>
        history(page).evaluate((element) => {
          const items = Array.from(element.querySelector("ol").children);
          return items.every((item, index) => {
            const next = items[index + 1];
            return (
              !next ||
              Math.abs(
                next.getBoundingClientRect().top -
                  item.getBoundingClientRect().bottom,
              ) < 1
            );
          });
        }),
      )
      .toBe(true);
    await settle(page);
  }

  test("a held pointer scrolls across the page without being pulled back", async ({
    page,
    app,
  }) => {
    // A shorter scroller lets the drag carry the held row out of view even
    // when the randomized page leaves little loaded history above the reader.
    await page.setViewportSize({ width: 1440, height: 600 });
    const pending = await reading(page, app, 1400);
    const box = await history(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
      // The press records the topmost whole paragraph as the reading anchor.
      // The timeline holds that row in place while any part of it stays in
      // view, even as rows above it measure and move.
      let held = await anchor(page);
      const height = await history(page).evaluate((e) => e.scrollHeight);
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await settle(page);
      await expectAnchor(page, held);
      // Keep enough gesture samples even when the randomized page is short.
      const distance = Math.min(
        150,
        Math.floor((await history(page).evaluate((e) => e.scrollTop)) / 12),
      );
      expect(distance).toBeGreaterThan(0);
      // A scrollbar drag moves the scroller with no further input events,
      // into older rows that measure as they mount, short of the loaded top.
      // Once a step carries the held row out of view, the timeline holds the
      // row it reads at that scroll instead. Reading after the step settles
      // could pick another row once rows above it measure.
      let step = 0;
      let handOvers = 0;
      for (
        ;
        step < 10 &&
        (await history(page).evaluate((e) => e.scrollTop)) >= distance;
        step++
      ) {
        const read = await anchor(page, held.id, -distance);
        if (read.id === held.id) held = { ...held, y: held.y + distance };
        else {
          held = read;
          handOvers++;
        }
        await settle(page);
        await expectAnchor(page, held);
      }
      // The drag hands over at least once and keeps asserting after it.
      expect(step).toBeGreaterThanOrEqual(6);
      expect(handOvers).toBeGreaterThan(0);
    } finally {
      await page.mouse.up();
    }
  });

  test("a held pointer keeps its place after the page's reader row unmounts", async ({
    page,
    app,
  }) => {
    // Leave enough loaded history above the reader for an unclamped drag.
    const pending = await reading(page, app, 250);
    const box = await history(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
      // The row the page lands around, which the timeline holds while pressed.
      const held = await anchor(page);
      const height = await history(page).evaluate((e) => e.scrollHeight);
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await settle(page);
      await expectAnchor(page, held);
      // Leave the old reader beyond even the idle buffer, so its absence does
      // not depend on observing Virtua's brief directional scrolling range.
      const row = history(page).locator(`[data-message-id="${held.id}"]`);
      await history(page).evaluate((e) => {
        e.scrollTop = 0;
      });
      await expect(row).toHaveCount(0);
      await settle(page);
      // Wait for idle overscan below the viewport and applied row measurements
      // before taking an independent growth baseline.
      await expect
        .poll(() =>
          history(page).evaluate((e) => {
            const items = Array.from(e.querySelector("ol").children);
            return (
              items.some(
                (item) =>
                  item.getBoundingClientRect().top >
                  e.getBoundingClientRect().bottom,
              ) &&
              items.every((item, index) => {
                const next = items[index + 1];
                return (
                  !next ||
                  Math.abs(
                    next.getBoundingClientRect().top -
                      item.getBoundingClientRect().bottom,
                  ) < 1
                );
              })
            );
          }),
        )
        .toBe(true);
      const before = await anchor(page);
      const measuredHeight = await history(page).evaluate(
        (e) => e.scrollHeight,
      );
      // A buffered row below the viewport grows while the original held row is
      // still absent. Growth below the current reader must not move them.
      await history(page).evaluate((e) => {
        const extra = document.createElement("div");
        extra.style.height = "300px";
        const row = [...e.querySelectorAll("[data-message-id]")].find(
          (row) =>
            row.getBoundingClientRect().top > e.getBoundingClientRect().bottom,
        );
        row.querySelector("p").after(extra);
      });
      await settle(page);
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(measuredHeight);
      await expectAnchor(page, before);
      await expect(row).toHaveCount(0);
    } finally {
      await page.mouse.up();
    }
  });

  // Release the held page, read `distance` px further up, then grow the row
  // in view: it grows downward from the reader.
  async function grows(page, pending, distance) {
    const height = await history(page).evaluate((e) => e.scrollHeight);
    pending.release();
    await expect
      .poll(() => history(page).evaluate((e) => e.scrollHeight))
      .toBeGreaterThan(height);
    await settle(page);
    await wheel(page, -distance);
    await grow(page);
  }
  async function grow(page) {
    const before = await anchor(page);
    // An image or embed finishing below the reader's paragraph.
    await history(page).evaluate((e, id) => {
      const extra = document.createElement("div");
      extra.style.height = "300px";
      e.querySelector(`[data-message-id="${id}"] p`).after(extra);
    }, before.id);
    await settle(page);
    await expectAnchor(page, before);
    return before;
  }
  for (const distance of [600, 1200])
    test(`a row in view grows downward ${distance}px above the page's reader`, async ({
      page,
      app,
    }) => {
      await grows(page, await reading(page, app, 1400), distance);
    });
  test("a row in view grows downward above the page's reader in equal-height rows", async ({
    page,
    app,
  }) => {
    // Moved rows that keep their size measure without changing the list height.
    for (const [key, events] of app.histories)
      app.histories.set(
        key,
        events.map(({ kind, created_at, tags }) =>
          app.sign({
            kind,
            created_at,
            tags,
            content: Array.from({ length: 6 }, (_, i) => `Paragraph ${i}`).join(
              "\n\n",
            ),
          }),
        ),
      );
    await open(page, app, { cold: true, hold: true });
    await history(page).hover();
    await wheel(page, -100000);
    await wheel(page, 600);
    await grows(page, app.pending.shift(), 600);
  });

  test("a press released outside history leaves no hold behind", async ({
    page,
    app,
  }) => {
    const pending = await reading(page, app, 1400);
    const box = await history(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 30, {
      steps: 5,
    });
    await page.mouse.up();
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await history(page).hover();
    await grows(page, pending, 600);
  });

  test("a drag released before the page's rows measure ends the hold", async ({
    page,
    app,
  }) => {
    const pending = await reading(page, app, 1400);
    const box = await history(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const height = await history(page).evaluate((e) => e.scrollHeight);
    await holdFrames(page);
    try {
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await history(page).evaluate(
        (e) =>
          new Promise((resolve) => {
            e.addEventListener("scrollend", resolve, { once: true });
            e.scrollTop -= 600;
          }),
      );
      await page.mouse.up();
    } finally {
      await page.evaluate(() => window.releaseFrames());
    }
    await measured(page);
    const measuredHeight = await history(page).evaluate((e) => e.scrollHeight);
    const beforeGrowth = await grow(page);
    await expect
      .poll(() => history(page).evaluate((e) => e.scrollHeight))
      .toBeGreaterThan(measuredHeight);
    await expectAnchor(page, beforeGrowth);
  });

  test(
    "a drag released before a render that holds its row again ends the hold",
    endedBeforeHold("drag"),
  );
  // Reader input moves 300px up and ends while the page's rows wait to
  // measure, before a live message renders.
  function endedBeforeHold(input) {
    return async ({ page, app }) => {
      const pending = await reading(page, app, 1400);
      const box = await history(page).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      if (input === "drag") await page.mouse.down();
      const height = await history(page).evaluate((e) => e.scrollHeight);
      await holdFrames(page);
      try {
        pending.release();
        await expect
          .poll(() => history(page).evaluate((e) => e.scrollHeight))
          .toBeGreaterThan(height);
        // A Virtua correction's scrollend can arrive before the input's own
        // scroll, which Linux WebKit can deliver after later renders. The
        // input ends at a scrollend once the reader has moved.
        await history(page).evaluate((e) => {
          const start = e.scrollTop;
          let corrected = 0;
          e.dataset.scrollEnded = "";
          const ended = () => {
            if (start + corrected - e.scrollTop < 150) return;
            delete e.dataset.scrollEnded;
            e.removeEventListener("scrollend", ended);
          };
          // A correction can be dispatched after the input's scrollend.
          e.addEventListener("virtua-scroll-correction", ({ detail }) => {
            corrected += detail.after - detail.before;
            ended();
          });
          e.addEventListener("scrollend", ended);
        });
        if (input === "drag")
          await history(page).evaluate((e) => {
            e.scrollTop -= 300;
          });
        // Linux WebKit animates a wheel scroll, and a row measurement's
        // correction can stop it short. Wheel again until the reader moves.
        else
          for (
            let i = 0;
            i < 4 &&
            (await history(page).getAttribute("data-scroll-ended")) !== null;
            i++
          )
            await wheel(page, -300);
        await expect(history(page)).not.toHaveAttribute("data-scroll-ended");
        if (input === "drag") await page.mouse.up();
        // The timeline renders new rows before the page's rows measure, and
        // holds the reader's row again for them.
        app.append("primary", "alpha", undefined, true, false);
        await expect(latest(page)).toHaveText("1 new message");
      } finally {
        await page.evaluate(() => window.releaseFrames());
      }
      await measured(page);
      const before = await anchor(page);
      // The reader's row and the rows after it in view grow below their
      // paragraphs. A hold left on any of them would move the reader's row.
      await history(page).evaluate((e, id) => {
        const bottom = e.getBoundingClientRect().bottom;
        const rows = [...e.querySelectorAll("[data-message-id]")];
        for (const row of rows.slice(
          rows.findIndex((row) => row.dataset.messageId === id),
        )) {
          const paragraph = row.querySelector("p");
          if (paragraph.getBoundingClientRect().bottom > bottom) break;
          const extra = document.createElement("div");
          extra.style.height = "300px";
          paragraph.after(extra);
        }
      }, before.id);
      await settle(page);
      await expectAnchor(page, before);
    };
  }

  test("a cancelled drag ends the hold", async ({ page, app }) => {
    const pending = await reading(page, app, 1400);
    const box = await history(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
      const height = await history(page).evaluate((e) => e.scrollHeight);
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await settle(page);
      await history(page).evaluate(
        (e) =>
          new Promise((resolve) => {
            e.addEventListener("scrollend", resolve, { once: true });
            e.scrollTop -= 600;
          }),
      );
      // The browser takes the pointer, for a native drag or touch pan.
      await page.evaluate(() =>
        document.body.dispatchEvent(
          new PointerEvent("pointercancel", {
            bubbles: true,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
          }),
        ),
      );
      await settle(page);
      await grow(page);
    } finally {
      await page.mouse.up();
    }
  });

  // A live message sorted among loaded history by a sender clock.
  const publish = (app, second, ms) =>
    app.relay.publish(
      "primary",
      app.sign({
        kind: 9,
        created_at: second,
        tags: [
          ["h", "alpha"],
          ["ms", ms],
        ],
        content: "Delayed live message",
      }),
    );
  // At 0ms it sorts above the reader's rows, at 999ms below them.
  for (const ms of ["0", "999"])
    test(`a live message in the loaded first second at ${ms}ms is new`, async ({
      page,
      app,
    }) => {
      // Recreate the sparse same-second head from CI. The page fills gaps
      // below the reader without changing their initial item offset.
      const events = app.histories.get("primary/alpha");
      const second = events.at(-20).created_at;
      const sameSecond = events.filter((event) => event.created_at === second);
      for (const [index, event] of sameSecond.entries()) {
        let nonce = 0;
        let signed;
        do {
          signed = app.sign({
            ...event,
            tags: [...event.tags, ["fixture-order", String(nonce++)]],
          });
        } while (
          Number.parseInt(signed.id[0], 16) < 8 !==
          [0, 1, 2, 3, 12, 16, 18, 19, 25, 27].includes(index)
        );
        events[events.indexOf(event)] = signed;
      }
      const pending = await reading(page, app, 1550);
      const before = await anchor(page);
      publish(app, pending.filter.until, ms);
      await expect(latest(page)).toHaveText("1 new message");
      const height = await history(page).evaluate((e) => e.scrollHeight);
      pending.release();
      await expect
        .poll(() => history(page).evaluate((e) => e.scrollHeight))
        .toBeGreaterThan(height);
      await settle(page);
      await expectAnchor(page, before);
      await expect(latest(page)).toHaveText("1 new message");
    });

  recoveryTest(
    "a live message after a failed older load is new",
    async ({ page, app }) => {
      // Hold the opening's older read before broker admission, so upper() can
      // establish a real above-bottom position before the quota failure. Do not
      // use open()/readAhead(): its old alert-based stop would release retries.
      const held = Promise.withResolvers();
      let filter;
      let heldRequest;
      await page.route("**/api/relay/primary/query", async (route) => {
        const older = route
          .request()
          .postDataJSON()
          .find(
            (candidate) =>
              candidate.until !== undefined &&
              candidate["#h"]?.includes("alpha") &&
              candidate.kinds?.includes(9) &&
              !(candidate.include_aux && !candidate.include_summaries),
          );
        if (!filter && older) {
          filter = older;
          heldRequest = route.request();
          await held.promise;
        }
        await route.fallback();
      });
      await page.clock.install();
      await page.goto(app.origin);
      try {
        await expect(
          page.getByRole("textbox", { name: "Message #Alpha", exact: true }),
        ).toBeVisible();
        await expect(
          history(page).locator("[data-message-id]").first(),
        ).toBeVisible();
        await expect.poll(() => !!filter).toBe(true);
        await settle(page);
        const reading = await upper(page);
        // All native gestures have finished. Pause before the refusal starts
        // either cooldown; publishing below must happen while recovery is owed.
        await pauseClock(page);
        app.relay.quotaNextOlder("alpha", 6);
        const refused = page.waitForResponse(
          (response) =>
            response.request() === heldRequest && response.status() === 429,
        );
        held.resolve();
        await refused;
        // Response completion can remain pending in the browser after the
        // server finishes the 429. Observe consumption by the actual reader,
        // not that network barrier or the also-visible in-flight loading row.
        const failedOlder = () =>
          page.evaluate(() => {
            const session = window.fixtureRelay.snapshot().session;
            const state = session.channels.window("alpha");
            return {
              status: state.status,
              loadingOlder: state.loadingOlder,
              failed: !!state.error,
              transient: state.transient === true,
              recovering: session.recovery.snapshot().recovering,
            };
          });
        const recoveryOwed = {
          status: "ready",
          loadingOlder: false,
          failed: true,
          transient: true,
          recovering: true,
        };
        await expect.poll(failedOlder).toEqual(recoveryOwed);
        await expect.poll(() => app.relay.rejected.length).toBe(1);
        await expect(
          history(page)
            .getByRole("status")
            .filter({ hasText: "Loading older…" }),
        ).toBeAttached();
        await expect(history(page).getByRole("alert")).toHaveCount(0);
        // Let the first recovery timer attempt the still-blocked read. The
        // failure must remain quiet and must not consume a later live arrival.
        await page.clock.runFor(1_100);
        expect(app.pending).toHaveLength(0);
        await expect.poll(failedOlder).toEqual(recoveryOwed);
        await settle(page);
        await expect(
          history(page)
            .getByRole("status")
            .filter({ hasText: "Loading older…" }),
        ).toBeAttached();
        await expectAnchor(page, reading);
        await expect(latest(page)).toHaveText("Jump to latest");
        publish(app, filter.until, "999");
        await expect(latest(page)).toHaveText("1 new message");
        await settle(page);
        await expectAnchor(page, reading);
        await expect(latest(page)).toHaveText("1 new message");
      } finally {
        held.resolve();
      }
    },
  );
});

test("cancelled navigation keeps relay reads usable in the same document", async ({
  page,
  app,
}) => {
  await open(page, app, { cold: true });
  await page.evaluate(() => {
    window.addEventListener(
      "beforeunload",
      (event) => {
        event.preventDefault();
        event.returnValue = "";
      },
      { once: true },
    );
  });
  const sessions = app.report.sessions.filter((c) => c === "primary").length;
  const dialog = page.waitForEvent("dialog");
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  await (await dialog).dismiss();
  // This must be the same session, not a replacement that bypasses a stuck gate.
  await page.getByRole("button", { name: "Beta", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #Beta", exact: true }),
  ).toBeVisible();
  await expect(history(page)).toContainText("primary beta message");
  expect(app.report.sessions.filter((c) => c === "primary")).toHaveLength(
    sessions,
  );
});
