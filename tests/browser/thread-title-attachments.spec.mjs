import { test, expect } from "./fixture.mjs";
import { hoverMessage } from "./message-actions.mjs";
import { activate, open } from "./timeline.mjs";

const mediaOrigin = "https://primary.example/media/";
const releaseImageUrl = `${mediaOrigin}release-320x180.svg`;
const captureImageUrl = `${mediaOrigin}capture-320x180.svg`;
const reportFileUrl = `${mediaOrigin}report.pdf`;

const imageTag = (url, filename) => [
  "imeta",
  `url ${url}`,
  "m image/svg+xml",
  "dim 320x180",
  `filename ${filename}`,
];
const fileTag = (url, filename) => [
  "imeta",
  `url ${url}`,
  "m application/pdf",
  "size 2048",
  `filename ${filename}`,
];

test.use({
  pluginFixtures: true,
  enabledPlugins: ["fixture.session"],
  productionBroker: true,
  threadPlacement: "inline",
  historyCounts: { alpha: 3, beta: 1 },
});

test("authors can collapse attachment-bearing and file-only roots into thread titles, open them in full, and restore them", async ({
  page,
  app,
}) => {
  await page.route("**/api/relay/primary/media?**", (route) => {
    const url = new URL(route.request().url()).searchParams.get("url") ?? "";
    if (url.endsWith(".svg")) {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="100%" height="100%" fill="#224466"/></svg>',
      });
    }
    return route.fulfill({
      contentType: "application/pdf",
      body: "%PDF-1.4\n% synthetic fixture\n",
    });
  });

  await open(page, app);
  const history = page.getByRole("region", { name: "Channel message history" });
  const row = (event, surface = history) =>
    surface.locator(`[data-message-id="${event.id}"]`);

  // A title sent by a plugin can be restored by its author from the menu.
  const sent = await page.evaluate(() => {
    const messages = window.fixtureRelay.snapshot().session.messages;
    if (!messages.threadTitleMenu) throw new Error("Missing thread title menu");
    return messages.sendThreadTitle("alpha", "Launch checklist");
  });
  const sentRow = row({ id: sent });
  await expect(
    sentRow.getByRole("button", { name: /^Thread by .*Launch checklist/ }),
  ).toBeVisible();
  await hoverMessage(sentRow);
  await sentRow.getByRole("button", { name: "More message actions" }).click();
  await page
    .getByRole("menuitem", { name: "Show in full for everyone" })
    .click();
  await expect(
    sentRow.getByRole("button", { name: /^Thread by / }),
  ).toHaveCount(0);
  await expect(sentRow.getByText("Launch checklist")).toBeVisible();

  // Verify the plugin-facing capability marker is exposed beside setThreadTitle.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const messages = window.fixtureRelay?.snapshot?.()?.session?.messages;
        return {
          hasSetter: typeof messages?.setThreadTitle === "function",
          threadTitleAttachments: messages?.threadTitleAttachments,
        };
      }),
    )
    .toEqual({ hasSetter: true, threadTitleAttachments: true });

  const screenshot = app.append(
    "primary",
    "alpha",
    `Release screenshot\n\n![release.svg](<${releaseImageUrl}>)`,
    true,
    true,
    undefined,
    undefined,
    [imageTag(releaseImageUrl, "release.svg")],
  );
  const multi = app.append(
    "primary",
    "alpha",
    `Release bundle\n\n![release.svg](<${releaseImageUrl}>)\n\n[report.pdf](<${reportFileUrl}>)`,
    true,
    true,
    undefined,
    undefined,
    [
      imageTag(releaseImageUrl, "release.svg"),
      fileTag(reportFileUrl, "report.pdf"),
    ],
  );
  const fileOnly = app.append(
    "primary",
    "alpha",
    `![capture.svg](<${captureImageUrl}>)`,
    true,
    true,
    undefined,
    undefined,
    [imageTag(captureImageUrl, "capture.svg")],
  );

  // All three start expanded with their synthetic attachments visible.
  await expect(
    row(screenshot).getByRole("link", { name: "Open image attachment" }),
  ).toBeVisible();
  await expect(row(multi).getByText("report.pdf")).toBeVisible();
  await expect(
    row(fileOnly).getByRole("link", { name: "Open image attachment" }),
  ).toBeVisible();

  const changeTitle = async (message, name) => {
    const item = row(message);
    await hoverMessage(item);
    await item.getByRole("button", { name: "More message actions" }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  // Plugin edits and author menu actions share the same result.
  const setThreadTitle = (id, claimed) =>
    page.evaluate(
      async ({ messageId, next }) => {
        await window.fixtureRelay
          .snapshot()
          .session.messages.setThreadTitle({ id: messageId }, next);
      },
      { messageId: id, next: claimed },
    );

  await setThreadTitle(screenshot.id, true);
  await changeTitle(multi, "Minimize for everyone");
  await setThreadTitle(fileOnly.id, true);

  await expect(
    row(screenshot).getByRole("button", {
      name: /^Thread by .+: Release screenshot, 1 attachment, /,
    }),
  ).toBeVisible();
  await expect(
    row(screenshot).getByRole("link", { name: "Open image attachment" }),
  ).toHaveCount(0);

  const multiTitle = row(multi).getByRole("button", {
    name: /^Thread by .+: Release bundle, 2 attachments, /,
  });
  await expect(multiTitle).toBeVisible();
  await expect(
    row(multi).getByRole("link", { name: "Open image attachment" }),
  ).toHaveCount(0);
  await expect(row(multi).getByText("report.pdf")).toHaveCount(0);

  await expect(
    row(fileOnly).getByRole("button", {
      name: /^Thread by .+: capture\.svg, 1 attachment, /,
    }),
  ).toBeVisible();
  await expect(
    row(fileOnly).getByRole("link", { name: "Open image attachment" }),
  ).toHaveCount(0);

  // Opening a collapsed title shows the full root message and all attachments.
  await activate(multiTitle);
  const thread = page
    .locator("[data-details-sheet-surface]")
    .and(page.getByRole("dialog", { name: "Thread", exact: true }));
  await expect(thread).toBeVisible();
  await expect(thread.getByText("Release bundle")).toBeVisible();
  await expect(
    thread.getByRole("link", { name: "Open image attachment" }),
  ).toBeVisible();
  await expect(thread.getByText("report.pdf")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(thread).toHaveCount(0);

  // Gutter marks mode folds consecutive attachment thread titles cleanly.
  await page.getByRole("button", { name: "Channel actions" }).click();
  await page.getByRole("menuitemradio", { name: "Gutter marks" }).click();
  await page.keyboard.press("Escape");
  await expect(history.locator("[data-gutter-side]")).toHaveCount(1);
  await expect(
    history.getByRole("button", { name: /^Thread by / }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Channel actions" }).click();
  await page.getByRole("menuitemradio", { name: "Compact rows" }).click();
  await page.keyboard.press("Escape");
  await expect(multiTitle).toBeVisible();

  // Withdrawing the claim restores the ordinary full row with every file kept.
  await changeTitle(multi, "Show in full for everyone");
  await expect(
    row(multi).getByRole("button", { name: /^Thread by / }),
  ).toHaveCount(0);
  await expect(row(multi).getByText("Release bundle")).toBeVisible();
  await expect(
    row(multi).getByRole("link", { name: "Open image attachment" }),
  ).toBeVisible();
  await expect(row(multi).getByText("report.pdf")).toBeVisible();
});
