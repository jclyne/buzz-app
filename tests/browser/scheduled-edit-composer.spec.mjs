import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { test, expect } from "./fixture.mjs";
import { openPage } from "./navigation.mjs";

// Editing a scheduled message opens it in its conversation's composer, and
// the draft set aside comes back once the edit is saved.
test.use({ productionBroker: true, scheduledSends: 3, video: "on" });
// The fixture schedules an hour from now. Put that near noon in the page's
// zone so the time list always has later slots that day.
const offset = 12 - new Date(Date.now() + 3_600_000).getUTCHours();
test.use({ timezoneId: `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}` });

test("a scheduled message is edited in the composer", async ({ page, app }) => {
  await page.goto(app.origin);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  const composer = page.getByRole("textbox", { name: /^Message/ });
  await composer.click();
  await page.keyboard.type("my unsent draft");

  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await expect(page.getByText("Scheduled fixture message 1")).toBeVisible();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Bold" })
    .getByRole("button", { name: "Message actions" })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();

  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();
  const editor = page.getByRole("textbox", { name: /^Message/ });
  await expect(editor).toContainText("Bold");
  await expect(editor).toContainText("Beta");
  await expect(editor).not.toContainText("my unsent draft");
  await editor.press("End");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" and an edit", { delay: 30 });
  await page.keyboard.press("Enter");

  await expect(page.getByText("Scheduled message updated")).toBeVisible();
  await expect(page.getByText(/^Editing message scheduled for /)).toBeHidden();
  await expect(editor).toContainText("my unsent draft");

  const [published] = app.report.scheduledPublications;
  const inner = JSON.parse(published.content);
  console.log("EDITED", inner.content, JSON.stringify(inner.tags));
  expect(inner.content).toContain("and an edit");
  expect(inner.content).toContain("**Bold**");
  expect(inner.tags).toContainEqual(["h", expect.any(String)]);
  expect(published.tags.find(([key]) => key === "d")?.[1].endsWith("2")).toBe(
    true,
  );

  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await expect(page.getByText("and an edit")).toBeVisible();
});

test("the time of a message being edited changes from its banner, from the keyboard", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Scheduled fixture message 1" })
    .getByRole("button", { name: "Message actions" })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();

  await page.getByRole("button", { name: /^Change time, / }).click();
  const picker = page.getByRole("dialog", { name: "Change time" });
  // Fixture times are at the current minute, off the list's step.
  const time = picker.getByRole("button", { name: /^Send time: / });
  const before = (await time.textContent())?.trim();
  await time.focus();
  await page.keyboard.press("ArrowDown");
  // The list opens on the chosen time, not at midnight.
  await expect(
    page.getByRole("menuitemradio", { name: before, exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const next = (
    await page.locator('[role="menuitemradio"]:focus').textContent()
  )?.trim();
  expect(next).not.toBe(before);
  await page.keyboard.press("Enter");
  await expect(time).toHaveText(next ?? "");
  await picker.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText(/^Scheduled for /)).toBeVisible();
  // Changing the time leaves the text being edited open.
  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();
  const [published] = app.report.scheduledPublications;
  const notBefore = Number(
    published.tags.find(([key]) => key === "not_before")?.[1],
  );
  // Read in the page's time zone, as the list shows it.
  expect(
    await page.evaluate(
      (at) =>
        new Date(at * 1000).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        }),
      notBefore,
    ),
  ).toBe(next);
});

test.describe("with an image", () => {
  test.use({ scheduledSends: 4 });

  test("a scheduled image edits as its file", async ({
    page,
    app,
    context,
  }) => {
    await context.route("**/api/relay/primary/media?**", (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL("../fixtures/attachment-media/portrait.png", import.meta.url),
        ),
        contentType: "image/png",
      }),
    );
    const staged = Buffer.from("staged");
    const added = Buffer.from("added");
    const descriptor = (name, bytes) => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return {
        name,
        url: `https://primary.example/media/${sha256}.txt`,
        sha256,
        type: "text/plain",
        size: bytes.length,
      };
    };
    // The draft's file uploads first, the edit's second.
    const uploads = [
      descriptor("staged.txt", staged),
      descriptor("added.txt", added),
    ];
    await context.route("**/api/relay/primary/upload", (route) =>
      route.fulfill({ json: uploads.shift() }),
    );
    await page.goto(app.origin);
    // A file staged in the conversation's draft neither blocks nor joins it.
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByLabel("Choose attachments").setInputFiles({
      name: "staged.txt",
      mimeType: "text/plain",
      buffer: staged,
    });
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toBeVisible();
    await openPage(page, "Messages");
    await page
      .getByRole("navigation", { name: "Pages" })
      .getByRole("button", { name: /^Scheduled/ })
      .click();
    const row = page.getByRole("listitem").filter({ hasText: "notes.pdf" });
    await row.getByRole("button", { name: "Message actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();

    await expect(
      page.getByText(/^Editing message scheduled for /),
    ).toBeVisible();
    const editor = page.getByRole("textbox", { name: /^Message/ });
    await expect(editor).not.toContainText("primary.example");
    await expect(
      page.getByRole("button", { name: "Remove photo.png" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toHaveCount(0);
    // A file attached during the edit joins the message, not the draft.
    await page.getByLabel("Choose attachments").setInputFiles({
      name: "added.txt",
      mimeType: "text/plain",
      buffer: added,
    });
    await expect(
      page.getByRole("button", { name: "Remove added.txt" }),
    ).toBeVisible();
    // A removed file leaves the message; the kept one goes out as it was.
    await page.getByRole("button", { name: "Remove notes.pdf" }).click();
    await editor.click();
    await page.keyboard.type("a caption", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.getByText("Scheduled message updated")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove added.txt" }),
    ).toHaveCount(0);

    const photo = `https://primary.example/media/${"a".repeat(64)}.png`;
    const [published] = app.report.scheduledPublications;
    const inner = JSON.parse(published.content);
    const file = descriptor("added.txt", added);
    expect(inner.content).toBe(
      `a caption\n\n![photo.png](<${photo}>)\n\n[added.txt](<${file.url}>)`,
    );
    expect(inner.tags.filter(([name]) => name === "imeta")).toEqual([
      [
        "imeta",
        `url ${photo}`,
        "m image/png",
        "size 68",
        `x ${"a".repeat(64)}`,
        "filename photo.png",
      ],
      [
        "imeta",
        `url ${file.url}`,
        "m text/plain",
        `size ${added.length}`,
        `x ${file.sha256}`,
        "filename added.txt",
      ],
    ]);
  });
});

test.describe("a scheduled message with a chip", () => {
  test.use({ scheduledSends: 5 });

  for (const [edit, kept] of [
    ["keeps the chip", true],
    ["deletes the chip", false],
  ])
    test(`signs its chip, without its context, only while an edit ${edit}`, async ({
      page,
      app,
    }) => {
      await page.goto(app.origin);
      await openPage(page, "Messages");
      await page
        .getByRole("navigation", { name: "Pages" })
        .getByRole("button", { name: /^Scheduled/ })
        .click();
      await page
        .getByRole("listitem")
        .filter({ hasText: "Launch** plan today" })
        .getByRole("button", { name: "Message actions" })
        .click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const editor = page.getByRole("textbox", { name: /^Message/ });
      // The edit shows the chip as a chip again.
      await expect(
        editor.getByRole("img", { name: "**Launch** plan" }),
      ).toBeVisible();
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      if (kept) {
        for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
        await page.keyboard.type("tomorrow");
      } else {
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.type("Ship it tomorrow");
      }
      await page.keyboard.press("Enter");
      await expect(page.getByText("Scheduled message updated")).toBeVisible();

      const [published] = app.report.scheduledPublications;
      const inner = JSON.parse(published.content);
      expect(inner.content).toBe(
        kept ? "Ship \\*\\*Launch\\*\\* plan tomorrow" : "Ship it tomorrow",
      );
      // A kept chip stays, but a scheduled message never carries its hidden
      // context.
      expect(JSON.stringify(inner.tags).includes("fixture.chips/plans")).toBe(
        kept,
      );
      expect(JSON.stringify(inner.tags)).not.toContain("Hidden launch context");
    });
});
