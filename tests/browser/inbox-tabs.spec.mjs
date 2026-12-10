import { fileURLToPath } from "node:url";
import { finalizeEvent, generateSecretKey } from "nostr-tools";
import { test, expect } from "./fixture.mjs";
import { open } from "./timeline.mjs";
import { activate, activityRow, openPage } from "./navigation.mjs";

test.use({
  productionBroker: true,
  readState: true,
  threadUnread: true,
  threadUnreadMentions: true,
  inboxDm: true,
  historyCounts: { alpha: 2, beta: 1 },
});

// Browser-only: the bundled page hosts the shared tab workspace. Its list stays
// the main tab while one side tab follows the rows the reader opens.
test("Inbox rows open their conversation in one side tab beside the list", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, app);
  await openPage(page, "Activity");
  const inbox = page.getByRole("region", { name: "Activity", exact: true });
  await expect(inbox.getByText("Checking recent activity…")).toHaveCount(0);
  const main = inbox.getByRole("tablist", { name: "Activity tabs" });
  const side = inbox.getByRole("tablist", { name: "Panel tabs" });
  const list = inbox.getByRole("list", { name: "Activity", exact: true });
  const rows = list.getByRole("listitem");
  const expectList = async () => {
    await expect(main.getByRole("tab")).toHaveText(["Activity"]);
    await expect(
      main.getByRole("tab", { name: "Activity", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(list).toBeVisible();
    await expect(rows).toHaveCount(3);
  };
  await expectList();
  await expect(side).toHaveCount(0);
  const alpha = inbox.getByRole("region", {
    name: "Conversation in Alpha",
    exact: true,
  });
  const thread = alpha.getByRole("region", {
    name: "Thread messages",
    exact: true,
  });
  const reply = alpha.getByRole("textbox", {
    name: "Reply to thread",
    exact: true,
  });
  const roots = app.histories.get("primary/alpha");
  const root = (content) => roots.find((event) => event.content === content);

  await rows
    .filter({ hasText: "Unread reply 1" })
    .getByRole("button", { name: /^Open / })
    .click();
  await expect(side.getByRole("tab")).toHaveText(["Thread root 1"]);
  await expect(
    side.getByRole("tab", { name: "Thread root 1", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    thread.locator(`[data-message-id="${root("Thread root 1").id}"]`),
  ).toBeVisible();
  await expect(
    thread.locator("[data-message-id]").filter({ hasText: "Unread reply 1" }),
  ).toBeInViewport();
  await expect(reply).toBeVisible();
  await expectList();
  // A tab does not visit the channel; the Inbox page stays in view.
  await expect(page.getByRole("region", { name: "Channels" })).toHaveCount(0);

  // An ordinary Inbox thread focuses its reply composer once loaded.
  // Finish that handoff before editing so arrival cannot steal insertion focus.
  await expect(reply).toBeFocused();
  await reply.fill("Thread root 1 draft");
  await expect(reply).toHaveText("Thread root 1 draft");
  // Thread root 0's row shows whichever of its replies loaded as newest.
  const other = rows
    .filter({ hasText: "#Alpha" })
    .filter({ hasNotText: "Unread reply 1" });
  const shown = (await other.textContent()).includes("Broadcast reply")
    ? "Broadcast reply"
    : "Unread reply 0";
  await other.getByRole("button", { name: /^Open / }).click();
  // A plain open replaces the previous tab, so one tab follows the clicks.
  await expect(side.getByRole("tab")).toHaveText(["Thread root 0"]);
  await expect(
    thread.locator(`[data-message-id="${root("Thread root 0").id}"]`),
  ).toBeVisible();
  await expect(
    thread.locator("[data-message-id]").filter({ hasText: shown }),
  ).toBeInViewport();
  await expect(thread.getByText("Unread reply 1", { exact: true })).toHaveCount(
    0,
  );
  await expect(reply).toBeVisible();
  await expect(reply).not.toHaveText("Thread root 1 draft");
  await expectList();

  await rows
    .filter({ hasText: "Inbox DM fixture reply" })
    .getByRole("button", { name: /^Open / })
    .click();
  // A DM opens its whole conversation, not a thread.
  await expect(side.getByRole("tab")).toHaveText(["Alice Fixture"]);
  const dm = inbox.getByRole("region", {
    name: "Conversation in Alice Fixture",
    exact: true,
  });
  await expect(alpha).toHaveCount(0);
  await expect(
    dm
      .getByRole("region", { name: "Channel message history" })
      .getByText("Inbox DM fixture reply", { exact: true }),
  ).toBeVisible();
  await expect(dm.getByRole("complementary", { name: "Thread" })).toHaveCount(
    0,
  );
  await expect(dm.getByRole("textbox", { name: /^Message / })).toBeVisible();
  await expectList();

  // Reopening the first thread restores its retained draft in a fresh tab.
  await rows
    .filter({ hasText: "Unread reply 1" })
    .getByRole("button", { name: /^Open / })
    .click();
  await expect(side.getByRole("tab")).toHaveText(["Thread root 1"]);
  await expect(reply).toHaveText("Thread root 1 draft");
});

// Browser-only: the tab's menu takes its conversation to Channels, as the
// former Inbox detail pane's Open in channel did. Real layout decides that
// the channel's root row is in view and painted, with no thread opened.
test.describe("with the thread's root beyond the channel's newest page", () => {
  test.use({ threadUnreadNewerRows: 30 });
  test("an Inbox tab's menu opens its thread's channel at its root, the thread closed", async ({
    page,
    app,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    // Straight to Activity: #Alpha has read nothing beyond its head.
    await page.goto(app.origin);
    await openPage(page, "Activity");
    const inbox = page.getByRole("region", { name: "Activity", exact: true });
    await expect(inbox.getByText("Checking recent activity…")).toHaveCount(0);
    const root = app.histories
      .get("primary/alpha")
      .find((event) => event.content === "Thread root 1");
    await inbox
      .getByRole("list", { name: "Activity", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "Unread reply 1" })
      .getByRole("button", { name: /^Open / })
      .click();
    // The arrival cue is transient: observe it before the channel opens.
    await page.evaluate((id) => {
      window.rootMarked = false;
      new MutationObserver(() => {
        const row = document.querySelector(
          `[data-channel-timeline="alpha"] [data-message-id="${id}"]`,
        );
        if (
          row &&
          [row, ...row.querySelectorAll("[data-highlight-surface]")].some(
            (surface) => /messageHighlight/.test(surface.className),
          )
        )
          window.rootMarked = true;
      }).observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
      });
    }, root.id);
    // Off the channel's newest page, the tab cannot name its thread by root.
    await inbox
      .getByRole("tablist", { name: "Panel tabs" })
      .getByRole("tab", { name: /^Thread/ })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in channel" }).click();
    await expect(inbox).toHaveCount(0);
    const target = await page.evaluate(
      () => history.state.buzzNavigationV1.entry.target,
    );
    // The visit names the root in its channel, not its thread: nothing
    // opens the thread there.
    expect(target).toMatchObject({
      channelId: "alpha",
      messageId: root.id,
      context: "channel",
    });
    expect(target).not.toHaveProperty("threadRootId");
    const channel = page.getByRole("region", {
      name: "Channel history",
      exact: true,
    });
    const threads = page.getByRole("region", {
      name: "Thread messages",
      exact: true,
    });
    await expect(threads).toHaveCount(0);
    // The channel waits to show its list at the thread's root, reading the
    // older page the fixture holds.
    // Reopening the channel at the root cancels its read-ahead.
    await expect
      .poll(() => app.pending.filter((read) => !read.closed).length)
      .toBe(1);
    app.pending.splice(
      0,
      app.pending.length,
      ...app.pending.filter((read) => !read.closed),
    );
    expect(app.pending[0].channel).toBe("alpha");
    await expect(channel.getByRole("status")).toHaveText("Loading messages…");
    app.pending.shift().release();
    const head = app.report.queries.find(
      ({ community, filter }) =>
        community === "primary" &&
        filter.top_level &&
        filter.until === undefined &&
        filter["#h"].includes("alpha"),
    );
    expect(
      app.histories.get("primary/alpha").at(-head.filter.limit).created_at,
      "the root predates the channel's newest page",
    ).toBeGreaterThan(root.created_at);
    await expect(
      page
        .locator('[data-channel-timeline="alpha"]')
        .locator(`[data-message-id="${root.id}"]`),
    ).toBeInViewport();
    await expect.poll(() => page.evaluate(() => window.rootMarked)).toBe(true);
    // The root takes focus, as any message a visit opens at does, and the
    // thread stays closed: no tab, no sheet.
    await expect(
      page
        .locator('[data-channel-timeline="alpha"]')
        .locator(`[data-message-id="${root.id}"]`),
    ).toBeFocused();
    await expect(threads).toHaveCount(0);
    await expect(page.getByRole("tablist", { name: "Panel tabs" })).toHaveCount(
      0,
    );
  });
});

// Browser-only: native focus across the review's top-layer dialog, the tab
// workspace's frame-deferred focus and the side pane's unmount. A comment's
// Open link leaves the review for a side thread; closing that only side tab
// returns focus to the image in the main-pane thread that opened the review.
// Where the side pane floats over the main pane, the image is inert until the
// close commits, so real layout decides when it can take focus again.
async function followMediaCommentLink({ page, app, context }, width, floating) {
  await page.setViewportSize({ width, height: 900 });
  await context.route("**/api/relay/primary/media?**", (route) =>
    route.fulfill({
      path: fileURLToPath(
        new URL("../fixtures/attachment-media/portrait.png", import.meta.url),
      ),
      contentType: "image/png",
    }),
  );
  await open(page, app);
  await openPage(page, "Activity");
  const inbox = page.getByRole("region", { name: "Activity", exact: true });
  await expect(inbox.getByText("Checking recent activity…")).toHaveCount(0);
  const linked = app.histories
    .get("primary/alpha")
    .find((event) => event.content === "Thread root 0");
  const post = app.append(
    "primary",
    "alpha",
    "Image post",
    true,
    true,
    undefined,
    undefined,
    [["imeta", "url https://primary.example/media/photo.png", "m image/png"]],
  );
  app.append(
    "primary",
    "alpha",
    `Media review destination <buzz://message?channel=alpha&id=${linked.id}&thread=${linked.id}>`,
    true,
    false,
    post.id,
  );
  const main = inbox.getByRole("tablist", { name: "Activity tabs" });
  const side = inbox.getByRole("tablist", { name: "Panel tabs" });
  await inbox
    .getByRole("list", { name: "Activity", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "Media review destination" })
    .getByRole("button", { name: /^Open / })
    .click();
  const threads = inbox.getByRole("region", {
    name: "Thread messages",
    exact: true,
  });
  // Opening the thread focuses its composer once the thread has loaded.
  // Move the tab after that, or the late focus takes it from the tab.
  await expect(
    inbox.getByRole("textbox", { name: "Reply to thread" }),
  ).toBeFocused();
  await side.getByRole("tab", { name: "Image post", exact: true }).focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(main.getByRole("tab")).toHaveText(["Activity", "Image post"]);
  await expect(
    main.getByRole("tab", { name: "Image post", exact: true }),
  ).toBeFocused();
  await expect(side).toHaveCount(0);

  const attachment = inbox.getByRole("link", {
    name: "Open image attachment",
    exact: true,
  });
  // The keyboard opens it, so every engine records the image as the opener.
  await attachment.focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", {
    name: "Image viewer",
    exact: true,
  });
  await expect(review).toBeVisible();
  await expect(review).not.toHaveAttribute("data-review-opening");
  await review
    .getByRole("complementary", { name: "Media comments" })
    .getByRole("link")
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open link", exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(side.getByRole("tab")).toHaveText(["Thread root 0"]);
  // The followed thread keeps focus once it has revealed its message.
  await expect(
    threads.locator(`[data-message-id="${linked.id}"]`),
  ).toBeFocused();
  // A floating pane covers the main pane, hiding the image from roles.
  await expect(attachment).toHaveCount(floating ? 0 : 1);

  await inbox
    .getByRole("button", { name: "Close Thread root 0 tab", exact: true })
    .click();
  await expect(side).toHaveCount(0);
  await expect(attachment).toBeFocused();
}
for (const [pane, width] of [
  ["docked", 1280],
  ["floating", 760],
])
  test(`closing the ${pane} side thread a media comment opened returns focus to the image in Activity's main pane`, async ({
    page,
    app,
    context,
  }) =>
    followMediaCommentLink({ page, app, context }, width, pane === "floating"));

// Browser-only: the list's offset needs real layout. Leaving Inbox through a
// thread tab's channel name unmounts the page; Back returns to the offset the
// user chose, even away from the selected row and after rows shifted, unless
// a fresh reply moved a selected row they could see out of view while away.
// A tab moved to the main pane covers the list, which is placed once it shows.
const titles = {
  kept: "",
  moved: " around a row that moved",
  covered: " around a row that moved under a main-pane tab",
  away: " away from the selected row",
  shifted: " away from the selected row as rows shift",
  drifted: " after rows pushed the selected row out of view",
};
for (const variant of Object.keys(titles))
  test(`returning to Inbox keeps the list's place${titles[variant]}`, async ({
    page,
    app,
  }) => {
    // Mentioned threads, enough to overflow the list; later ones land live.
    const seed = (from, count, deliver) =>
      Array.from({ length: count }, (_, offset) => {
        const index = from + offset;
        const root = app.append(
          "primary",
          "beta",
          `Beta root ${index}`,
          deliver,
          false,
        );
        app.append(
          "primary",
          "beta",
          `Beta mention ${index}`,
          deliver,
          false,
          root.id,
          undefined,
          [["p", app.viewer]],
        );
        return root;
      });
    const roots = seed(0, 25, false);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, app);
    await openPage(page, "Activity");
    const inbox = page.getByRole("region", { name: "Activity", exact: true });
    await expect(inbox.getByText("Checking recent activity…")).toHaveCount(0);
    const list = inbox.getByRole("list", { name: "Activity", exact: true });
    const scroller = list.locator("xpath=..");
    const rows = list.getByRole("listitem");
    // Scrolling past the selected row before leaving, or rows pushing it out
    // of view while the list shows, leaves it off-screen on return.
    const away = variant === "away" || variant === "shifted";
    const offscreen = away || variant === "drifted";
    const moved = variant === "moved" || variant === "covered";
    // A row near the top is in view at once; a low one needs scrolling.
    const row = rows.filter({
      hasText: offscreen ? "Beta mention 24" : "Beta mention 3",
    });
    await expect(rows).toHaveCount(28);
    if (!offscreen) {
      await expect(row).not.toBeInViewport();
      await row.scrollIntoViewIfNeeded();
    }
    await row.getByRole("button", { name: /^Open / }).click();
    const channel = inbox.getByRole("button", { name: "#Beta", exact: true });
    await expect(channel).toBeVisible();
    await expect(row).toBeInViewport();
    if (away) {
      await scroller.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect(row).not.toBeInViewport();
    }
    if (variant === "drifted") {
      seed(25, 20, true);
      await expect(rows).toHaveCount(48);
      await expect(row).not.toBeInViewport();
    }
    const top = () => scroller.evaluate((element) => element.scrollTop);
    const offset = await top();
    if (variant === "drifted") expect(offset).toBe(0);
    else expect(offset).toBeGreaterThan(0);

    const main = inbox.getByRole("tablist", { name: "Activity tabs" });
    const listTab = main.getByRole("tab", { name: "Activity", exact: true });
    if (variant === "covered") {
      // Opening the thread focuses its composer once the thread has loaded.
      // Move the tab after that, or the late focus takes it from the tab.
      await expect(
        inbox.getByRole("textbox", { name: "Reply to thread" }),
      ).toBeFocused();
      await inbox
        .getByRole("tablist", { name: "Panel tabs" })
        .getByRole("tab")
        .focus();
      await page.keyboard.press("Alt+Shift+ArrowLeft");
      await expect(main.getByRole("tab")).toHaveText([
        "Activity",
        "Thread · Beta",
      ]);
      await expect(
        main.getByRole("tab", { name: "Thread · Beta", exact: true }),
      ).toBeFocused();
      await expect(listTab).toHaveAttribute("aria-selected", "false");
      await expect(channel).toBeVisible();
    }

    await channel.click();
    await expect(inbox).toHaveCount(0);
    if (moved) {
      // The channel opens at the thread's root, on an older page the fixture
      // holds until the journey answers it. The reader opens the thread
      // from there.
      const root = page.locator(
        `[data-channel-timeline="beta"] [data-message-id="${roots[3].id}"]`,
      );
      await expect(async () => {
        for (const read of app.pending.splice(0)) read.release();
        await expect(root).toBeVisible({ timeout: 1_000 });
      }).toPass();
      await activate(root.getByRole("button", { name: "Reply", exact: true }));
      await expect(
        page.getByRole("textbox", { name: "Reply to thread" }),
      ).toBeVisible();
      app.append(
        "primary",
        "beta",
        "Fresh Beta mention 3",
        true,
        false,
        roots[3].id,
        undefined,
        [["p", app.viewer]],
      );
      // Delivered to the open thread, so the session has the row's move.
      await expect(
        page.getByText("Fresh Beta mention 3", { exact: true }),
      ).toBeVisible();
      // Back from the thread is the channel as its name opened it.
      await page.getByRole("button", { name: "Go back", exact: true }).click();
      await expect
        .poll(() =>
          page.evaluate(() => history.state.buzzNavigationV1.entry.target),
        )
        .toMatchObject({ channelId: "beta", context: "channel" });
    }
    if (variant === "shifted") {
      // A new mentioned thread adds a row above, shifting the rest down.
      const root = app.append("primary", "beta", "Beta root 25", true, false);
      app.append(
        "primary",
        "beta",
        "Beta mention 25",
        true,
        false,
        root.id,
        undefined,
        [["p", app.viewer]],
      );
      // Delivered to the open channel, so the session has the new row.
      await expect(
        page.getByText("Beta root 25", { exact: true }),
      ).toBeVisible();
    }
    await page.getByRole("button", { name: "Go back", exact: true }).click();
    if (variant === "covered") {
      // Inbox returns under the moved tab, which renders the moved row unseen.
      await expect(listTab).toHaveAttribute("aria-selected", "false");
      await expect(
        inbox
          .getByRole("list", {
            name: "Activity",
            exact: true,
            includeHidden: true,
          })
          .getByRole("listitem", { includeHidden: true })
          .nth(1),
      ).toContainText("Fresh Beta mention 3");
      await listTab.click();
    }
    await expect(row).toHaveAttribute("data-selected", "true");
    if (moved) {
      // The newer DM fixture row stays first; the thread moved above its page.
      await expect(rows.nth(1)).toContainText("Fresh Beta mention 3");
      await expect(row).toBeInViewport();
      return;
    }
    if (variant === "shifted") await expect(rows).toHaveCount(29);
    await expect.poll(top).toBeGreaterThanOrEqual(offset - 1);
    expect(await top()).toBeLessThanOrEqual(offset + 1);
    if (offscreen) await expect(row).not.toBeInViewport();
    else await expect(row).toBeInViewport();
  });

// Browser-only: grouped reaction navigation uses the real tab workspace and exact
// message seek, and the toolbar stays inside a narrow pane.
test("Reaction activity turns Unread off and opens the exact message", async ({
  page,
  app,
}) => {
  const history = app.histories.get("primary/alpha");
  const target = history.find(
    (event) => event.kind === 9 && event.pubkey === app.viewer,
  );
  expect(target).toBeTruthy();
  const reactor = generateSecretKey();
  const reaction = finalizeEvent(
    {
      kind: 7,
      content: "❤️",
      created_at: target.created_at + 100,
      tags: [
        ["h", "alpha"],
        ["e", target.id],
        ["p", app.viewer],
      ],
    },
    reactor,
  );
  history.push(reaction);
  app.relay.publish("primary", reaction, { requireSubscriber: false });
  await open(page, app);
  await openPage(page, "Activity");
  const inbox = page.getByRole("region", { name: "Activity", exact: true });
  const unread = inbox.getByRole("switch", { name: "Unread", exact: true });
  await unread.check();
  await inbox.getByRole("tab", { name: "Reactions", exact: true }).click();
  await expect(unread).not.toBeChecked();
  const row = inbox
    .getByRole("list", { name: "Activity", exact: true })
    .getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).not.toHaveAttribute("data-unread", "true");
  // Rendered integration: the real sidebar slot shows the latest reaction.
  const liveReaction = finalizeEvent(
    {
      kind: 7,
      content: "✅",
      created_at: reaction.created_at + 1,
      tags: [
        ["h", "alpha"],
        ["e", target.id],
        ["p", app.viewer],
      ],
    },
    reactor,
  );
  history.push(liveReaction);
  app.relay.publish("primary", liveReaction);
  const icon = activityRow(page).locator("[data-active]");
  await expect(icon).toHaveText("✅");
  await expect(icon).toHaveAttribute("aria-hidden", "true");
  await expect(icon).toHaveCount(0);
  await page.route("**/reaction-custom.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="#b557dd"/><path d="M8 16l5 5 11-12" stroke="white" stroke-width="4" fill="none"/></svg>',
    }),
  );
  const custom = finalizeEvent(
    {
      kind: 7,
      content: ":done:",
      created_at: reaction.created_at + 2,
      tags: [
        ["h", "alpha"],
        ["e", target.id],
        ["p", app.viewer],
        ["emoji", "done", "https://primary.example/reaction-custom.svg"],
      ],
    },
    reactor,
  );
  history.push(custom);
  app.relay.publish("primary", custom);
  await expect(icon.locator("img")).toBeVisible();
  await expect(icon).toHaveCount(0);
  for (const width of [1280, 420]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      inbox.getByRole("tab", { name: "Reactions", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    const tail = row.locator('[class*="reactionTail"]');
    await expect(tail).toHaveText(/reacted ❤️ ✅/);
    await expect(tail.locator("img")).toBeVisible();
    expect(
      await tail.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const row = element.closest("li").getBoundingClientRect();
        return box.left >= row.left && box.right <= row.right;
      }),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const sharedHeart = finalizeEvent(
    {
      kind: 7,
      content: "❤️",
      created_at: reaction.created_at + 3,
      tags: [
        ["h", "alpha"],
        ["e", target.id],
        ["p", app.viewer],
      ],
    },
    generateSecretKey(),
  );
  history.push(sharedHeart);
  app.relay.publish("primary", sharedHeart);
  await expect(row).toHaveCount(2);
  await expect(row.filter({ hasText: "reacted ❤️" })).toContainText(" and ");
  await row.getByRole("button", { name: /reacted with heart/ }).click();
  await expect(
    inbox.getByRole("tablist", { name: "Panel tabs" }).getByRole("tab"),
  ).toHaveCount(1);
  await expect(inbox.locator(`[data-message-id="${target.id}"]`)).toBeVisible();
});

// Browser-only: the real virtualized timeline must reveal the exact reaction
// target inside Solo/DM conversation tabs, rather than opening isolated threads.
test.describe("reaction conversation targets", () => {
  test.use({ soloChannels: ["beta"] });
  test("Solo and DM reactions reveal their message in the existing conversation", async ({
    page,
    app,
  }) => {
    const targets = ["beta", "dm-peer"].map((channelId, index) => {
      const message = app.sign({
        kind: 9,
        content: `Acknowledged ${channelId}`,
        created_at: 1700000950 + index,
        tags: [["h", channelId]],
      });
      const reaction = finalizeEvent(
        {
          kind: 7,
          content: "❤️",
          created_at: 1700001000 + index,
          tags: [
            ["h", channelId],
            ["e", message.id],
            ["p", app.viewer],
          ],
        },
        generateSecretKey(),
      );
      app.histories.get(`primary/${channelId}`).push(message, reaction);
      for (const event of [message, reaction])
        app.relay.publish("primary", event, { requireSubscriber: false });
      return { channelId, message };
    });
    await open(page, app);
    await openPage(page, "Activity");
    const inbox = page.getByRole("region", { name: "Activity", exact: true });
    await inbox.getByRole("tab", { name: "Reactions", exact: true }).click();
    for (const { channelId, message } of targets) {
      await inbox
        .getByRole("button", {
          name: new RegExp(
            `reacted with heart to your message: Acknowledged ${channelId}$`,
          ),
        })
        .click();
      const history = inbox.getByRole("region", {
        name: "Channel message history",
      });
      await expect(history).toHaveAttribute("data-channel-timeline", channelId);
      await expect(
        history.locator(`[data-message-id="${message.id}"]`),
      ).toBeInViewport();
      await expect(
        inbox.getByRole("region", { name: "Thread messages" }),
      ).toHaveCount(0);
    }
  });
});
