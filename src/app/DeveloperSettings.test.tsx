// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeveloperSettings } from "./DeveloperSettings";
import { logLevel, setLogLevel } from "../features/developer/logging";
import {
  ACTIVITY_MODE_OVERRIDE_KEY,
  activityV1Mode,
} from "../features/relay/activity-flag";
import {
  createShadowReportRegistry,
  freezeShadowSummary,
} from "../features/relay/activity-shadow";
beforeEach(() => vi.stubEnv("BUZZ_DEV_SETTINGS", "1"));
let revision = 0;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  setLogLevel("info");
});
it("loads the saved level, changes it live, and displays remote changes", async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) =>
    Response.json({
      revision: ++revision,
      logLevel: init?.body ? JSON.parse(String(init.body)).logLevel : "debug",
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  render(<DeveloperSettings />);
  const control = screen.getByRole("combobox", { name: "Log level" });
  await waitFor(() => expect(control).toBeEnabled());
  expect(control).toHaveTextContent("Debug");
  await user.tab();
  expect(control).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "Debug" })).toHaveFocus(),
  );
  await user.keyboard("{End}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "Trace" })).toHaveFocus(),
  );
  await user.keyboard("{Enter}");
  await waitFor(() => expect(control).toHaveTextContent("Trace"));
  expect(logLevel()).toBe("trace");
  act(() => setLogLevel("warn"));
  expect(control).toHaveTextContent("Warn");
});
it("shows save failure without pretending the level was persisted", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response("", { status: 500 })
        : Response.json({ logLevel: "debug", revision: ++revision }),
    ),
  );
  render(<DeveloperSettings />);
  const control = screen.getByRole("combobox", { name: "Log level" });
  await waitFor(() => expect(control).toBeEnabled());
  await user.tab();
  expect(control).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "Debug" })).toHaveFocus(),
  );
  await user.keyboard("{Home}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "Silent" })).toHaveFocus(),
  );
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Log level wasn’t saved",
  );
  expect(control).toHaveTextContent("Debug");
  expect(control).toBeEnabled();
});

it("disables unsupported runtime settings without requesting their API", async () => {
  vi.stubEnv("BUZZ_DEV_SETTINGS", "0");
  const fetcher = vi.fn(async (_url: unknown) => Response.json({ queries: 0 }));
  vi.stubGlobal("fetch", fetcher);
  render(<DeveloperSettings />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Runtime settings require",
  );
  expect(screen.getByRole("combobox", { name: "Log level" })).toBeDisabled();
  expect(fetcher.mock.calls.every(([url]) => url !== "/api/dev/settings")).toBe(
    true,
  );
});

const brokerStats = { queries: 12, errors: 1, media: 3, connects: 4 };

it("omits broker activity and never polls stats without the development broker", async () => {
  vi.stubEnv("VITE_BUZZ_LIVE", "0");
  const fetcher = vi.fn(async (url: string) => {
    if (url === "/api/relay/stats")
      throw new Error("unexpected broker request");
    return Response.json({ logLevel: "debug", revision: ++revision });
  });
  vi.stubGlobal("fetch", fetcher);
  vi.useFakeTimers();
  render(<DeveloperSettings />);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("combobox", { name: "Log level" })).toBeEnabled();
  expect(
    screen.queryByRole("heading", { name: "Broker activity" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Broker stats aren’t available/),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Runtime settings")).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/dev/settings"]);
});

it("shows broker diagnostics and refreshes their totals in development", async () => {
  vi.stubEnv("VITE_BUZZ_LIVE", "1");
  let statsReads = 0;
  const fetcher = vi.fn(async (url: string) => {
    if (url === "/api/relay/stats") {
      statsReads++;
      return Response.json({ ...brokerStats, queries: statsReads * 12 });
    }
    return Response.json({ logLevel: "debug", revision: ++revision });
  });
  vi.stubGlobal("fetch", fetcher);
  vi.useFakeTimers();
  const { unmount } = render(<DeveloperSettings />);
  const activity = screen.getByRole("region", { name: "Broker activity" });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(activity).toHaveTextContent("12");
  expect(activity).toHaveTextContent("Connections");
  expect(activity).toHaveTextContent("4");
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(activity).toHaveTextContent("24");
  expect(statsReads).toBe(2);
  unmount();
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(statsReads).toBe(2);
});

it("disables Unread source mode override when the build mode is off", () => {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ logLevel: "info", revision: ++revision }),
    ),
  );
  render(<DeveloperSettings />);
  const control = screen.getByRole("combobox", { name: "Unread source mode" });
  expect(control).toBeDisabled();
  expect(control).toHaveTextContent("Off");
  expect(
    screen.queryByText(/leaves the relay behind/i),
  ).not.toBeInTheDocument();
});

it("shows live counts by kind, last mismatches with local names, mode override, and copies hashed report", async () => {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  localStorage.removeItem(ACTIVITY_MODE_OVERRIDE_KEY);
  const user = userEvent.setup();
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ logLevel: "info", revision: ++revision }),
    ),
  );

  const registry = createShadowReportRegistry();
  const secretChannelId = "secret-channel-uuid-1234";
  const secretRootId = "a".repeat(64);
  registry.register({
    snapshot: () => ({
      mode: "shadow",
      relay: "ready",
      carryover: "done",
      summary: freezeShadowSummary(
        { channel: 2, dm: 1, solo: 0, attention: 3, thread: 1, badge: 1 },
        {
          channel: { relayOnly: 1, nipRsOnly: 0 },
          dm: { relayOnly: 0, nipRsOnly: 0 },
          solo: { relayOnly: 0, nipRsOnly: 0 },
          attention: { relayOnly: 0, nipRsOnly: 0 },
          thread: { relayOnly: 0, nipRsOnly: 1 },
          badge: { relayOnly: 1, nipRsOnly: 0 },
        },
        {
          "device-mark": 1,
          muted: 0,
          "quiet-agents": 0,
          "other-device-read": 1,
          "pending-write": 0,
          unexplained: 1,
        },
      ),
      health: {
        writes: {
          applied: 4,
          blocked: 0,
          invalid: 0,
          unknown: 0,
          held: 0,
          dropped: 0,
        },
        reads: { since: 3, fill: 1, reset: 0, failures: 0, retryAfter: 0 },
        settleSamples: [120, 240],
      },
      recentMismatches: [
        {
          at: 1_700_000_000_000,
          scope: "channel",
          direction: "relayOnly",
          kind: "unexplained",
          channelId: secretChannelId,
          rootId: secretRootId,
          name: "Private Launch Room",
        },
      ],
    }),
    subscribe: () => () => {},
  });

  render(<DeveloperSettings shadowReports={registry} />);
  const section = screen.getByRole("region", { name: "Unread source" });
  expect(section).toHaveTextContent(/leaves the relay behind/i);
  expect(section).toHaveTextContent("Private Launch Room");
  expect(section).toHaveTextContent("Unexplained");
  expect(section).toHaveTextContent("120 / 240 ms");

  // Mode override is enabled in a shadow build and persists to localStorage.
  const modeControl = screen.getByRole("combobox", {
    name: "Unread source mode",
  });
  expect(modeControl).toBeEnabled();
  modeControl.focus();
  await user.keyboard("{ArrowDown}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "Shadow" })).toHaveFocus(),
  );
  await user.keyboard("{End}");
  await waitFor(() =>
    expect(screen.getByRole("option", { name: "On" })).toHaveFocus(),
  );
  await user.keyboard("{Enter}");
  await waitFor(() => expect(activityV1Mode()).toBe("on"));
  expect(localStorage.getItem(ACTIVITY_MODE_OVERRIDE_KEY)).toBe("on");

  // Copy report hashes channel/root IDs and omits local conversation names.
  await user.click(screen.getByRole("button", { name: "Copy report" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const copiedText = String(writeText.mock.calls[0]?.[0] ?? "");
  expect(copiedText).not.toContain(secretChannelId);
  expect(copiedText).not.toContain(secretRootId);
  expect(copiedText).not.toContain("Private Launch Room");
  const parsed = JSON.parse(copiedText) as {
    report: { carryover: string; kinds: Record<string, number> };
    recentMismatches: { channelHash?: string; rootHash?: string }[];
  };
  expect(parsed.report.carryover).toBe("done");
  expect(parsed.report.kinds.unexplained).toBe(1);
  expect(parsed.recentMismatches[0]?.channelHash).toMatch(/^[0-9a-f]{16}$/);
  expect(parsed.recentMismatches[0]?.rootHash).toMatch(/^[0-9a-f]{16}$/);

  localStorage.removeItem(ACTIVITY_MODE_OVERRIDE_KEY);
  registry.dispose();
});
