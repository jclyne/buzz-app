import { test, expect } from "./fixture.mjs";
import {
  closeSettings,
  selectSettingsSection,
  settingsDialog,
} from "./navigation.mjs";

test.use({ historyCounts: { alpha: 0, beta: 0 } });

// Settings stays usable without a relay session. The account menu is covered
// below; behind the modal it would race the reconnecting launch surface.
test("profile Settings opens after a failed connection", async ({
  page,
  app,
}) => {
  await page.route("**/api/relay/primary/session", (route) => {
    app.report.startupFailures ??= [];
    app.report.startupFailures.push(route.request().url());
    return route.fulfill({
      status: 502,
      json: { error: "Connection unavailable" },
    });
  });
  await page.clock.install();
  const failedSession = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/relay/primary/session" &&
      response.status() === 502,
  );
  await page.goto(app.origin);
  await failedSession;
  // Messages waits out its opening deadline while the connection retries.
  // Automatic recovery owns this failure; Settings does not wait for its notice.
  await page.clock.runFor(15_000);
  await expect
    .poll(() => app.report.startupFailures.length)
    .toBeGreaterThan(1);
  await expect(
    page.getByRole("button", { name: /Retry connection|Try again/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Your profile", exact: true }).click();
  await page
    .locator("[data-profile-menu]")
    .getByRole("menuitem", { name: /, edit profile$/ })
    .click();
  await selectSettingsSection(page, "Appearance");
  await selectSettingsSection(page, "Profile");
  await expect(
    page.getByRole("region", { name: "Profile", exact: true }),
  ).toBeVisible();
  await expect(settingsDialog(page).locator(":focus")).toHaveCount(1);
});

// Sharing by default crosses the profile button's fresh read and the strong
// read before publishing, then the fixture's merging profile writer (not the
// browser host's); unit tests stub each read.
test.describe("local time shared by default", () => {
  test.use({ profileTimeZone: null, timezoneId: "Europe/Paris" });

  test("launch shares the browser's time zone into a profile without one", async ({
    page,
    app,
  }) => {
    await page.goto(app.origin);
    await expect
      .poll(() => app.ownProfile("primary"))
      .toEqual({
        name: "Fixture Reader",
        display_name: "Fixture Reader",
        picture: "",
        about: "",
        tz: "Europe/Paris",
      });
  });
});

// Real windows share one lock and one storage area; unit tests model both.
test.describe("time zone change prompt", () => {
  test.use({
    profileTimeZone: "Pacific/Honolulu",
    timezoneId: "America/New_York",
  });

  test("asks in one window and Update publishes the browser's time zone", async ({
    page,
    context,
    app,
  }) => {
    const question = {
      name: "This computer’s time zone is America/New York",
    };
    await context.addInitScript(() =>
      localStorage.setItem("buzz-time-zone-change-prompt.v1", "ask"),
    );
    await page.goto(app.origin);
    const prompt = page.getByRole("dialog", question);
    await expect(prompt).toBeVisible();

    // Settings hides the question, which would cover its Close button.
    await page
      .getByRole("button", { name: "Your profile", exact: true })
      .click();
    await page
      .locator("[data-profile-menu]")
      .getByRole("menuitem", { name: /, edit profile$/ })
      .click();
    const setting = settingsDialog(page).getByRole("combobox", {
      name: "When this computer’s time zone differs from my profile",
    });
    await expect(setting).toHaveText("Ask");
    await setting.scrollIntoViewIfNeeded();
    await expect(prompt).toHaveCount(0);
    await closeSettings(page);
    await expect(prompt).toBeVisible();

    const other = await context.newPage();
    app.watchPageErrors(other);
    await other.goto(app.origin);
    await expect(
      other.getByRole("button", { name: "Your profile", exact: true }),
    ).toBeVisible();
    await expect(other.getByRole("dialog", question)).toHaveCount(0);

    await prompt.getByRole("button", { name: "Update", exact: true }).click();
    await expect
      .poll(() => app.ownProfile("primary").tz)
      .toBe("America/New_York");
    await expect(prompt).toHaveCount(0);
    await expect(other.getByRole("dialog", question)).toHaveCount(0);
  });

  test("publishes the browser's time zone unasked unless chosen otherwise", async ({
    page,
    app,
  }) => {
    await page.goto(app.origin);
    await expect
      .poll(() => app.ownProfile("primary").tz)
      .toBe("America/New_York");
    await expect(
      page.getByText("Time zone updated to America/New York"),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog", {
        name: "This computer’s time zone is America/New York",
      }),
    ).toHaveCount(0);
  });

  // WebKit keeps a link such as US/Eastern where V8 resolves it.
  test.describe("a saved alias of the browser's zone", () => {
    test.use({ profileTimeZone: "US/Eastern" });

    test("asks nothing", async ({ page, app }) => {
      await page.goto(app.origin);
      await page
        .getByRole("button", { name: "Your profile", exact: true })
        .click();
      // The menu names the viewer from the same profile the question reads.
      await expect(
        page
          .locator("[data-profile-menu]")
          .getByRole("menuitem", { name: "Fixture Reader, edit profile" }),
      ).toBeVisible();
      // An open menu hides everything outside it from role queries.
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-profile-menu]")).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(app.ownProfile("primary").tz).toBe("US/Eastern");
    });
  });
});
