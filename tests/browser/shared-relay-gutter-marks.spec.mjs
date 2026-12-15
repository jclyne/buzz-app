import { test, expect } from "./source-fixture.mjs";
import { hoverRow, virtuaIdle } from "./timeline.mjs";

for (const density of ["default", "compact"]) {
  test(`shared gutter marks unify mixed titles and verified relays in ${density} density`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 740 });
    await page.goto(
      "/tests/fixtures/shared-relay-gutter-marks.html?view=timeline",
    );
    await page
      .getByRole("button", {
        name: density === "compact" ? "Compact" : "Bubbles",
        exact: true,
      })
      .click();
    const history = page.getByRole("region", {
      name: "Channel message history",
    });

    // Default Compact rows mode: title row + 2-relay RelayedRunPreview + single inline relay.
    await expect(
      history.getByRole("button", {
        name: /^Thread by Avery: Release checklist/,
      }),
    ).toBeVisible();
    await expect(
      history.getByRole("button", {
        name: /^Show 2 messages from other chats by /,
      }),
    ).toBeVisible();
    await expect(
      history.getByRole("button", {
        name: /^Nova from #release-ops: Staging health checks green/,
      }),
    ).toBeVisible();

    // Switch via shared "Thread titles and agent relays" menu choice.
    await page.getByRole("button", { name: "Channel actions" }).click();
    await expect(
      page.getByText("Thread titles and agent relays"),
    ).toBeVisible();
    await page.getByRole("menuitemradio", { name: "Gutter marks" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await virtuaIdle(page, history);

    // Mixed viewer title + 2 verified relays share ONE mark; single relay gets ONE mark.
    const mixedMark = history.getByRole("button", { name: "3 updates" });
    const singleRelayMark = history.getByRole("button", {
      name: "Nova from #release-ops: Staging health checks green across all regions.",
      exact: true,
    });
    await expect(mixedMark).toBeVisible();
    await expect(singleRelayMark).toBeVisible();

    // Hover preview lists items chronologically, shows accessible #release-ops, omits restricted source.
    await hoverRow(page, mixedMark, history);
    const titlePreview = page.getByRole("button", {
      name: /^Open thread: Release checklist for next week's cut by Avery/,
    });
    const accessibleRelayPreview = page.getByRole("button", {
      name: /^Show message: Nova from #release-ops: All verification gates passed/,
    });
    const restrictedRelayPreview = page.getByRole("button", {
      name: /^Show message: Pixel: Dependency licenses checked/,
    });
    await expect(titlePreview).toBeVisible();
    await expect(accessibleRelayPreview).toBeVisible();
    await expect(restrictedRelayPreview).toBeVisible();
    await accessibleRelayPreview.hover();

    // Plain click on mixed mark expands tray inline with all relay bodies initially collapsed.
    await mixedMark.click();
    await expect(mixedMark).toHaveAttribute("aria-expanded", "true");
    const novaRow = history.getByRole("button", {
      name: /^Nova from #release-ops: All verification gates passed/,
    });
    const pixelRow = history.getByRole("button", {
      name: /^Pixel: Dependency licenses checked/,
    });
    const titleRow = history.getByRole("button", {
      name: /^Thread by Avery: Release checklist/,
    });
    await expect(titleRow).toBeVisible();
    await expect(novaRow).toHaveAttribute("aria-expanded", "false");
    await expect(pixelRow).toHaveAttribute("aria-expanded", "false");

    // Tap relay row to toggle body inline including attribution & attachment.
    await novaRow.click();
    await expect(novaRow).toHaveAttribute("aria-expanded", "true");
    await expect(history.getByText("release-audit.pdf")).toBeVisible();
    await expect(history.getByText(/Sent as you · to Blake/)).toBeVisible();

    // Tap title row opens its thread.
    const thread = page.getByRole("region", { name: "Thread messages" });
    await titleRow.click();
    await expect(thread).toBeVisible();
    await expect(
      thread.getByText("Checklist signed off for release."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close thread" }).click();
    await expect(thread).toHaveCount(0);

    // Escape collapses tray and returns focus to mark.
    await novaRow.focus();
    await page.keyboard.press("Escape");
    await expect(mixedMark).toHaveAttribute("aria-expanded", "false");
    await expect(mixedMark).toBeFocused();

    // Preview selection of a relay opens tray, expands that relay inline, focuses trigger, never opens thread.
    await page.mouse.move(0, 0);
    await virtuaIdle(page, history);
    await hoverRow(page, mixedMark, history);
    await expect(restrictedRelayPreview).toBeVisible();
    await restrictedRelayPreview.click();
    await expect(mixedMark).toHaveAttribute("aria-expanded", "true");
    await expect(pixelRow).toHaveAttribute("aria-expanded", "true");
    await expect(pixelRow).toBeFocused();
    await expect(novaRow).toHaveAttribute("aria-expanded", "false");
    await expect(thread).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(mixedMark).toHaveAttribute("aria-expanded", "false");

    // Cmd/Ctrl+click on single relay mark expands it inline without opening a thread.
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await singleRelayMark.click({ modifiers: [modifier] });
    await expect(singleRelayMark).toHaveAttribute("aria-expanded", "true");
    const singleTrigger = history
      .getByRole("region", { name: "1 update" })
      .getByRole("button", {
        name: /^Nova from #release-ops: Staging health checks green/,
      });
    await expect(singleTrigger).toHaveAttribute("aria-expanded", "true");
    await expect(singleTrigger).toBeFocused();
    await expect(thread).toHaveCount(0);

    // No horizontal overflow at narrow width.
    await page.setViewportSize({ width: 420, height: 740 });
    await virtuaIdle(page, history);
    expect(
      await history.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  });
}

test("thread first-level relays fold into gutter marks while nested branches stay visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 740 });
  await page.goto("/tests/fixtures/shared-relay-gutter-marks.html?view=thread");
  const thread = page.getByRole("region", { name: "Thread messages" });
  await expect(
    thread.getByRole("button", {
      name: /^Show 2 messages from other chats/,
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Channel actions" }).click();
  await page.getByRole("menuitemradio", { name: "Gutter marks" }).click();
  await page.keyboard.press("Escape");

  const mark = thread.getByRole("button", { name: "2 updates" });
  await expect(mark).toBeVisible();
  await expect(
    thread.getByRole("button", {
      name: /^Nova from #release-ops: Rollback script dry-run/,
    }),
  ).toBeVisible();

  // Nested branch stays visible inline and expandable.
  await thread.getByRole("button", { name: "View 1 reply" }).click();
  await expect(
    thread.getByRole("button", {
      name: /^Pixel: Nested branch note: rollback script flag updated/,
    }),
  ).toBeVisible();

  // Expand first-level gutter mark, expand relay body, press Escape -> closes tray only (not thread).
  await mark.click();
  await expect(mark).toHaveAttribute("aria-expanded", "true");
  const firstReply = thread.getByRole("button", {
    name: /^Nova from #release-ops: Canary metrics look steady/,
  });
  await expect(firstReply).toHaveAttribute("aria-expanded", "false");
  await firstReply.click();
  await expect(firstReply).toHaveAttribute("aria-expanded", "true");
  expect(
    await thread.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);

  await firstReply.focus();
  await page.keyboard.press("Escape");
  await expect(mark).toHaveAttribute("aria-expanded", "false");
  await expect(mark).toBeFocused();
  await expect(thread).toBeVisible();
});

test("selecting a later preview relay from a mark near the bottom of a scrolled thread brings it into view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 420 });
  await page.goto(
    "/tests/fixtures/shared-relay-gutter-marks.html?view=thread&scroll-bottom",
  );
  const thread = page.getByRole("region", { name: "Thread messages" });
  await page.getByRole("button", { name: "Channel actions" }).click();
  await page.getByRole("menuitemradio", { name: "Gutter marks" }).click();
  await page.keyboard.press("Escape");

  const mark = thread.getByRole("button", { name: "3 updates" });
  await expect(mark).toBeVisible();
  await expect(mark).toBeInViewport();
  await mark.hover();
  const lastPreview = page.getByRole("button", {
    name: /^Show message: Nova from #release-ops: Final rollout summary ready/,
  });
  await expect(lastPreview).toBeVisible();
  await lastPreview.click();

  await expect(mark).toHaveAttribute("aria-expanded", "true");
  const selectedTrigger = thread.getByRole("button", {
    name: /^Nova from #release-ops: Final rollout summary ready/,
  });
  await expect(selectedTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(selectedTrigger).toBeFocused();
  await expect(selectedTrigger).toBeInViewport();
});

test("embedded ConversationWorkspace exposes Thread titles and agent relays beside a narrow docked aside", async ({
  page,
}) => {
  await page.setViewportSize({ width: 920, height: 700 });
  await page.goto(
    "/tests/fixtures/shared-relay-gutter-marks.html?view=workspace",
  );
  await expect(
    page.getByRole("complementary", { name: "Work summary" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Channel message history" }),
  ).toBeVisible();

  // Actionless workspace still exposes "Conversation actions" with the shared presentation choice.
  await page.getByRole("button", { name: "Conversation actions" }).click();
  await expect(page.getByText("Thread titles and agent relays")).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Gutter marks" }).click();
  await page.keyboard.press("Escape");

  const history = page.getByRole("region", {
    name: "Channel message history",
  });
  await virtuaIdle(page, history);
  const mixedMark = history.getByRole("button", { name: "3 updates" });
  await expect(mixedMark).toBeVisible();

  await mixedMark.click();
  const novaRow = history.getByRole("button", {
    name: /^Nova from #release-ops: All verification gates passed/,
  });
  await novaRow.click();
  await expect(history.getByText("release-audit.pdf")).toBeVisible();
  expect(
    await history.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});
