import { createHash } from "node:crypto";
import { test, expect } from "./fixture.mjs";
import { open } from "./timeline.mjs";

test.use({ pluginFixtures: true, enabledPlugins: ["fixture.chips"] });

test("a plugin's chip goes into the draft, updates in place, opens its popover and sends as its label", async ({
  page,
  app,
}) => {
  const published = [];
  await page.route("**/api/relay/primary/sign", (route) =>
    route.fulfill({ json: app.sign(route.request().postDataJSON()) }),
  );
  await page.route("**/api/relay/primary/publish", async (route) => {
    const event = route.request().postDataJSON();
    published.push(event);
    await route.fulfill({ json: { accepted: true, event_id: event.id } });
  });
  await open(page, app);
  const composer = page.getByRole("textbox", {
    name: "Message #Alpha",
    exact: true,
  });
  await composer.click();
  await composer.pressSequentially("Please review ");
  await page.getByRole("button", { name: "Attach plan" }).click();
  const chip = composer.getByRole("button", {
    name: "Launch plan",
    exact: true,
  });
  await expect(chip).toBeVisible();
  await expect(chip.locator("svg")).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("chip.png") });

  await page.getByRole("button", { name: "Revise plan" }).click();
  const revised = composer.getByRole("button", { name: "Launch plan v2" });
  await expect(revised).toBeVisible();
  await expect(
    composer.getByRole("button", { name: "Launch plan", exact: true }),
  ).toHaveCount(0);

  await revised.click();
  const popover = page.locator("[data-chip-popover]");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText("Revised launch plan");
  await page.waitForFunction(() =>
    document.getAnimations().every((motion) => motion.playState !== "running"),
  );
  await page.screenshot({ path: test.info().outputPath("popover.png") });
  await popover.getByRole("button", { name: "Done" }).click();
  await expect(popover).toHaveCount(0);

  await page.getByRole("button", { name: "Send message" }).click();
  const messages = () => published.filter((event) => event.kind === 9);
  await expect.poll(() => messages().length).toBe(1);
  const [sent] = messages();
  expect(sent.content).toBe("Please review Launch plan v2");
  expect(JSON.stringify(sent.tags)).toContain("Revised launch plan");
  // The chips are bound to the text they were signed with.
  expect(sent.tags).toContainEqual([
    "buzz-tokens-text",
    createHash("sha256").update(sent.content).digest("hex"),
  ]);
  await expect(
    composer.getByRole("button", { name: "Launch plan v2" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Attach plan" })).toBeVisible();
});
