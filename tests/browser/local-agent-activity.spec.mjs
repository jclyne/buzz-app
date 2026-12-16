import { finalizeEvent } from "nostr-tools";
import { npubEncode } from "nostr-tools/nip19";
import { hoverMessage } from "./message-actions.mjs";
import { test, expect } from "./fixture.mjs";
import { activate, open } from "./timeline.mjs";
import { openPage } from "./navigation.mjs";
import { animationsSettled } from "./animations.mjs";

// A press on a focused Stop, dragged off to cancel it, ends without keyboard
// navigation. A Stop that keeps focus must stay shown: Enter must never act on
// a Stop nobody sees. WebKit on macOS can move focus off a pressed button, so
// there Stop may lose focus instead.
async function cancelPressOnStop(page, stop, controls, browserName) {
  const box = await stop.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await animationsSettled(controls, { subtree: true });
  // Read once after the fade settles, so a fade in progress can't pass.
  const state = await stop.evaluate((button) => ({
    focused: button === document.activeElement,
    opacity: getComputedStyle(button.parentElement).opacity,
  }));
  const mayDropFocus =
    browserName === "webkit" && process.platform === "darwin";
  expect(state).toEqual(
    state.focused || !mayDropFocus
      ? { focused: true, opacity: "1" }
      : { focused: false, opacity: expect.any(String) },
  );
  return state.focused;
}

const localAgentKey =
  "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const secondLocalAgentKey =
  "c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";

// One real app-composition/geometry journey. Matrices stay in the host and
// adapter tests; only native identity custody and the agent's external work are fake.
test.use({
  productionBroker: true,
  readState: true,
  threadUnread: true,
  historyCounts: { alpha: 2, beta: 1 },
  localAgentActivity: true,
});

test.describe("Inline agent profiles", () => {
  test.use({ threadPlacement: "inline" });

  test("an owned agent profile can close or move to the side panel", async ({
    page,
    app,
  }) => {
    await open(page, app);
    await page.waitForFunction(
      (key) => !!window.localAgentFixture?.services().agents.find(key),
      localAgentKey,
    );
    app.append(
      "primary",
      "alpha",
      `[@Local tester](nostr:${npubEncode(localAgentKey)})`,
    );
    const mention = page.getByRole("button", {
      name: "View Local tester profile",
      exact: true,
    });
    const profile = page.getByRole("dialog", { name: "Profile", exact: true });
    const close = profile.getByRole("button", { name: "Close", exact: true });
    await activate(mention);
    await expect(
      profile.getByRole("heading", { name: "Local tester", exact: true }),
    ).toBeVisible();
    await expect(close).toHaveCount(1);
    await close.click();
    await expect(profile).toHaveCount(0);

    await activate(mention);
    await profile.getByRole("button", { name: "Move to side panel" }).click();
    await expect(profile).toHaveCount(0);
    await expect(
      page.getByRole("tab", { name: "Local tester", exact: true }),
    ).toBeVisible();
  });
});

test("local agent receipt, work and failure agree across sidebar, thread and exact message", async ({
  page,
  app,
}) => {
  await open(page, app);
  const agent = localAgentKey;
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const root = app.histories
    .get("primary/alpha")
    .find((row) => row.content.startsWith("Thread root"));
  const rootRow = page.locator(
    `[data-channel-timeline] [data-message-id="${root.id}"]`,
  );
  await rootRow.hover();
  await rootRow.getByRole("button", { name: /^View thread:/ }).click();
  const thread = page.getByRole("complementary", {
    name: "Thread",
    exact: true,
  });
  await expect(
    thread.getByRole("textbox", { name: "Reply to thread", exact: true }),
  ).toBeVisible();
  // Generated viewer identity, signed through the same live relay fixture as chat.
  const send = (text) => {
    const event = app.sign({
      kind: 9,
      content: text,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["h", "alpha"],
        ["e", root.id, "", "root"],
        ["e", root.id, "", "reply"],
        ["p", agent],
      ],
    });
    app.relay.publish("primary", event);
    return event;
  };
  const first = send("First local request");
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.pending().length))
    .toBe(1);
  const second = send("Second local request");
  const secondRow = thread.locator(`[data-message-id="${second.id}"]`);
  const waiting = secondRow.getByRole("button", {
    name: /^(View agent activity|Show activity history|Collapse activity history):/,
  });
  await page.waitForFunction(
    (id) =>
      window.localAgentFixture
        .services()
        .relay.snapshot()
        .session.agentActivity.snapshot("alpha")
        .local.some((row) => row.messageId === id && row.state === "waiting"),
    second.id,
  );
  await expect(secondRow).toBeVisible();
  await expect(
    thread.getByRole("button", { name: /^View agent activity:/ }),
  ).toHaveAccessibleName(/Local tester, Starting/);
  await expect(waiting).toHaveCount(0);
  const sidebar = page.locator(
    '[data-channel-id="alpha"] [data-channel-working]',
  );
  // Neither request has reported a first step yet, so the sidebar breathes.
  await expect(sidebar).toHaveAccessibleName(/Local tester waiting in Alpha/);
  const summary = rootRow.getByRole("button", { name: /^View thread:/ });
  await expect(summary).toContainText("replies");
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, true),
    first.id,
  );
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.pending().length))
    .toBe(2);
  // Claimed but no first step yet: still breathing, now "Starting".
  await expect(waiting).toHaveAccessibleName(/Local tester, Starting/);
  const firstRow = thread.locator(`[data-message-id="${first.id}"]`);
  await expect(
    firstRow.getByRole("button", { name: /^View agent activity:/ }),
  ).toHaveCount(0);
  await page.evaluate((id) => window.localAgentFixture.handover(id), second.id);
  await expect(waiting).toContainText("Reading notes.txt");
  // The message's live bubble is the only working indicator: the thread tail
  // adds no second one. Its dots stay visible without motion; jsdom cannot
  // prove CSS visibility.
  const liveStep = thread.getByRole("button", {
    name: "Activity: Local tester working",
    exact: true,
  });
  await expect(liveStep).toHaveCount(0);
  const dots = waiting.locator('[data-state="working"] > span');
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(dots).toHaveCount(3);
  await expect(dots.first()).toBeVisible();
  await expect
    .poll(() => dots.first().evaluate((dot) => dot.getAnimations().length))
    .toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect
    .poll(() => dots.first().evaluate((dot) => dot.getAnimations().length))
    .toBe(1);
  // Work remains after run() returns; only actual completion settles it.
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, false),
    second.id,
  );
  await expect(
    secondRow.getByText("Couldn’t finish", { exact: true }),
  ).toBeVisible();
  await expect(waiting).toHaveText("Couldn’t finish");
  await expect(liveStep).toHaveCount(0);
  await expect(waiting).toHaveAccessibleName(
    /Local tester, Fixture provider unavailable/,
  );
  await expect(sidebar).toHaveCount(0);
  await expect(summary.locator("[data-thread-working]")).toHaveCount(0);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    await waiting.focus();
    await page.keyboard.press("Enter");
    const popup = secondRow.locator("[data-activity-details]");
    await expect(popup).toContainText("Fixture provider unavailable");
    await expect(popup).not.toHaveAttribute("data-starting-style", "");
    const box = await popup.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const dismiss = await popup
      .getByRole("button", { name: /^Dismiss error from / })
      .boundingBox();
    expect(dismiss.x + dismiss.width).toBeLessThanOrEqual(box.x + box.width);
    const retry = await popup
      .getByRole("button", { name: /^Retry / })
      .boundingBox();
    expect(retry.x).toBeGreaterThanOrEqual(box.x);
    expect(retry.x + retry.width).toBeLessThanOrEqual(dismiss.x);
    await waiting.click();
    await expect(popup).toBeHidden();
    await expect(waiting).toBeFocused();
  }
  // Retry asks the agent again with the same message; focus returns to the row.
  await waiting.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Retry Local tester" }).focus();
  await page.keyboard.press("Enter");
  await expect(waiting).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.localAgentFixture.pending().filter((row) => row === id).length,
        second.id,
      ),
    )
    .toBe(2);
  await expect(waiting).toHaveAccessibleName(/Local tester, Starting/);
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, false),
    second.id,
  );
  await expect(
    secondRow.getByText("Couldn’t finish", { exact: true }),
  ).toBeVisible();
  // Dismiss hides only this device's view of the error; focus stays in the row.
  await waiting.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Dismiss error from / }).click();
  await expect(waiting).toHaveCount(0);
  await expect(page.locator("body")).not.toBeFocused();
});

test("Stop in a message's activity ends its local work quietly", async ({
  page,
  app,
  browserName,
}) => {
  await open(page, app);
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const root = app.histories
    .get("primary/alpha")
    .find((row) => row.content.startsWith("Thread root"));
  const rootRow = page.locator(
    `[data-channel-timeline] [data-message-id="${root.id}"]`,
  );
  await rootRow.hover();
  await rootRow.getByRole("button", { name: /^View thread:/ }).click();
  const thread = page.getByRole("complementary", {
    name: "Thread",
    exact: true,
  });
  const event = app.sign({
    kind: 9,
    content: "Request to stop",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["h", "alpha"],
      ["e", root.id, "", "root"],
      ["e", root.id, "", "reply"],
      ["p", localAgentKey],
    ],
  });
  app.relay.publish("primary", event);
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.pending().length))
    .toBe(1);
  await page.evaluate(
    (id) => window.localAgentFixture.handover(id, false),
    event.id,
  );
  const activity = thread
    .locator(`[data-message-id="${event.id}"]`)
    .getByRole("button", { name: /^View agent activity:/ });
  await expect(activity).toHaveAccessibleName(/Local tester/);
  const row = thread.locator(`[data-message-id="${event.id}"]`);
  const stop = row.getByRole("button", {
    name: "Stop Local tester",
    exact: true,
  });
  // With only dots, pointing at them reveals Stop but still opens Activity.
  await animationsSettled(row, { subtree: true });
  const dots = await row
    .locator("[data-thread-working] [data-state]")
    .boundingBox();
  const point = { x: dots.x + dots.width / 2, y: dots.y + dots.height / 2 };
  await page.mouse.move(point.x, point.y);
  await expect(stop.locator("..")).toHaveCSS("opacity", "1");
  await expect(stop).toHaveCSS("pointer-events", "auto");
  expect(
    await activity.evaluate(
      (trigger, { x, y }) => trigger.contains(document.elementFromPoint(x, y)),
      point,
    ),
  ).toBe(true);
  // A long step stays on one line and ends in an ellipsis.
  await page.evaluate(
    (id) =>
      window.localAgentFixture.step(
        id,
        "Read",
        "src/features/agents/a-very-long-path/with-many-segments/notes-for-the-stop-button.txt",
      ),
    event.id,
  );
  await page.mouse.move(0, 0);
  const restingBox = await activity.boundingBox();
  await row
    .getByRole("region", { name: "Agent activity on this message" })
    .hover();
  await expect(stop).toHaveText("Stop");
  await expect(
    page.getByRole("dialog", { name: "Agent activity", exact: true }),
  ).toHaveCount(0);
  expect((await activity.boundingBox()).width).toBe(restingBox.width);
  await stop.click({ trial: true });
  await page.mouse.move(0, 0);
  await activity.focus();
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(stop).toBeFocused();
  await cancelPressOnStop(page, stop, row, browserName);
  // WebKit on macOS can move focus off Stop on the press.
  await stop.focus();
  await stop.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.stopped()))
    .toEqual([event.id]);
  // Stopped work is neither finished nor failed: its live activity goes, a
  // toast confirms the stop, and the message keeps a note that it stopped.
  await expect(activity).toHaveCount(0);
  await expect(
    page.getByText("Stopped Local tester", { exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("button", {
      name: /activity history: Local tester, Stopped/,
    }),
  ).toBeFocused();
  const note = row.getByText("Stopped", { exact: true });
  await expect(note).toBeVisible();
  // The outcome keeps an inset inside its outlined bubble in every density.
  for (const density of ["default", "compact"]) {
    await page.evaluate((density) => {
      document.documentElement.dataset.messageDensity = density;
    }, density);
    const inset = await note.evaluate((label) => {
      const text = label.getBoundingClientRect();
      const bubble = label
        .closest('[class*="messageBubble"]')
        .getBoundingClientRect();
      return Math.min(
        text.left - bubble.left,
        text.top - bubble.top,
        bubble.bottom - text.bottom,
      );
    });
    expect(inset, density).toBeGreaterThanOrEqual(4);
  }
  await expect(
    page.locator('[data-channel-id="alpha"] [data-channel-working]'),
  ).toHaveCount(0);
});

// A top-level mention's work is in its thread, where its activity offers Stop.
test("Stop in a top-level mention's thread activity stops its work", async ({
  page,
  app,
  browserName,
}) => {
  await open(page, app);
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const request = app.sign({
    kind: 9,
    content: "Stop this from the channel",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["h", "alpha"],
      ["p", localAgentKey],
    ],
  });
  app.histories.get("primary/alpha").push(request);
  app.relay.publish("primary", request);
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.pending().length))
    .toBe(1);
  await page.evaluate(
    (id) => window.localAgentFixture.handover(id),
    request.id,
  );
  await page
    .locator(`[data-channel-timeline] [data-message-id="${request.id}"]`)
    .getByRole("button", { name: /^View thread:.*Local tester/ })
    .click();
  const thread = page.getByRole("complementary", {
    name: "Thread",
    exact: true,
  });
  const row = thread.locator(`[data-message-id="${request.id}"]`);
  const summary = row.getByRole("button", { name: /^View agent activity:/ });
  await expect(summary).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Stop Local tester" }),
  ).toHaveCount(1);
  // Recorded updates must not remove the only control that can stop this turn.
  const key = new Uint8Array(32);
  key[31] = 1;
  for (const [index, content] of [
    "Checking the request",
    "Checking the final detail",
  ].entries()) {
    app.relay.publish(
      "primary",
      finalizeEvent(
        {
          kind: 40002,
          content,
          created_at: request.created_at + index + 1,
          tags: [
            ["h", "alpha"],
            ["e", request.id, "", "root"],
            ["e", request.id, "", "reply"],
            ["audience", "agents"],
          ],
        },
        key,
      ),
    );
  }
  const history = page.getByRole("button", {
    name: /Show activity history:.*Checking the final detail/,
  });
  await expect(history).toBeVisible();
  await history.click();
  await expect(
    page.getByText("Checking the request", { exact: true }),
  ).toBeVisible();
  await expect(summary).toHaveCount(0);
  const stop = thread
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: /^Collapse activity/ }) })
    .getByRole("button", { name: "Stop Local tester", exact: true });
  await expect(stop).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View transcript", exact: true }),
  ).toBeVisible();
  app.relay.publish(
    "primary",
    app.sign({
      kind: 9,
      content: "Keep going while I check the result",
      created_at: request.created_at + 3,
      tags: [
        ["h", "alpha"],
        ["e", request.id, "", "root"],
        ["e", request.id, "", "reply"],
      ],
    }),
  );
  await expect(
    page.getByText("Keep going while I check the result", { exact: true }),
  ).toBeVisible();
  const live = thread.locator("[data-conversation-activity]");
  await expect(live.getByText("Local tester", { exact: true })).toBeVisible();
  // The live dots offer the same request's Stop on hover.
  const dots = live.getByRole("button", { name: /^Activity: .+ working$/ });
  const liveStop = live.getByRole("button", {
    name: "Stop Local tester",
    exact: true,
  });
  // Stop covers the end of the dots-only bubble once shown; hover its start.
  await dots.hover({ position: { x: 8, y: 8 } });
  await liveStop.click({ trial: true });
  await expect(
    page.getByRole("dialog", { name: "Working now", exact: true }),
  ).toHaveCount(0);
  // The keyboard reaches the same Stop from the bubble.
  await page.mouse.move(0, 0);
  await dots.focus();
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(liveStop).toBeFocused();
  await liveStop.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.stopped()))
    .toEqual([request.id]);
  await expect(summary).toHaveCount(0);
  await expect(
    page.getByText("Stopped Local tester", { exact: true }),
  ).toBeVisible();
  // The retired live bubble hands keyboard focus to a nearby message control.
  await expect(liveStop).toHaveCount(0);
  await expect(stop).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.activeElement?.matches("[data-message-id] button") ?? false,
      ),
    )
    .toBe(true);
  // The agent replied in the thread, so the outcome follows its replies.
  const note = thread.getByRole("button", {
    name: /activity history: Local tester: Stopped/,
  });
  await expect(note).toBeVisible();
  await expect(thread.getByText("Stopped", { exact: true })).toBeVisible();
  const [bounds, noted] = await Promise.all([
    thread.boundingBox(),
    note.boundingBox(),
  ]);
  expect(noted.x).toBeGreaterThanOrEqual(bounds.x);
  expect(noted.x + noted.width).toBeLessThanOrEqual(bounds.x + bounds.width);
});

// Real host composition: one summary combines replies and exact-message work.
test("one thread summary retains reply navigation and work on another reply", async ({
  page,
  app,
}) => {
  await open(page, app);
  const agent = localAgentKey;
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const request = app.sign({
    kind: 9,
    content: "Top-level activity request",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["h", "alpha"],
      ["p", agent],
    ],
  });
  app.histories.get("primary/alpha").push(request);
  app.relay.publish("primary", request);
  const row = page.locator(
    `[data-channel-timeline] [data-message-id="${request.id}"]`,
  );
  const summary = row.getByRole("button", { name: /^View thread:/ });
  const activity = row.getByRole("button", { name: /^View agent activity:/ });
  // The turn is in the mention's thread, so its work is there from the start.
  await expect(summary).toHaveAccessibleName(
    /Local tester is (working|waiting)/,
  );
  await expect(activity).toHaveCount(0);
  app.threadSummary(request.id, [agent], 1);
  await expect(summary).toContainText("1 reply");
  await expect(row.locator("[data-thread-summary]")).toHaveCount(1);
  await page.evaluate(
    (id) => window.localAgentFixture.handover(id),
    request.id,
  );
  const reply = app.sign({
    kind: 9,
    content: "Follow-up activity request",
    created_at: request.created_at + 1,
    tags: [
      ["h", "alpha"],
      ["e", request.id, "", "root"],
      ["e", request.id, "", "reply"],
      ["p", agent],
    ],
  });
  app.histories.get("primary/alpha").push(reply);
  app.relay.publish("primary", reply);
  await expect
    .poll(() => page.evaluate(() => window.localAgentFixture.pending().length))
    .toBe(2);
  await expect(summary).toHaveAccessibleName(/Local tester (working|waiting)/);
  await expect(activity).toHaveCount(0);
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, true),
    request.id,
  );
  await expect(activity).toHaveCount(0);
  await expect(summary).toContainText("1 reply");
  await summary.click();
  const thread = page.getByRole("complementary", {
    name: "Thread",
    exact: true,
  });
  const replyActivity = thread
    .locator(`[data-message-id="${reply.id}"]`)
    .getByRole("button", { name: /^View agent activity:/ });
  await expect(replyActivity.locator('[data-state="waiting"]')).toBeVisible();
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, true),
    reply.id,
  );
  await expect(replyActivity).toHaveCount(0);
  await expect(summary).toContainText("1 reply");
});

// Real host navigation and hover/keyboard coexistence require a browser: no reply
// exists yet, and the same root's accessory must change behavior inside the pane.
test("opens an active message's empty thread without losing its activity preview", async ({
  page,
  app,
}) => {
  await open(page, app);
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const request = app.sign({
    kind: 9,
    content: "Open this active thread before its first reply",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["h", "alpha"],
      ["p", localAgentKey],
    ],
  });
  app.histories.get("primary/alpha").push(request);
  app.relay.publish("primary", request);
  const row = page.locator(
    `[data-channel-timeline] [data-message-id="${request.id}"]`,
  );
  const trigger = row.getByRole("button", { name: "Reply", exact: true });
  const preview = page.getByRole("dialog", {
    name: "Agent activity",
    exact: true,
  });
  // The work is in the thread before its first reply: the channel row shows
  // the thread summary, and no bubble or Stop of its own.
  await expect(
    row.getByRole("button", { name: /^View thread:.*Local tester/ }),
  ).toBeVisible();
  await expect(
    row.getByRole("button", { name: /^View agent activity:/ }),
  ).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Stop Local tester" }),
  ).toHaveCount(0);
  await hoverMessage(row);
  await trigger.click();
  const thread = page.getByRole("complementary", {
    name: "Thread",
    exact: true,
  });
  await expect(
    thread.getByRole("textbox", { name: "Reply to thread", exact: true }),
  ).toBeVisible();
  await expect(preview).toHaveCount(0);
  const root = thread.locator(`[data-message-id="${request.id}"]`);
  await expect(root).toContainText(request.content);
  const activity = root.getByRole("button", { name: /^View agent activity:/ });
  await expect(activity).toBeVisible();
  await activity.locator("..").hover();
  await expect(preview).toHaveCount(0);
  await expect(
    root.getByRole("button", { name: "Stop Local tester" }).locator(".."),
  ).toHaveCSS("opacity", "1");
  // The tab title may be the loaded message preview, not literally "Thread".
  await page
    .locator(
      '[data-panel-workspace] :is([data-tab-value="thread"], [data-tab-value^="thread:"])[aria-selected="true"]',
    )
    .locator("..")
    .getByRole("button", { name: /^Close .+ tab$/ })
    .click();
  await expect(thread).toHaveCount(0);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    thread.getByRole("textbox", { name: "Reply to thread", exact: true }),
  ).toBeVisible();
  await expect(activity).toBeVisible();
  // Reopening schedules composer focus after the pane becomes visible.
  // Observe that handoff before sending a key to another control.
  await expect(
    thread.getByRole("textbox", { name: "Reply to thread", exact: true }),
  ).toBeFocused();
  // The composer takes focus before the rows finish positioning, and the
  // rows stay inert until then, so a press on one would land in the composer.
  await expect(
    thread.getByRole("region", { name: "Thread messages", exact: true }),
  ).toHaveAttribute("aria-busy", "false");
  await activity.press("Enter");
  await expect(
    page.getByRole("tab", { name: "Activity", selected: true }),
  ).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.evaluate(
    (id) => window.localAgentFixture.finish(id, true),
    request.id,
  );
});

for (const focusOn of ["bubble", "stop", "composer"]) {
  test(`finishing activity retires keyboard controls without stealing focus: ${focusOn}`, async ({
    page,
    app,
  }) => {
    await open(page, app);
    await expect
      .poll(() => page.evaluate(() => !!window.localAgentFixture))
      .toBe(true);
    const root = app.histories
      .get("primary/alpha")
      .find((row) => row.content.startsWith("Thread root"));
    const row = page.locator(
      `[data-channel-timeline] [data-message-id="${root.id}"]`,
    );
    await row.hover();
    await row.getByRole("button", { name: /^View thread:/ }).click();
    const thread = page.getByRole("complementary", {
      name: "Thread",
      exact: true,
    });
    const composer = thread.getByRole("textbox", {
      name: "Reply to thread",
      exact: true,
    });
    await expect(composer).toBeVisible();
    const request = app.sign({
      kind: 9,
      content: "Finish while focused",
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["h", "alpha"],
        ["e", root.id, "", "reply"],
        ["p", localAgentKey],
      ],
    });
    app.relay.publish("primary", request);
    const message = thread.locator(`[data-message-id="${request.id}"]`);
    const bubble = message.getByRole("button", {
      name: /^View agent activity:/,
    });
    await expect(bubble).toBeVisible();
    // Rows stay inert while the thread positions its first page, so focus()
    // on a control inside one is a no-op until the region is no longer busy.
    await expect(
      thread.getByRole("region", { name: "Thread messages", exact: true }),
    ).toHaveAttribute("aria-busy", "false");
    // Finish entrance and hold only the exit so the intermediate state is testable.
    await animationsSettled(message.locator("section"), { subtree: true });
    // Hold the actual exit animation before its first frame, rather than racing
    // a delayed animationstart event on a busy runner. Release in finally.
    const exitGate = await page.addStyleTag({
      content: "[data-leaving] { animation-play-state: paused !important; }",
    });
    const popup = page.getByRole("dialog", {
      name: "Agent activity",
      exact: true,
    });
    if (focusOn === "stop") {
      await message.getByRole("button", { name: "Stop Local tester" }).focus();
    } else if (focusOn === "bubble") await bubble.focus();
    else await composer.focus();
    const section = message.locator("section");
    try {
      await page.evaluate(
        (id) => window.localAgentFixture.finish(id, true),
        request.id,
      );
      await expect(section).toHaveAttribute("data-leaving", "");
      await expect(section).toHaveAttribute("inert", "");
      await expect(popup).toHaveCount(0);
      const destination =
        focusOn === "composer"
          ? composer
          : message.getByRole("button", { name: "More message actions" });
      await expect(destination).toBeFocused();
      await page.keyboard.press("Tab");
      expect(
        await section.evaluate((e) => e.contains(document.activeElement)),
      ).toBe(false);
    } finally {
      await exitGate.evaluate((element) => element.remove());
    }
    await expect(section).toHaveCount(0);
  });
}

// Real browser focus must survive removal of the host's thread summary when
// a top-level mention's work ends before anyone replied.
test("finishing a zero-reply mention hands focus back only when it owns focus", async ({
  page,
  app,
}) => {
  await open(page, app);
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  const composer = page.getByRole("textbox", {
    name: "Message #Alpha",
    exact: true,
  });
  for (const focusOn of ["summary", "composer"]) {
    const request = app.sign({
      kind: 9,
      content: `Finish zero-reply activity: ${focusOn}`,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["h", "alpha"],
        ["p", localAgentKey],
      ],
    });
    app.relay.publish("primary", request);
    const row = page.locator(
      `[data-channel-timeline] [data-message-id="${request.id}"]`,
    );
    const summary = row.getByRole("button", {
      name: /^View thread:.*Local tester/,
    });
    await expect(summary).toBeVisible();
    if (focusOn === "summary") await summary.focus();
    else await composer.focus();
    await page.evaluate(
      (id) => window.localAgentFixture.finish(id, true),
      request.id,
    );
    await expect(summary).toHaveCount(0);
    await expect(
      focusOn === "composer"
        ? composer
        : row.getByRole("button", { name: "More message actions" }),
    ).toBeFocused();
  }
});

test("the published-activity tab shows turns its agent published", async ({
  page,
  app,
}) => {
  await open(page, app);
  await expect
    .poll(() => page.evaluate(() => !!window.localAgentFixture))
    .toBe(true);
  // Activity is best effort; publish only once the owner's observer route is live.
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  // The fixture agent's key is the curve generator, so secret key 1 signs as it.
  const key = new Uint8Array(32);
  key[31] = 1;
  const frame = (kind, payload) => ({
    kind,
    seq: 1,
    timestamp: new Date().toISOString(),
    channelId: "alpha",
    sessionId: "S",
    turnId: "published",
    payload,
  });
  app.observer(frame("turn_started", {}), key);
  app.observer(
    frame("acp_read", {
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "S",
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "m1",
          content: { type: "text", text: "Published reply" },
        },
      },
    }),
    key,
  );
  await page
    .locator("[data-composer-dock]", {
      has: page.getByRole("form", {
        name: "Send a message to Alpha",
        exact: true,
      }),
    })
    .locator("..")
    .getByRole("button", { name: /^Activity: .+ working$/ })
    .hover();
  const popup = page.getByRole("dialog", { name: "Working now", exact: true });
  // The channel is already shown, so the agent's row opens its activity.
  await popup
    .getByRole("button", { name: /^View .*Local tester.* activity$/ })
    .click();
  await expect(
    page.getByRole("tab", { name: "Activity", selected: true }),
  ).toBeVisible();
  await expect(
    page.locator("summary").getByText("Published reply", { exact: true }),
  ).toBeVisible();
  // Real browser layout is required: jsdom cannot catch flex min-content collapse.
  const path = "src/features/agents/ActivityTranscript.tsx";
  app.observer(
    frame("acp_read", {
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "S",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "layout-tool",
          kind: "read",
          title: path,
          status: "completed",
          rawInput: { path },
        },
      },
    }),
    key,
  );
  const toolSummary = page.locator("summary").filter({ hasText: path });
  await toolSummary.click();
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 950 });
    for (const size of ["150%", "200%"]) {
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = value;
      }, size);
      await expect
        .poll(async () => {
          const label = await toolSummary
            .getByText(path, { exact: true })
            .boundingBox();
          return label?.width ?? 0;
        })
        .toBeGreaterThan(100);
      await expect
        .poll(async () => (await toolSummary.boundingBox())?.height ?? Infinity)
        .toBeLessThan(300);
      // The host inset, hero, and footer must agree after the dock narrows it.
      await expect
        .poll(() =>
          toolSummary.evaluate((summary) => {
            let host = summary.parentElement;
            while (host && getComputedStyle(host).overflowY !== "auto")
              host = host.parentElement;
            if (!host) throw new Error("Missing activity scrollport");
            return host.scrollWidth - host.clientWidth;
          }),
        )
        .toBe(0);
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("font-size");
  });
  await page.setViewportSize({ width: 1280, height: 950 });
  // A turn's thread label opens that thread.
  const root = app.histories
    .get("primary/alpha")
    .find((row) => row.content.startsWith("Thread root"));
  app.observer(
    {
      ...frame("turn_started", { threadRootEventId: root.id }),
      sessionId: "T",
      turnId: "threaded",
    },
    key,
  );
  await page
    .getByRole("button", { name: `Thread ${root.id.slice(0, 8)}`, exact: true })
    .click();
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("textbox", { name: "Reply to thread", exact: true }),
  ).toBeVisible();
});

test.describe("Inline threads", () => {
  test.use({ threadPlacement: "inline" });

  // Only the tab workspace beside a real conversation shows where it opens.
  test("a turn's thread label in an agent's activity in the side pane opens the thread as a tab", async ({
    page,
    app,
  }) => {
    await open(page, app);
    await expect
      .poll(() => page.evaluate(() => !!window.localAgentFixture))
      .toBe(true);
    await expect
      .poll(() => app.relay.hasRoute("primary", "observer"))
      .toBe(true);
    // The fixture agent's key is the curve generator: secret key 1.
    const key = new Uint8Array(32);
    key[31] = 1;
    const root = app.histories
      .get("primary/alpha")
      .find((row) => row.content.startsWith("Thread root"));
    const turn = (turnId, payload) =>
      app.observer(
        {
          kind: "turn_started",
          seq: 1,
          timestamp: new Date().toISOString(),
          channelId: "alpha",
          sessionId: turnId,
          turnId,
          payload,
        },
        key,
      );
    // Working in the channel, so its row there opens its activity.
    turn("channel", {});
    await page
      .locator("[data-composer-dock]", {
        has: page.getByRole("form", {
          name: "Send a message to Alpha",
          exact: true,
        }),
      })
      .locator("..")
      .getByRole("button", { name: /^Activity: .+ working$/ })
      .hover();
    await page
      .getByRole("dialog", { name: "Working now", exact: true })
      .getByRole("button", { name: /^View .*Local tester.* activity$/ })
      .click();
    // The activity is a profile tab in the side pane.
    const side = page.locator("[data-panel-workspace]");
    await expect(
      side.getByRole("tab", { name: "Activity", selected: true }),
    ).toBeVisible();
    turn("threaded", { threadRootEventId: root.id });
    await side
      .getByRole("button", {
        name: `Thread ${root.id.slice(0, 8)}`,
        exact: true,
      })
      .click();
    // Chosen in the side pane, the thread opens there, not over the composer.
    await expect(
      side.locator(`[role="tab"][data-tab-value="thread:alpha:${root.id}"]`),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      side.getByRole("textbox", { name: "Reply to thread", exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-details-sheet-surface]")).toHaveCount(0);
  });
});

// Hover and focus geometry, and which focus counts as keyboard focus, need a
// real browser. A Solo chat keeps the turn's bubble in the main timeline.
test.describe("A Solo chat turn's inline Stop", () => {
  test.use({ soloChannels: ["alpha"] });
  const tabKey = (browserName) =>
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab";
  // Starts one working request. The follow-up, a plain message or a second
  // request, brings the turn's cue to the end of the chat.
  async function startTurn(
    page,
    app,
    { followUpAgent, expectInline = true } = {},
  ) {
    await page.goto(app.origin);
    await openPage(page, "Messages");
    await page.getByRole("button", { name: /^Alpha\b/ }).click();
    await expect(page.locator("[data-channel-timeline]")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => !!window.localAgentFixture))
      .toBe(true);
    if (followUpAgent === secondLocalAgentKey) {
      await page.evaluate(async () => {
        await window.localAgentFixture.services().agents.create({
          type: "fixture.local-agent/tester",
          name: "Second tester",
        });
      });
    }
    const now = Math.floor(Date.now() / 1000);
    const request = app.sign({
      kind: 9,
      content: "Work on this",
      created_at: now,
      tags: [
        ["h", "alpha"],
        ["p", localAgentKey],
      ],
    });
    app.relay.publish("primary", request);
    await expect
      .poll(() =>
        page.evaluate(() => window.localAgentFixture.pending().length),
      )
      .toBe(1);
    await page.evaluate(
      (id) => window.localAgentFixture.handover(id, false),
      request.id,
    );
    const followUp = app.sign({
      kind: 9,
      content: "Also, one more thing",
      created_at: now + 1,
      tags: followUpAgent
        ? [
            ["h", "alpha"],
            ["p", followUpAgent],
          ]
        : [["h", "alpha"]],
    });
    app.relay.publish("primary", followUp);
    const end = page.locator("[data-conversation-activity]");
    const bubble = end.getByRole("button", {
      name: "Activity: Local tester working",
      exact: true,
    });
    const stop = end.getByRole("button", { name: /^Stop Local tester\b/ });
    if (expectInline) await expect(stop).toHaveCount(1);
    return { request, followUp, bubble, stop };
  }

  test("shows on hover or keyboard focus, growing the end-of-chat bubble to fit", async ({
    page,
    app,
    browserName,
  }) => {
    const tab = tabKey(browserName);
    const { bubble, stop } = await startTurn(page, app);
    const controls = bubble.locator("..");
    const stopSlot = stop.locator("..");
    // At rest the bubble hugs its dots and Stop is hidden.
    await page.mouse.move(0, 0);
    await expect(stopSlot).toHaveCSS("opacity", "0");
    await animationsSettled(controls);
    const [resting, dots, stopBox] = await Promise.all([
      bubble.boundingBox(),
      bubble.locator("[data-state]").boundingBox(),
      stop.boundingBox(),
    ]);
    // Hidden Stop already sits where the grown bubble ends, clear of the
    // dots, so it never covers them while the bubble grows.
    expect(stopBox.x).toBeGreaterThanOrEqual(dots.x + dots.width);
    // Hover grows the bubble to the right, under Stop.
    await bubble.hover({ position: { x: 8, y: 8 } });
    await expect(stopSlot).toHaveCSS("opacity", "1");
    await animationsSettled(controls);
    const grown = await bubble.boundingBox();
    expect(grown.x).toBe(resting.x);
    expect(grown.width).toBeGreaterThan(resting.width);
    expect((await stop.boundingBox()).x).toBe(stopBox.x);
    expect(stopBox.x + stopBox.width).toBeLessThanOrEqual(
      grown.x + grown.width,
    );
    // Closing the Activity a click opened returns focus to the bubble, but
    // that focus came from the pointer, so Stop stays hidden.
    await bubble.click({ position: { x: 8, y: 8 } });
    const side = page.locator("[data-panel-workspace]");
    await expect(
      side.getByRole("tab", { name: "Activity", selected: true }),
    ).toBeVisible();
    await side
      .getByRole("button", { name: "Close Local tester tab", exact: true })
      .click();
    await page.mouse.move(0, 0);
    await expect(bubble).toBeFocused();
    await expect(stopSlot).toHaveCSS("opacity", "0");
    await animationsSettled(controls);
    expect((await bubble.boundingBox()).width).toBe(resting.width);
    // Keyboard focus on the bubble shows Stop, grown as on hover.
    await page.keyboard.press(tab);
    await expect(stop).toBeFocused();
    await page.keyboard.press(`Shift+${tab}`);
    await expect(bubble).toBeFocused();
    await expect(stopSlot).toHaveCSS("opacity", "1");
    await animationsSettled(controls);
    expect((await bubble.boundingBox()).width).toBe(grown.width);
    await page.keyboard.press(tab);
    await expect(stop).toBeFocused();
    if (await cancelPressOnStop(page, stop, controls, browserName)) {
      expect((await bubble.boundingBox()).width).toBe(grown.width);
    }
  });

  test("deduplicates a queued follow-up in a Solo chat and hands over once the first request ends", async ({
    page,
    app,
  }) => {
    const { request, followUp, bubble, stop } = await startTurn(page, app, {
      followUpAgent: localAgentKey,
      expectInline: false,
    });
    const next = page.locator(
      `[data-channel-timeline] [data-message-id="${followUp.id}"]`,
    );
    const nextBubble = next.getByRole("button", {
      name: /^View agent activity: Local tester\b/,
    });
    await expect
      .poll(() =>
        page.evaluate(() => window.localAgentFixture.pending().length),
      )
      .toBe(2);
    // The follow-up shares the Solo chat's single indicator; Stop stays in the chooser.
    await expect(nextBubble).toHaveCount(0);
    await expect(stop).toHaveCount(0);
    await expect(bubble).toHaveAttribute("aria-haspopup", "dialog");
    await page.evaluate(
      (id) => window.localAgentFixture.finish(id, true),
      request.id,
    );
    await expect(nextBubble).toHaveCount(1);
    await page.evaluate(
      (id) => window.localAgentFixture.finish(id, true),
      followUp.id,
    );
    await expect(nextBubble).toHaveCount(0);
    await expect(bubble).toHaveCount(0);
  });

  // Stopping removes the end-of-chat bubble, and its focus moves to the next
  // request's bubble. That bubble shows its Stop only when keyboard input
  // stopped the first request.
  for (const input of ["pointer", "keyboard"]) {
    test(`hands focus to the next request's bubble after a ${input} Stop`, async ({
      page,
      app,
      browserName,
    }) => {
      const { request, followUp, bubble, stop } = await startTurn(page, app, {
        followUpAgent: secondLocalAgentKey,
      });
      const next = page.locator(
        `[data-channel-timeline] [data-message-id="${followUp.id}"]`,
      );
      const nextStop = next.getByRole("button", {
        name: /^Stop Second tester/,
      });
      const nextBubble = next.getByRole("button", {
        name: /^View agent activity: Second tester\b/,
      });
      await expect(nextStop).toHaveCount(1);
      // Its Stop sits about 3px below the bubble. Push the bubble a little
      // further down, so the Stop is the button nearest the retiring
      // end-of-chat bubble: the case where the handoff must skip it.
      await nextBubble.evaluate((button) => {
        button.style.translate = "0 8px";
      });
      if (input === "pointer") {
        await bubble.hover({ position: { x: 8, y: 8 } });
        await stop.click();
        await page.mouse.move(0, 0);
      } else {
        await page.mouse.move(0, 0);
        await bubble.focus();
        await page.keyboard.press(tabKey(browserName));
        await expect(stop).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect
        .poll(() => page.evaluate(() => window.localAgentFixture.stopped()))
        .toEqual([request.id]);
      // The bubble takes focus, never its Stop: after a pointer Stop that
      // Stop is hidden, and Enter there would stop the other request unseen.
      await expect(nextBubble).toBeFocused();
      await expect(nextStop.locator("..")).toHaveCSS(
        "opacity",
        input === "pointer" ? "0" : "1",
      );
    });
  }
});

// Starting a Solo chat adds its agent just after the first message, so the
// "added" note lands while the agent works on that message.
test.describe("A membership note during a Solo chat turn", () => {
  test.use({ soloChannels: ["alpha"] });
  test("keeps the request's live bubble as the turn's one working indicator", async ({
    page,
    app,
  }) => {
    await page.goto(app.origin);
    await openPage(page, "Messages");
    await page.getByRole("button", { name: /^Alpha\b/ }).click();
    await expect(page.locator("[data-channel-timeline]")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => !!window.localAgentFixture))
      .toBe(true);
    const now = Math.floor(Date.now() / 1000);
    const request = app.sign({
      kind: 9,
      content: "Is there an update all option?",
      created_at: now,
      tags: [
        ["h", "alpha"],

        ["p", localAgentKey],
      ],
    });
    app.relay.publish("primary", request);
    await expect
      .poll(() =>
        page.evaluate(() => window.localAgentFixture.pending().length),
      )
      .toBe(1);
    await page.evaluate((id) => {
      window.localAgentFixture.handover(id);
      window.localAgentFixture.step(id, "Read", "notes.txt");
    }, request.id);
    const timeline = page.locator("[data-channel-timeline]");
    const bubble = timeline
      .locator(`[data-message-id="${request.id}"]`)
      .getByRole("button", { name: /^View agent activity:/ });
    const working = timeline.locator('[data-state="working"]');
    const end = page.locator("[data-conversation-activity]");
    await expect(bubble).toBeVisible();
    await expect(working).toHaveCount(1);
    app.relay.publish(
      "primary",
      app.signRelay({
        kind: 40099,
        created_at: now + 1,
        tags: [["h", "alpha"]],
        content: JSON.stringify({
          type: "member_joined",
          actor: app.viewer,
          target: localAgentKey,
        }),
      }),
    );
    await expect(timeline.locator("[data-membership-row]")).toBeVisible();
    // The note sits beside the work: the request keeps the bubble, and the
    // end of the chat does not show the same work again.
    await expect(bubble).toBeVisible();
    await expect(working).toHaveCount(1);
    await expect(end.getByRole("button")).toHaveCount(0);
    // The turn's next step still updates that one bubble.
    await page.evaluate(
      (id) => window.localAgentFixture.step(id, "Edit", "plan.md"),
      request.id,
    );
    await expect(bubble).toHaveAccessibleName(/plan\.md/);
    await expect(working).toHaveCount(1);
    await expect(end.getByRole("button")).toHaveCount(0);
    // A real follow-up still brings the turn's cue to the end of the chat.
    app.relay.publish(
      "primary",
      app.sign({
        kind: 9,
        content: "Also, one more thing",
        created_at: now + 2,
        tags: [["h", "alpha"]],
      }),
    );
    await expect(end.getByRole("button", { name: /plan\.md/ })).toHaveCount(1);
  });
});

// The thread's rows, the bubble under a request, the row under the agent's
// latest message and the thread's own cue must agree on one place for a
// working agent. A reply's branch is another list of rows, and the agent's
// reply need not be in the list its request is in.
for (const requestIs of [
  "a reply",
  "the thread root",
  "a reply in a branch",
  "a reply answered in its own branch",
])
  test(`an agent's work shows under its latest reply in a thread when its request is ${requestIs}`, async ({
    page,
    app,
  }) => {
    await open(page, app);
    await expect
      .poll(() => page.evaluate(() => !!window.localAgentFixture))
      .toBe(true);
    const now = Math.floor(Date.now() / 1000);
    const top =
      requestIs !== "the thread root"
        ? app.histories
            .get("primary/alpha")
            .find((row) => row.content.startsWith("Thread root"))
        : app.sign({
            kind: 9,
            content: "Root request",
            created_at: now,
            tags: [
              ["h", "alpha"],
              ["p", localAgentKey],
            ],
          });
    if (requestIs === "the thread root") {
      app.histories.get("primary/alpha").push(top);
      app.relay.publish("primary", top);
    }
    // Each message a second after the last, so the thread keeps their order.
    let sent = 0;
    const inThread = (content, mention, parent = top) => ({
      kind: 9,
      content,
      created_at: now + ++sent,
      tags: [
        ["h", "alpha"],
        ["e", top.id, "", "root"],
        ["e", parent.id, "", "reply"],
        ...(mention ? [["p", localAgentKey]] : []),
      ],
    });
    const topRow = page.locator(
      `[data-channel-timeline] [data-message-id="${top.id}"]`,
    );
    await topRow.hover();
    await topRow.getByRole("button", { name: /^View thread:/ }).click();
    const thread = page.getByRole("complementary", {
      name: "Thread",
      exact: true,
    });
    await expect(
      thread.getByRole("textbox", { name: "Reply to thread", exact: true }),
    ).toBeVisible();
    const branch = (parent) =>
      thread
        .getByRole("listitem")
        .filter({ has: page.locator(`[data-message-id="${parent.id}"]`) })
        .getByRole("button", { name: /^View 1 reply/ });
    const openBranch = (parent) => branch(parent).click();
    let request = top;
    // A reply above the request, which holds the request in its branch or,
    // later, the agent's answer to it.
    const earlier = ["a reply", "a reply in a branch"].includes(requestIs)
      ? app.sign(inThread("Earlier reply", false))
      : undefined;
    if (requestIs !== "the thread root") {
      const nested = requestIs === "a reply in a branch";
      if (earlier) app.relay.publish("primary", earlier);
      request = app.sign(
        inThread("Thread request", true, nested ? earlier : undefined),
      );
      app.relay.publish("primary", request);
      if (nested) await openBranch(earlier);
    }
    await expect
      .poll(() =>
        page.evaluate(() => window.localAgentFixture.pending().length),
      )
      .toBe(1);
    await page.evaluate(
      (id) => window.localAgentFixture.handover(id),
      request.id,
    );
    // Every place the thread shows this agent working, top to bottom.
    const cues = thread
      .locator("[data-message-activity], [data-conversation-activity]")
      .filter({ hasText: "Reading notes.txt" })
      .filter({ visible: true });
    // Once, below `above` and above `next`, the message after it if any.
    const under = async (above, next) => {
      const upper = thread.getByText(above, { exact: true });
      const lower = next && thread.getByText(next, { exact: true });
      await expect(lower ?? upper).toBeVisible();
      await expect(cues).toHaveCount(1);
      await expect
        .poll(async () => {
          const [cue, top, bottom] = await Promise.all([
            cues.boundingBox(),
            upper.boundingBox(),
            lower?.boundingBox(),
          ]);
          return (
            !!cue &&
            !!top &&
            cue.y >= top.y + top.height &&
            (!lower || (!!bottom && cue.y + cue.height <= bottom.y))
          );
        })
        .toBe(true);
    };
    // Each of `locators` comes after the one before it in reading order.
    const inOrder = async (...locators) => {
      for (let i = 1; i < locators.length; i++) {
        await expect
          .poll(async () =>
            locators[i - 1].evaluate(
              (node, after) =>
                !!(
                  node.compareDocumentPosition(after) &
                  Node.DOCUMENT_POSITION_FOLLOWING
                ),
              await locators[i].elementHandle(),
            ),
          )
          .toBe(true);
      }
    };
    const signed = (author, content, parent) => {
      const key = new Uint8Array(32);
      key[31] = author;
      return finalizeEvent(inThread(content, false, parent), key);
    };
    // The frames sampled below watch each of the agent's messages from
    // before it shows.
    const agentSays = async (content, parent) => {
      const event = signed(1, content, parent);
      await page.evaluate((id) => window.workFrames.replies.push(id), event.id);
      app.relay.publish("primary", event);
      return event;
    };
    const someoneSays = (content) => {
      const event = signed(2, content);
      app.relay.publish("primary", event);
      return event;
    };
    // Under its agent's own message the work is the next row of that
    // message's group, drawn as a second message from the agent would be.
    const row = (message) =>
      thread.locator(`[data-message-id="${message.id}"]`);
    const profile = (message) =>
      row(message).getByRole("button", {
        name: "View Local tester profile",
        exact: true,
      });
    const named = cues.getByText("Local tester", { exact: true });
    // The avatar a message's work draws for the message's group.
    const ends = (message) =>
      row(message).locator("[data-message-activity]").getByRole("button", {
        name: "View Local tester profile",
        exact: true,
      });
    // How far a row's last bubble, its message's or its work's, is from the
    // row's end, and how far its work's bubble is from its message's.
    const places = (message) =>
      row(message).evaluate((node) => {
        const box = (element) => element?.getBoundingClientRect();
        const bubble = box(node.querySelector("[data-message-action-anchor]"));
        const work = box(
          node.querySelector(
            '[data-message-activity]:not([aria-hidden]) button[aria-label^="View agent activity:"]',
          ),
        );
        return {
          tail: box(node).bottom - (work ?? bubble).bottom,
          gap: work && work.top - bubble.bottom,
        };
      });
    // The gap between two messages' bubbles, both measured at once.
    const between = ([upper, lower]) =>
      thread.evaluate(
        (node, ids) => {
          const [first, second] = ids.map((id) =>
            node
              .querySelector(
                `[data-message-id="${id}"] [data-message-action-anchor]`,
              )
              .getBoundingClientRect(),
          );
          return second.top - first.bottom;
        },
        [upper.id, lower.id],
      );
    // The work continues the message `reply`: no name of its own, as close as
    // `pair`, one person's two messages in a row, and the group's avatar stays
    // on its first row (`reply`), never duplicated onto the activity row. The
    // group ends as `last` does, a message that ends its own group.
    const joined = async (reply, last, pair) => {
      await expect(named).toHaveCount(0);
      await expect(profile(reply)).toBeVisible();
      await expect(ends(reply)).toHaveCount(0);
      await expect(profile(reply)).toHaveCount(1);
      const [group, single, gap] = await Promise.all([
        places(reply),
        places(last),
        pair && between(pair),
      ]);
      expect(group.tail).toBeCloseTo(single.tail, 1);
      if (pair) expect(group.gap).toBeCloseTo(gap, 1);
    };
    // With no work under it, `reply` has its own avatar and ends as `last`
    // does.
    const whole = async (reply, last) => {
      await expect(profile(reply)).toBeVisible();
      await expect(ends(reply)).toHaveCount(0);
      const [was, single] = await Promise.all([places(reply), places(last)]);
      expect(was.gap).toBeUndefined();
      expect(was.tail).toBeCloseTo(single.tail, 1);
    };
    // Until the agent posts, its work stays under the request, and another
    // person's message goes below it. Under another sender's message it
    // keeps its own name.
    await under(request.content);
    await expect(named).toBeVisible();
    // From here to the end of the work, every frame shows it exactly once,
    // and shows each of the agent's messages with one name and one avatar
    // that opens its profile, on the message or on the work joined to it.
    // Work that is leaving is hidden from assistive technology and still
    // painted, so an avatar on it counts.
    await page.evaluate(() => {
      const state = {
        frames: new Set(),
        groups: new Set(),
        replies: [],
        working: true,
      };
      window.workFrames = state;
      const { frames, groups, replies } = state;
      const sample = () => {
        if (state.working)
          frames.add(
            [
              ...document.querySelectorAll(
                "[data-thread-rows] :is([data-message-activity]:not([aria-hidden]), [data-conversation-activity])",
              ),
            ].filter((node) => node.textContent.includes("Reading notes.txt"))
              .length,
          );
        for (const id of replies) {
          const row = document.querySelector(
            `[data-thread-rows] [data-message-id="${id}"]`,
          );
          if (!row) continue;
          const shown = (node) => !node.closest("[aria-hidden], .sr-only");
          // Work below a message's branch summary is a row of its own, with
          // its own name and avatar, and not part of the message's group.
          const grouped = (node) => {
            const work = node.closest("[data-message-activity]");
            return !work || !!work.querySelector("[data-continues-message]");
          };
          groups.add(
            [
              [
                ...row.querySelectorAll(
                  'button[aria-label="View Local tester profile"]',
                ),
              ].filter(grouped).length,
              [...row.querySelectorAll("strong")].filter(
                (name) =>
                  shown(name) &&
                  grouped(name) &&
                  name.textContent === "Local tester",
              ).length,
            ].join(),
          );
        }
        state.next = requestAnimationFrame(sample);
      };
      sample();
    });
    const anyone = someoneSays("Any update?");
    await under(request.content, "Any update?");
    // A branch that is closed mounts no row for the reply inside it.
    const nested = requestIs === "a reply answered in its own branch";
    const first = await agentSays(
      "Checking that now",
      nested ? request : undefined,
    );
    if (nested) {
      await expect(branch(request)).toBeVisible();
      await under(request.content, "Any update?");
      // The closed branch's summary belongs to the request, so the work
      // goes below it.
      await inOrder(branch(request), cues);
      await openBranch(request);
    }
    await under("Checking that now");
    await joined(first, anyone);
    // A reply to the agent's message gives it a closed branch, whose summary
    // belongs to the message. The message is whole again, with its avatar,
    // and the work goes below the summary as a row of its own, with its
    // agent's name. Open, the branch has no summary and the work joins the
    // message again.
    if (requestIs === "a reply") {
      app.relay.publish("primary", signed(2, "About that check", first));
      await expect(branch(first)).toBeVisible();
      await expect(named).toBeVisible();
      await expect(
        row(first).locator(":scope > [data-layout]").getByRole("button", {
          name: "View Local tester profile",
          exact: true,
        }),
      ).toBeVisible();
      await inOrder(
        row(first).getByText("Checking that now", { exact: true }),
        branch(first),
        cues,
      );
      await openBranch(first);
      await joined(first, anyone);
    }
    // Another person's messages do not move it from the agent's reply. The
    // one below the work starts with its sender's name, as below any other
    // sender's message.
    const pair = [someoneSays("Thanks"), someoneSays("Thanks again")];
    await under("Checking that now", "Thanks");
    await expect(
      thread.getByText("Thanks again", { exact: true }),
    ).toBeVisible();
    await joined(first, pair[1], pair);
    await expect(
      row(nested ? anyone : pair[0]).getByText(anyone.pubkey.slice(0, 10), {
        exact: true,
      }),
    ).toBeVisible();
    // The agent's next message does, and takes the keyboard focus that was
    // on the work's Stop. The message it left is whole again.
    const stop = cues.getByRole("button", { name: /^Stop / });
    await stop.focus();
    const second = await agentSays("Still checking");
    await under("Still checking");
    await expect(stop).toBeFocused();
    await joined(second, pair[1], pair);
    await whole(first, pair[1]);
    someoneSays("No rush");
    await under("Still checking", "No rush");
    // The agent's latest message can be inside the branch of a reply above
    // the request. Closed, that branch mounts no row for it; open, its row is
    // above the request. The work stays under the agent's latest message
    // below the request both times.
    if (requestIs === "a reply") {
      await agentSays("About the earlier one", earlier);
      await expect(branch(earlier)).toBeVisible();
      await under("Still checking", "No rush");
      await openBranch(earlier);
      await expect(
        thread.getByText("About the earlier one", { exact: true }),
      ).toBeVisible();
      await under("Still checking", "No rush");
    }
    expect(
      await page.evaluate(() => {
        window.workFrames.working = false;
        return [...window.workFrames.frames];
      }),
    ).toEqual([1]);
    // When the work ends, the message it was joined to is whole again from
    // the frame the work starts to leave.
    await page.evaluate(
      (id) => window.localAgentFixture.finish(id, true),
      request.id,
    );
    await expect(cues).toHaveCount(0);
    await whole(second, pair[1]);
    expect(
      await page.evaluate(() => {
        cancelAnimationFrame(window.workFrames.next);
        return [...window.workFrames.groups];
      }),
    ).toEqual(["1,1"]);
  });
