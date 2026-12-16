import { test, expect } from "./source-fixture.mjs";

test.use({ video: "on" });

// Whether to share an agent is part of making it, and the choice can't be
// changed afterwards, so the dialog says so where the choice is made.
test("creating a Builderlab agent asks who can use it, only for that harness", async ({
  page,
}, info) => {
  await page.goto("/tests/fixtures/agent-library.html?harness=hosted&sharing");
  await page.getByRole("button", { name: "New agent", exact: true }).click();
  await page.getByRole("menuitem", { name: "Create a new agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Create agent" });
  const audience = dialog.getByRole("radiogroup", { name: "Who can use it?" });
  const harness = dialog.getByRole("combobox", { name: "Harness" });

  await expect(audience).toHaveCount(0);
  await harness.click();
  await page.getByRole("option", { name: "Builderlab", exact: true }).click();
  await expect(audience).toBeVisible();
  const only = audience.getByRole("radio", { name: "Only you" });
  const shared = audience.getByRole("radio", {
    name: /People you share it with/,
  });
  await expect(only).toBeChecked();
  await expect(shared).toHaveAccessibleDescription(
    "A shared agent. You can't change this later.",
  );
  await page.screenshot({ path: info.outputPath("1-only-you.png") });

  await shared.click();
  await expect(shared).toBeChecked();
  await page.screenshot({ path: info.outputPath("2-shared.png") });

  await harness.click();
  await page.getByRole("option", { name: "Other", exact: true }).click();
  await expect(audience).toHaveCount(0);
});
