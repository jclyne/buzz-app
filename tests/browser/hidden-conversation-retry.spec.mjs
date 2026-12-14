import { pauseClock } from "./clock.mjs";
import { openPage } from "./navigation.mjs";
import { test, expect } from "./fixture.mjs";

test.use({
  productionBroker: true,
  channelLifecycle: true,
  pluginFixtures: true,
  historyCounts: { alpha: 1, beta: 1 },
});

// App/session/broker wiring must hand exhausted visibility reads to automatic
// recovery without a duplicate sidebar error. Timing/error matrices stay in
// service and mounted component tests.
test("hidden-conversation exhaustion recovers automatically without a local retry", async ({
  page,
  app,
}) => {
  let failing = true;
  let reads = 0;
  await page.goto(app.origin);
  await openPage(page, "Messages");
  // Startup can supersede visibility reads as roster evidence arrives. Count
  // one explicit visibility refresh after the live roster and visibility settle.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const session = window.fixtureRelay.snapshot().session;
        return [
          session.live.snapshot().status,
          session.channels.list().status,
          session.channelLifecycle.snapshot().status,
        ];
      }),
    )
    .toEqual(["connected", "ready", "ready"]);
  await page.route("**/api/relay/primary/query", async (route) => {
    if (
      !route
        .request()
        .postDataJSON()
        .some((filter) => filter.kinds?.includes(30622))
    )
      return route.continue();
    reads++;
    if (!failing) return route.continue();
    app.report.startupFailures ??= [];
    app.report.startupFailures.push(route.request().url());
    return route.fulfill({
      status: 502,
      json: { error: "Fixture visibility unavailable" },
    });
  });
  await page.clock.install();
  await pauseClock(page);
  await page.evaluate(() => {
    const session = window.fixtureRelay.snapshot().session;
    window.visibilityExhaustion = undefined;
    void session.channelLifecycle.refreshVisibility().then(() => {
      // Capture this finite read's result before automatic recovery starts
      // another one; a global request count races that next owner.
      window.visibilityExhaustion = {
        status: session.channelLifecycle.snapshot().status,
        transient: session.channelLifecycle.snapshot().transient,
        recovering: session.recovery.snapshot().recovering,
      };
    });
  });
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return page.evaluate(() => window.visibilityExhaustion);
    })
    .toEqual({ status: "error", transient: true, recovering: true });
  expect(reads).toBeGreaterThan(1);
  const retry = page.getByRole("button", {
    name: "Retry hidden conversations",
    exact: true,
  });
  const localError = page.getByRole("alert").filter({
    hasText: "Hidden conversations could not be refreshed.",
  });
  await expect(retry).toHaveCount(0);
  await expect(localError).toHaveCount(0);
  await page.clock.fastForward(30_000);
  const notice = page.locator(
    'aside[aria-label="Sidebar"] [data-recovery-notice]',
  );
  await expect(notice).toHaveCount(1);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Buzz is having trouble connecting.");
  await expect(notice).toContainText("Retrying automatically.");
  await expect(retry).toHaveCount(0);
  await expect(localError).toHaveCount(0);

  const failedReads = reads;
  failing = false;
  // No click or explicit refresh: the scheduled recovery read sees the server.
  await page.clock.fastForward(30_000);
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return page.evaluate(() => {
        const session = window.fixtureRelay.snapshot().session;
        return {
          status: session.channelLifecycle.snapshot().status,
          recovering: session.recovery.snapshot().recovering,
        };
      });
    })
    .toEqual({ status: "ready", recovering: false });
  expect(reads).toBeGreaterThan(failedReads);
  await expect(notice).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect(localError).toHaveCount(0);
});
