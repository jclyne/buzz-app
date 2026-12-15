import { pauseClock } from "./clock.mjs";
import { pluginAction } from "./plugin-settings.mjs";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
} from "nostr-tools";
import { test, expect } from "./fixture.mjs";
import {
  closeSettings,
  newChat,
  openPage,
  openSettings,
  selectSettingsSection,
  sendOnlyTo,
} from "./navigation.mjs";
import { npubEncode } from "nostr-tools/nip19";
const id = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
test.use({
  productionBroker: true,
  pluginFixtures: true,
  channelIds: [id, other, "gamma"],
  channelNames: { [id]: "Alpha", [other]: "Beta", gamma: "Gamma" },
  soloChannels: [id, other],
  ownSoloChannels: [id, other],
  historyCounts: { [id]: 2, [other]: 1, gamma: 1 },
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const key = "buzzodz.plugins.v1";
    const choices = JSON.parse(localStorage.getItem(key) ?? "null") ?? {
      version: 3,
      enabled: { "buzz.reminders": false, "buzz.workflows": false },
    };
    // The Solo source fixture is needed here. Its companion panel fixture
    // deliberately matches everything, taking priority over Profile details.
    choices.enabled["fixture.notes"] = false;
    localStorage.setItem(key, JSON.stringify(choices));
  });
});
// Activity opens the agent's profile, where its type's Activity tab lives.
const agentProfile = (page) =>
  page.getByRole("region", { name: "Profile details", exact: true });
const closeProfile = (page) =>
  page.getByRole("button", { name: /^Close (?!Thread).* tab$/ });
// Render a genuine pre-existing human member through signed roster/profile
// reads; no client stores are seeded. Shared mounts after opening its access UI.
async function showSharedMark(page, app, row) {
  const person = app.serveProfile(generateSecretKey(), {
    name: "Shared teammate",
  });
  await page.route("**/api/relay/primary/query", async (route) => {
    const filters = route.request().postDataJSON();
    if (!filters.some((filter) => filter.kinds?.includes(39002)))
      return route.continue();
    const response = await route.fetch();
    const events = await response.json();
    await route.fulfill({
      response,
      json: events.map((event) =>
        event.kind === 39002 &&
        event.tags.some(([key, value]) => key === "d" && value === id)
          ? app.signRelay({
              ...event,
              created_at: event.created_at + 1,
              tags: [...event.tags, ["p", person.pubkey, "", "member"]],
            })
          : event,
      ),
    });
  });
  await row.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Share access", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Share access",
    exact: true,
  });
  await expect(
    dialog
      .getByRole("region", { name: "People", exact: true })
      .getByText("Shared teammate", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const outer = row.locator(
    "xpath=ancestor::*[@data-solo-menu-id or @data-channel-sidebar-row][1]",
  );
  const shared = outer.locator("[data-solo-shared]");
  await expect(row).toHaveAccessibleDescription("Shared");
  // Callers check visibility: a working row hides Shared on pointer devices.
  await expect(shared).toBeAttached();
  return shared;
}

test("a unified Solo row shows Shared as its one trailing mark", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await newChat(page);
  const row = page.locator(`[data-solo-destination-id="${id}"]`);
  const shared = await showSharedMark(page, app, row);
  // Shared marks the row; sharing opens from the row's menu instead.
  await expect(shared).not.toHaveAttribute("role", /./);
  await expect(shared.locator("button")).toHaveCount(0);
  const outer = page.locator("[data-channel-sidebar-row]").filter({ has: row });
  const action = outer.locator("[data-solo-row-action]");

  const geometry = () =>
    outer.evaluate((element) => {
      const rect = (selector) =>
        element.querySelector(selector).getBoundingClientRect();
      const root = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      // The trailing slot centres a 1rem glyph on the row inset (0.75rem) in
      // its 1.75rem action slot, so the slot ends 0.375rem inside the row.
      const endGap = (selector) =>
        Math.round(
          ((element.getBoundingClientRect().right - rect(selector).right) /
            root) *
            64,
        ) / 64;
      return {
        sharedEndGap: endGap("[data-solo-shared]"),
        actionEndGap: endGap("[data-solo-row-action]"),
        titleWidth: rect(".navigation-item-label").width,
      };
    });
  for (const [mode, width, scale] of [
    ["light", 1440, 1],
    ["dark", 900, 2],
  ]) {
    await page.setViewportSize({ width, height: 950 });
    await page.evaluate(
      ({ mode, scale }) => {
        localStorage.setItem("buzz-appearance.v1", mode);
        localStorage.setItem("buzz-font-scale.v1", String(scale));
        window.dispatchEvent(
          new StorageEvent("storage", { key: null, storageArea: localStorage }),
        );
      },
      { mode, scale },
    );
    await expect(page.locator("html")).toHaveAttribute("data-color-mode", mode);
    await expect(page.locator("html")).toHaveCSS(
      "--buzz-text-scale",
      String(scale),
    );
    await page.mouse.move(0, 0);
    // Closing the share dialog returns focus to the row; rest means no focus.
    await page.evaluate(() => document.activeElement?.blur());
    await expect(action).toHaveCSS("opacity", "0");
    await expect(shared).toBeVisible();

    await expect.poll(geometry).toMatchObject({ sharedEndGap: 0.375 });
    // The default sidebar keeps the title, even at 200% text.
    const { titleWidth } = await geometry();
    expect(titleWidth).toBeGreaterThan(0);
    // The revealed menu covers Shared's slot, so the title keeps its width.
    await row.hover();
    await action.hover();
    await expect(action).toHaveCSS("opacity", "1");
    await expect(shared).toBeHidden();
    await expect
      .poll(geometry)
      .toMatchObject({ actionEndGap: 0.375, titleWidth });

    await page.mouse.move(0, 0);
    await row.focus();
    await page.keyboard.press("Tab");
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS("opacity", "1");
    await expect(shared).toBeHidden();
    await expect
      .poll(geometry)
      .toMatchObject({ actionEndGap: 0.375, titleWidth });
  }

  // Working takes Shared's place, and the title still fits at 200%.
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  app.observer(
    {
      kind: "turn_liveness",
      seq: 1,
      timestamp: new Date().toISOString(),
      channelId: id,
      sessionId: "S",
      turnId: id,
    },
    generateSecretKey(),
  );
  const badge = outer.locator("[data-channel-working]");
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement?.blur());
  await expect(badge).toBeVisible();
  await expect(shared).toBeHidden();
  expect((await geometry()).titleWidth).toBeGreaterThan(0);
  await row.hover();
  await action.hover();
  await expect(action).toHaveCSS("opacity", "1");
  await expect
    .poll(() =>
      outer.evaluate(
        (element) =>
          element
            .querySelector("[data-solo-row-action]")
            .getBoundingClientRect().left -
          element
            .querySelector("[data-channel-working]")
            .getBoundingClientRect().right,
      ),
    )
    .toBeGreaterThanOrEqual(0);
});
// The row owns status/action geometry. Compare painted centers on desktop;
// on touch, status flows immediately before the actual actions (Shared or menu).
async function expectTrailingAlignment(row, status, touch = false) {
  await expect
    .poll(
      async () => {
        const action = await row.evaluate((button) => {
          const outer = button.closest("[data-solo-menu-id]");
          const menu = outer?.querySelector("[data-solo-row-action]");
          const shared = outer?.querySelector("[data-solo-shared]");
          if (!menu) throw new Error("Missing Solo row action");
          const rect = (node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return { x, y, width, height };
          };
          const style = getComputedStyle(button);
          return {
            menu: rect(menu),
            // Shared and the menu share the trailing slot.
            glyph: rect(
              (shared ?? menu).querySelector("svg") ?? shared ?? menu,
            ),
            next: rect(shared ?? menu),
            // Inline content keeps the same trailing padding and margin as its label.
            endSpace:
              parseFloat(style.paddingRight) + parseFloat(style.marginRight),
          };
        });
        const marker = await status.boundingBox();
        if (!marker) throw new Error("Missing Solo status geometry");
        // A correctly positioned marker can still be clipped by a narrower
        // select button. Check the full paint ancestry, not just its rectangle.
        const unclipped = await status.evaluate((element) => {
          const marker = element.getBoundingClientRect();
          for (
            let node = element.parentElement;
            node;
            node = node.parentElement
          ) {
            const style = getComputedStyle(node);
            const clip = node.getBoundingClientRect();
            const clips = (overflow) =>
              /^(hidden|clip|auto|scroll)$/.test(overflow);
            if (
              clips(style.overflowX) &&
              (marker.left < clip.left - 1 || marker.right > clip.right + 1)
            )
              return false;
            if (
              clips(style.overflowY) &&
              (marker.top < clip.top - 1 || marker.bottom > clip.bottom + 1)
            )
              return false;
          }
          return true;
        });
        if (!unclipped) return false;
        const target = touch ? action.next : action.menu;
        const dy = Math.abs(
          marker.y + marker.height / 2 - target.y - target.height / 2,
        );
        if (touch) {
          const gap = target.x - marker.x - marker.width;
          return dy < 1 && gap >= 0 && gap <= action.endSpace + 1;
        }
        // The wider status pill shares the trailing glyph's edge (Shared when
        // present, else the overflow menu), which sits on the row inset like
        // the leading icon.
        const dx = Math.abs(
          marker.x + marker.width - action.glyph.x - action.glyph.width,
        );
        return dx < 1 && dy < 1;
      },
      {
        message: touch
          ? "status stays next to the row actions"
          : "status shares the trailing glyph's edge",
      },
    )
    .toBe(true);
}
// Verifies shell routing, actual hover/focus and retained drafts across the real panel host.
test("Solo chat Activity opens the agent's profile locally, restores per conversation and retires on plugin disable", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await newChat(page);
  const sidebar = page.getByRole("navigation", { name: "Subscribed channels" });
  await sidebar.locator(`[data-solo-destination-id="${id}"]`).click();
  const composer = page.getByRole("textbox", {
    name: "Message your agents",
    exact: true,
  });
  await composer.fill("Keep my Solo draft");
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  const key = generateSecretKey();
  app.observer(
    {
      kind: "turn_liveness",
      seq: 1,
      timestamp: new Date().toISOString(),
      channelId: id,
      sessionId: "S",
      turnId: "solo-activity",
    },
    key,
  );
  const trigger = page.getByRole("button", {
    name: /^Activity: .+ working$/,
  });
  await trigger.hover();
  const preview = page.getByRole("dialog", { name: "Working now" });
  await expect(preview).toBeVisible();
  await preview.getByRole("button", { name: /^View .+ activity$/ }).click();
  const panel = agentProfile(page);
  await expect(panel).toBeVisible();
  await expect(panel.locator("code").first()).toHaveText(
    npubEncode(getPublicKey(key)),
  );
  await expect(preview).toBeHidden();
  await expect(sidebar).toBeVisible();
  await expect(composer).toHaveText("Keep my Solo draft");
  await closeProfile(page).click();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await preview.getByRole("button", { name: /^View .+ activity$/ }).click();
  await expect(panel).toBeVisible();
  await sidebar.getByRole("button", { name: "Beta", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await sidebar.locator(`[data-solo-destination-id="${id}"]`).click();
  await expect(panel).toBeVisible();
  await expect(composer).toHaveText("Keep my Solo draft");
  await closeProfile(page).click();
  // Restored panels have no retained launcher; closing uses the stable chat region.
  await expect(
    page.getByRole("region", { name: "Chat Alpha", exact: true }),
  ).toBeFocused();
  await trigger.focus();
  await page.mouse.move(0, 0);
  await page.keyboard.press("ArrowDown");
  await expect(preview).toBeVisible();
  await expect(preview).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await preview.getByRole("button", { name: /^View .+ activity$/ }).click();
  await expect(panel).toBeVisible();
  await openSettings(page);
  await selectSettingsSection(page, "Manage plugins");
  await page
    .getByRole("button", { name: "Manage plugins", exact: true })
    .click();
  await pluginAction(page, "Agent Activity").click();
  // Closing Settings returns to the retained Solo visit without the trigger.
  await closeSettings(page);
  await expect(trigger).toHaveCount(0);
});
// Browser-only: opening and closing the profile are real navigation visits.
// The main Solo header remounts for each one, and focus returns to the opener
// on the close's return visit. A static jsdom visit has neither.
test.describe("Share access profiles", () => {
  const teammate = generateSecretKey();
  // An agent Sam manages, so its profile links to Sam's.
  const scout = generateSecretKey();
  test.use({
    sessionMembers: {
      [id]: [getPublicKey(teammate), getPublicKey(scout)],
      [other]: [getPublicKey(teammate)],
    },
  });
  test("closing a profile opened from Share access returns focus to its opener", async ({
    page,
    app,
  }) => {
    app.serveProfile(teammate, { name: "Sam Rivera" });
    app.serveProfile(scout, { name: "Scout", is_agent: true }, teammate);
    await page.goto(app.origin);
    await newChat(page);
    await page
      .getByRole("navigation", { name: "Subscribed channels" })
      .locator(`[data-solo-destination-id="${id}"]`)
      .click();
    const conversation = page.getByRole("article", { name: "Conversation" });
    const share = conversation.getByRole("button", {
      name: /^Share access to /,
    });
    const actions = conversation.getByRole("button", {
      name: "Chat actions",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Share access",
      exact: true,
    });
    const name = dialog.getByRole("button", {
      name: /^Open profile for Sam Rivera/,
    });
    const tab = page.getByRole("tab", { name: "Sam Rivera", exact: true });
    const entry = () =>
      page.evaluate(() => history.state.buzzNavigationV1.entry.id);
    // The header button, a name chosen by keyboard and Escape on the tab.
    await share.click();
    const visit = await entry();
    await name.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(tab).toBeFocused();
    expect(await entry()).not.toBe(visit);
    await tab.press("Escape");
    await expect(tab).toHaveCount(0);
    await expect(share).toBeFocused();
    // Chat actions, a name chosen by pointer and the tab's Close button.
    await actions.click();
    await page
      .getByRole("menuitem", { name: "Share access", exact: true })
      .click();
    await name.click();
    await expect(dialog).toHaveCount(0);
    await expect(tab).toBeFocused();
    await closeProfile(page).click();
    await expect(tab).toHaveCount(0);
    await expect(actions).toBeFocused();
    // Choosing the profile already showing pushes no visit, so the opener
    // stays mounted until the close's return remounts its header.
    const shareFromActions = async () => {
      await actions.click();
      await page
        .getByRole("menuitem", { name: "Share access", exact: true })
        .click();
    };
    for (const [openDialog, opener] of [
      [() => share.click(), share],
      [shareFromActions, actions],
    ]) {
      await openDialog();
      await name.press("Enter");
      await expect(tab).toBeFocused();
      const shown = await entry();
      await openDialog();
      await name.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect(tab).toBeFocused();
      expect(await entry()).toBe(shown);
      const header = await opener.elementHandle();
      await tab.press("Escape");
      await expect(tab).toHaveCount(0);
      await expect
        .poll(() => header.evaluate((el) => el.isConnected))
        .toBe(false);
      await expect(opener).toBeFocused();
    }
    // An agent's profile opens its owner's in its place. Closing the owner's
    // still returns to Share access.
    const agent = page.getByRole("tab", { name: "Scout", exact: true });
    await share.click();
    await dialog.getByRole("tab", { name: /^Agents\b/ }).click();
    await dialog
      .getByRole("button", { name: /^Open profile for Scout\b/ })
      .press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(agent).toBeFocused();
    await agentProfile(page)
      .getByRole("button", {
        name: "Open owner profile: Sam Rivera",
        exact: true,
      })
      .click();
    await expect(tab).toBeFocused();
    await expect(agent).toHaveCount(0);
    await tab.press("Escape");
    await expect(tab).toHaveCount(0);
    await expect(share).toBeFocused();
    // The agent's visit stays in history. Back restores it, and closing it
    // also returns to Share access.
    await page.goBack();
    await expect(agent).toHaveAttribute("aria-selected", "true");
    await agent.press("Escape");
    await expect(agent).toHaveCount(0);
    await expect(share).toBeFocused();
    // So does Back to it from the owner's visit, which stays in history.
    await share.click();
    await dialog.getByRole("tab", { name: /^Agents\b/ }).click();
    await dialog
      .getByRole("button", { name: /^Open profile for Scout\b/ })
      .press("Enter");
    await expect(agent).toBeFocused();
    await agentProfile(page)
      .getByRole("button", {
        name: "Open owner profile: Sam Rivera",
        exact: true,
      })
      .click();
    await expect(tab).toBeFocused();
    await page.goBack();
    await expect(agent).toHaveAttribute("aria-selected", "true");
    await agent.press("Escape");
    await expect(agent).toHaveCount(0);
    await expect(share).toBeFocused();
  });
  test("a profile reopened from Share access before its close returns keeps its opener", async ({
    page,
    app,
  }) => {
    app.serveProfile(teammate, { name: "Sam Rivera" });
    await page.goto(app.origin);
    await newChat(page);
    await page
      .getByRole("navigation", { name: "Subscribed channels" })
      .locator(`[data-solo-destination-id="${id}"]`)
      .click();
    const conversation = page.getByRole("article", { name: "Conversation" });
    const share = conversation.getByRole("button", {
      name: /^Share access to /,
    });
    const actions = conversation.getByRole("button", {
      name: "Chat actions",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Share access",
      exact: true,
    });
    const name = dialog.getByRole("button", {
      name: /^Open profile for Sam Rivera/,
    });
    const tab = page.getByRole("tab", { name: "Sam Rivera", exact: true });
    const entry = () =>
      page.evaluate(() => history.state.buzzNavigationV1.entry);
    const shareFromActions = async () => {
      await actions.click();
      await page
        .getByRole("menuitem", { name: "Share access", exact: true })
        .click();
    };
    for (const [openDialog, opener] of [
      [() => share.click(), share],
      [shareFromActions, actions],
    ]) {
      await openDialog();
      await name.press("Enter");
      await expect(tab).toBeFocused();
      const closed = await entry();
      // The close's native return lands a task or more later. Hold it so the
      // reopen is queued while the navigator still shows the closed visit.
      await page.evaluate(() => {
        const go = history.go.bind(history);
        const held = [];
        history.go = (delta) => held.push(delta);
        window.releaseReturn = () => {
          history.go = go;
          for (const delta of held) go(delta);
          return held.length;
        };
      });
      let held;
      try {
        await tab.press("Escape");
        await expect(tab).toHaveCount(0);
        await openDialog();
        await name.press("Enter");
        await expect(dialog).toHaveCount(0);
        await expect(tab).toBeFocused();
        expect((await entry()).id).toBe(closed.id);
      } finally {
        held = await page.evaluate(() => window.releaseReturn());
      }
      expect(held).toBe(1);
      // The reopened profile takes a fresh visit and keeps its selection and
      // focus, rather than the closed one's opener taking focus.
      await expect
        .poll(async () => {
          const shown = await entry();
          return shown.id !== closed.id && shown.target.detail?.target;
        })
        .toBe(closed.target.detail.target);
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(tab).toBeFocused();
      // Closing it returns focus to the opener that reopened it.
      const header = await opener.elementHandle();
      await tab.press("Escape");
      await expect(tab).toHaveCount(0);
      await expect
        .poll(() => header.evaluate((el) => el.isConnected))
        .toBe(false);
      await expect(opener).toBeFocused();
    }
  });
  test("another profile opened from Share access and closed before an earlier close returns keeps its opener", async ({
    page,
    app,
  }) => {
    app.serveProfile(teammate, { name: "Sam Rivera" });
    app.serveProfile(scout, { name: "Scout", is_agent: true }, teammate);
    await page.goto(app.origin);
    await newChat(page);
    await page
      .getByRole("navigation", { name: "Subscribed channels" })
      .locator(`[data-solo-destination-id="${id}"]`)
      .click();
    const conversation = page.getByRole("article", { name: "Conversation" });
    const share = conversation.getByRole("button", {
      name: /^Share access to /,
    });
    const actions = conversation.getByRole("button", {
      name: "Chat actions",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Share access",
      exact: true,
    });
    const sam = page.getByRole("tab", { name: "Sam Rivera", exact: true });
    const agent = page.getByRole("tab", { name: "Scout", exact: true });
    const entry = () =>
      page.evaluate(() => history.state.buzzNavigationV1.entry);
    const shareFromActions = async () => {
      await actions.click();
      await page
        .getByRole("menuitem", { name: "Share access", exact: true })
        .click();
    };
    // The second profile's opener differs from the first's, so only its own
    // control can take focus back.
    for (const [openFirst, openSecond, opener] of [
      [() => share.click(), shareFromActions, actions],
      [shareFromActions, () => share.click(), share],
    ]) {
      await openFirst();
      await dialog
        .getByRole("button", { name: /^Open profile for Sam Rivera/ })
        .press("Enter");
      await expect(sam).toBeFocused();
      const closed = await entry();
      const header = await opener.elementHandle();
      // Hold the close's native return so Scout's profile is queued, with no
      // visit of its own, and closes while the navigator still shows Sam's.
      await page.evaluate(() => {
        const go = history.go.bind(history);
        const held = [];
        history.go = (delta) => held.push(delta);
        window.releaseReturn = () => {
          history.go = go;
          for (const delta of held) go(delta);
          return held.length;
        };
      });
      let held;
      try {
        await sam.press("Escape");
        await expect(sam).toHaveCount(0);
        await openSecond();
        await dialog.getByRole("tab", { name: /^Agents\b/ }).click();
        await dialog
          .getByRole("button", { name: /^Open profile for Scout\b/ })
          .press("Enter");
        await expect(dialog).toHaveCount(0);
        await expect(agent).toBeFocused();
        await agent.press("Escape");
        await expect(agent).toHaveCount(0);
        expect((await entry()).id).toBe(closed.id);
      } finally {
        held = await page.evaluate(() => window.releaseReturn());
      }
      expect(held).toBe(1);
      // The return lands on the chat and remounts its header. Neither profile
      // comes back, and the second one's opener takes focus.
      await expect
        .poll(async () => {
          const shown = await entry();
          return shown.id !== closed.id && !shown.target.detail;
        })
        .toBe(true);
      await expect
        .poll(() => header.evaluate((el) => el.isConnected))
        .toBe(false);
      await expect(sam).toHaveCount(0);
      await expect(agent).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
  });
  test("a profile restored by Back or Forward returns focus only to its own opener", async ({
    page,
    app,
  }) => {
    app.serveProfile(teammate, { name: "Sam Rivera" });
    app.serveProfile(scout, { name: "Scout", is_agent: true }, teammate);
    await page.goto(app.origin);
    await newChat(page);
    const sidebar = page.getByRole("navigation", {
      name: "Subscribed channels",
    });
    const conversation = page.getByRole("article", { name: "Conversation" });
    const share = conversation.getByRole("button", {
      name: /^Share access to /,
    });
    const sam = page.getByRole("tab", { name: "Sam Rivera", exact: true });
    const profile = page.getByRole("tab", {
      name: "Fixture Reader",
      exact: true,
    });
    // Beta: the viewer's profile, opened from a message's author.
    await sidebar.locator(`[data-solo-destination-id="${other}"]`).click();
    await conversation
      .getByRole("button", { name: "View Fixture Reader profile", exact: true })
      .first()
      .click();
    await expect(profile).toBeFocused();
    // Alpha: Sam's profile, opened from Share access.
    await sidebar.locator(`[data-solo-destination-id="${id}"]`).click();
    await share.click();
    await page
      .getByRole("dialog", { name: "Share access", exact: true })
      .getByRole("button", { name: /^Open profile for Sam Rivera/ })
      .press("Enter");
    await expect(sam).toBeFocused();
    // Back then Forward restores Sam; closing it still returns to Share access.
    await page.goBack();
    await expect(sam).toHaveCount(0);
    await page.goForward();
    await expect(sam).toBeVisible();
    await sam.press("Escape");
    await expect(sam).toHaveCount(0);
    await expect(share).toBeFocused();
    // Back restores Beta's profile. Alpha's Share access never opened it, so
    // Beta's does not take focus when it closes.
    await page.goBack();
    await expect(
      page.getByRole("region", { name: "Chat Beta", exact: true }),
    ).toBeVisible();
    await expect(profile).toHaveAttribute("aria-selected", "true");
    const header = await share.elementHandle();
    await profile.press("Escape");
    await expect(profile).toHaveCount(0);
    // The dismissal's return remounts the header, in the commit where a stale
    // opener would take focus.
    await expect
      .poll(() => header.evaluate((el) => el.isConnected))
      .toBe(false);
    await expect(
      page.getByRole("region", { name: "Chat Beta", exact: true }),
    ).toBeFocused();
    // Alpha: Sam's profile, opened from his message's author. Share access
    // later opens Sam's profile again, directly or through Scout's owner, but
    // never the visit Back restores.
    await sidebar.locator(`[data-solo-destination-id="${id}"]`).click();
    const chat = page.getByRole("region", { name: "Chat Alpha", exact: true });
    await expect(chat).toBeVisible();
    const message = finalizeEvent(
      {
        kind: 9,
        created_at: Math.floor(Date.now() / 1000),
        content: "Sam's message",
        tags: [["h", id]],
      },
      teammate,
    );
    await expect(() => app.relay.publish("primary", message)).toPass();
    const author = conversation.getByRole("button", {
      name: "View Sam Rivera profile",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Share access",
      exact: true,
    });
    const closeRestored = async () => {
      await expect(sam).toHaveAttribute("aria-selected", "true");
      const header = await share.elementHandle();
      await sam.press("Escape");
      await expect(sam).toHaveCount(0);
      await expect
        .poll(() => header.evaluate((el) => el.isConnected))
        .toBe(false);
      await expect(chat).toBeFocused();
    };
    await author.click();
    await expect(sam).toBeFocused();
    await conversation
      .getByRole("button", { name: "View Fixture Reader profile", exact: true })
      .first()
      .click();
    await expect(profile).toBeFocused();
    await share.click();
    await dialog
      .getByRole("button", { name: /^Open profile for Sam Rivera/ })
      .press("Enter");
    await expect(sam).toBeFocused();
    await page.goBack();
    await expect(profile).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await closeRestored();
    // Scout's owner link opens Sam in Scout's place, on Share access's behalf.
    const scoutTab = page.getByRole("tab", { name: "Scout", exact: true });
    await author.click();
    await expect(sam).toBeFocused();
    await share.click();
    await dialog.getByRole("tab", { name: /^Agents\b/ }).click();
    await dialog
      .getByRole("button", { name: /^Open profile for Scout\b/ })
      .press("Enter");
    await expect(scoutTab).toBeFocused();
    await agentProfile(page)
      .getByRole("button", {
        name: "Open owner profile: Sam Rivera",
        exact: true,
      })
      .click();
    await expect(sam).toBeFocused();
    await page.goBack();
    await expect(scoutTab).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await closeRestored();
  });
  test("closing a profile opened from a Solo side tab returns focus to its opener", async ({
    page,
    app,
  }) => {
    app.serveProfile(teammate, { name: "Sam Rivera" });
    await page.goto(app.origin);
    await openPage(page, "Messages");
    await page.locator('[data-channel-id="gamma"]').click();
    await expect
      .poll(() =>
        app.report.liveRequests.some((request) =>
          request.filters.some((filter) => filter["#h"]?.includes("gamma")),
        ),
      )
      .toBe(true);
    // A team channel's link opens the Solo chat Beta in a side tab.
    const link = app.append(
      "primary",
      "gamma",
      `[Open Beta](buzz://channel/${other})`,
    );
    await page
      .locator(`[data-message-id="${link.id}"]`)
      .getByRole("link", { name: "Open Beta", exact: true })
      .click();
    const beta = page.getByRole("tab", { name: "Beta", exact: true });
    await expect(beta).toHaveAttribute("aria-selected", "true");
    // The side tab's toolbar renders in its dock, outside the tab panel.
    const dock = page.locator("[data-panel-workspace]");
    const share = dock.getByRole("button", {
      name: "Share access",
      exact: true,
    });
    const actions = dock.getByRole("button", {
      name: "Chat actions",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Share access",
      exact: true,
    });
    const name = dialog.getByRole("button", {
      name: /^Open profile for Sam Rivera/,
    });
    const tab = page.getByRole("tab", { name: "Sam Rivera", exact: true });
    // The toolbar button, a name chosen by keyboard and Escape on the tab.
    await share.click();
    await name.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(tab).toBeFocused();
    await expect(share).toHaveCount(0);
    await tab.press("Escape");
    await expect(tab).toHaveCount(0);
    await expect(beta).toHaveAttribute("aria-selected", "true");
    await expect(share).toBeFocused();
    // Chat actions, a name chosen by pointer and the tab's Close button.
    await actions.click();
    await page
      .getByRole("menuitem", { name: "Share access", exact: true })
      .click();
    await name.click();
    await expect(dialog).toHaveCount(0);
    await expect(tab).toBeFocused();
    await page
      .getByRole("button", { name: "Close Sam Rivera tab", exact: true })
      .click();
    await expect(tab).toHaveCount(0);
    await expect(actions).toBeFocused();
    // Gamma's Canvas closes beside the profile and leaves Share access to the
    // profile's own close.
    await page
      .getByRole("button", { name: "Channel actions", exact: true })
      .click();
    await page
      .getByRole("menuitem", { name: "View canvas", exact: true })
      .click();
    const canvas = page.getByRole("tab", { name: "Canvas", exact: true });
    await expect(canvas).toHaveAttribute("aria-selected", "true");
    await beta.click();
    await share.click();
    await name.press("Enter");
    await expect(tab).toBeFocused();
    await page
      .getByRole("button", { name: "Close Canvas tab", exact: true })
      .click();
    await expect(canvas).toHaveCount(0);
    await tab.press("Escape");
    await expect(tab).toHaveCount(0);
    await expect(share).toBeFocused();
    // Choosing the profile already open beside the chat pushes no visit, and
    // selecting its tab still unmounts the toolbar. The close focuses the Beta
    // tab, and only the dismissal's return moves focus to Share access.
    const entry = () =>
      page.evaluate(() => history.state.buzzNavigationV1.entry.id);
    await share.click();
    await name.press("Enter");
    await expect(tab).toBeFocused();
    const shown = await entry();
    await beta.click();
    await share.click();
    await name.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(tab).toBeFocused();
    expect(await entry()).toBe(shown);
    await tab.press("Escape");
    await expect(tab).toHaveCount(0);
    await expect(beta).toHaveAttribute("aria-selected", "true");
    await expect(share).toBeFocused();
  });
});
// Real hover, menu hit targets and local-panel handoff cannot be proved in jsdom.
test("Solo sidebar shares working activity, keyboard preview and local panel navigation", async ({
  page,
  app,
}, info) => {
  // Install before app timers exist so hover cleanup never mixes real/fake IDs.
  await page.clock.install();
  await page.goto(`${app.origin}/?solo-region-fixture&compose-workspaces`);
  await newChat(page);
  const sidebar = page.getByRole("navigation", { name: "Subscribed channels" });
  const alpha = sidebar.locator(`[data-solo-destination-id="${id}"]`);
  await sidebar.getByRole("button", { name: "Beta", exact: true }).click();
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  const key = generateSecretKey();
  const event = (kind) => ({
    kind,
    seq: 1,
    timestamp: new Date().toISOString(),
    channelId: id,
    sessionId: "S",
    turnId: "sidebar-solo",
  });
  app.observer(event("turn_liveness"), key);
  const badge = alpha.getByRole("img", { name: /working in Alpha$/ });
  await page.mouse.move(0, 0);
  await expect(badge).toBeVisible();
  await expect(alpha.locator("[data-solo-working-indicator]")).toHaveCSS(
    "opacity",
    "1",
  );
  // Activity replaces the overflow action on pointer devices. Their centers
  // must agree even while the menu is visually hidden, not merely avoid overlap.
  await expectTrailingAlignment(alpha, badge);
  // Resize the actual sidebar (not just the browser), and scale text while the
  // same working row remains mounted. No state or geometry is substituted.
  const resize = page.getByRole("separator", {
    name: "Resize sidebar",
    exact: true,
  });
  for (const [keyName, size, mode] of [
    ["Home", "", "light"],
    ["End", "larger", "dark"],
  ]) {
    await resize.press(keyName);
    await page.evaluate(
      ({ size, mode }) => {
        document.documentElement.dataset.fontSize = size;
        document.documentElement.dataset.colorMode = mode;
      },
      { size, mode },
    );
    await page.mouse.move(0, 0);
    await expectTrailingAlignment(alpha, badge);
  }
  await page.evaluate(() => {
    document.documentElement.dataset.fontSize = "";
    document.documentElement.dataset.colorMode = "light";
  });
  await resize.press("Home");
  const shared = await showSharedMark(page, app, alpha);
  await page.mouse.move(0, 0);
  await expectTrailingAlignment(alpha, badge);
  // Pointer rows show one trailing status; working outranks Shared.
  await expect(shared).toBeHidden();
  await alpha.press("Enter");
  await expect(alpha).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  // Wait for the popup's real focus restoration before moving focus away.
  await expect(alpha).toBeFocused();
  await resize.focus();
  await expect(resize).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(alpha.locator("[data-solo-working-indicator]")).toHaveCSS(
    "opacity",
    "1",
  );
  await expectTrailingAlignment(alpha, badge);
  await page
    .locator(`[data-solo-menu-id="${id}"]`)
    .screenshot({ path: info.outputPath("solo-working-selected.png") });
  const action = page.locator(
    `[data-solo-menu-id="${id}"] [data-solo-row-action]`,
  );
  await alpha.hover({ position: { x: 24, y: 14 } });
  await action.hover();
  await expect(action).toHaveCSS("opacity", "1");
  await expect(badge).toBeVisible();
  await expect(shared).toBeHidden();
  // Bare row actions keep standard artwork, unlike glyph-state toggles.
  await expect(action.locator("svg")).toHaveCSS("width", "16px");
  await expect(action.locator("svg")).toHaveCSS("height", "16px");
  // The selected row's fill is the action's state; the action adds none.
  await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // Hovering a selected row's action keeps the selection's ink on the row.
  const selectedInk = await alpha.evaluate((row) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--text-row-selected)";
    row.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(alpha).toHaveCSS("color", selectedInk);
  // The revealed menu takes the trailing slot; Shared stays hidden.
  await expect(
    page.locator(`[data-solo-menu-id="${id}"] [data-solo-shared]`),
  ).toBeHidden();
  await action.click();
  // Base UI focuses the menu on the next frame. Escape before then leaves
  // focus on the trigger, and the menu keeps focus where it already is.
  await expect(
    page.getByRole("menu", { name: "Actions for Alpha", exact: true }),
  ).toBeFocused();
  await expect(action).toHaveAttribute("aria-expanded", "true");
  await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Escape");
  await expect(alpha).toBeFocused();
  await sidebar.getByRole("button", { name: "Beta", exact: true }).click();
  await page.mouse.move(0, 0);
  await expectTrailingAlignment(alpha, badge);
  await alpha.hover();
  const popup = page.getByRole("dialog", {
    name: "Activity in Alpha",
    exact: true,
  });
  await expect(popup).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Beta", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await popup.getByRole("button", { name: /Open conversation for/ }).hover();
  await popup.getByRole("button", { name: /View .+ activity/ }).click();
  const panel = agentProfile(page);
  await expect(panel.locator("code").first()).toHaveText(
    npubEncode(getPublicKey(key)),
  );
  await expect(sidebar).toBeVisible();
  await expect(alpha).toHaveAttribute("aria-current", "page");
  await closeProfile(page).click();
  await expect(alpha).toBeFocused();
  // Hold wall time while pausing so command latency cannot pass the target.
  await pauseClock(page);
  // Cross the closed trigger, then reopen by keyboard before hover dismissal.
  await alpha.hover();
  await page.mouse.move(0, 0);
  await alpha.press("Enter");
  await expect(alpha).toHaveAttribute("aria-expanded", "true");
  await expect(popup).toBeVisible();
  // Run past the 150ms hover-close deadline, not a wall-clock wait.
  await page.clock.runFor(200);
  await page.clock.resume();
  await expect(popup).toBeVisible();
  const activityAction = popup.getByRole("button", {
    name: /View .+ activity/,
  });
  // Visibility precedes Base UI's initial-focus handoff. Wait for that boundary
  // before tabbing, otherwise a fast keypress can leave the popup while it opens.
  await expect(
    popup.getByRole("button", { name: /Open conversation for/ }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(activityAction).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await closeProfile(page).click();
  // Context actions must remain separate from the activity trigger.
  await alpha.press("Shift+F10");
  await expect(
    page.getByRole("menuitem", { name: "Chat settings", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  app.observer(event("turn_completed"), key);
  await expect(badge).toHaveCount(0);
});

// The minifier wraps a :has() selector list in :is(); WebKit then restyles the
// whole document on every sidebar activity change.
test("Solo row status rules keep :has() out of minified :is() lists", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await newChat(page);
  const wrapped = await page.evaluate(() => {
    const found = [];
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules) walk(rule.cssRules);
        const selector = rule.selectorText ?? "";
        if (
          selector.startsWith(":is(") &&
          selector.includes(":has(") &&
          selector.includes("data-solo-shared")
        )
          found.push(selector);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules);
    return found;
  });
  expect(wrapped).toEqual([]);
});

// Reading needs real focus inside the chat; a pointer selection leaves it on the row.
// The session reads activity for saved sorts; Solo's unsaved Recent default
// must ask for it too, or a cold load orders Solo chats without it.
test("Solo's default Recent sort reads channel activity on a cold load", async ({
  page,
  app,
}) => {
  const activity = page.waitForRequest("**/channel-activity");
  await page.goto(app.origin);
  await activity;
});

test.describe("reading", () => {
  test.use({ readState: true });
  const bold = (row) =>
    row
      .locator(
        "xpath=ancestor::*[@data-channel-sidebar-row and @data-ordinary]",
      )
      // The visible title; its screen-reader copy repeats the name.
      .locator("[data-solo-chat-title] > [aria-hidden]", {
        hasText: /^(Alpha|Beta)$/,
      });
  test("Solo chat reads a chat opened from the sidebar, so it stays unbolded after leaving", async ({
    page,
    app,
  }) => {
    await page.goto(app.origin);
    await newChat(page);
    const sidebar = page.getByRole("navigation", {
      name: "Subscribed channels",
    });
    const alpha = sidebar.locator(`[data-solo-destination-id="${id}"]`);
    const beta = sidebar.locator(`[data-solo-destination-id="${other}"]`);
    // Startup shows Alpha in Messages first, so read Beta, which only Solo shows.
    await expect(bold(beta)).toHaveCount(1);
    await expect(beta.locator("[data-channel-priority]")).toHaveCount(0);
    await beta.click();
    // The dwell policy reads the visible bottom without any further input,
    // because selection hands focus to the chat's composer.
    await expect(bold(beta)).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Message your agents", exact: true }),
    ).toBeFocused();
    await alpha.click();
    // Unselected, Beta's row shows its saved read state rather than selection.
    await expect(alpha).toHaveAttribute("aria-current", "page");
    await expect(bold(beta)).toHaveCount(0);
    expect(app.report.unexpected).toEqual([]);
  });

  // Hover opens the row's activity preview; clicking keeps it open, so focus
  // starts on a trigger with an open popup.
  test("Solo chat focuses and reads a chat clicked while its activity preview is open", async ({
    page,
    app,
  }) => {
    await page.goto(app.origin);
    await newChat(page);
    const sidebar = page.getByRole("navigation", {
      name: "Subscribed channels",
    });
    const alpha = sidebar.locator(`[data-solo-destination-id="${id}"]`);
    const beta = sidebar.locator(`[data-solo-destination-id="${other}"]`);
    await alpha.click();
    // Leaving the draft retires its "New chat" row, which lifts Beta under the
    // still pointer. Hover starts on pointer entry, so leave and re-enter.
    await expect(
      sidebar.getByRole("button", { name: "New chat", exact: true }),
    ).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(bold(beta)).toHaveCount(1);
    await expect
      .poll(() => app.relay.hasRoute("primary", "observer"))
      .toBe(true);
    app.observer(
      {
        kind: "turn_liveness",
        seq: 1,
        timestamp: new Date().toISOString(),
        channelId: other,
        sessionId: "S",
        turnId: "preview-focus",
      },
      generateSecretKey(),
    );
    await expect(
      beta.getByRole("img", { name: /working in Beta$/ }),
    ).toBeVisible();
    await beta.hover();
    await expect(
      page.getByRole("dialog", { name: "Activity in Beta", exact: true }),
    ).toBeVisible();
    await beta.click();
    await expect(beta).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("textbox", { name: "Message your agents", exact: true }),
    ).toBeFocused();
    await expect(bold(beta)).toHaveCount(0);
    expect(app.report.unexpected).toEqual([]);
  });
});

// Real PersonalComposer -> signing boundary remains covered through the main reader.
// A Solo chat no longer has a user path that opens another conversation as a side tab.
// Owner-authored inventory supplies choices; signed membership remains authority.
test.describe("personal recipients", () => {
  test.use({
    soloAgentNames: ["Owned Honey", "Owned Brain"],
    soloOutsideAgentNames: ["Outside Agent"],
  });
  test("Solo chat signs only explicit owned recipients and never offers an outside identity, in a linked tab too", async ({
    page,
    app,
  }) => {
    // An older finite head may finish after a live arrival mounts the reader.
    // Hold the response to exercise that route; the mounted timeline test
    // controls the exact zero-viewport ordering independently of browser timing.
    let releaseHead;
    const heldHead = new Promise((resolve) => {
      releaseHead = resolve;
    });
    let readHead = false;
    await page.route("**/api/relay/primary/query", async (route) => {
      if (
        !route
          .request()
          .postDataJSON()
          .some((filter) => filter.top_level && filter["#h"]?.includes("gamma"))
      )
        return route.continue();
      const response = await route.fetch();
      readHead = true;
      await heldHead;
      await route.fulfill({ response }).catch(() => {});
    });
    try {
      await page.goto(app.origin);
      // Startup opens Gamma, so its head is held from here. Deliver the live
      // arrival and release now rather than across the whole Solo section,
      // which would outlast the relay reader's deadline.
      await expect.poll(() => readHead).toBe(true);
      await expect
        .poll(() =>
          app.report.liveRequests.some((request) =>
            request.filters.some((filter) => filter["#h"]?.includes("gamma")),
          ),
        )
        .toBe(true);
      // Own Solo chats are listed in the Solo section, not the Team channel
      // list. A real conversation link still opens them in the Messages reader.
      const link = app.append(
        "primary",
        "gamma",
        `[Open Beta](buzz://channel/${other})`,
      );
      releaseHead();
      await expect(
        page.locator(`[data-message-id="${link.id}"]`),
      ).toBeVisible();
      await newChat(page);
      await page
        .getByRole("navigation", { name: "Subscribed channels" })
        .getByRole("button", { name: "Beta", exact: true })
        .click();
      const workspace = page.getByRole("main");
      const composer = page.getByRole("textbox", {
        name: "Message your agents",
        exact: true,
      });
      const [, brain, outsider] = app.soloAgents;
      // Agents-only Solo chats address agents from the composer's pill.
      const pill = (scope) =>
        scope.getByRole("button", { name: /Change agents$|^Choose agent$/ });
      await expect(composer).toHaveText("");
      // An existing chat starts addressed to one of its agents.
      await expect(pill(workspace)).toHaveAccessibleName(
        /^Sending to .+\. Change agents$/,
      );
      // Choose an owned recipient from the pill.
      await sendOnlyTo(page, pill(workspace), brain);
      await composer.press("End");
      await page.keyboard.insertText("Only this agent from Beta");
      await composer.press("Enter");
      const publications = () =>
        app.report.publications.filter(({ event }) => event.kind === 9);
      await expect.poll(() => publications().length).toBe(1);
      const sent = publications()[0].event;
      expect(verifyEvent(sent)).toBe(true);
      expect(sent.tags.filter(([key]) => key === "h")).toEqual([["h", other]]);
      expect(sent.tags.filter(([key]) => key === "p")).toEqual([
        ["p", brain.pubkey],
      ]);
      // The next draft retains the last notified agent, not the account
      // default, and keeps it out of the text.
      await expect(pill(workspace)).toHaveAccessibleName(
        `Sending to ${brain.name}. Change agents`,
      );
      await expect(composer).toHaveText("");
      // A draft from the ordinary Messages reader may retain a channel member
      // who isn't in the owner's inventory. A Solo chat must reject that explicit recipient.
      await composer.fill("");
      await openPage(page, "Messages");
      await page.locator('[data-channel-id="gamma"]').click();
      await page
        .locator(`[data-message-id="${link.id}"]`)
        .getByRole("link", {
          name: "Open Beta",
          exact: true,
        })
        .click();
      const linkedChat = page.getByRole("tabpanel", {
        name: "Beta",
        exact: true,
      });
      // The linked tab follows the same Solo policy as the main reader: the
      // channel member outside the owner's inventory is not offered.
      await pill(linkedChat).click();
      const linkedPicker = page.getByRole("dialog", {
        name: "Mention a member or agent",
      });
      await expect(
        linkedPicker
          .getByRole("button")
          .and(page.locator(`[data-mention-choice="${brain.pubkey}"]`)),
      ).toBeVisible();
      await expect(
        linkedPicker
          .getByRole("button")
          .and(page.locator(`[data-mention-choice="${outsider.pubkey}"]`)),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      expect(publications()).toHaveLength(1);
    } finally {
      releaseHead();
    }
  });
});

// Touch has no hover affordance: working must coexist with the permanent menu.
test.describe("touch sidebar activity", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("working remains visible beside the row menu", async ({
    page,
    app,
  }, info) => {
    await page.goto(`${app.origin}/?solo-region-fixture&compose-workspaces`);
    await newChat(page);
    await expect
      .poll(() => app.relay.hasRoute("primary", "observer"))
      .toBe(true);
    const key = generateSecretKey();
    const event = (kind) => ({
      kind,
      seq: 1,
      timestamp: new Date().toISOString(),
      channelId: id,
      sessionId: "S",
      turnId: "touch",
    });
    app.observer(event("turn_liveness"), key);
    const row = page.locator(`[data-solo-destination-id="${id}"]`);
    const indicator = row.locator("[data-solo-working-indicator]");
    await expect(
      row.getByRole("img", { name: /working in Alpha$/ }),
    ).toBeVisible();
    await expect(indicator).toHaveCSS("opacity", "1");
    await row.tap();
    await expect(row).toHaveAttribute("aria-current", "page");
    await expect(indicator).toHaveCSS("opacity", "1");
    // The quiet pill distinguishes working from the adjacent overflow glyph.
    // Its own ink/fill pair must survive the selection's inherited text color.
    const badge = row.locator("[data-channel-working]");
    const detail = await row.evaluate((element) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--text-row-selected-detail)";
      probe.style.backgroundColor = "var(--surface-row-selected-detail)";
      element.append(probe);
      const style = getComputedStyle(probe);
      const pair = { ink: style.color, fill: style.backgroundColor };
      probe.remove();
      return pair;
    });
    await expect(badge).toHaveCSS("background-color", detail.fill);
    await expect(badge).toHaveCSS("color", detail.ink);
    const dots = badge.locator('[data-state="working"] > span');
    await expect(dots).toHaveCount(3);
    for (const dot of await dots.all())
      await expect(dot).toHaveCSS("background-color", detail.ink);
    const menu = page.locator(
      `[data-solo-menu-id="${id}"] [data-solo-row-action]`,
    );
    await expect(menu).toHaveCSS("opacity", "1");
    await expectTrailingAlignment(row, badge, true);
    const shared = await showSharedMark(page, app, row);
    await expectTrailingAlignment(row, badge, true);
    await expect(shared).toBeVisible();
    // Touch keeps adjacent actions and status aligned at wider layouts and
    // larger text too, without a hard-coded extra action-width offset.
    await page
      .getByRole("separator", { name: "Resize sidebar", exact: true })
      .press("End");
    await page.evaluate(() => {
      document.documentElement.dataset.colorMode = "dark";
      document.documentElement.dataset.fontSize = "larger";
    });
    await expectTrailingAlignment(row, badge, true);
    await page
      .locator(`[data-solo-menu-id="${id}"]`)
      .screenshot({ path: info.outputPath("solo-touch-working.png") });
    await menu.focus();
    await expect(menu).toBeFocused();
    await expect(indicator).toHaveCSS("opacity", "1");
    const label = row.locator(".navigation-item-label");
    const labelWidth = await label.evaluate((element) => element.clientWidth);
    const before = await menu.boundingBox();
    app.observer(event("turn_completed"), key);
    await expect(badge).toHaveCount(0);
    await expect(indicator).toBeHidden();
    await expect
      .poll(() => label.evaluate((element) => element.clientWidth))
      .toBeGreaterThan(labelWidth);
    const after = await menu.boundingBox();
    expect(after.x).toBeCloseTo(before.x, 1);
    expect(after.y).toBeCloseTo(before.y, 1);
    await expect(menu).toBeFocused();
  });
});

// Captured-message navigation uses the exact-message reader, not a guessed thread.
test("Solo sidebar opens a captured trigger in the canonical message reader", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await newChat(page);
  const sidebar = page.getByRole("navigation", { name: "Subscribed channels" });
  const alpha = sidebar.locator(`[data-solo-destination-id="${id}"]`);
  await expect.poll(() => app.relay.hasRoute("primary", "observer")).toBe(true);
  const key = generateSecretKey();
  const target = app.histories.get(`primary/${id}`)[0];
  app.observer(
    {
      kind: "turn_started",
      seq: 1,
      timestamp: new Date().toISOString(),
      channelId: id,
      sessionId: "S",
      turnId: "captured-trigger",
      payload: { triggeringEventIds: [target.id] },
    },
    key,
  );
  await expect(
    alpha.getByRole("img", { name: /working in Alpha$/ }),
  ).toBeVisible();
  await alpha.hover();
  const popup = page.getByRole("dialog", {
    name: "Activity in Alpha",
    exact: true,
  });
  await expect(popup).toBeVisible();
  await popup.getByRole("button", { name: /Open thread for/ }).click();
  await expect(sidebar).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(decodeURIComponent(location.hash.slice("#buzz=".length))),
      ),
    )
    .toMatchObject({
      kind: "conversation",
      channelId: id,
      messageId: target.id,
    });
  await expect(
    page.locator(
      `[data-channel-timeline] [data-message-id="${target.id}"][aria-current="true"]`,
    ),
  ).toBeVisible();
});
