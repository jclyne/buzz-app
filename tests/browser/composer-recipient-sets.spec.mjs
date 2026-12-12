import { test, expect } from "./source-fixture.mjs";
import { watchPageErrors } from "./page-errors.mjs";

test.use({ video: "on", threadPlacement: "inline" });

test("switches contact and latest-message defaults and preserves the edited reply's outgoing tags", async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  await page.goto(
    "/tests/fixtures/mentions.html?test-controls&recipient-sets&identity-names",
  );
  const input = page.getByRole("textbox");
  await expect(input).toBeVisible();
  await page.getByRole("button", { name: "Load history", exact: true }).click();
  await expect(input).toHaveJSProperty("value", "@Honey @Other Honey ");
  await page.getByRole("button", { name: "Use contact", exact: true }).click();
  await expect(input).toHaveJSProperty("value", "@Honey ");
  await page
    .getByRole("button", { name: "No recipients", exact: true })
    .click();
  await expect(input).toHaveJSProperty("value", "");
  await page
    .getByRole("button", { name: "Use latest message", exact: true })
    .click();
  await expect(input).toHaveJSProperty("value", "@Honey @Other Honey ");
  await input.click();
  await input.press("End");
  await input.pressSequentially("Reply from the handoff");
  await page.getByRole("button", { name: "Use contact", exact: true }).click();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.mentionFixture.publications.length))
    .toBe(1);
  const sent = await page.evaluate(() => ({
    tags: window.mentionFixture.publications[0].tags.filter(
      ([tag]) => tag === "p",
    ),
    keys: [window.mentionFixture.first, window.mentionFixture.second],
  }));
  expect(sent.tags).toEqual(sent.keys.map((key) => ["p", key]));
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(
          localStorage.getItem('buzz-view.v1:["mentions-fixture","draft:c"]') ??
            "null",
        ),
      ),
    )
    .toMatchObject({ text: "", recipients: [] });
  await page
    .getByRole("button", { name: "Use latest message", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Reopen composer", exact: true })
    .click();
  await expect(input).toHaveJSProperty("value", "@Honey @Other Honey ");
  expect(errors.unexplained()).toEqual([]);
  await input.click();
  await input.press("ControlOrMeta+A");
  await input.press("Backspace");
  await expect(input).toHaveJSProperty("value", "");
  await page
    .getByRole("button", { name: "Reopen composer", exact: true })
    .click();
  await expect(input).toHaveJSProperty("value", "");
  expect(errors.unexplained()).toEqual([]);
});
