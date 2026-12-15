import { useDndContext, useDraggable } from "@dnd-kit/core";
import { ChannelSidebarRows } from "./ChannelSidebarRows";
import { teamSidebarSource } from "../../bundled/channels/TeamSidebarSource";
import type { RegisteredSidebarSectionSource } from "./sidebar-section-components";
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, assert } from "vitest";
import { webcrypto } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { PluginRuntime } from "../../plugins/runtime";
import { SIDEBAR_REVEAL_BUDGET_MS } from "../../bundled/channels/useSidebarStartup";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import { DiscoveryState } from "../relay/discovery";
import { keypair, metadata, roster, signed } from "../relay/testing";
import { huddleDescription } from "../huddle/lifecycle";
import { createRelaySession } from "../relay/session";
import { createChannelLifecycle } from "../relay/channel-lifecycle";
import { createIdentityArchives } from "../relay/identity-archives";
import { ReadError } from "../relay/errors";
import { createRecovery, RECOVERY_NOTICE_DELAY_MS } from "../relay/recovery";
import { createSidebarPreferencesStore } from "../relay/sidebar-preferences-store";
import type {
  SidebarGroups,
  SidebarPreferences,
  SidebarSortMode,
} from "../relay/sidebar-preferences";
import type { LiveCallbacks } from "../relay/live";
import type { RelayData, RelaySnapshot } from "../relay/service";
import type { ChannelList, ChannelSummary } from "../relay/contracts";
import type { UnreadSnapshot } from "../relay/unread";
import type { Navigation } from "../navigation/controller";
import type {
  RegisteredSidebarCard,
  SidebarSectionRow,
  SidebarSections,
} from "./sidebar-sections-service";
import type {
  RegisteredSidebarRows,
  SidebarRows,
  SidebarRowContribution,
  SidebarRow,
} from "./sidebar-rows-service";
import { SidebarRowsService } from "./sidebar-rows-service";
import { sidebarRowsCard } from "./SidebarRowsCard";
import {
  createRef,
  useState,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
  type ReactElement,
  type ComponentProps,
} from "react";
import userEvent from "@testing-library/user-event";
import { ChannelHeaderMenu } from "../../bundled/channels/ChannelHeaderMenu";
import { PrimarySidebar } from "../../app/shell/sidebar-section-testing";
import { buzzLinkTarget } from "../navigation/buzz-links";
import {
  ChannelNavigationProvider,
  useChannelNavigation,
} from "./ChannelNavigationState";
import { readView, writeView } from "../../shared/view-state";
import { BestieNavigationProvider } from "../../app/shell/BestieNavigation";
import { PageNavigation } from "../../app/shell/PageNavigation";
import { createAgentChoices } from "../agents/choices";
import { createAgentLibrary } from "../agents/library";
import { localAgentsFixture } from "../agents/local-testing";
import { forgetDefaultAgent, setDefaultAgent } from "../solo/default-agent";
import type { RegisteredPage } from "../pages/service";

// The once-per-device sidebar tour is covered by its own tests.
vi.mock("../../bundled/channels/SidebarTour", () => ({
  SidebarTour: () => null,
}));

beforeEach(() => {
  // jsdom has no layout; browser journeys own geometry. Only supply the API.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
const owners: { dispose(): void }[] = [];
afterEach(() => {
  cleanup();
  for (const owner of owners.splice(0)) owner.dispose();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const defaultPages = (
  <nav aria-label="Pages">
    <button type="button">Projects</button>
  </nav>
);

/** Opens a card's ••• menu, then its Sort submenu. */
async function sortMenu(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
) {
  await user.click(
    screen.getByRole("button", { name: `More actions for ${title}` }),
  );
  await user.click(await screen.findByRole("menuitem", { name: "Sort" }));
  return screen.findByRole("menu", { name: `Sort ${title}` });
}
/** Picks one choice in a card's Sort submenu, then closes the menus. */
async function chooseView(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  name: string,
) {
  const menu = await sortMenu(user, title);
  fireEvent.click(within(menu).getByRole("menuitemradio", { name }));
  await user.keyboard("{Escape}");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

function fixture(
  sidebarPreferences?: ReturnType<
    typeof createSidebarPreferencesStore
  >["queries"],
  status: RelaySnapshot["status"] = "ready",
  initialChannels: ChannelList["channels"] = [
    { id: "alpha", name: "alpha", channelType: "stream" },
    { id: "beta", name: "beta", channelType: "stream" },
    { id: "gamma", name: "gamma", channelType: "stream" },
  ],
  sidebarSections?: SidebarSections,
  sidebarRows?: SidebarRows,
) {
  const owner = createRelaySession(null);
  owners.push(owner);
  let list: ChannelList = {
    status: "ready",
    activityStatus: "unavailable",
    channels: initialChannels.map((channel) => ({
      space: "collaborative",
      ...channel,
    })),
  };
  const listeners = new Set<() => void>();
  const live: ReturnType<typeof owner.session.live.snapshot> = {
    ...owner.session.live.snapshot(),
    roster: { state: "verified" as const },
  };
  const session = {
    ...owner.session,
    scope: `https://relay.test:${"a".repeat(64)}`,
    viewer: "a".repeat(64),
    ...(sidebarPreferences ? { sidebarPreferences } : {}),
    live: { ...owner.session.live, snapshot: () => live },
    channels: {
      ...owner.session.channels,
      list: () => list,
      ensureList() {},
      subscribeList(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  // Like the store: changed summaries are replaced, the rest keep identity.
  const publish = (
    id: string,
    change: Partial<ChannelList["channels"][number]>,
  ) =>
    act(() => {
      list = {
        ...list,
        channels: list.channels.map((channel) =>
          channel.id === id ? { ...channel, ...change } : channel,
        ),
      };
      for (const listener of listeners) listener();
    });
  // A discovery commit, as live roster events produce.
  const commit = () =>
    act(() => {
      list = { ...list, asOf: (list.asOf ?? 0) + 1 };
      for (const listener of listeners) listener();
    });
  const drop = (id: string) =>
    act(() => {
      list = {
        ...list,
        channels: list.channels.filter((channel) => channel.id !== id),
      };
      for (const listener of listeners) listener();
    });
  let snapshot: RelaySnapshot = {
    status,
    ...(status === "ready"
      ? { scope: session.scope, viewer: "a".repeat(64) }
      : {}),
    generation: 1,
    session,
  };
  const connectionListeners = new Set<() => void>();
  const relay = {
    snapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },
    retry() {},
    tryAgain() {},
    disconnect() {},
    async clearCache() {},
  } satisfies RelayData;
  const navigator = {
    open: vi.fn().mockResolvedValue({ status: "opened" }),
    subscribe: () => () => {},
    snapshot: () => ({
      entry: { target: { version: 1, kind: "home" } },
      attempt: { id: "visit" },
    }),
  } as unknown as Navigation;
  /** Any `controls` other than the default page navigation mount beside the
   * sidebar, so they keep their state when the pages section mounts. */
  const view = (
    id: string,
    controls: ReactNode = defaultPages,
    sidebarVisible = true,
  ) => (
    <ToastProvider>
      <ChannelNavigationProvider relay={relay}>
        {controls !== defaultPages && controls}
        {sidebarVisible && (
          <PrimarySidebar
            relay={relay}
            navigator={navigator}
            target={{
              version: 1,
              kind: "conversation",
              channelId: id,
              scope: {
                viewer: "a".repeat(64),
                communityOrigin: "https://relay.test",
              },
            }}
            sidebarSections={sidebarSections}
            sidebarRows={sidebarRows}
          >
            {controls === defaultPages ? controls : null}
          </PrimarySidebar>
        )}
      </ChannelNavigationProvider>
    </ToastProvider>
  );
  return {
    view,
    navigator,
    snapshot,
    list,
    session,
    publish,
    commit,
    drop,
    roster(change: Partial<ChannelList>) {
      act(() => {
        list = { ...list, ...change };
        for (const listener of listeners) listener();
      });
    },
    connection(next: RelaySnapshot) {
      act(() => {
        snapshot = next;
        for (const listener of connectionListeners) listener();
      });
    },
  };
}

function archivedDmFixture(initiallyArchived = false) {
  const authority = keypair();
  const retired = keypair().pubkey;
  const active = keypair().pubkey;
  const f = fixture(undefined, "ready", [
    {
      id: "retired",
      name: "Retired",
      channelType: "dm",
      participants: [retired],
    },
    { id: "active", name: "Active", channelType: "dm", participants: [active] },
    {
      id: "group",
      name: "Group",
      channelType: "dm",
      participants: [retired, active],
    },
    { id: "unknown", name: "Unknown", channelType: "dm" },
    { id: "self", name: "Self", channelType: "dm", participants: [] },
    {
      id: "channel",
      name: "Channel",
      channelType: "stream",
      participants: [retired],
    },
  ]);
  let archived = initiallyArchived;
  let time = 0;
  const snapshot = () =>
    signed(authority, {
      kind: 13535,
      created_at: ++time,
      content: "",
      tags: [["-"], ...(archived ? [["p", retired]] : [])],
    });
  const read = vi.fn(async () => [snapshot()]);
  const owner = createIdentityArchives({ read }, authority.pubkey);
  owners.push(owner);
  f.session.archives = owner.queries;
  const live = f.session.live;
  const connected = { ...live.snapshot(), status: "connected" as const };
  f.session.live = {
    ...live,
    snapshot: () => connected,
  };
  return {
    ...f,
    read,
    owner,
    retired,
    authority,
    archiveSnapshot: snapshot,
    setArchived(value: boolean) {
      archived = value;
    },
    async archive(value: boolean) {
      archived = value;
      await act(() => owner.queries.refresh());
    },
    row: (id: string) =>
      document.querySelector<HTMLElement>(`[data-channel-id="${id}"]`),
  };
}

function transportArchivedDmFixture(initiallyArchived = false) {
  const f = archivedDmFixture(initiallyArchived);
  let live!: LiveCallbacks;
  const signals: (AbortSignal | undefined)[] = [];
  const transportOwner = createRelaySession({
    viewer: f.session.viewer,
    relayAuthor: f.authority.pubkey,
    archiveAuthority: f.authority.pubkey,
    media: () => undefined,
    query: async (filters, signal) => {
      if (!filters.some((filter) => filter.kinds?.includes(13535))) return [];
      signals.push(signal);
      return f.read();
    },
    subscribe(callbacks) {
      live = callbacks;
      return { update() {}, retry() {}, dispose() {} };
    },
  });
  owners.push(transportOwner);
  f.session.archives = transportOwner.session.archives;
  let view = f.session.live.snapshot();
  f.session.live = {
    ...f.session.live,
    subscribe: transportOwner.session.live.subscribe,
    snapshot() {
      const status = transportOwner.session.live.snapshot().status;
      if (view.status !== status) view = { ...view, status };
      return view;
    },
  };
  return {
    ...f,
    signals,
    setChannels(channels: ChannelList["channels"]) {
      f.roster({ channels });
    },
    state(status: Parameters<LiveCallbacks["state"]>[0]["status"]) {
      act(() => live.state({ status, routes: [] }));
    },
    roster(members: string[], time: number) {
      act(() => live.receive([roster(f.authority, "beta", members, time)]));
    },
  };
}

it.each(["empty", "channels", "groups", "self", "unknown"])(
  "does not demand archive evidence for a %s roster; reads when its first eligible DM appears",
  async (kind) => {
    const f = transportArchivedDmFixture(true);
    const channels = f.list.channels
      .filter((channel) =>
        kind === "channels"
          ? channel.channelType === "stream"
          : kind === "groups"
            ? channel.id === "group"
            : kind === "self"
              ? channel.id === "self"
              : kind === "unknown"
                ? channel.id === "unknown"
                : false,
      )
      .map((channel) =>
        kind === "self"
          ? { ...channel, participants: [f.session.viewer] }
          : channel,
      );
    f.setChannels(channels);
    f.state("connected");
    render(f.view("channel"));
    await act(async () => {});
    expect(f.read).not.toHaveBeenCalled();
    f.state("retrying");
    f.state("connected");
    await act(async () => {});
    expect(f.read).not.toHaveBeenCalled();
    const firstDm = f.list.channels.find((channel) => channel.id === "retired");
    assert(firstDm);
    f.setChannels([...channels, firstDm]);
    await waitFor(() =>
      expect(f.session.archives.snapshot().status).toBe("ready"),
    );
    expect(f.read).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(f.row("retired")).toBeNull());
  },
);

it.each([false, true])(
  "keeps one explicit startup archive read across the first connection (pending %s)",
  async (pending) => {
    const f = transportArchivedDmFixture(true);
    let finish!: (events: ReturnType<typeof f.archiveSnapshot>[]) => void;
    if (pending)
      f.read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    void f.session.archives.ensure();
    render(f.view("active"));
    await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
    if (!pending)
      await waitFor(() =>
        expect(f.session.archives.snapshot().status).toBe("ready"),
      );
    const signal = f.signals[0];
    f.state("connected");
    if (pending) {
      expect(signal?.aborted).toBe(false);
      await act(async () => finish([f.archiveSnapshot()]));
    }
    await waitFor(() =>
      expect(f.session.archives.snapshot().status).toBe("ready"),
    );
    expect(f.read).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(f.row("retired")).toBeNull());
  },
);

it("demands one archive read per reconnect and none while disconnected", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("connected");
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  expect(f.read).toHaveBeenCalledTimes(1);
  f.state("retrying");
  expect(f.session.archives.snapshot().status).toBe("ready");
  await act(async () => {});
  expect(f.read).toHaveBeenCalledTimes(1);
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  expect(f.read).toHaveBeenCalledTimes(2);
  f.state("connected");
  expect(f.read).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  "recovers archive visibility through the transport after an exhausted outage (%s)",
  async (initial) => {
    const f = transportArchivedDmFixture(initial);
    f.state("connected");
    render(f.view("active"));
    await waitFor(() =>
      expect(f.session.archives.snapshot().status).toBe("ready"),
    );
    await waitFor(() => expect(!!f.row("retired")).toBe(!initial));
    const before = f.read.mock.calls.length;
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      f.read.mockRejectedValue(new ReadError("unavailable", "offline", 503));
      f.state("retrying");
      await act(() => vi.advanceTimersByTimeAsync(3_500));
      expect(f.session.archives.snapshot().status).toBe("ready");
      expect(f.read).toHaveBeenCalledTimes(before);
      f.state("connected");
      await act(() => vi.advanceTimersByTimeAsync(3_500));
      expect(f.session.archives.snapshot().status).toBe("error");
      expect(f.read).toHaveBeenCalledTimes(before + 4);
      expect(!!f.row("retired")).toBe(!initial);
    } finally {
      random.mockRestore();
      vi.useRealTimers();
    }
    f.setArchived(!initial);
    f.read.mockImplementation(async () => [f.archiveSnapshot()]);
    f.state("retrying");
    f.state("connected");
    await waitFor(() =>
      expect(f.session.archives.snapshot().status).toBe("ready"),
    );
    await waitFor(() => expect(!!f.row("retired")).toBe(initial));
    const recovered = f.read.mock.calls.length;
    f.state("connected");
    expect(f.read).toHaveBeenCalledTimes(recovered);
  },
);

it("waits for the first live connection before demanding sidebar archive evidence", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("retrying");
  f.read.mockRejectedValue(new ReadError("unavailable", "offline", 503));
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    render(f.view("active"));
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(f.session.archives.snapshot().status).toBe("idle");
    expect(f.read).not.toHaveBeenCalled();
    expect(f.row("retired")).not.toBeNull();
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
  f.read.mockImplementation(async () => [f.archiveSnapshot()]);
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
});

it("recovers exhausted HTTP archive reads while the transport remains connected", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("connected");
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    f.read.mockRejectedValue(new ReadError("unavailable", "offline", 503));
    f.state("retrying");
    f.state("connected");
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(f.session.archives.snapshot()).toMatchObject({
      status: "error",
      transient: true,
    });
    f.setArchived(false);
    f.read.mockImplementation(async () => [f.archiveSnapshot()]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(f.session.archives.snapshot().status).toBe("ready");
    expect(f.session.archives.snapshot().archived).toEqual([]);
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
  await waitFor(() => expect(f.row("retired")).not.toBeNull());
});

it("lets an in-flight sidebar read finish during an outage and reconciles on reconnect", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("connected");
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  const stale = f.archiveSnapshot();
  let finish!: (events: (typeof stale)[]) => void;
  f.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  f.state("retrying");
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("loading"),
  );
  const signal = f.signals.at(-1);
  f.state("retrying");
  expect(signal?.aborted).toBe(false);
  expect(f.session.archives.snapshot().status).toBe("loading");
  await act(async () => finish([stale]));
  expect(f.session.archives.snapshot().status).toBe("ready");
  f.setArchived(false);
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).not.toBeNull());
  expect(f.session.archives.snapshot().archived).toEqual([]);
});

it("rereads after an old sidebar response is released across reconnect", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("connected");
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  const old = f.archiveSnapshot();
  let finish!: (events: (typeof old)[]) => void;
  f.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  f.state("retrying");
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("loading"),
  );
  const before = f.read.mock.calls.length;
  f.state("retrying");
  f.state("connected");
  f.setArchived(false);
  await act(async () => finish([old]));
  await waitFor(() => expect(f.row("retired")).not.toBeNull());
  expect(f.read).toHaveBeenCalledTimes(before + 1);
  expect(f.session.archives.snapshot().archived).toEqual([]);
});

it("keeps the pending reconnect archive read through an unrelated roster revocation", async () => {
  const f = transportArchivedDmFixture(true);
  f.state("connected");
  f.roster([f.session.viewer], 1);
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  let finish!: (events: ReturnType<typeof f.archiveSnapshot>[]) => void;
  f.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const before = f.read.mock.calls.length;
  f.state("retrying");
  f.state("connected");
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("loading"),
  );
  const signal = f.signals.at(-1);
  f.roster([], 2);
  expect(signal?.aborted).toBe(false);
  expect(f.read).toHaveBeenCalledTimes(before + 1);
  expect(f.session.archives.snapshot().archived).toEqual([f.retired]);
  expect(f.row("retired")).toBeNull();
  await act(async () => finish([f.archiveSnapshot()]));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  expect(f.row("retired")).toBeNull();
  expect(f.read).toHaveBeenCalledTimes(before + 1);
});

it.each([false, true])(
  "hides only archived one-to-one DMs, including startup (%s)",
  async (initial) => {
    const f = archivedDmFixture(initial);
    render(f.view("retired"));
    await waitFor(() =>
      expect(f.session.archives.snapshot().status).toBe("ready"),
    );
    if (!initial) {
      expect(f.row("retired")).not.toBeNull();
      await f.archive(true);
    }
    await waitFor(() => expect(f.row("retired")).toBeNull());
    for (const id of ["active", "group", "unknown", "self", "channel"])
      expect(f.row(id)).not.toBeNull();
    expect(f.session.channels.list().channels).toHaveLength(6);
    expect(f.navigator.open).not.toHaveBeenCalled();
    expect(f.read).toHaveBeenCalledWith(
      [{ kinds: [13535], authors: [expect.any(String)], limit: 1 }],
      expect.objectContaining({ priority: "background", fresh: true }),
    );
    await f.archive(false);
    await waitFor(() => expect(f.row("retired")).not.toBeNull());
  },
);

it("keeps archive filtering independent from manual hiding", async () => {
  const f = archivedDmFixture();
  render(f.view("active"));
  await waitFor(() => expect(f.row("retired")).not.toBeNull());
  const row = f.row("retired");
  assert(row);
  fireEvent.keyDown(row, { key: "ContextMenu" });
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Close conversation" }),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  await f.archive(true);
  await f.archive(false);
  expect(f.row("retired")).toBeNull();
});

it("shows an archived DM while its conversation is unread and hides it when read", async () => {
  const f = archivedDmFixture(true);
  const original = f.session.unread;
  const target = { kind: "channel" as const, channelId: "retired" };
  let state: UnreadSnapshot = {
    ...original.snapshot(target),
    observedCount: 1,
    attentionCount: 1,
    coverage: "observed",
    freshness: "observed",
  };
  const listeners = new Set<() => void>();
  f.session.unread = {
    ...original,
    snapshot: (value) =>
      value.kind === "channel" && value.channelId === "retired"
        ? state
        : original.snapshot(value),
    subscribe(value, listener) {
      if (value.kind !== "channel" || value.channelId !== "retired")
        return original.subscribe(value, listener);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  expect(f.row("retired")).not.toBeNull();
  const update = (next: Partial<UnreadSnapshot>) =>
    act(() => {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    });
  // Opening the DM quiets its row; leaving before read dwell keeps it unread.
  update({
    row: {
      observedCount: 0,
      attentionCount: 0,
      threadCount: 0,
      markedCount: 0,
    },
  });
  expect(f.row("retired")).not.toBeNull();
  update({ observedCount: 0, attentionCount: 0 });
  await waitFor(() => expect(f.row("retired")).toBeNull());
  update({ observedCount: 1, attentionCount: 1 });
  await waitFor(() => expect(f.row("retired")).not.toBeNull());
});

it("retains known archive evidence through read errors and reloads idle evidence", async () => {
  const f = archivedDmFixture(true);
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  await waitFor(() => expect(f.row("retired")).toBeNull());
  f.read.mockRejectedValueOnce(new Error("invalid archive snapshot"));
  await act(() => f.session.archives.refresh());
  expect(f.session.archives.snapshot().status).toBe("error");
  expect(f.row("retired")).toBeNull();
  act(() => {
    f.owner.stale();
  });
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("ready"),
  );
  expect(f.read).toHaveBeenCalledTimes(3);
  expect(f.row("retired")).toBeNull();
});

it("keeps DMs visible when the initial archive read fails", async () => {
  const f = archivedDmFixture(true);
  f.read.mockRejectedValue(new Error("invalid archive snapshot"));
  render(f.view("active"));
  await waitFor(() =>
    expect(f.session.archives.snapshot().status).toBe("error"),
  );
  expect(f.row("retired")).not.toBeNull();
  expect(f.read).toHaveBeenCalledTimes(1);
});

function visibilityFixture() {
  const f = fixture();
  const read = vi
    .fn()
    .mockRejectedValue(new ReadError("unavailable", "offline", 503));
  const lifecycle = createChannelLifecycle({
    reader: { read },
    viewer: f.session.viewer,
    relayAuthor: "b".repeat(64),
    canAccess: () => true,
    acceptDiscovery() {},
    removed() {},
  });
  f.session.channelLifecycle = lifecycle.capability;
  return { f, read, lifecycle };
}

/** A DM the relay first reports hidden, with a stub for confirmed opens. */
function confirmedOpenFixture() {
  const dm = "11111111-1111-4111-8111-111111111111";
  const relayKey = keypair();
  const f = fixture(undefined, "ready", [
    { id: "alpha", name: "alpha", channelType: "stream" },
    {
      id: dm,
      name: "Avery",
      channelType: "dm",
      members: ["a".repeat(64), "c".repeat(64)],
    },
  ]);
  let at = 1_700_000_000;
  const visibility = (hidden: boolean) =>
    signed(relayKey, {
      kind: 30622,
      created_at: at++,
      tags: [
        ["d", f.session.viewer],
        ["p", f.session.viewer],
        ...(hidden ? [["h", dm]] : []),
      ],
      content: "",
    });
  const relay = { hidden: true };
  const read = vi.fn(async () => [visibility(relay.hidden)]);
  const lifecycle = createChannelLifecycle({
    reader: { read },
    viewer: f.session.viewer,
    relayAuthor: relayKey.pubkey,
    canAccess: () => true,
    acceptDiscovery() {},
    removed() {},
  });
  f.session.channelLifecycle = lifecycle.capability;
  const opened = new Set<(id: string) => void>();
  f.session.directMessages = {
    ...f.session.directMessages,
    subscribeOpened(listener) {
      opened.add(listener);
      return () => void opened.delete(listener);
    },
  };
  return {
    dm,
    f,
    read,
    relay,
    visibility,
    lifecycle,
    open: () =>
      act(() => {
        for (const listener of opened) listener(dm);
      }),
    row: () => document.querySelector(`[data-channel-id="${dm}"]`),
  };
}

it("reads DM visibility again after a confirmed open within FRESH_FOR", async () => {
  const { dm, f, read, relay, lifecycle, open, row } = confirmedOpenFixture();
  try {
    render(f.view("alpha"));
    await waitFor(() =>
      expect(lifecycle.capability.snapshot().hidden).toEqual([dm]),
    );
    expect(row()).toBeNull();
    // The relay unhides the DM; a roster commit within FRESH_FOR reads nothing.
    relay.hidden = false;
    f.commit();
    expect(read).toHaveBeenCalledOnce();
    open();
    await waitFor(() => expect(row()).not.toBeNull());
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    lifecycle.dispose();
  }
});
it("reads DM visibility after a confirmed open that a pending read predates", async () => {
  const { f, read, relay, visibility, lifecycle, open, row } =
    confirmedOpenFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  read.mockImplementationOnce(async () => {
    const before = visibility(true);
    await held;
    return [before];
  });
  try {
    render(f.view("alpha"));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    relay.hidden = false;
    // Repeated opens during the pending read share one later read.
    open();
    open();
    expect(read).toHaveBeenCalledOnce();
    release();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(lifecycle.capability.snapshot()).toMatchObject({
        status: "ready",
        hidden: [],
      }),
    );
    expect(row()).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    release();
    cleanup();
    lifecycle.dispose();
  }
});
it("keeps visibility recovery quiet, then offers the existing retry after exhaustion", async () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const { f, read, lifecycle } = visibilityFixture();
  try {
    render(f.view("alpha"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledOnce();
    expect(
      screen.queryByText("Hidden conversations could not be refreshed."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry hidden conversations" }),
    ).not.toBeInTheDocument();
    f.commit();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    f.commit();
    await act(() => vi.advanceTimersByTimeAsync(4250));
    expect(read).toHaveBeenCalledTimes(4);
    expect(
      screen.getByText("Hidden conversations could not be refreshed."),
    ).toBeVisible();
    read.mockResolvedValue([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Retry hidden conversations" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledTimes(5);
    expect(
      screen.queryByRole("button", { name: "Retry hidden conversations" }),
    ).not.toBeInTheDocument();
  } finally {
    cleanup();
    lifecycle.dispose();
    random.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps a roster failure quiet while recovery retries it, but not a denial while another read recovers", async () => {
  vi.useFakeTimers();
  const f = fixture();
  // Another background read (sidebar preferences) keeps recovery running.
  const recovery = createRecovery([
    { status: () => "failed", subscribe: () => () => {}, retry() {} },
  ]);
  const live = f.session.live;
  // A stable snapshot, as the session's live view keeps between changes.
  let view = {
    ...live.snapshot(),
    roster: { state: "error", transient: true } as {
      state: string;
      transient?: true;
    },
  };
  const liveListeners = new Set<() => void>();
  f.session.live = {
    ...live,
    snapshot: () => view,
    subscribe(listener) {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
  } as typeof live;
  const failed: ChannelList = {
    status: "error",
    error: "Channels could not be loaded.",
    channels: [],
  };
  f.session.recovery = recovery;
  f.session.channels = { ...f.session.channels, list: () => failed };
  try {
    render(f.view("alpha"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(recovery.snapshot()).toMatchObject({
      recovering: true,
      shown: false,
    });
    expect(
      screen.queryByText("Channels could not be loaded."),
    ).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_NOTICE_DELAY_MS - 1));
    expect(
      screen.queryByText("Channels could not be loaded."),
    ).not.toBeInTheDocument();
    // A denial is not recovery's to retry: the unified inventory
    // reports it at once, though recovery still runs for the other read.
    view = { ...view, roster: { state: "error" } };
    act(() => {
      for (const listener of liveListeners) listener();
    });
    expect(recovery.snapshot()).toMatchObject({
      recovering: true,
      shown: false,
    });
    const alerts = screen.getAllByText("Channels could not be loaded.");
    expect(alerts).toHaveLength(1);
    for (const alert of alerts) expect(alert).toHaveAttribute("role", "alert");
  } finally {
    cleanup();
    recovery.dispose();
    vi.useRealTimers();
  }
});

it("cancels visibility retries on sidebar unmount and session changes", async () => {
  vi.useFakeTimers();
  const { f, read, lifecycle } = visibilityFixture();
  try {
    const mounted = render(f.view("alpha"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledOnce();
    const next = fixture();
    mounted.rerender(next.view("beta"));
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(read).toHaveBeenCalledOnce();
    mounted.rerender(f.view("alpha"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledTimes(2);
    mounted.unmount();
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    lifecycle.dispose();
    vi.useRealTimers();
  }
});

it.each(["Retry", "Dismiss"] as const)(
  "%s restores mute recovery focus after cached-to-live session handoff without remounting",
  async (action) => {
    const data: SidebarPreferences = {
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
    };
    let finish: (error?: Error) => void = () => {};
    const write = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<readonly string[]>((resolve, reject) => {
            finish = (error) => (error ? reject(error) : resolve(["alpha"]));
          }),
      )
      .mockResolvedValue(["alpha"]);
    const cached = createSidebarPreferencesStore({
      read: async () => data,
      available: true,
    });
    const live = createSidebarPreferencesStore({
      read: async () => data,
      available: true,
      writeMute: write,
    });
    const user = userEvent.setup();
    try {
      await cached.queries.ensure();
      await live.queries.ensure();
      const h = fixture(cached.queries);
      h.connection({ ...h.snapshot, status: "connecting", cached: true });
      render(h.view("alpha"));
      const row = await screen.findByRole("button", { name: "alpha" });
      h.connection({
        ...h.snapshot,
        status: "ready",
        session: { ...h.session, sidebarPreferences: live.queries },
      });
      expect(screen.getByRole("button", { name: "alpha" })).toBe(row);

      fireEvent.keyDown(row, { key: "ContextMenu" });
      await user.click(await screen.findByRole("menuitem", { name: "Mute" }));
      await waitFor(() =>
        expect(write).toHaveBeenCalledExactlyOnceWith(
          { channelId: "alpha", muted: true },
          expect.any(AbortSignal),
        ),
      );
      await act(async () => finish(new Error("offline")));
      const notice = await screen.findByRole("dialog", {
        name: "Couldn’t mute alpha",
      });
      expect(notice).toHaveTextContent("offline");
      if (action === "Retry") {
        fireEvent.keyDown(screen.getByRole("button", { name: "beta" }), {
          key: "ContextMenu",
        });
        await screen.findByRole("menuitem", { name: "Mute" });
      }
      await user.click(within(notice).getByRole("button", { name: action }));
      expect(row).toHaveFocus();
      if (action === "Retry") {
        await waitFor(() =>
          expect(live.queries.snapshot().data?.muted).toEqual(["alpha"]),
        );
        expect(write).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("menuitem", { name: "Mute" })).toBeNull();
      } else {
        expect(write).toHaveBeenCalledOnce();
      }
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Couldn’t mute alpha" }),
        ).toBeNull(),
      );
    } finally {
      finish();
      cached.dispose();
      live.dispose();
    }
  },
);

it("ignores local and legacy filter state", async () => {
  writeView("https://relay.test:viewer", "channel-sidebar", {
    filter: "unreads",
    sectionFilters: { channels: "bogus", dms: null },
  });
  const h = fixture();
  render(h.view("alpha"));
  expect(await screen.findByRole("button", { name: "beta" })).toBeVisible();
  expect(screen.getByRole("button", { name: "gamma" })).toBeVisible();
});

it("preserves disabled contribution positions when active sections reorder", async () => {
  const makeSection = (id: string): RegisteredSidebarCard => {
    const rows = [{ id: `${id}-row`, label: `${id.toUpperCase()} item` }];
    return {
      ...sidebarRowsCard({
        version: 1,
        id,
        title: id.toUpperCase(),
        icon: "★",
        rows: { snapshot: () => rows, subscribe: () => () => {} },
        select: () => ({ version: 1, kind: "home" }),
      }),
      key: `example.plugin/${id}`,
      pluginId: "example.plugin",
      revision: "one",
    };
  };
  const [a, b, c] = ["a", "b", "c"].map(makeSection);
  assert(a && b && c);
  let active: readonly RegisteredSidebarCard[] = [a, c];
  const listeners = new Set<() => void>();
  const registry: SidebarSections = {
    version: 1,
    snapshot: () => active,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    register: () => {},
  };
  const h = fixture(undefined, "ready", [], registry);
  const scope = h.snapshot.scope;
  assert.exists(scope);
  // A raw key saved before canonical section keys keeps its position, and
  // another owner's section key keeps its slot.
  const solo = "solo-region:buzz.region:example:work";
  writeView(scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [a.key, solo, `plugin:${b.key}`, c.key],
    scrollTop: 0,
  });
  const visibleOrder = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-sidebar-section^="plugin:example.plugin/"]',
      ),
    ].map((section) => section.dataset.sidebarSection);
  const user = userEvent.setup();

  render(h.view("alpha"));
  await waitFor(() =>
    expect(visibleOrder()).toEqual([
      "plugin:example.plugin/a",
      "plugin:example.plugin/c",
    ]),
  );
  await user.click(screen.getByRole("button", { name: "More actions for C" }));
  await user.click(await screen.findByRole("menuitem", { name: "Move up" }));

  expect(readView(scope, "channel-sidebar", {})).toMatchObject({
    contributionOrder: [
      "pages",
      "solo",
      "starred",
      "channels",
      "dms",
      `plugin:${c.key}`,
      solo,
      `plugin:${b.key}`,
      `plugin:${a.key}`,
    ],
  });
  act(() => {
    active = [a, b, c];
    for (const listener of listeners) listener();
  });
  await waitFor(() =>
    expect(visibleOrder()).toEqual([
      "plugin:example.plugin/c",
      "plugin:example.plugin/b",
      "plugin:example.plugin/a",
    ]),
  );

  // A card also moves past Buzz's own sections, without moving them.
  const sidebarOrder = () =>
    [...document.querySelectorAll<HTMLElement>("[data-sidebar-section]")].map(
      (section) => section.dataset.sidebarSection,
    );
  const before = sidebarOrder().filter((key) => !key?.startsWith("plugin:"));
  await user.click(screen.getByRole("button", { name: "More actions for C" }));
  await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
  await waitFor(() =>
    expect(sidebarOrder().slice(-4)).toEqual([
      "plugin:example.plugin/c",
      "dms",
      "plugin:example.plugin/b",
      "plugin:example.plugin/a",
    ]),
  );
  expect(sidebarOrder().filter((key) => !key?.startsWith("plugin:"))).toEqual(
    before,
  );
});

it("retries a contributed section after invalid rows recover", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    let rows: readonly SidebarSectionRow[] = [{ id: "queue", label: "" }];
    const section = (
      id: string,
      title: string,
      snapshot: () => readonly SidebarSectionRow[],
    ): RegisteredSidebarCard => ({
      ...sidebarRowsCard({
        version: 1,
        id,
        title,
        icon: "★",
        rows: { snapshot, subscribe: () => () => {} },
        select: () => ({ version: 1, kind: "home" }),
      }),
      key: `example.plugin/${id}`,
      pluginId: "example.plugin",
      revision: "one",
    });
    const sibling = [{ id: "review", label: "Review item" }];
    const sections = [
      section("work", "Workspace", () => rows),
      section("review", "Review", () => sibling),
    ];
    const registry: SidebarSections = {
      version: 1,
      snapshot: () => sections,
      subscribe: () => () => {},
      register: () => {},
    };
    const h = fixture(undefined, "ready", [], registry);
    const work = () => {
      const element = document.querySelector<HTMLElement>(
        '[data-sidebar-section="plugin:example.plugin/work"]',
      );
      if (!element) throw new Error("The Workspace section is not mounted");
      return element;
    };
    const user = userEvent.setup();
    render(h.view("alpha"));

    expect(
      await screen.findByText(/Workspace is unavailable/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review item" }));
    expect(h.navigator.open).toHaveBeenCalledWith({ version: 1, kind: "home" });

    // Retrying unchanged invalid rows keeps the recovery control in reach.
    const retry = within(work()).getByRole("button", { name: "Retry" });
    await user.click(retry);
    expect(within(work()).getByRole("alert")).toHaveTextContent(
      "Workspace is unavailable.",
    );
    expect(within(work()).getByRole("button", { name: "Retry" })).toHaveFocus();

    // A later valid snapshot is not observed by the failed section until Retry.
    rows = [{ id: "queue", label: "Queue" }];
    expect(screen.queryByRole("button", { name: "Queue" })).toBeNull();
    await user.click(within(work()).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("button", { name: "Queue" }),
    ).toBeInTheDocument();
    expect(within(work()).queryByRole("alert")).toBeNull();
    expect(work().querySelector("summary")).toHaveFocus();
    expect(screen.getByRole("button", { name: "Review item" })).toBeVisible();
  } finally {
    consoleError.mockRestore();
  }
});

it("moves the active row on channel switches", async () => {
  const h = fixture();
  const mounted = render(h.view("alpha"));
  await screen.findByRole("button", { name: "gamma" });
  mounted.rerender(h.view("beta"));
  expect(screen.getByRole("button", { name: "beta" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByRole("button", { name: "alpha" })).not.toHaveAttribute(
    "aria-current",
  );
  // Ordinary selection still uses the current session and navigator.
  fireEvent.click(screen.getByRole("button", { name: "gamma" }));
  expect(h.navigator.open).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "conversation", channelId: "gamma" }),
  );
});

it("closes a removed DM's menu and focuses its neighbor before the exit ends", async () => {
  const h = fixture(undefined, "ready", [
    { id: "alice", name: "Alice", channelType: "dm" },
    { id: "bob", name: "Bob", channelType: "dm" },
  ]);
  render(h.view("alice"));
  const alice = await screen.findByRole("button", { name: "Alice" });
  const bob = screen.getByRole("button", { name: "Bob" });
  fireEvent.keyDown(alice, { key: "ContextMenu" });
  await screen.findByRole("menu", { name: "Actions for Alice" });
  fireEvent.click(screen.getByRole("menuitem", { name: "Close conversation" }));
  // Assert synchronously while the retained row's exit is still mounted.
  expect(alice.closest("[inert]")).not.toBeNull();
  expect(screen.queryByRole("menu", { name: "Actions for Alice" })).toBeNull();
  await act(async () => {});
  expect(alice).toBeInTheDocument();
  expect(bob).toHaveFocus();
});

it("opens an Activity mention at its message, with no thread root", async () => {
  const message = "e".repeat(64);
  const h = fixture();
  const mention = {
    channelId: "beta",
    messageId: message,
    authorId: "b".repeat(64),
    preview: "Can you sign off?",
    createdAt: 1,
  };
  // Stable per channel, as external-store snapshots must be.
  const snapshots = new Map(
    ["alpha", "beta", "gamma"].map((id) => [
      id,
      {
        channelId: id,
        items: [],
        mentions: id === "beta" ? [mention] : [],
        coverage: "observed" as const,
        freshness: "observed" as const,
      },
    ]),
  );
  const inbox = {
    status: "ready" as const,
    items: [],
    freshness: "unknown" as const,
  };
  const unread = h.session.unread;
  h.session.unread = {
    ...unread,
    activity: (id) => snapshots.get(id) ?? unread.activity(id),
    // The same snapshot each read, as the real store keeps it.
    inbox: () => inbox,
    subscribeInbox: () => () => {},
    subscribeActivity: () => () => {},
  };
  // The sidebar reads back the attempt it started to hand off focus return.
  let opened: unknown;
  vi.mocked(h.navigator.open).mockImplementation(async (next) => {
    opened = next;
    return { status: "opened" };
  });
  Object.assign(h.navigator, {
    snapshot: () => ({
      attempt: {
        id: "visit",
        entry: { id: "entry", target: opened },
        signal: new AbortController().signal,
      },
    }),
  });
  render(h.view("alpha"));
  const beta = await screen.findByRole("button", { name: /^beta/ });
  beta.focus();
  await userEvent.keyboard("{Enter}");
  const popup = await screen.findByRole("dialog", { name: "Activity in beta" });
  await userEvent.click(
    within(popup).getByRole("button", { name: /^Open unread mention from/ }),
  );
  expect(h.navigator.open).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: "conversation",
      channelId: "beta",
      messageId: message,
    }),
  );
  expect(vi.mocked(h.navigator.open).mock.lastCall?.[0]).not.toHaveProperty(
    "threadRootId",
  );
});

it("copies a channel link that opens the same channel", async () => {
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("denied"));
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const h = fixture();
  render(h.view("alpha"));
  const copy = async () => {
    fireEvent.keyDown(await screen.findByRole("button", { name: "beta" }), {
      key: "ContextMenu",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
  };
  await copy();
  expect(await screen.findByText("Link copied.")).toBeInTheDocument();
  const [link] = writeText.mock.calls[0] ?? [];
  expect(link).toBe("https://relay.test/open/channel/beta");
  expect(
    buzzLinkTarget(link, {
      viewer: "a".repeat(64),
      communityOrigin: "https://relay.test",
    }),
  ).toMatchObject({ kind: "conversation", channelId: "beta" });
  await copy();
  expect(
    await screen.findByText("Couldn’t copy the link."),
  ).toBeInTheDocument();
});

it("offers DMs a Move conversation menu and relocates them into a saved group", async () => {
  const saved: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: {},
    starred: [],
    muted: [],
  };
  let assignments: Record<string, string> = {};
  const read = vi.fn(async () => ({ ...saved, assignments }));
  const write = vi.fn(
    async (intent: { channelId?: string; sectionId?: string }) => {
      if (intent.channelId === undefined)
        throw new Error("Expected channel move");
      const changedAssignments = intent.sectionId
        ? { ...assignments, [intent.channelId]: intent.sectionId }
        : Object.fromEntries(
            Object.entries(assignments).filter(
              ([id]) => id !== intent.channelId,
            ),
          );
      assignments = changedAssignments;
      return { sections: saved.sections, assignments };
    },
  );
  const star = vi.fn(async () => []);
  const preferences = createSidebarPreferencesStore({
    read,
    available: true,
    write,
    writeStar: star,
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries, "ready", [
    { id: "alpha", name: "alpha", channelType: "stream" },
    { id: "dm", name: "Alice", channelType: "dm" },
  ]);
  const user = userEvent.setup();
  try {
    render(h.view("alpha"));
    await screen.findByRole("button", { name: "Alice" });
    const row = screen.getByRole("button", { name: "Alice" });
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    // The home section has no row: nothing is filled and nothing to remove.
    expect(
      await screen.findByRole("menuitemradio", { name: "Work" }),
    ).not.toBeChecked();
    expect(
      screen.queryByRole("menuitemradio", { name: "Direct messages" }),
    ).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Remove from/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Work" }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        { channelId: "dm", sectionId: "work" },
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() => {
      expect(
        document.querySelector('[data-sidebar-section="group:work"]'),
      ).toContainElement(screen.getByRole("button", { name: "Alice" }));
      expect(
        document.querySelector('[data-sidebar-section="dms"]'),
      ).not.toContainElement(screen.queryByRole("button", { name: "Alice" }));
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "Alice" }), {
      key: "ContextMenu",
    });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Work" }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from Work" }));
    await waitFor(() => {
      expect(
        document.querySelector('[data-sidebar-section="dms"]'),
      ).toContainElement(screen.getByRole("button", { name: "Alice" }));
      expect(
        document.querySelector('[data-sidebar-section="group:work"]'),
      ).not.toContainElement(screen.queryByRole("button", { name: "Alice" }));
    });
    expect(write).toHaveBeenLastCalledWith(
      { channelId: "dm" },
      expect.any(AbortSignal),
    );
    expect(star).toHaveBeenLastCalledWith(
      { channelId: "dm", starred: false },
      expect.any(AbortSignal),
    );
  } finally {
    preferences.dispose();
  }
});

it("lists forums under Channels and moves them into a saved group", async () => {
  const saved: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: {},
    starred: [],
    muted: [],
  };
  let assignments: Record<string, string> = {};
  const read = vi.fn(async () => ({ ...saved, assignments }));
  const write = vi.fn(
    async (intent: { channelId?: string; sectionId?: string }) => {
      if (intent.channelId === undefined || intent.sectionId === undefined)
        throw new Error("Expected a move into a section");
      assignments = { ...assignments, [intent.channelId]: intent.sectionId };
      return { sections: saved.sections, assignments };
    },
  );
  const preferences = createSidebarPreferencesStore({
    read,
    available: true,
    write,
    writeStar: vi.fn(async () => []),
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries, "ready", [
    { id: "alpha", name: "alpha", channelType: "stream" },
    { id: "ideas", name: "ideas", channelType: "forum" },
  ]);
  const user = userEvent.setup();
  try {
    render(h.view("alpha"));
    const row = await screen.findByRole("button", { name: "ideas" });
    expect(
      document.querySelector('[data-sidebar-section="channels"]'),
    ).toContainElement(row);
    expect(
      document.querySelector('[data-sidebar-section="forums"]'),
    ).toBeNull();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Work" }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        { channelId: "ideas", sectionId: "work" },
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-sidebar-section="group:work"]'),
      ).toContainElement(screen.getByRole("button", { name: "ideas" })),
    );
  } finally {
    preferences.dispose();
  }
});

it("files a chat from Move to in sidebar order, with Favorites as its own place", async () => {
  let saved: SidebarPreferences = {
    sections: [
      { id: "alpha-ws", name: "Alpha", order: 0 },
      { id: "zulu-ws", name: "Zulu", order: 1 },
    ],
    // The sidebar shows Zulu above Alpha, so the menu does too.
    sectionOrder: ["starred", "group:zulu-ws", "group:alpha-ws"],
    assignments: { beta: "zulu-ws" },
    starred: [],
    muted: [],
  };
  const write = vi.fn(
    async (intent: { channelId?: string; sectionId?: string }) => {
      const { [intent.channelId ?? ""]: _, ...rest } = saved.assignments;
      saved = {
        ...saved,
        assignments: intent.sectionId
          ? { ...rest, [intent.channelId ?? ""]: intent.sectionId }
          : rest,
      };
      return { sections: saved.sections, assignments: saved.assignments };
    },
  );
  const star = vi.fn(
    async ({ channelId, starred }: { channelId: string; starred: boolean }) => {
      const others = saved.starred.filter((id) => id !== channelId);
      saved = { ...saved, starred: starred ? [...others, channelId] : others };
      return saved.starred;
    },
  );
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write,
    writeStar: star,
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  const user = userEvent.setup();
  const openMoveTo = async () => {
    fireEvent.keyDown(await screen.findByRole("button", { name: "beta" }), {
      key: "ContextMenu",
    });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    return screen.findByRole("menu", { name: "Move beta to workspace" });
  };
  const choices = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole("menuitemradio")
      .map((item) => item.textContent);
  try {
    render(h.view("alpha"));
    let menu = await openMoveTo();
    expect(choices(menu)).toEqual(["Favorites", "Zulu", "Alpha"]);
    expect(
      within(menu).getByRole("menuitemradio", { name: "Zulu" }),
    ).toBeChecked();
    // Choosing where it already is changes nothing.
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Zulu" }));
    expect(write).not.toHaveBeenCalled();
    expect(star).not.toHaveBeenCalled();
    await user.keyboard("{Escape}{Escape}");

    menu = await openMoveTo();
    fireEvent.click(
      within(menu).getByRole("menuitemradio", { name: "Favorites" }),
    );
    await waitFor(() => expect(saved.starred).toEqual(["beta"]));

    // A favorite shows only in Favorites: no workspace is filled, and the one
    // way out is Remove from Favorites.
    menu = await openMoveTo();
    expect(
      within(menu).getByRole("menuitemradio", { name: "Favorites" }),
    ).toBeChecked();
    expect(
      within(menu).getByRole("menuitemradio", { name: "Zulu" }),
    ).not.toBeChecked();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .filter((item) => item.textContent?.startsWith("Remove from"))
        .map((item) => item.textContent),
    ).toEqual(["Remove from Favorites"]);

    // Picking the workspace it was in underneath moves it back there.
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Zulu" }));
    await waitFor(() => expect(saved.starred).toEqual([]));
    expect(saved.assignments).toEqual({ beta: "zulu-ws" });
    await waitFor(() =>
      expect(
        document.querySelector('[data-sidebar-section="group:zulu-ws"]'),
      ).toContainElement(screen.getByRole("button", { name: "beta" })),
    );

    menu = await openMoveTo();
    fireEvent.click(
      within(menu).getByRole("menuitemradio", { name: "Favorites" }),
    );
    await waitFor(() => expect(saved.starred).toEqual(["beta"]));
    menu = await openMoveTo();
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Remove from Favorites" }),
    );
    await waitFor(() => expect(saved.starred).toEqual([]));
    // Leaving Favorites returns the chat to the workspace it came from.
    expect(saved.assignments).toEqual({ beta: "zulu-ws" });
    await waitFor(() =>
      expect(
        document.querySelector('[data-sidebar-section="group:zulu-ws"]'),
      ).toContainElement(screen.getByRole("button", { name: "beta" })),
    );
  } finally {
    preferences.dispose();
  }
});

it("sends a favorite home from Remove from Favorites when its workspace is gone", async () => {
  let saved: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: { beta: "deleted" },
    starred: ["beta"],
    muted: [],
  };
  const write = vi.fn(async () => ({
    sections: saved.sections,
    assignments: {},
  }));
  const star = vi.fn(
    async ({ channelId, starred }: { channelId: string; starred: boolean }) => {
      const others = saved.starred.filter((id) => id !== channelId);
      saved = { ...saved, starred: starred ? [...others, channelId] : others };
      return saved.starred;
    },
  );
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write,
    writeStar: star,
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  const user = userEvent.setup();
  try {
    render(h.view("alpha"));
    fireEvent.keyDown(await screen.findByRole("button", { name: "beta" }), {
      key: "ContextMenu",
    });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Remove from Favorites" }),
    );
    await waitFor(() => expect(saved.starred).toEqual([]));
    expect(write).not.toHaveBeenCalledWith(
      expect.objectContaining({ sectionId: expect.anything() }),
      expect.anything(),
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-sidebar-section="starred"]'),
      ).not.toContainElement(screen.queryByRole("button", { name: "beta" })),
    );
  } finally {
    preferences.dispose();
  }
});

async function failedMoveFixture() {
  const data: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: { beta: "work" },
    starred: [],
    muted: [],
  };
  const read = vi.fn(async () => data);
  const write = vi.fn(async () => {
    throw new Error("offline");
  });
  const star = vi.fn(async () => []);
  const owner = createSidebarPreferencesStore({
    read,
    available: true,
    write,
    writeStar: star,
  });
  const prefs = owner.queries;
  await prefs.ensure();
  await expect(prefs.assign("beta")).rejects.toThrow("offline");
  const h = fixture(prefs);
  const mounted = render(h.view("alpha"));
  const notice = await screen.findByRole("alert");
  expect(notice).toHaveTextContent("Couldn’t save the move for beta. offline");
  return { ...h, owner, prefs, read, write, star, data, notice, mounted };
}

it("explains and disables unavailable move retries, then enables them after preference recovery", async () => {
  const h = await failedMoveFixture();
  try {
    h.read.mockRejectedValueOnce(new Error("refresh failed"));
    await act(() => h.prefs.refresh());
    const retry = within(h.notice).getByRole("button", { name: "Retry move" });
    expect(retry).toBeDisabled();
    expect(h.notice).toHaveTextContent(
      "Refresh saved sidebar preferences before retrying this move.",
    );
    // Direct/stale callers also publish their rejection, not just a rejected promise.
    await act(async () => {
      await expect(h.prefs.retryMove("beta")).rejects.toThrow(
        "refresh saved sidebar preferences before retrying",
      );
    });
    expect(h.notice).not.toHaveTextContent("offline");
    expect(h.notice).toHaveTextContent("Sidebar group moves are unavailable");
    expect(h.write).toHaveBeenCalledOnce();
    expect(h.star).not.toHaveBeenCalled();
    await act(() => h.prefs.refresh());
    expect(retry).toBeEnabled();
    expect(h.notice).not.toHaveTextContent(
      "Refresh saved sidebar preferences before retrying this move.",
    );
  } finally {
    h.owner.dispose();
  }
});

it.each(["ready", "error"] as const)(
  "keeps the supplied page navigation while the relay is %s",
  (status) => {
    const h = fixture(undefined, status);
    render(h.view("alpha"));
    const pages = screen.getByRole("navigation", { name: "Pages" });
    expect(
      within(pages).getByRole("button", { name: "Projects" }),
    ).toBeVisible();
    // Without an inventory, the pages keep their own Plugins card.
    if (status === "error") {
      expect(pages.closest("[data-sidebar-card]")).not.toBeNull();
    }
  },
);

it.each(["Laptop", "Team", "Favorites"])(
  "uses only the invoking section for placement (%s)",
  async (section) => {
    vi.stubGlobal("crypto", webcrypto);
    const fromGroup = section === "Laptop";
    const fromStarred = section === "Favorites";
    const preferences = createSidebarPreferencesStore({
      read: async () => ({
        sections: [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }],
        assignments: { beta: "laptop" },
        starred: ["alpha"],
        muted: [],
      }),
      available: true,
      write: async () => ({
        sections: [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }],
        assignments: {},
      }),
      writeStar: async () => [],
    });
    await preferences.queries.ensure();
    const h = fixture(preferences.queries);
    const create = vi.fn(async () => "new-channel");
    const kit = { status: "ready", entries: [] } as const;
    h.session.channelKit = {
      ...h.session.channelKit,
      available: true,
      ensure() {},
      refresh: async () => {},
      snapshot: () => kit,
    };
    h.session.channelCreation = {
      ...h.session.channelCreation,
      available: true,
      create,
    };
    try {
      render(h.view("beta"));
      await screen.findByRole("button", { name: "More actions for Laptop" });
      // An active grouped channel must not make the general Channels + inherit it.
      const header = screen.getByRole("button", {
        name: `More actions for ${section}`,
      }).parentElement;
      assert.exists(header);
      if (fromGroup || fromStarred) {
        fireEvent.click(
          within(header).getByRole("button", {
            name: `New options in ${section}`,
          }),
        );
        fireEvent.click(
          await screen.findByRole("menuitem", { name: "New channel" }),
        );
      } else {
        fireEvent.click(
          within(header).getByRole("button", { name: "Create channel" }),
        );
      }
      const destination = screen.queryByRole("combobox", {
        name: "Destination workspace",
      });
      if (fromGroup) expect(destination).toHaveTextContent("Laptop");
      else expect(destination).not.toBeInTheDocument();
      const title = fromGroup
        ? "Create a channel in Laptop"
        : fromStarred
          ? "Create a channel in Favorites"
          : "Create a channel";
      expect(screen.getByRole("dialog")).toHaveAccessibleName(title);
      if (fromGroup)
        expect(
          screen
            .getByRole("dialog")
            .querySelector(".buzz-dialog-step [data-sidebar-group-icon]"),
        ).toHaveTextContent("💻");
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
        target: { value: "New laptop channel" },
      });
      const submit = within(
        screen.getByRole("dialog", { name: title }),
      ).getByRole("button", { name: "Create channel" });
      await waitFor(() => expect(submit).toBeEnabled());
      fireEvent.click(submit);
      await waitFor(() =>
        expect(create).toHaveBeenCalledWith({
          name: "New laptop channel",
          visibility: "open",
          ...(fromGroup || fromStarred
            ? {
                setup: {
                  agents: [],
                  canvas: "",
                  templateId: "",
                  groupId: fromGroup ? "laptop" : "",
                  ...(fromStarred ? { starred: true } : {}),
                },
              }
            : {}),
        }),
      );
    } finally {
      preferences.dispose();
    }
  },
);

it.each([
  ["New chat", { kind: "solo-draft", starred: true }],
  ["New DM", { kind: "new-message", starred: true, at: expect.any(Number) }],
])("%s from Favorites starts it in Favorites", async (item, params) => {
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections: [],
      assignments: {},
      starred: ["alpha"],
      muted: [],
    }),
    available: true,
    write: async () => ({ sections: [], assignments: {} }),
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  h.session.directMessages = { ...h.session.directMessages, available: true };
  try {
    render(h.view("beta"));
    fireEvent.click(
      await screen.findByRole("button", { name: "New options in Favorites" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    expect(h.navigator.open).toHaveBeenCalledWith(
      expect.objectContaining({ route: { version: 1, params } }),
    );
  } finally {
    preferences.dispose();
  }
});

it("keeps the unsent draft cue on a focused New chat tile in an icon card", async () => {
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections: [],
      assignments: {},
      starred: ["alpha"],
      muted: [],
    }),
    available: true,
    write: async () => ({ sections: [], assignments: {} }),
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  const scope = h.snapshot.scope;
  assert.exists(scope);
  writeView(scope, "solo:starred:new-draft", "Unsent idea");
  writeView(scope, "sidebar:card-display", { starred: "icons" });
  try {
    render(h.view("beta"));
    const draft = await screen.findByRole("button", { name: "New chat" });
    act(() => draft.focus());
    await screen.findByRole("tooltip");
    expect(draft).toHaveAccessibleDescription(/unsent draft/i);
  } finally {
    preferences.dispose();
  }
});

it("keeps Huddle rooms out of the sidebar before and after metadata arrives", async () => {
  const h = fixture();
  const relay = keypair(),
    viewer = keypair();
  const room = "11111111-1111-4111-8111-111111111111";
  const parent = "22222222-2222-4222-8222-222222222222";
  const discovery = new DiscoveryState(viewer.pubkey, relay.pubkey);
  discovery.accept(roster(relay, room, [viewer.pubkey]));
  discovery.accept(roster(relay, "legacy", [viewer.pubkey]));
  discovery.accept(metadata(relay, "legacy", "Legacy channel"));
  let list: ChannelList = {
    ...h.list,
    channels: [
      ...h.list.channels,
      ...discovery
        .channels()
        .map((channel) =>
          channel.id === room ? { ...channel, metadataPending: true } : channel,
        ),
      {
        id: "private",
        name: "Private project",
        channelType: "stream",
        visibility: "private",
      },
    ],
  };
  h.session.channels.list = () => list;
  const mounted = render(h.view("alpha"));
  expect(
    await screen.findByRole("button", { name: "Private project" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: room.slice(0, 8) })).toBeNull();
  discovery.accept(
    metadata(relay, room, "Call room", 30, [
      ["private"],
      ["about", huddleDescription(parent)],
      ["P", viewer.pubkey],
    ]),
  );
  discovery.accept(
    signed(viewer, {
      kind: 9007,
      created_at: 10,
      content: "",
      tags: [
        ["h", room],
        ["visibility", "private"],
        ["channel_type", "stream"],
        ["about", huddleDescription(parent)],
      ],
    }),
  );
  list = {
    ...list,
    channels: [
      ...list.channels.filter((c) => c.id !== room && c.id !== "legacy"),
      ...discovery.channels(),
    ],
  };
  mounted.rerender(h.view("alpha"));
  expect(screen.getByRole("button", { name: "alpha" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Legacy channel" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Private project" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Call room" })).toBeNull();
});

it("hides generated legacy rooms while keeping ordinary expiring channels visible", async () => {
  const h = fixture();
  const relay = keypair(),
    viewer = keypair();
  const discovery = new DiscoveryState(viewer.pubkey, relay.pubkey);
  const legacy = "33333333-3333-4333-8333-333333333333";
  const cases = [
    {
      id: "trial",
      name: "Huddle",
      tags: [["private"], ["ttl", "3600"]],
      hidden: false,
    },
    {
      id: legacy,
      name: `huddle-${legacy.slice(0, 8)}`,
      tags: [["private"], ["ttl", "60"]],
      hidden: true,
    },
    { id: "ordinary", name: "Huddle", tags: [["private"]], hidden: false },
    {
      id: "expiring",
      name: "Private project",
      tags: [["private"], ["ttl", "3600"]],
      hidden: false,
    },
    {
      id: "public",
      name: "Huddle",
      tags: [["public"], ["ttl", "3600"]],
      hidden: false,
    },
    {
      id: "invalid",
      name: "Huddle",
      tags: [["private"], ["ttl", "broken"]],
      hidden: false,
    },
  ];
  for (const item of cases) {
    discovery.accept(roster(relay, item.id, [viewer.pubkey]));
    discovery.accept(
      metadata(relay, item.id, item.name, 30, [["t", "stream"], ...item.tags]),
    );
    expect(discovery.get(item.id)?.huddle === true).toBe(item.hidden);
    // Presentation classification neither removes membership nor invents parent access.
    expect(discovery.authorized(item.id)).toBe(true);
    expect(discovery.get(item.id)?.parentChannelId).toBeUndefined();
  }
  const list = {
    ...h.list,
    channels: [...h.list.channels, ...discovery.channels()],
  };
  h.session.channels.list = () => list;
  render(h.view("alpha"));
  expect(
    await screen.findByRole("button", {
      name: "Private projectTemporary channel. Cleans up after 1 hour without activity.",
    }),
  ).toBeVisible();
  expect(
    screen.getAllByRole("button", {
      name: /^Huddle(?:Temporary channel\. Cleans up after 1 hour without activity\.)?$/,
    }),
  ).toHaveLength(4);
  expect(screen.queryByRole("button", { name: /^huddle-33333333/ })).toBeNull();
});

it("rejects a deferred header Create section after its navigation origin retires", async () => {
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
    }),
    available: true,
    write: vi.fn(async () => ({ sections: [], assignments: {} })),
    writeStar: vi.fn(async () => []),
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  const origin = new AbortController();
  const user = userEvent.setup();
  render(
    h.view(
      "alpha",
      <ChannelHeaderMenu
        channel={h.list.channels[0]}
        session={h.session}
        origin={origin.signal}
        trigger={createRef<HTMLButtonElement>()}
        openDetails={() => {}}
      />,
    ),
  );
  await user.click(screen.getByRole("button", { name: "Channel actions" }));
  await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
  const create = await screen.findByRole("menuitem", { name: "Create new…" });
  // Hold only the deferred handoff after the menu is ready, not a timing delay.
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  fireEvent.click(create);
  expect(frames.length).toBeGreaterThan(0);
  act(() => {
    origin.abort();
    for (const frame of frames.splice(0)) frame(0);
  });
  expect(
    screen.queryByRole("dialog", { name: "Move to new workspace" }),
  ).not.toBeInTheDocument();
  expect(preferences.queries.snapshot().data?.sections).toEqual([]);
  preferences.dispose();
});

it("offers only Copy link for a not-joined preview, keeping sidebar actions for a joined guest", async () => {
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
    }),
    available: true,
    write: vi.fn(async () => ({ sections: [], assignments: {} })),
    writeStar: vi.fn(async () => []),
    writeMute: vi.fn(async () => []),
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  // Read state that offers Mark as read/unread wherever the menu allows it.
  const sync = {
    capability: "frontier-sync",
    status: "reconciled",
    completeness: "snapshot",
  } as const;
  const snapshots = new Map<string, UnreadSnapshot>();
  h.session.unread = {
    ...h.session.unread,
    sync: () => sync,
    snapshot: (target) => {
      const key = JSON.stringify(target);
      const snapshot = snapshots.get(key) ?? {
        target,
        observedCount: 0,
        attentionCount: 0,
        manual: "none",
        coverage: "observed",
        freshness: "observed",
      };
      snapshots.set(key, snapshot);
      return snapshot;
    },
    subscribe: () => () => {},
  };
  const user = userEvent.setup();
  const header = (channel: ChannelSummary) =>
    h.view(
      "alpha",
      <ChannelHeaderMenu
        channel={channel}
        session={h.session}
        trigger={createRef<HTMLButtonElement>()}
        openDetails={() => {}}
      />,
    );
  // A public channel previewed from search: not in the roster, read-only.
  const preview: ChannelSummary = {
    id: "open",
    name: "open",
    channelType: "stream",
    visibility: "public",
    readOnly: true,
  };
  const mounted = render(header(preview));
  await user.click(screen.getByRole("button", { name: "Channel actions" }));
  expect(
    await screen.findByRole("menuitem", { name: "Copy link" }),
  ).toBeVisible();
  expect(
    screen.getByRole("menuitem", { name: "View channel details" }),
  ).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Move to" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Mute" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /^Mark as/ })).toBeNull();
  await user.keyboard("{Escape}");

  mounted.rerender(header({ ...preview, viewerRole: "guest" }));
  await user.click(screen.getByRole("button", { name: "Channel actions" }));
  expect(
    await screen.findByRole("menuitem", { name: "Move to" }),
  ).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Mute" })).toBeVisible();
  expect(
    screen.getByRole("menuitem", { name: "Mark as unread" }),
  ).toBeVisible();
  preferences.dispose();
});

it("gates all creation entry points while uncertain creation reconciles, preserving ordinary moves", async () => {
  const data = { sections: [], assignments: {}, starred: [], muted: [] };
  let finish!: (value: SidebarPreferences) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const read = new Promise<SidebarPreferences>((resolve) => {
    finish = resolve;
  });
  const preferences = createSidebarPreferencesStore({
    read: async () => data,
    readAfterWrite: () => {
      entered();
      return read;
    },
    available: true,
    write: vi.fn().mockRejectedValue(new Error("response lost")),
    writeStar: vi.fn(async () => []),
  });
  await preferences.queries.ensure();
  const creating = expect(
    preferences.queries.createSection({ id: "saved", name: "Saved" }),
  ).rejects.toThrow("response lost");
  try {
    await started;
    const h = fixture(preferences.queries);
    const user = userEvent.setup();
    render(h.view("alpha"));
    const row = await screen.findByRole("button", { name: "beta" });
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    expect(
      await screen.findByRole("menuitem", { name: "Create new…" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("menuitemradio", { name: "Favorites" }),
    ).not.toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      finish(data);
      await creating;
    });
    await waitFor(() =>
      expect(preferences.queries.sectionCreationWritable).toBe(true),
    );
  } finally {
    finish(data);
    await creating;
    preferences.dispose();
  }
});

it("clears only the removed section's collapsed intent after confirmation, never on cancel or failure", async () => {
  const user = userEvent.setup();
  const current: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: { beta: "work" },
    starred: [],
    muted: [],
  };
  let resolve!: (value: SidebarGroups) => void;
  const pending = new Promise<SidebarGroups>((yes) => {
    resolve = yes;
  });
  const remove = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockReturnValueOnce(pending);
  const preferences = createSidebarPreferencesStore({
    read: async () => current,
    available: true,
    write: async () => current,
    writeStar: async () => [],
    writeSort: async () => ({}),
    removeSection: remove,
  });
  try {
    await preferences.queries.ensure();
    const h = fixture(preferences.queries);
    const scope = h.snapshot.scope;
    assert.exists(scope);
    writeView(scope, "channel-sidebar", {
      collapsed: ["group:work", "dms"],
      scrollTop: 0,
      width: 287,
    });
    const mounted = render(h.view("alpha"));
    const open = async () => {
      await user.click(
        await screen.findByRole("button", { name: "More actions for Work" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Remove workspace" }),
      );
      return screen.getByRole("dialog", { name: "Remove Work?" });
    };
    let dialog = await open();
    expect(dialog).toHaveAccessibleDescription(
      "1 conversation will return to their default sections.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText("Work").closest("details"),
    ).not.toHaveAttribute("open");
    dialog = await open();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove workspace" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "offline",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    mounted.unmount();
    expect(readView(scope, "channel-sidebar", {})).toMatchObject({
      collapsed: ["group:work", "dms"],
      width: 287,
    });
    const retry = render(h.view("alpha"));
    dialog = await open();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove workspace" }),
    );
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
    expect(dialog).toBeVisible();
    expect(readView(scope, "channel-sidebar", {})).toMatchObject({
      collapsed: ["group:work", "dms"],
    });
    await act(async () => {
      resolve({ sections: [], assignments: {} });
      await pending;
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    retry.unmount();
    expect(readView(scope, "channel-sidebar", {})).toMatchObject({
      collapsed: ["dms"],
      width: 287,
    });
  } finally {
    resolve?.({ sections: [], assignments: {} });
    preferences.dispose();
  }
});
it("restores lifecycle focus to the active row while an inert copy is exiting", async () => {
  const h = fixture();
  const channel = h.list.channels[1];
  assert(channel);
  h.session.channelLifecycle = {
    ...h.session.channelLifecycle,
    available: true,
  };
  function Start() {
    const navigation = useChannelNavigation();
    return (
      <button
        type="button"
        onClick={() => {
          assert(channel);
          navigation?.openLifecycle(channel, "archive");
        }}
      >
        Start action
      </button>
    );
  }
  render(h.view("beta", <Start />));
  const active = await screen.findByRole("button", { name: "beta" });
  const leaving = active.cloneNode(true) as HTMLButtonElement;
  const retired = document.createElement("div");
  retired.setAttribute("inert", "");
  retired.append(leaving);
  active.before(retired);
  // Both copies have layout during popLayout exit; geometry alone is insufficient.
  const rects = [active.getBoundingClientRect()] as unknown as DOMRectList;
  vi.spyOn(active, "getClientRects").mockReturnValue(rects);
  vi.spyOn(leaving, "getClientRects").mockReturnValue(rects);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Start action" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Archive channel: beta",
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(active).toHaveFocus());
  expect(leaving).not.toHaveFocus();
});

it.each(["archive", "unarchive", "delete"] as const)(
  "%s completion preserves focus moved during pending work and retains required navigation",
  async (action) => {
    const h = fixture();
    const channel = h.list.channels[1];
    assert(channel);
    const origin = new AbortController();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const run = vi.fn(
      (_action: unknown, _id: string, _signal?: AbortSignal) => pending,
    );
    h.session.channelLifecycle = {
      ...h.session.channelLifecycle,
      available: true,
      run,
    };
    function StartAction() {
      const navigation = useChannelNavigation();
      return (
        <button
          type="button"
          onClick={(event) => {
            assert(channel);
            navigation?.openLifecycle(
              channel,
              action,
              event.currentTarget,
              origin.signal,
            );
          }}
        >
          Start action
        </button>
      );
    }
    render(
      h.view(
        "beta",
        <>
          <StartAction />
          <button type="button">Other control</button>
        </>,
      ),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Start action" }));
    await user.click(
      await screen.findByRole("button", {
        name:
          action === "delete"
            ? "Delete channel"
            : action === "archive"
              ? "Archive channel"
              : "Unarchive channel",
      }),
    );
    try {
      await screen.findByRole("dialog", {
        name:
          action === "delete"
            ? "Deleting channel…"
            : action === "archive"
              ? "Archiving channel…"
              : "Unarchiving channel…",
      });
      act(() => origin.abort());
      expect(run.mock.calls[0]?.[2]?.aborted).toBe(false);
      await user.click(screen.getByRole("button", { name: "Other control" }));
      expect(
        screen.getByRole("button", { name: "Other control" }),
      ).toHaveFocus();
    } finally {
      await act(async () => finish());
    }
    await screen.findByRole("dialog", {
      name:
        action === "delete"
          ? "Channel deleted: beta"
          : action === "archive"
            ? "Channel archived: beta"
            : "Channel unarchived: beta",
    });
    expect(screen.getByRole("button", { name: "Other control" })).toHaveFocus();
    if (action === "delete")
      expect(h.navigator.open).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "conversation", channelId: "gamma" }),
      );
    else expect(h.navigator.open).not.toHaveBeenCalled();
  },
);

function pendingLifecycle(
  action: "archive" | "delete" | "leave" | "hide",
  preferences?: Parameters<typeof fixture>[0],
  sidebarRows?: SidebarRows,
  unreadChannelId?: string,
) {
  const h = fixture(preferences, "ready", undefined, undefined, sidebarRows);
  if (unreadChannelId) {
    const unread = h.session.unread;
    const target = { kind: "channel" as const, channelId: unreadChannelId };
    const snapshot = {
      ...unread.snapshot(target),
      manual: "local-only" as const,
    };
    h.session.unread = {
      ...unread,
      snapshot: (target) =>
        target.kind === "channel" && target.channelId === unreadChannelId
          ? snapshot
          : unread.snapshot(target),
    };
  }
  const channel = h.list.channels[1];
  assert(channel);
  let finish!: () => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<void>((resolve, fail) => {
    finish = resolve;
    reject = fail;
  });
  const run = vi.fn(
    (_action: unknown, _id: string, _signal?: AbortSignal) => pending,
  );
  h.session.channelLifecycle = {
    ...h.session.channelLifecycle,
    available: true,
    run,
  };
  function Start() {
    const navigation = useChannelNavigation();
    return (
      <button
        type="button"
        onClick={() => {
          assert(channel);
          navigation?.openLifecycle(channel, action);
        }}
      >
        Start action
      </button>
    );
  }
  const view = (target = "beta", visible = true) =>
    h.view(target, <Start />, visible);
  const mounted = render(view());
  return {
    ...h,
    run,
    finish,
    reject,
    mounted,
    view,
    async start() {
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Start action" }));
      await user.click(
        screen.getByRole("button", {
          name: {
            archive: "Archive channel",
            delete: "Delete channel",
            leave: "Leave channel",
            hide: "Hide conversation",
          }[action],
        }),
      );
      await waitFor(() => expect(run).toHaveBeenCalledOnce());
    },
  };
}

it.each(["archive", "delete"] as const)(
  "submitted %s survives sidebar swaps without reopening confirmation",
  async (action) => {
    const h = pendingLifecycle(action);
    await h.start();
    try {
      h.mounted.rerender(h.view("beta", false));
      expect(h.run.mock.calls[0]?.[2]?.aborted).toBe(false);
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      expect(
        screen.getByRole("dialog", {
          name:
            action === "archive" ? "Archiving channel…" : "Deleting channel…",
        }),
      ).toBeVisible();
    } finally {
      await act(async () => h.finish());
    }
    await screen.findByRole("dialog", {
      name:
        action === "archive"
          ? "Channel archived: beta"
          : "Channel deleted: beta",
    });
    h.mounted.rerender(h.view("alpha"));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(h.navigator.open).not.toHaveBeenCalled();
  },
);

it.each(["delete", "leave", "hide"] as const)(
  "pending %s does not redirect a newer conversation",
  async (action) => {
    const h = pendingLifecycle(action);
    await h.start();
    try {
      h.mounted.rerender(h.view("gamma"));
    } finally {
      await act(async () => h.finish());
    }
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull(),
    );
    expect(h.navigator.open).not.toHaveBeenCalled();
  },
);

it("a failed lifecycle action releases its gate while keeping recovery visible", async () => {
  const h = pendingLifecycle("delete");
  await h.start();
  await act(async () =>
    h.reject(new Error("Refresh channels before trying again.")),
  );
  await screen.findByRole("dialog", { name: "Delete channel failed" });
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Start action" }));
  expect(screen.getByRole("dialog", { name: "Delete beta?" })).toBeVisible();
  expect(
    screen.getByText("Refresh channels before trying again."),
  ).toBeVisible();
  expect(h.run).toHaveBeenCalledOnce();
});

// Opening the sidebar's first row would scroll a long sidebar away from where
// the channel was; its neighbor is already in view.
it.each([
  {
    name: "host neighbor",
    before: [],
    after: [],
    reveal: false,
    replacement: false,
    next: "gamma",
  },
  {
    name: "hidden neighbor",
    before: ["gamma"],
    after: [],
    reveal: false,
    replacement: false,
    next: "alpha",
  },
  {
    name: "neighbor hidden while pending",
    before: [],
    after: ["gamma"],
    reveal: false,
    replacement: false,
    next: "alpha",
  },
  {
    name: "newly visible neighbor",
    before: ["gamma"],
    after: ["alpha"],
    reveal: true,
    replacement: false,
    next: "gamma",
  },
  {
    name: "no visible neighbor",
    before: ["gamma"],
    after: ["alpha"],
    reveal: false,
    replacement: false,
    next: undefined,
  },
  {
    name: "visible replacement",
    before: [],
    after: [],
    reveal: false,
    replacement: true,
    next: "gamma",
  },
])(
  "deleting the open channel uses its $name after the roster drops it",
  async ({ before, after, reveal, replacement, next }) => {
    const registry = rowRegistry({
      version: 1,
      id: "visibility",
      render: (row, Default) =>
        row.label.startsWith("hidden ") ? null : replacement &&
          row.id === "gamma" ? (
          <button type="button">Replacement gamma</button>
        ) : (
          Default
        ),
    });
    const h = pendingLifecycle("delete", undefined, registry);
    try {
      for (const id of before) h.publish(id, { name: `hidden ${id}` });
      await h.start();
      h.drop("beta");
      for (const id of after) h.publish(id, { name: `hidden ${id}` });
      if (reveal) h.publish("gamma", { name: "gamma" });
      for (const id of [...before, ...after]) {
        expect(
          screen.queryByRole("button", { name: `hidden ${id}` }),
        ).toBeNull();
      }
    } finally {
      await act(async () => h.finish());
    }
    await waitFor(() =>
      expect(h.navigator.open).toHaveBeenCalledWith(
        expect.objectContaining(
          next
            ? { kind: "conversation", channelId: next }
            : {
                kind: "page",
                pageId: "channels",
                route: { version: 1, params: "empty" },
              },
        ),
      ),
    );
    expect(h.navigator.open).toHaveBeenCalledOnce();
  },
);

it.each(["delete", "leave"] as const)(
  "%s skips a relocated plugin-hidden neighbor after the old placement exits",
  async (action) => {
    const registry = rowRegistry({
      version: 1,
      id: "placement-visibility",
      render: (row, Default) =>
        row.id === "gamma" && row.sectionKey === "group:work" ? null : Default,
    });
    let saved: SidebarPreferences = {
      sections: [{ id: "work", name: "Work", order: 0 }],
      assignments: { beta: "work" },
      starred: [],
      muted: [],
    };
    const preferences = createSidebarPreferencesStore({
      available: true,
      read: async () => saved,
    });
    await preferences.queries.ensure();
    const h = pendingLifecycle(action, preferences.queries, registry);
    try {
      const leaving = await screen.findByRole("button", { name: "gamma" });
      saved = { ...saved, assignments: { beta: "work", gamma: "work" } };
      await act(() => preferences.queries.refresh());
      await waitFor(() => expect(leaving).not.toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "gamma" })).toBeNull();
      await h.start();
      h.drop("beta");
    } finally {
      await act(async () => h.finish());
      preferences.dispose();
    }
    await waitFor(() =>
      expect(h.navigator.open).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "conversation", channelId: "alpha" }),
      ),
    );
    expect(h.navigator.open).toHaveBeenCalledOnce();
  },
);

it("deleting a custom-sorted channel opens its displayed neighbor after the roster drops it", async () => {
  const registry = rowRegistry({
    version: 1,
    id: "order",
    sortModes: [
      {
        id: "reverse",
        label: "Reverse name",
        compare: (a, b) => b.label.localeCompare(a.label),
      },
    ],
  });
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
      sort: { channels: "plugin:fixture0/order/reverse" },
    }),
  });
  await preferences.queries.ensure();
  const h = pendingLifecycle("delete", preferences.queries, registry);
  try {
    await h.start();
    expect(
      [...document.querySelectorAll("[data-channel-id]")].map((row) =>
        row.getAttribute("data-channel-id"),
      ),
    ).toEqual(["gamma", "beta", "alpha"]);
    h.drop("beta");
  } finally {
    await act(async () => h.finish());
    preferences.dispose();
  }
  await waitFor(() =>
    expect(h.navigator.open).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "conversation", channelId: "alpha" }),
    ),
  );
  expect(h.navigator.open).toHaveBeenCalledOnce();
});

it("deleting the only row in its section opens the nearest row below it", async () => {
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections: [{ id: "laptop", name: "Laptop", order: 0 }],
      assignments: { beta: "laptop" },
      starred: ["alpha"],
      muted: [],
    }),
    available: true,
    write: async () => ({ sections: [], assignments: {} }),
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  // Starred: alpha; Laptop: beta; Channels: gamma.
  const h = pendingLifecycle("delete", preferences.queries);
  await h.start();
  await act(async () => h.finish());
  await waitFor(() =>
    expect(h.navigator.open).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "conversation", channelId: "gamma" }),
    ),
  );
});

it("leaving a channel the viewer was removed from opens its displayed neighbor", async () => {
  const h = fixture();
  function Back() {
    const navigation = useChannelNavigation();
    return (
      <button
        type="button"
        onClick={() => navigation?.openSuccessor.current?.("beta")}
      >
        Back to channels
      </button>
    );
  }
  render(h.view("beta", <Back />));
  await screen.findByRole("button", { name: /^gamma/ });
  // Removal drops the open channel from the roster before anything else.
  h.drop("beta");
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Back to channels" }));
  expect(h.navigator.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: "conversation", channelId: "gamma" }),
  );
});

it("keeps a removed channel's neighbor through another channel's cancelled confirmation", async () => {
  const h = fixture();
  const alpha = h.list.channels[0];
  function Controls() {
    const navigation = useChannelNavigation();
    return (
      <>
        <button
          type="button"
          onClick={() => {
            assert(alpha?.id === "alpha");
            navigation?.openLifecycle(alpha, "archive");
          }}
        >
          Archive alpha
        </button>
        <button
          type="button"
          onClick={() => navigation?.openSuccessor.current?.("beta")}
        >
          Back to channels
        </button>
      </>
    );
  }
  render(h.view("beta", <Controls />));
  await screen.findByRole("button", { name: /^gamma/ });
  h.drop("beta");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Archive alpha" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Archive channel: alpha",
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Back to channels" }));
  expect(h.navigator.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: "conversation", channelId: "gamma" }),
  );
});

it("session teardown still aborts submitted lifecycle work", async () => {
  const h = pendingLifecycle("delete");
  await h.start();
  h.mounted.unmount();
  expect(h.run.mock.calls[0]?.[2]?.aborted).toBe(true);
  await act(async () => h.finish());
  expect(h.navigator.open).not.toHaveBeenCalled();
});

it("a replacement relay session cancels the previous submitted action", async () => {
  const h = pendingLifecycle("delete");
  await h.start();
  const replacement = fixture();
  h.mounted.rerender(replacement.view("alpha"));
  expect(h.run.mock.calls[0]?.[2]?.aborted).toBe(true);
  await act(async () => h.finish());
  expect(h.navigator.open).not.toHaveBeenCalled();
  expect(replacement.navigator.open).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("a sidebar remount does not resubmit or redirect pending work", async () => {
  const h = pendingLifecycle("delete");
  await h.start();
  try {
    h.mounted.rerender(h.view("beta", false));
    h.mounted.rerender(h.view("gamma"));
    expect(h.run.mock.calls[0]?.[2]?.aborted).toBe(false);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  } finally {
    await act(async () => h.finish());
  }
  await screen.findByRole("dialog", { name: "Channel deleted: beta" });
  expect(h.run).toHaveBeenCalledOnce();
  expect(h.navigator.open).not.toHaveBeenCalled();
});

// The actual mounted caller owns the Solo/Team visibility boundary.
it("keeps owned and unfiled shared Solo chats out of Team without removing access", async () => {
  const h = fixture();
  h.publish("beta", {
    channelType: "solo",
    private: true,
    creator: "a".repeat(64),
  });
  render(h.view("alpha", undefined, true));
  await screen.findByRole("button", { name: "gamma" });
  const team = screen
    .getByLabelText("Team", { selector: "summary" })
    .closest("[data-sidebar-section]");
  const solo = screen
    .getByLabelText("Solo", { selector: "summary" })
    .closest("[data-sidebar-section]");
  expect(solo).toContainElement(screen.getByRole("button", { name: "beta" }));
  expect(team).not.toContainElement(
    screen.getByRole("button", { name: "beta" }),
  );
  h.publish("beta", { creator: "b".repeat(64) });
  expect(solo).toContainElement(screen.getByRole("button", { name: "beta" }));
  expect(team).not.toContainElement(
    screen.getByRole("button", { name: "beta" }),
  );
  expect(
    h.session.channels.list().channels.find((channel) => channel.id === "beta"),
  ).toMatchObject({ channelType: "solo", creator: "b".repeat(64) });
  expect(h.navigator.open).not.toHaveBeenCalled();
});

it("moves a saved group from its menu, rolls back a failed save, and retries it", async () => {
  const data: SidebarPreferences = {
    sections: [
      { id: "work", name: "Work", order: 0 },
      { id: "later", name: "Later", order: 1 },
    ],
    assignments: { beta: "work" },
    starred: [],
    muted: [],
  };
  const order = vi
    .fn(async (ids: readonly string[]) => ({
      sections: data.sections,
      assignments: data.assignments,
      sectionOrder: ids,
    }))
    .mockRejectedValueOnce(new Error("offline"));
  const read = vi.fn(async () => data);
  const preferences = createSidebarPreferencesStore({
    read,
    available: true,
    write: async () => data,
    writeStar: async () => [],
    writeOrder: order,
  });
  await preferences.queries.ensure();
  const rows = [{ id: "c-row", label: "C item" }];
  const card: RegisteredSidebarCard = {
    ...sidebarRowsCard({
      version: 1,
      id: "c",
      title: "C",
      icon: "★",
      rows: { snapshot: () => rows, subscribe: () => () => {} },
      select: () => ({ version: 1, kind: "home" }),
    }),
    key: "example.plugin/c",
    pluginId: "example.plugin",
    revision: "one",
  };
  const cards = [card];
  const registry: SidebarSections = {
    version: 1,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
  };
  const h = fixture(
    preferences.queries,
    "ready",
    [{ id: "beta", name: "beta", channelType: "stream" }],
    registry,
  );
  const scope = h.snapshot.scope;
  assert.exists(scope);
  // A plugin card placed after Later stays there when moving Work fails.
  writeView(scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [
      "group:work",
      "group:later",
      "plugin:example.plugin/c",
      "channels",
    ],
    scrollTop: 0,
  });
  const user = userEvent.setup();
  const groups = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-sidebar-section^="group:"]',
      ),
    ].map((section) => section.dataset.sidebarSection);
  const sidebarKeys = () =>
    [...document.querySelectorAll<HTMLElement>("[data-sidebar-section]")].map(
      (section) => section.dataset.sidebarSection,
    );
  try {
    render(h.view("beta"));
    await waitFor(() =>
      expect(groups()).toEqual(["group:work", "group:later"]),
    );
    await user.click(
      screen.getByRole("button", { name: "More actions for Work" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Move down" }),
    );
    expect(
      await screen.findByText("Couldn’t save the move for Work. offline"),
    ).toBeVisible();
    expect(groups()).toEqual(["group:work", "group:later"]);
    const keys = sidebarKeys();
    expect(keys.slice(keys.indexOf("group:work"))).toEqual([
      "group:work",
      "group:later",
      "plugin:example.plugin/c",
      "channels",
      "dms",
    ]);
    read.mockRejectedValueOnce(new Error("refresh failed"));
    await act(() => preferences.queries.refresh());
    const retry = screen.getByRole("button", { name: "Retry move" });
    expect(retry).toBeDisabled();
    expect(
      screen.getByText(
        "Refresh saved sidebar preferences before retrying this move.",
      ),
    ).toBeVisible();
    await act(() => preferences.queries.refresh());
    expect(retry).toBeEnabled();
    expect(
      screen.queryByText(
        "Refresh saved sidebar preferences before retrying this move.",
      ),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry move" }));
    await waitFor(() =>
      expect(groups()).toEqual(["group:later", "group:work"]),
    );
    expect(order).toHaveBeenLastCalledWith(
      [
        "pages",
        "solo",
        "starred",
        "group:later",
        "group:work",
        "channels",
        "dms",
      ],
      expect.any(AbortSignal),
    );
    expect(screen.queryByRole("button", { name: "Retry move" })).toBeNull();
    expect(
      document.querySelector('[data-sidebar-section="group:work"]'),
    ).toContainElement(screen.getByRole("button", { name: "beta" }));
  } finally {
    preferences.dispose();
  }
});

it.each(["star", "section", "unfiled"])(
  "lists a shared chat with the viewer's chats, never under Team (%s)",
  async (placement) => {
    const data = {
      sections: [{ id: "work", name: "Work", order: 0 }],
      assignments: placement === "section" ? { beta: "work" } : {},
      starred: placement === "star" ? ["beta"] : [],
      muted: [],
    };
    const store = createSidebarPreferencesStore({
      available: true,
      read: async () => data,
      write: async () => data,
    });
    await store.queries.ensure();
    const h = fixture(store.queries, "ready", [
      {
        id: "beta",
        name: "Shared work",
        channelType: "solo",
        private: true,
        creator: "b".repeat(64),
      },
      { id: "alpha", name: "Team channel", channelType: "stream" },
    ]);
    render(h.view("alpha"));
    await screen.findByRole("button", { name: "Team channel" });
    const rows = screen.getAllByRole("button", { name: "Shared work" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.closest("[data-sidebar-section]")).toHaveAttribute(
      "data-sidebar-section",
      placement === "star"
        ? "starred"
        : placement === "section"
          ? "group:work"
          : "solo",
    );
  },
);

it("opening a shared chat lists it once, with the viewer's chats", async () => {
  const h = fixture();
  h.publish("beta", {
    channelType: "solo",
    private: true,
    creator: "b".repeat(64),
  });
  const view = render(h.view("alpha"));
  await screen.findByRole("button", { name: "gamma" });
  view.rerender(h.view("beta"));
  const rows = await screen.findAllByRole("button", { name: "beta" });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.closest("[data-sidebar-section]")).toHaveAttribute(
    "data-sidebar-section",
    "solo",
  );
});
it("promotes exactly the Bestie DM, restores prior local removal, and releases it on replacement, deletion and plugin disable", async () => {
  const viewer = "a".repeat(64),
    pollen = "b".repeat(64),
    fizz = "c".repeat(64);
  const h = fixture(undefined, "ready", [
    {
      id: "pollen-dm",
      name: "Pollen DM",
      channelType: "dm",
      members: [viewer, pollen],
    },
    {
      id: "fizz-dm",
      name: "Fizz DM",
      channelType: "dm",
      members: [viewer, fizz],
    },
    {
      id: "group-dm",
      name: "Group DM",
      channelType: "dm",
      members: [viewer, pollen, fizz],
    },
    {
      id: "namesake",
      name: "Pollen namesake",
      channelType: "dm",
      members: [viewer, "d".repeat(64)],
    },
  ]);
  const library = createAgentLibrary(async () => ({
    definitions: [],
    identities: [],
  }));
  const native = localAgentsFixture([
    {
      pubkey: pollen,
      name: "Pollen",
      owner: viewer,
      relayUrl: "wss://relay.test",
    },
    { pubkey: fizz, name: "Fizz", owner: viewer, relayUrl: "wss://relay.test" },
  ]);
  const lifetime = new AbortController();
  const choices = createAgentChoices({
    scope: h.session.scope,
    library: library.queries,
    native,
    signal: lifetime.signal,
  });
  await choices.refresh();
  h.session.agentChoices = choices;
  const page: RegisteredPage = {
    id: "bestie",
    key: "buzz.bestie/bestie",
    pluginId: "buzz.bestie",
    revision: "bundled",
    title: "Bestie",
    primary: true,
    component: () => null,
  };
  const relay: RelayData = {
    snapshot: () => h.snapshot,
    subscribe: () => () => {},
    retry() {},
    tryAgain() {},
    disconnect() {},
    async clearCache() {},
  };
  const tree = (enabled = true) => (
    <BestieNavigationProvider pages={enabled ? [page] : []} relay={relay}>
      {h.view(
        "other-page",
        <PageNavigation
          pages={enabled ? [page] : []}
          selected={page.key}
          onSelect={() => {}}
        />,
      )}
    </BestieNavigationProvider>
  );
  const row = (id: string) =>
    document.querySelector(`[data-channel-id="${id}"]`);
  const scope = h.session.scope;
  // Previously removed locally, not a relay Hide or an authorization change.
  writeView(scope, "hidden-dms", [
    { id: "pollen-dm", baseline: null, knownIds: [] },
  ]);
  setDefaultAgent(scope, pollen);
  try {
    const view = render(tree(), { reactStrictMode: true });
    await screen.findByRole("button", { name: "Pollen" });
    await waitFor(() => expect(row("fizz-dm")).not.toBeNull());
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    expect(row("group-dm")).not.toBeNull();
    expect(row("namesake")).not.toBeNull();
    await waitFor(() => expect(readView(scope, "hidden-dms", [])).toEqual([]));

    act(() => {
      setDefaultAgent(scope, fizz);
    });
    await screen.findByRole("button", { name: "Fizz" });
    expect(row("pollen-dm")).not.toBeNull();
    // Promotion immediately removes the DM from accessible navigation; its
    // inert exit copy must also leave the DOM when the fade completes.
    expect(screen.queryByRole("button", { name: "Fizz DM" })).toBeNull();
    await waitFor(() => expect(row("fizz-dm")).toBeNull());
    act(() => {
      forgetDefaultAgent(fizz);
    });
    expect(
      screen.getByRole("button", { name: "Create an agent" }),
    ).toBeInTheDocument();
    expect(row("fizz-dm")).not.toBeNull();

    act(() => {
      setDefaultAgent(scope, pollen);
    });
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    view.unmount();
    const reopened = render(tree(), { reactStrictMode: true });
    await waitFor(() => expect(row("fizz-dm")).not.toBeNull());
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    reopened.rerender(tree(false));
    expect(row("pollen-dm")).not.toBeNull();
    reopened.rerender(tree());
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    // A retained name is not enough to suppress a conversation whose exact
    // membership or chosen-agent eligibility is no longer established.
    h.publish("pollen-dm", { members: [viewer, pollen, fizz] });
    expect(row("pollen-dm")).not.toBeNull();
    h.publish("pollen-dm", { members: [viewer, pollen] });
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    // Source failure removes its candidates but does not release an explicit
    // account choice whose exact verified DM still exists.
    act(() => {
      native.set({ status: "error", agents: [], error: "Agents unavailable" });
    });
    await waitFor(() => expect(row("pollen-dm")).toBeNull());
    expect(screen.getByRole("button", { name: "Bestie" })).toBeInTheDocument();
    // A settled successful inventory proving the saved agent is gone releases it.
    act(() => {
      native.set({ status: "ready", agents: [] });
    });
    expect(row("pollen-dm")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Bestie" })).toBeInTheDocument();
    expect(h.session.channels.list().channels).toHaveLength(4);
    expect(readView(scope, "hidden-dms", [])).toEqual([]);
  } finally {
    lifetime.abort();
    library.dispose();
  }
});

function rowRegistry(...values: SidebarRowContribution[]) {
  const registered: readonly RegisteredSidebarRows[] = values.map(
    (value, index) => ({
      ...value,
      key: `fixture${index}/${value.id}`,
      pluginId: `fixture${index}`,
      revision: "one",
    }),
  );
  let entries = registered;
  const listeners = new Set<() => void>();
  return {
    version: 1 as const,
    snapshot: () => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    register: () => {},
    disable() {
      entries = [];
      for (const listener of listeners) listener();
    },
    enable() {
      entries = registered;
      for (const listener of listeners) listener();
    },
  };
}

it.each([
  "active",
  "failed",
  "budget",
  "built-in",
  "registered",
  "unrelated-mode",
  "mixed-sections",
] as const)(
  "keeps cold saved sorting stable through plugin startup: %s",
  async (outcome) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const root = new Context();
    let release!: () => void;
    const loading = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const loadingStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const registeredPlugin =
      outcome === "registered"
        ? "delayed.rows"
        : outcome === "unrelated-mode"
          ? "unrelated.plugin"
          : undefined;
    const runtime = new PluginRuntime(root, async (plugin) => {
      if (plugin.manifest.id !== registeredPlugin) {
        started();
        await loading;
      }
      if (plugin.manifest.id === "unrelated.plugin" && outcome === "registered")
        return { apply() {} };
      if (outcome === "failed") throw new Error("Plugin unavailable");
      return {
        apply(ctx) {
          ctx.reflect.get("sidebarRows")?.register({
            version: 1,
            id: "order",
            sortModes: [
              {
                id: "reverse",
                label: "Reverse name",
                compare: (a: SidebarRow, b: SidebarRow) =>
                  b.label.localeCompare(a.label),
              },
            ],
          });
        },
      };
    });
    const registry = new SidebarRowsService(root);
    const registered = registeredPlugin
      ? new Promise<void>((resolve) => {
          const unsubscribe = runtime.subscribe(() => {
            if (runtime.snapshot()[registeredPlugin]?.status !== "active")
              return;
            unsubscribe();
            resolve();
          });
        })
      : Promise.resolve();
    const pendingPlugin =
      outcome === "registered" ? "unrelated.plugin" : "delayed.rows";
    const prefs = createSidebarPreferencesStore({
      available: true,
      read: async () => ({
        sections: [],
        assignments: {},
        starred: [],
        muted: [],
        sort: {
          channels:
            outcome === "built-in"
              ? "alpha"
              : "plugin:delayed.rows/order/reverse",
          ...(outcome === "mixed-sections" ? { dms: "alpha" as const } : {}),
        },
      }),
    });
    const order = () =>
      [
        ...document.querySelectorAll(
          '[data-sidebar-section="channels"] [data-channel-id]',
        ),
      ].map((row) => row.getAttribute("data-channel-id"));
    try {
      runtime.reconcile(
        ["delayed.rows", ...(registeredPlugin ? ["unrelated.plugin"] : [])].map(
          (id) => ({
            manifest: { id, name: id, apiVersion: 1 },
            source: "external" as const,
            revision: "one",
            enabled: true,
            previous: null,
            reloadable: true,
            error: null,
          }),
        ),
      );
      await loadingStarted;
      await registered;
      await prefs.queries.ensure();
      const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
      await act(async () => {
        render(h.view("alpha"));
      });
      expect(runtime.snapshot()[pendingPlugin]?.status).toBe("starting");
      if (outcome === "built-in") {
        expect(order()).toEqual(["alpha", "beta", "gamma"]);
      } else if (outcome === "registered") {
        expect(order()).toEqual(["gamma", "beta", "alpha"]);
        expect(screen.queryByText("Loading your sidebar…")).toBeNull();
      } else {
        expect(order()).toEqual([]);
        expect(screen.getByText("Loading your sidebar…")).toBeVisible();
      }
      if (outcome === "budget") {
        await act(() =>
          vi.advanceTimersByTimeAsync(SIDEBAR_REVEAL_BUDGET_MS - 1),
        );
        expect(order()).toEqual([]);
        await act(() => vi.advanceTimersByTimeAsync(1));
        expect(order()).toEqual(["alpha", "beta", "gamma"]);
        expect(
          screen.getByRole("complementary", { name: "Sidebar" }),
        ).not.toHaveAttribute("aria-busy", "true");
        expect(
          screen.getByRole("complementary", { name: "Sidebar" }),
        ).not.toHaveAttribute("data-buzz-launch-pending");
      }
      const finished = new Promise<void>((resolve) => {
        const unsubscribe = runtime.subscribe(() => {
          if (runtime.snapshot()[pendingPlugin]?.status === "starting") return;
          unsubscribe();
          resolve();
        });
      });
      await act(async () => {
        release();
        await finished;
      });
      await act(() => vi.runOnlyPendingTimersAsync());
      expect(order()).toEqual(
        outcome === "failed" || outcome === "built-in"
          ? ["alpha", "beta", "gamma"]
          : ["gamma", "beta", "alpha"],
      );
      expect(screen.queryByText("Loading your sidebar…")).toBeNull();
      expect(
        screen.getByRole("complementary", { name: "Sidebar" }),
      ).not.toHaveAttribute("aria-busy", "true");
    } finally {
      cleanup();
      release();
      prefs.dispose();
      await runtime.dispose();
      await root.fiber.dispose();
      vi.useRealTimers();
    }
  },
);

it("reveals an unavailable saved sort when configuration settles and stays settled during later startup", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const root = new Context();
  let configuring = true;
  let release!: () => void;
  const loading = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const loadingStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  const runtime = new PluginRuntime(
    root,
    async () => {
      started();
      await loading;
      return { apply() {} };
    },
    undefined,
    () => configuring,
  );
  const registry = new SidebarRowsService(root);
  const prefs = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
      sort: { channels: "plugin:disabled.rows/order/reverse" },
    }),
  });
  try {
    await prefs.queries.ensure();
    const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
    await act(async () => {
      render(h.view("alpha"));
    });
    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    expect(screen.getByText("Loading your sidebar…")).toBeVisible();
    expect(screen.queryByRole("button", { name: "alpha" })).toBeNull();

    await act(async () => {
      configuring = false;
      runtime.reconcile([]);
    });
    expect(screen.getByRole("button", { name: "alpha" })).toBeVisible();
    expect(screen.queryByText("Loading your sidebar…")).toBeNull();
    expect(sidebar).not.toHaveAttribute("aria-busy", "true");
    expect(sidebar).not.toHaveAttribute("data-buzz-launch-pending");

    await act(async () => {
      runtime.reconcile([
        {
          manifest: {
            id: "unrelated.plugin",
            name: "Unrelated",
            apiVersion: 1,
          },
          source: "external",
          revision: "one",
          enabled: true,
          previous: null,
          reloadable: true,
          error: null,
        },
      ]);
      await loadingStarted;
    });
    expect(runtime.snapshot()["unrelated.plugin"]?.status).toBe("starting");
    expect(sidebar).not.toHaveAttribute("aria-busy", "true");
    expect(sidebar).not.toHaveAttribute("data-buzz-launch-pending");
    expect(screen.getByRole("button", { name: "alpha" })).toBeVisible();
    expect(prefs.queries.snapshot().data?.sort?.channels).toBe(
      "plugin:disabled.rows/order/reverse",
    );

    const finished = new Promise<void>((resolve) => {
      const unsubscribe = runtime.subscribe(() => {
        if (runtime.snapshot()["unrelated.plugin"]?.status === "starting")
          return;
        unsubscribe();
        resolve();
      });
    });
    await act(async () => {
      release();
      await finished;
    });
    expect(runtime.snapshot()["unrelated.plugin"]?.status).toBe("active");
    expect(sidebar).not.toHaveAttribute("aria-busy", "true");
    expect(sidebar).not.toHaveAttribute("data-buzz-launch-pending");
  } finally {
    cleanup();
    release();
    prefs.dispose();
    await runtime.dispose();
    await root.fiber.dispose();
    vi.useRealTimers();
  }
});

it("restores focus to the row when its menu closes", async () => {
  const user = userEvent.setup();
  const h = fixture();
  render(h.view("alpha"));
  const gamma = await screen.findByRole("button", { name: "gamma" });
  const beta = screen.getByRole("button", { name: "beta" });
  beta.focus();
  fireEvent.keyDown(beta, { key: "ContextMenu" });
  const copyLink = await screen.findByRole("menuitem", { name: "Copy link" });
  copyLink.focus();
  expect(copyLink).toHaveFocus();
  fireEvent.keyDown(copyLink, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("menu", { name: "Actions for beta" })).toBeNull(),
  );
  await waitFor(() => expect(beta).toHaveFocus());

  const actionsButton = screen.getByRole("button", {
    name: "Actions for beta",
  });
  expect(actionsButton).toHaveAttribute("aria-expanded", "false");

  const enabledItems = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole("menuitem")
      .filter((item) => item.getAttribute("aria-disabled") !== "true");

  // Enter, Space, and ArrowDown focus the first enabled item; Escape returns to the row.
  for (const key of ["{Enter}", " ", "{ArrowDown}"]) {
    actionsButton.focus();
    await user.keyboard(key);
    const menu = await screen.findByRole("menu", { name: "Actions for beta" });
    expect(actionsButton).toHaveAttribute("aria-expanded", "true");
    const first = enabledItems(menu)[0];
    expect(first).toBeDefined();
    await waitFor(() => expect(first).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("menu", { name: "Actions for beta" }),
      ).toBeNull(),
    );
    expect(actionsButton).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(beta).toHaveFocus());
  }

  // ArrowUp focuses the last enabled item; Tab closes the menu and hands focus to the next row.
  actionsButton.focus();
  await user.keyboard("{ArrowUp}");
  const menu = await screen.findByRole("menu", { name: "Actions for beta" });
  const last = enabledItems(menu).at(-1);
  expect(last).toBeDefined();
  await waitFor(() => expect(last).toHaveFocus());
  await user.tab();
  await waitFor(() =>
    expect(screen.queryByRole("menu", { name: "Actions for beta" })).toBeNull(),
  );
  expect(actionsButton).toHaveAttribute("aria-expanded", "false");
  await waitFor(() => expect(gamma).toHaveFocus());
});

it("tells row renderers and sort modes which row is open", async () => {
  const seen = new Map<string, boolean>();
  const registry = rowRegistry({
    version: 1,
    id: "order",
    render: (row, Default) => {
      seen.set(row.id, row.selected);
      return Default;
    },
    sortModes: [
      {
        id: "open-first",
        label: "Open first",
        compare: (a, b) =>
          Number(b.selected) - Number(a.selected) ||
          a.label.localeCompare(b.label),
      },
    ],
  });
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
      sort: { channels: "plugin:fixture0/order/open-first" },
    }),
  });
  await preferences.queries.ensure();
  const h = fixture(
    preferences.queries,
    "ready",
    undefined,
    undefined,
    registry,
  );
  const order = () =>
    [...document.querySelectorAll("[data-channel-id]")].map((row) =>
      row.getAttribute("data-channel-id"),
    );
  const mounted = render(h.view("gamma"));
  await waitFor(() => expect(order()).toEqual(["gamma", "alpha", "beta"]));
  expect(Object.fromEntries(seen)).toEqual({
    alpha: false,
    beta: false,
    gamma: true,
  });
  mounted.rerender(h.view("beta"));
  await waitFor(() => expect(order()).toEqual(["beta", "alpha", "gamma"]));
  expect(seen.get("beta")).toBe(true);
  expect(seen.get("gamma")).toBe(false);
  preferences.dispose();
});

it("decorates live host rows and closes menus only when their row is hidden", async () => {
  const registry = rowRegistry({
    version: 1,
    id: "decorate",
    render: (row, Default) =>
      row.channel.lastActivityAt === 1 ? null : row.id === "beta" ? (
        <div data-decoration="beta">
          {Default}
          <span>Plugin detail</span>
        </div>
      ) : (
        Default
      ),
  });
  const h = fixture(undefined, "ready", undefined, undefined, registry);
  render(h.view("beta"));
  const beta = await screen.findByRole("button", { name: "beta" });
  expect(beta).toHaveAttribute("aria-current", "page");
  expect(beta.closest("[data-decoration]")).toHaveTextContent("Plugin detail");
  expect(
    screen.getByRole("button", { name: "alpha" }).closest("[data-decoration]"),
  ).toBeNull();
  beta.focus();
  expect(beta).toHaveFocus();
  fireEvent.click(beta);
  expect(h.navigator.open).toHaveBeenCalled();
  fireEvent.keyDown(beta, { key: "ContextMenu" });
  const copyLink = await screen.findByRole("menuitem", { name: "Copy link" });
  copyLink.focus();
  expect(copyLink).toHaveFocus();

  h.publish("alpha", { lastActivityAt: 1 });
  expect(screen.queryByRole("button", { name: "alpha" })).toBeNull();
  expect(screen.getByRole("menu", { name: "Actions for beta" })).toBeVisible();
  expect(copyLink).toHaveFocus();

  h.publish("beta", { lastActivityAt: 1 });
  expect(screen.queryByRole("button", { name: "beta" })).toBeNull();
  await waitFor(() =>
    expect(screen.queryByRole("menu", { name: "Actions for beta" })).toBeNull(),
  );
  await waitFor(() =>
    expect(
      screen.getByLabelText("Team", { selector: "summary" }),
    ).toHaveFocus(),
  );

  h.publish("beta", { lastActivityAt: 0 });
  expect(await screen.findByRole("button", { name: "beta" })).toBeVisible();
  expect(screen.queryByRole("menu", { name: "Actions for beta" })).toBeNull();
});

it.each(["enable", "disable"] as const)(
  "preserves host row identity and focus on renderer %s",
  async (transition) => {
    const registry = rowRegistry({
      version: 1,
      id: "unchanged",
      render: (_, Default) => Default,
    });
    if (transition === "enable") registry.disable();
    const h = fixture(undefined, "ready", undefined, undefined, registry);
    render(h.view("alpha"));
    const alpha = await screen.findByRole("button", { name: "alpha" });
    alpha.focus();
    expect(alpha).toHaveFocus();

    act(() => registry[transition]());

    expect(screen.getByRole("button", { name: "alpha" })).toBe(alpha);
    expect(alpha).toHaveFocus();
  },
);

it.each([
  {
    focused: "alpha",
    hidden: ["alpha"],
    destination: "beta",
    activate: true,
  },
  { focused: "beta", hidden: ["beta"], destination: "gamma" },
  { focused: "gamma", hidden: ["gamma"], destination: "beta" },
  {
    focused: "beta",
    hidden: ["alpha", "beta", "gamma"],
    destination: "Team",
  },
  {
    focused: "beta",
    hidden: ["beta"],
    destination: "alpha",
    moveFocus: true,
  },
])(
  "recovers focus from plugin-hidden $focused to $destination (hidden: $hidden)",
  async ({ focused, hidden, destination, moveFocus, activate }) => {
    const registry = rowRegistry({
      version: 1,
      id: "live-hide",
      render: (row, Default) => {
        if (activate)
          return hidden.includes(row.id) ? null : <div>{Default}</div>;
        return row.channel.lastActivityAt === 1 ? null : Default;
      },
    });
    if (activate) registry.disable();
    const h = fixture(undefined, "ready", undefined, undefined, registry);
    render(h.view("alpha"));
    const row = await screen.findByRole("button", { name: focused });
    row.focus();
    expect(row).toHaveFocus();

    await act(async () => {
      if (activate) registry.enable();
      else for (const id of hidden) h.publish(id, { lastActivityAt: 1 });
      if (moveFocus) screen.getByRole("button", { name: "alpha" }).focus();
    });

    expect(screen.queryByRole("button", { name: focused })).toBeNull();
    const target =
      destination === "Team"
        ? screen.getByLabelText("Team", { selector: "summary" })
        : screen.getByRole("button", { name: destination });
    expect(target).toHaveFocus();
  },
);

it.each([
  { change: "star", collapsed: false },
  { change: "assignment", collapsed: true },
])(
  "recovers focus after external $change relocation (collapsed: $collapsed)",
  async ({ change, collapsed }) => {
    let saved: SidebarPreferences = {
      sections: [{ id: "work", name: "Work", order: 0 }],
      assignments: {},
      starred: [],
      muted: [],
    };
    const preferences = createSidebarPreferencesStore({
      available: true,
      read: async () => saved,
    });
    await preferences.queries.ensure();
    const h = fixture(preferences.queries);
    try {
      const sectionKey = change === "star" ? "starred" : "group:work";
      if (collapsed)
        writeView(h.session.scope, "channel-sidebar", {
          collapsed: [sectionKey],
          scrollTop: 0,
        });
      const mounted = render(h.view("alpha"));
      const beta = await screen.findByRole("button", { name: "beta" });
      beta.focus();
      expect(beta).toHaveFocus();

      saved = {
        ...saved,
        ...(change === "star"
          ? { starred: ["beta"] }
          : { assignments: { beta: "work" } }),
      };
      await act(() => preferences.queries.refresh());

      const relocated = mounted.container.querySelector(
        'button[data-channel-id="beta"]',
      );
      expect(relocated?.closest("[data-sidebar-section]")).toHaveAttribute(
        "data-sidebar-section",
        sectionKey,
      );
      if (collapsed) {
        expect(relocated?.closest("[hidden][inert]")).not.toBeNull();
        expect(screen.getByRole("button", { name: "gamma" })).toHaveFocus();
      } else expect(relocated).toHaveFocus();
    } finally {
      preferences.dispose();
    }
  },
);

it("can replace or hide a chosen row without changing its siblings", async () => {
  const registry = rowRegistry({
    version: 1,
    id: "replace",
    render: (row, Default) =>
      row.id === "beta" ? (
        <span>Replacement animation</span>
      ) : row.id === "gamma" ? null : (
        Default
      ),
  });
  const h = fixture(undefined, "ready", undefined, undefined, registry);
  render(h.view("alpha"));
  expect(await screen.findByText("Replacement animation")).toBeVisible();
  expect(screen.queryByRole("button", { name: "beta" })).toBeNull();
  expect(screen.queryByRole("button", { name: "gamma" })).toBeNull();
  expect(screen.getByRole("button", { name: "alpha" })).toBeVisible();
  act(() => registry.disable());
  expect(await screen.findByRole("button", { name: "beta" })).toBeVisible();
  expect(screen.getByRole("button", { name: "gamma" })).toBeVisible();
  expect(screen.queryByText("Replacement animation")).toBeNull();
});

it.each(["enable", "disable", "update"] as const)(
  "contains a hook-calling row callback on %s without losing the sidebar",
  async (transition) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const registry = rowRegistry({
      version: 1,
      id: "hook-callback",
      render: function useBrokenRow(row, Default) {
        if (row.id !== "beta" || row.channel.lastActivityAt === 1)
          return Default;
        // biome-ignore lint/correctness/useHookAtTopLevel: Exercise a plugin violating the callback contract.
        const [detail] = useState("Plugin detail");
        return (
          <div>
            {Default}
            <span>{detail}</span>
          </div>
        );
      },
    });
    if (transition === "enable") registry.disable();
    try {
      const h = fixture(undefined, "ready", undefined, undefined, registry);
      render(h.view("beta"));
      const alpha = await screen.findByRole("button", { name: "alpha" });
      expect(screen.getByRole("button", { name: "beta" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      if (transition === "update") h.publish("beta", { lastActivityAt: 1 });
      else act(() => registry[transition]());
      expect(screen.getByRole("button", { name: "beta" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.getByRole("button", { name: "alpha" })).toBe(alpha);
      expect(screen.getByRole("button", { name: "gamma" })).toBeVisible();
      expect(screen.queryByText("Plugin detail")).toBeNull();
    } finally {
      error.mockRestore();
    }
  },
);

function BrokenRow(): never {
  throw new Error("broken child");
}

it.each(["callback", "child", "invalid"] as const)(
  "falls back to the live host row for a %s failure only",
  async (failure) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const registry = rowRegistry({
      version: 1,
      id: "broken",
      render: (row, Default) => {
        if (row.id !== "beta")
          return <div data-decoration="healthy">{Default}</div>;
        if (row.channel.lastActivityAt === 1)
          return <div data-decoration="recovered">{Default}</div>;
        if (failure === "callback") throw new Error("broken callback");
        return failure === "child" ? <BrokenRow /> : ({} as never);
      },
    });
    try {
      const h = fixture(undefined, "ready", undefined, undefined, registry);
      render(h.view("beta"));
      const beta = await screen.findByRole("button", { name: "beta" });
      expect(beta).toHaveAttribute("aria-current", "page");
      expect(beta.closest("[data-decoration]")).toBeNull();
      expect(
        screen
          .getByRole("button", { name: "alpha" })
          .closest("[data-decoration]"),
      ).not.toBeNull();
      expect(screen.getByRole("button", { name: "gamma" })).toBeVisible();
      beta.focus();
      h.publish("beta", { lastActivityAt: 2 });
      if (failure !== "child") {
        expect(screen.getByRole("button", { name: "beta" })).toBe(beta);
        expect(beta).toHaveFocus();
      }
      h.publish("beta", { lastActivityAt: 1 });
      expect(
        screen
          .getByRole("button", { name: "beta" })
          .closest("[data-decoration]"),
      ).toHaveAttribute("data-decoration", "recovered");

      screen.getByRole("button", { name: "beta" }).focus();
      await act(async () => h.publish("beta", { lastActivityAt: 3 }));
      const fallback = screen.getByRole("button", { name: "beta" });
      expect(fallback.closest("[data-decoration]")).toBeNull();
      expect(fallback).toHaveFocus();

      await act(async () => h.publish("beta", { lastActivityAt: 1 }));
      screen.getByRole("button", { name: "beta" }).focus();
      const alpha = screen.getByRole("button", { name: "alpha" });
      await act(async () => {
        h.publish("beta", { lastActivityAt: 4 });
        alpha.focus();
      });
      expect(alpha).toHaveFocus();
    } finally {
      error.mockRestore();
    }
  },
);

it("composes two plugins around the preceding result", async () => {
  const registry = rowRegistry(
    {
      version: 1,
      id: "first",
      render: (_, Default) => <div data-layer="inner">{Default}</div>,
    },
    {
      version: 1,
      id: "second",
      render: (_, Default) => <div data-layer="outer">{Default}</div>,
    },
  );
  const h = fixture(undefined, "ready", undefined, undefined, registry);
  render(h.view("alpha"));
  const alpha = await screen.findByRole("button", { name: "alpha" });
  expect(alpha.closest('[data-layer="inner"]')?.parentElement).toHaveAttribute(
    "data-layer",
    "outer",
  );
});

it.each([
  { sectionKey: "channels", preferenceKey: "channels", label: "Team" },
  { sectionKey: "group:work", preferenceKey: "section:work", label: "Work" },
])(
  "persists a plugin sort for $sectionKey across disable and re-enable",
  async ({ sectionKey, preferenceKey, label }) => {
    const registry = rowRegistry({
      version: 1,
      id: "order",
      sortModes: [
        {
          id: "reverse",
          label: "Reverse name",
          compare: (a, b) => b.label.localeCompare(a.label),
        },
      ],
    });
    let sort: Record<string, SidebarSortMode> = {};
    const writeSort = vi.fn(async (key: string, mode: SidebarSortMode) => {
      sort = { ...sort, [key]: mode };
      return sort;
    });
    const prefs = createSidebarPreferencesStore({
      available: true,
      read: async () => ({
        sections:
          sectionKey === "channels"
            ? []
            : [{ id: "work", name: "Work", order: 0 }],
        assignments:
          sectionKey === "channels"
            ? {}
            : { alpha: "work", beta: "work", gamma: "work" },
        starred: [],
        muted: [],
        sort,
      }),
      writeSort,
    });
    const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
    const user = userEvent.setup();
    try {
      const mounted = render(h.view("alpha"));
      await screen.findByRole("button", { name: "gamma" });
      const order = () =>
        [
          ...document.querySelectorAll(
            `[data-sidebar-section="${sectionKey}"] [data-channel-id]`,
          ),
        ].map((el) => el.getAttribute("data-channel-id"));
      expect(order()).toEqual(["alpha", "beta", "gamma"]);
      await chooseView(user, label, "Reverse name");
      await waitFor(() => expect(order()).toEqual(["gamma", "beta", "alpha"]));
      expect(writeSort).toHaveBeenCalledWith(
        preferenceKey,
        "plugin:fixture0/order/reverse",
        sectionKey === "channels" ? [] : ["work"],
        expect.any(AbortSignal),
      );
      mounted.unmount();
      render(h.view("alpha"));
      await waitFor(() => expect(order()).toEqual(["gamma", "beta", "alpha"]));
      act(() => registry.disable());
      await waitFor(() => expect(order()).toEqual(["alpha", "beta", "gamma"]));
      expect(sort[preferenceKey]).toBe("plugin:fixture0/order/reverse");
      const options = await sortMenu(user, label);
      expect(
        within(options).queryByRole("menuitemradio", { name: "Reverse name" }),
      ).toBeNull();
      await user.keyboard("{Escape}");
      await user.keyboard("{Escape}");
      act(() => registry.enable());
      await waitFor(() => expect(order()).toEqual(["gamma", "beta", "alpha"]));
      expect(writeSort).toHaveBeenCalledOnce();
    } finally {
      prefs.dispose();
    }
  },
);

it("stacks a plugin sort modifier with built-in and plugin primary sorts and persists it across disable and re-enable", async () => {
  const muted = new Set<string>(["beta"]);
  const registry = rowRegistry({
    version: 1,
    id: "order",
    sortModes: [
      {
        id: "reverse",
        label: "Reverse name",
        compare: (a, b) => b.label.localeCompare(a.label),
      },
    ],
    sortModifiers: [
      {
        id: "unmuted-first",
        label: "Unmuted first",
        compare: (a, b) => Number(muted.has(a.id)) - Number(muted.has(b.id)),
      },
    ],
  });
  let sort: Record<string, SidebarSortMode> = {};
  const prefs = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [{ id: "work", name: "Work", order: 0 }],
      assignments: { alpha: "work", beta: "work", gamma: "work" },
      starred: [],
      muted: [...muted],
      sort,
    }),
    writeSort: async (key: string, mode: SidebarSortMode) => {
      sort = { ...sort, [key]: mode };
      return sort;
    },
  });
  const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
  const user = userEvent.setup();
  try {
    const mounted = render(h.view("alpha"));
    await screen.findByRole("button", { name: "gamma" });
    const order = () =>
      [
        ...document.querySelectorAll(
          `[data-sidebar-section="group:work"] [data-channel-id]`,
        ),
      ].map((el) => el.getAttribute("data-channel-id"));
    expect(order()).toEqual(["alpha", "beta", "gamma"]);

    // Enable the stacked modifier on top of A-Z: unmuted (alpha, gamma) lead,
    // muted (beta) moves to the bottom.
    const menu = await sortMenu(user, "Work");
    const toggle = within(menu).getByRole("menuitemcheckbox", {
      name: "Unmuted first",
    });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(order()).toEqual(["alpha", "gamma", "beta"]));

    // Switching primary sort to Reverse name keeps Unmuted first stacked:
    // unmuted in reverse order (gamma, alpha), then muted (beta).
    fireEvent.click(
      within(menu).getByRole("menuitemradio", { name: "Reverse name" }),
    );
    await waitFor(() => expect(order()).toEqual(["gamma", "alpha", "beta"]));
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");

    // Persists across remount, clears while disabled, restores on re-enable.
    mounted.unmount();
    render(h.view("alpha"));
    await waitFor(() => expect(order()).toEqual(["gamma", "alpha", "beta"]));

    act(() => registry.disable());
    await waitFor(() => expect(order()).toEqual(["alpha", "beta", "gamma"]));

    act(() => registry.enable());
    await waitFor(() => expect(order()).toEqual(["gamma", "alpha", "beta"]));

    // Unchecking restores pure Reverse name order (gamma, beta, alpha).
    const reopened = await sortMenu(user, "Work");
    fireEvent.click(
      within(reopened).getByRole("menuitemcheckbox", { name: "Unmuted first" }),
    );
    await waitFor(() => expect(order()).toEqual(["gamma", "beta", "alpha"]));
  } finally {
    prefs.dispose();
  }
});

it.each(["throw", "non-finite"] as const)(
  "retains the section roster and host order when a comparator returns %s",
  async (failure) => {
    const registry = rowRegistry({
      version: 1,
      id: "order",
      sortModes: [
        {
          id: "broken",
          label: "Broken sort",
          compare: (a, b) => {
            if (failure === "throw") throw new Error("broken sort");
            return a.id === "gamma" || b.id === "gamma"
              ? NaN
              : b.label.localeCompare(a.label);
          },
        },
      ],
    });
    const prefs = createSidebarPreferencesStore({
      available: true,
      read: async () => ({
        sections: [],
        assignments: {},
        starred: [],
        muted: [],
        sort: { channels: "plugin:fixture0/order/broken" },
      }),
      writeSort: async () => ({ channels: "plugin:fixture0/order/broken" }),
    });
    const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
    try {
      render(h.view("alpha"));
      await screen.findByRole("button", { name: "gamma" });
      expect(
        [
          ...document.querySelectorAll(
            '[data-sidebar-section="channels"] [data-channel-id]',
          ),
        ].map((el) => el.getAttribute("data-channel-id")),
      ).toEqual(["alpha", "beta", "gamma"]);
      const user = userEvent.setup();
      const options = await sortMenu(user, "Team");
      expect(
        within(options).getByRole("menuitemradio", { name: "Broken sort" }),
      ).toHaveAttribute("aria-checked", "true");
    } finally {
      prefs.dispose();
    }
  },
);

it("supplies DM identity and live channel metadata without replacing its host row", async () => {
  const registry = rowRegistry({
    version: 1,
    id: "details",
    render: (row, Default) =>
      row.kind === "dm" ? (
        <div data-dm-decoration={row.id}>
          {Default}
          <span>Activity {row.channel.lastActivityAt ?? "unknown"}</span>
        </div>
      ) : (
        Default
      ),
  });
  const h = fixture(
    undefined,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      {
        id: "dm",
        name: "Alice",
        channelType: "dm",
        visibility: "private",
        lastActivityAt: 12,
      },
    ],
    undefined,
    registry,
  );
  render(h.view("dm"));
  const dm = await screen.findByRole("button", { name: "Alice" });
  expect(dm).toHaveAttribute("aria-current", "page");
  expect(dm.closest("[data-dm-decoration]")).toHaveAttribute(
    "data-dm-decoration",
    "dm",
  );
  expect(screen.getByText("Activity 12")).toBeVisible();
  h.publish("dm", { lastActivityAt: 24 });
  expect(await screen.findByText("Activity 24")).toBeVisible();
  expect(
    screen
      .getByRole("button", { name: "alpha" })
      .closest("[data-dm-decoration]"),
  ).toBeNull();
});

it("updates decorated unread data and a selected unread sort without rewriting preferences", async () => {
  const renderRow = vi.fn((row: SidebarRow, Default: ReactElement | null) => (
    <div
      data-unread-row={row.id}
      data-observed-count={row.unread.observedCount ?? "unknown"}
    >
      {Default}
    </div>
  ));
  const registry = rowRegistry({
    version: 1,
    id: "unread",
    render: renderRow,
    sortModes: [
      {
        id: "unread",
        label: "Unread first",
        compare: (a, b) =>
          (b.unread.observedCount ?? 0) - (a.unread.observedCount ?? 0),
      },
    ],
  });
  const writeSort = vi.fn(async (key: string, mode: SidebarSortMode) => ({
    [key]: mode,
  }));
  const prefs = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
      sort: {},
    }),
    writeSort,
  });
  const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
  const original = h.session.unread;
  const snapshots = new Map(
    ["alpha", "beta", "gamma"].map((id) => [
      id,
      original.snapshot({ kind: "channel", channelId: id }),
    ]),
  );
  const listeners = new Map<string, Set<() => void>>();
  h.session.unread = {
    ...original,
    snapshot: (target) =>
      target.kind === "channel"
        ? (snapshots.get(target.channelId) ?? original.snapshot(target))
        : original.snapshot(target),
    subscribe: (target, listener) => {
      if (target.kind !== "channel")
        return original.subscribe(target, listener);
      const set = listeners.get(target.channelId) ?? new Set();
      listeners.set(target.channelId, set);
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
  };
  const publish = (count: number | null) =>
    act(() => {
      const previous = snapshots.get("beta");
      assert(previous);
      snapshots.set("beta", {
        ...previous,
        observedCount: count,
        attentionCount: count,
        coverage: count === null ? "unknown" : "observed",
        freshness: count === null ? "unknown" : "observed",
      });
      for (const listener of listeners.get("beta") ?? []) listener();
    });
  const order = () =>
    [
      ...document.querySelectorAll(
        '[data-sidebar-section="channels"] [data-channel-id]',
      ),
    ].map((el) => el.getAttribute("data-channel-id"));
  try {
    render(h.view("alpha"));
    await screen.findByRole("button", { name: "gamma" });
    expect(document.querySelector('[data-unread-row="beta"]')).toHaveAttribute(
      "data-observed-count",
      "unknown",
    );
    renderRow.mockClear();
    publish(2);
    expect(document.querySelector('[data-unread-row="beta"]')).toHaveAttribute(
      "data-observed-count",
      "2",
    );
    expect(renderRow.mock.calls.map(([row]) => row.id)).toEqual(["beta"]);
    expect(order()).toEqual(["alpha", "beta", "gamma"]);
    const user = userEvent.setup();
    await chooseView(user, "Team", "Unread first");
    await waitFor(() => expect(order()).toEqual(["beta", "alpha", "gamma"]));
    expect(writeSort).toHaveBeenCalledOnce();
    publish(null);
    await waitFor(() => expect(order()).toEqual(["alpha", "beta", "gamma"]));
    publish(3);
    await waitFor(() => expect(order()).toEqual(["beta", "alpha", "gamma"]));
    expect(document.querySelector('[data-unread-row="beta"]')).toHaveAttribute(
      "data-observed-count",
      "3",
    );
    expect(writeSort).toHaveBeenCalledOnce();
  } finally {
    prefs.dispose();
  }
});

it("moves a mounted session-backed sidebar on a CLI hint without clearing stars or other assignments", async () => {
  const viewer = keypair(),
    relay = keypair();
  let live!: LiveCallbacks;
  let data: SidebarPreferences = {
    sections: [{ id: "work", name: "Work", order: 0 }],
    assignments: { gamma: "work" },
    starred: ["beta"],
    muted: [],
  };
  const reads: unknown[] = [];
  const owner = createRelaySession({
    viewer: viewer.pubkey,
    relayAuthor: relay.pubkey,
    scope: "https://relay.example.org",
    media: () => undefined,
    async query(filters) {
      reads.push(filters);
      return [];
    },
    decodeSidebarPreferences: async () => data,
    subscribe(callbacks) {
      live = callbacks;
      return { update() {}, retry() {}, dispose() {} };
    },
  });
  owners.push(owner);
  await owner.session.sidebarPreferences.ensure();
  const h = fixture(owner.session.sidebarPreferences);
  render(h.view("alpha"));
  const row = await screen.findByRole("button", { name: "alpha" });
  const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
  expect(sidebar).toContainElement(row);
  const placement = (name: string) =>
    screen
      .getByRole("button", { name })
      .closest("[data-sidebar-section]")
      ?.getAttribute("data-sidebar-section");
  expect(placement("alpha")).toBe("channels");
  expect(placement("beta")).toBe("starred");
  expect(placement("gamma")).toBe("group:work");
  data = {
    ...data,
    assignments: { ...data.assignments, alpha: "work", beta: "work" },
  };
  await act(async () => {
    live.receive([
      signed(viewer, {
        kind: 30078,
        created_at: 1700000000,
        content: "encrypted",
        tags: [
          ["d", "channel-sections"],
          ["t", "channel-sections"],
        ],
      }),
    ]);
    await Promise.resolve();
    await owner.session.sidebarPreferences.ensure();
  });
  await waitFor(() => expect(placement("alpha")).toBe("group:work"));
  expect(placement("beta")).toBe("starred");
  expect(placement("gamma")).toBe("group:work");
  expect(screen.getByRole("button", { name: "alpha" }).closest("aside")).toBe(
    sidebar,
  );
  expect(reads).toHaveLength(2);
});

it("restores a cold saved scroll only after the new Team slots have connected rows", async () => {
  const f = fixture();
  const rows = f.list.channels;
  f.roster({ status: "loading", channels: [] });
  const scope = f.session.scope;
  writeView(scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [],
    scrollTop: 120,
    location: "conversation:alpha",
  });
  const writes: { top: number; rows: number }[] = [];
  const offsets = new WeakMap<Element, number>();
  const original = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollTop",
  );
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return offsets.get(this) ?? 0;
    },
    set(top: number) {
      const count = this.querySelectorAll("[data-channel-id]").length;
      writes.push({ top, rows: count });
      // Model the clamp only to check ordering. Real geometry belongs to the browser test.
      offsets.set(this, count ? top : 0);
    },
  });
  try {
    render(f.view("alpha"));
    expect(writes).toEqual([]);
    f.roster({ status: "ready", channels: rows });
    await screen.findByRole("button", { name: "alpha" });
    await waitFor(() => expect(writes).toEqual([{ top: 120, rows: 3 }]));
  } finally {
    if (original)
      Object.defineProperty(Element.prototype, "scrollTop", original);
    else Reflect.deleteProperty(Element.prototype, "scrollTop");
  }
});

it("restores saved scroll and completes focus recovery when the Team source throws, retaining Solo", async () => {
  let failing = true;
  const Component = teamSidebarSource.component;
  const source = vi
    .spyOn(teamSidebarSource, "component")
    .mockImplementation((props: ComponentProps<typeof Component>) => {
      if (failing) throw new Error("Team source failed");
      return <Component {...props} />;
    });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  let finish!: () => void;
  const heldWrite = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
    }),
    writeStar: async () => [],
    write: async () => {
      await heldWrite;
      return { sections: [], assignments: {} };
    },
  });
  const f = fixture(preferences.queries);
  writeView(f.session.scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [],
    scrollTop: 120,
    location: "conversation:alpha",
  });
  try {
    render(f.view("alpha"));
    await screen.findByRole("alert");
    const viewport = screen.getByRole("navigation", {
      name: "Subscribed channels",
    });
    // The source fallback is a settled inventory, even though its expected rows are absent.
    await waitFor(() => expect(viewport?.scrollTop).toBe(120));
    expect(screen.queryByRole("button", { name: "alpha" })).toBeNull();

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const row = await screen.findByRole("button", { name: "beta" });
    const user = userEvent.setup();
    row.focus();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Create new…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Move to new workspace",
    });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Name" }),
      "Release",
    );
    const form = within(dialog)
      .getByRole("textbox", { name: "Name" })
      .closest("form");
    assert(form);
    // Lose the row while its optimistic move requests focus. Recovery must finish
    // on the shell's fallback control after the failed source's slot commits.
    failing = true;
    act(() => fireEvent.submit(form));
    await act(async () => finish());
    const sidebar = await screen.findByRole("complementary", {
      name: "Sidebar",
    });
    expect(screen.queryByRole("button", { name: "beta" })).toBeNull();
    await waitFor(() => expect(sidebar.querySelector("button")).toHaveFocus());
  } finally {
    cleanup();
    await act(async () => finish());
    source.mockRestore();
    error.mockRestore();
    preferences.dispose();
  }
});

it("restores saved scroll after reconnect only with the new generation's connected slots", async () => {
  const f = fixture();
  writeView(f.session.scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [],
    scrollTop: 120,
    location: "conversation:alpha",
  });
  const writes: { top: number; rows: number }[] = [];
  const offsets = new WeakMap<Element, number>();
  const original = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollTop",
  );
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return offsets.get(this) ?? 0;
    },
    set(top: number) {
      const rows = this.querySelectorAll("[data-channel-id]").length;
      writes.push({ top, rows });
      // A disconnected portal cannot supply scroll height. This models ordering,
      // while the browser regressions own actual layout and clamp measurements.
      offsets.set(this, rows ? top : 0);
    },
  });
  try {
    render(f.view("alpha"));
    await screen.findByRole("button", { name: "alpha" });
    await waitFor(() => expect(writes).toEqual([{ top: 120, rows: 3 }]));
    const previous = screen.getByRole("button", { name: "alpha" });
    writes.length = 0;
    f.connection({ ...f.snapshot, generation: f.snapshot.generation + 1 });
    const current = screen.getByRole("button", { name: "alpha" });
    expect(current).not.toBe(previous);
    expect(previous.isConnected).toBe(false);
    expect(writes).toEqual([{ top: 120, rows: 3 }]);
  } finally {
    cleanup();
    if (original)
      Object.defineProperty(Element.prototype, "scrollTop", original);
    else Reflect.deleteProperty(Element.prototype, "scrollTop");
  }
});

it("keeps launch pending across a generation change until its source slots commit", async () => {
  const commits: { pending: string | null; rows: number }[] = [];
  const Component = teamSidebarSource.component;
  function ObservedTeam(props: ComponentProps<typeof Component>) {
    useLayoutEffect(() => {
      const sidebar = document.querySelector('aside[aria-label="Sidebar"]');
      assert(sidebar);
      commits.push({
        pending: sidebar.getAttribute("data-buzz-launch-pending"),
        rows: sidebar.querySelectorAll("[data-channel-id]").length,
      });
    });
    return <Component {...props} />;
  }
  const source = vi
    .spyOn(teamSidebarSource, "component")
    .mockImplementation(ObservedTeam);
  try {
    const f = fixture();
    render(f.view("alpha"));
    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    await waitFor(() =>
      expect(sidebar).not.toHaveAttribute("data-buzz-launch-pending"),
    );
    commits.length = 0;
    f.connection({ ...f.snapshot, generation: f.snapshot.generation + 1 });
    // The inventory is warm, but the new generation's portals must connect
    // before launch.ts can treat this sidebar as ready to reveal.
    const pending = commits.filter(({ rows }) => rows === 0);
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every(({ pending }) => pending === "required")).toBe(true);
    expect(screen.getByRole("button", { name: "alpha" })).toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "Sidebar" }),
    ).not.toHaveAttribute("data-buzz-launch-pending");
  } finally {
    cleanup();
    source.mockRestore();
  }
});

it("keeps active Team drags out of the Solo row context", async () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  function Probe({ scope }: { scope: string }) {
    const { active } = useDndContext();
    return (
      <p>
        {scope}: {active ? "dragging" : "idle"}
      </p>
    );
  }
  const team: RegisteredSidebarSectionSource = {
    version: 2,
    id: "drag-team",
    context: "buzz.channels/messages",
    key: "example.plugin/drag-team",
    pluginId: "example.plugin",
    revision: "bundled",
    scope: "team",
    component: function DragTeam({ render }) {
      const drag = useDraggable({
        id: "drag-row",
        data: { rowKind: "channel" },
      });
      return render([
        {
          id: "drag-row",
          defaultPosition: 0,
          element: (
            <>
              <button
                type="button"
                ref={drag.setNodeRef}
                {...drag.listeners}
                {...drag.attributes}
              >
                Drag probe
              </button>
              <Probe scope="Team" />
            </>
          ),
        },
      ]);
    },
  };
  const solo: RegisteredSidebarSectionSource = {
    ...team,
    id: "drag-solo",
    key: "example.plugin/drag-solo",
    scope: "solo",
    component: ({ render }) =>
      render([
        {
          id: "solo-row",
          defaultPosition: 0,
          element: (
            <>
              <Probe scope="Solo" />
              <ChannelSidebarRows open>
                {[
                  <button type="button" key="solo">
                    Solo probe row
                  </button>,
                ]}
              </ChannelSidebarRows>
            </>
          ),
        },
      ]),
  };
  const sources = [solo, team];
  const emptySections: readonly RegisteredSidebarCard[] = [];
  const f = fixture(undefined, "ready", undefined, {
    version: 1,
    register() {},
    snapshot: () => emptySections,
    subscribe: () => () => {},
    sourceSnapshot: () => sources,
    sourceSubscribe: () => () => {},
  });
  render(f.view("alpha"));
  const row = screen.getByRole("button", { name: "Drag probe" });
  const down = new MouseEvent("pointerdown", {
    bubbles: true,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
  Object.defineProperty(down, "isPrimary", { value: true });
  fireEvent(row, down);
  fireEvent.pointerMove(document, { clientX: 40, clientY: 40 });
  await waitFor(() =>
    expect(screen.getByText("Team: dragging")).toBeInTheDocument(),
  );
  expect(screen.getByText("Solo: idle")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Solo probe row" })).toBeVisible();
  fireEvent.pointerUp(document);
  // dnd-kit swallows clicks for 50 ms after a drag ends; let it clear before
  // the next test clicks a channel row.
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
});

it("selects a channel row whose click drifts, and moves it only on a longer pull", async () => {
  const saved: SidebarPreferences = {
    sections: [],
    assignments: {},
    starred: [],
    muted: [],
  };
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => saved,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  render(h.view("alpha"));
  const beta = await screen.findByRole("button", { name: "beta" });
  const press = (x: number) => {
    const down = new MouseEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    Object.defineProperty(down, "isPrimary", { value: true });
    fireEvent(beta, down);
    fireEvent.pointerMove(document, { clientX: x, clientY: 10 });
    fireEvent.pointerUp(document, { clientX: x, clientY: 10 });
    fireEvent.click(beta);
  };

  press(18);
  expect(h.navigator.open).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "conversation", channelId: "beta" }),
  );
  vi.mocked(h.navigator.open).mockClear();

  press(30);
  expect(h.navigator.open).not.toHaveBeenCalled();
});

it("keeps create-and-move focus pending until the new group slot commits", async () => {
  let finish!: () => void;
  const heldWrite = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let saved: SidebarPreferences = {
    sections: [],
    assignments: {},
    starred: [],
    muted: [],
  };
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => saved,
    writeStar: async () => [],
    write: async (intent) => {
      assert(intent.createSection && intent.channelId);
      await heldWrite;
      saved = {
        ...saved,
        sections: [{ ...intent.createSection, order: 0 }],
        assignments: { [intent.channelId]: intent.createSection.id },
      };
      return saved;
    },
  });
  try {
    const f = fixture(preferences.queries);
    const user = userEvent.setup();
    render(f.view("alpha"));
    const row = await screen.findByRole("button", { name: "beta" });
    row.focus();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Create new…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Move to new workspace",
    });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Name" }),
      "Release",
    );
    const form = within(dialog)
      .getByRole("textbox", { name: "Name" })
      .closest("form");
    assert(form);
    act(() => {
      fireEvent.submit(form);
    });
    // The dialog holds focus until the relay confirms the workspace and its placement.
    expect(saved.sections).toEqual([]);
    await act(async () => finish());
    const moved = await screen.findByRole("button", { name: "beta" });
    expect(moved.closest("[data-sidebar-section]")).toHaveAttribute(
      "data-sidebar-section",
      `group:${preferences.queries.snapshot().data?.sections[0]?.id}`,
    );
    await waitFor(() => expect(moved).toHaveFocus());
  } finally {
    await act(async () => finish());
    preferences.dispose();
  }
});

it("keeps a decorated DM's resolved name when its live activity changes", async () => {
  // Inside the default 30-day window.
  const now = Math.floor(Date.now() / 1000);
  const registry = rowRegistry({
    version: 1,
    id: "details",
    render: (row, Default) => (
      <div data-decoration={row.id}>
        {Default}
        <span>
          {row.label} / {row.channel.name} / {row.channel.lastActivityAt}
        </span>
      </div>
    ),
  });
  const h = fixture(
    undefined,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      {
        id: "self",
        name: "self-metadata",
        channelType: "dm",
        visibility: "private",
        participants: [],
        lastActivityAt: now - 12,
      },
    ],
    undefined,
    registry,
  );
  render(h.view("alpha"));
  expect(
    await screen.findByText(`Notes to self / Notes to self / ${now - 12}`),
  ).toBeVisible();
  h.publish("self", { lastActivityAt: now, preview: "hello" });
  expect(
    await screen.findByText(`Notes to self / Notes to self / ${now}`),
  ).toBeVisible();
  expect(screen.queryByText(/self-metadata/)).toBeNull();
});

it("re-sorts a plugin order that compares previews on a preview-only publish", async () => {
  const registry = rowRegistry({
    version: 1,
    id: "order",
    sortModes: [
      {
        id: "preview",
        label: "Preview",
        compare: (a, b) =>
          (a.channel.preview ?? "").localeCompare(b.channel.preview ?? ""),
      },
    ],
  });
  const preferences = createSidebarPreferencesStore({
    available: true,
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
      sort: { channels: "plugin:fixture0/order/preview" },
    }),
  });
  await preferences.queries.ensure();
  const h = fixture(
    preferences.queries,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream", preview: "b" },
      { id: "beta", name: "beta", channelType: "stream", preview: "c" },
      { id: "gamma", name: "gamma", channelType: "stream", preview: "a" },
    ],
    undefined,
    registry,
  );
  const order = () =>
    [...document.querySelectorAll("[data-channel-id]")].map((row) =>
      row.getAttribute("data-channel-id"),
    );
  try {
    render(h.view("alpha"));
    await waitFor(() => expect(order()).toEqual(["gamma", "alpha", "beta"]));
    h.publish("beta", { preview: "0" });
    await waitFor(() => expect(order()).toEqual(["beta", "gamma", "alpha"]));
  } finally {
    preferences.dispose();
  }
});

it("keeps default Solo recency as live activity changes", async () => {
  // Inside the default 30-day window.
  const now = Math.floor(Date.now() / 1000);
  const h = fixture(undefined, "ready", [
    {
      id: "alpha",
      name: "Alpha",
      channelType: "solo",
      lastActivityAt: now - 2,
    },
    { id: "beta", name: "Beta", channelType: "solo", lastActivityAt: now - 3 },
    { id: "gamma", name: "Gamma", channelType: "stream" },
  ]);
  const soloOrder = () =>
    [
      ...document.querySelectorAll(
        '[data-sidebar-section="solo"] [data-channel-id]',
      ),
    ].map((row) => row.getAttribute("data-channel-id"));
  render(h.view("gamma"));
  await waitFor(() => expect(soloOrder()).toEqual(["alpha", "beta"]));
  h.publish("beta", { lastActivityAt: now });
  await waitFor(() => expect(soloOrder()).toEqual(["beta", "alpha"]));
});

const soloChats = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `chat-${index}`,
    name: `Chat ${index}`,
    channelType: "solo" as const,
    lastActivityAt: count - index,
  }));

it("adds a plugin's row menu items after Mute, with their icons, waiting while the row's read change saves, and drops them with the plugin", async () => {
  const root = new Context();
  const selected = vi.fn();
  let watching = false;
  let saved: (() => void) | undefined;
  const runtime = new PluginRuntime(root, async (plugin) => ({
    apply(ctx) {
      if (plugin.manifest.id === "broken.rows")
        ctx.reflect.get("sidebarRows")?.register({
          version: 1,
          id: "broken",
          menuItems: () => {
            throw new Error("plugin bug");
          },
        });
      else
        ctx.reflect.get("sidebarRows")?.register({
          version: 1,
          id: "watch",
          menuItems: (row: SidebarRow) => [
            {
              id: "watch",
              label: "Plain icon",
              icon: "★" as never,
              onSelect: () => {},
            },
            {
              id: "watch",
              label: `${watching ? "Unwatch" : "Watch"} ${row.label}`,
              icon: <svg data-testid="watch-icon" />,
              onSelect: () => {
                watching = !watching;
                selected(row.id);
              },
            },
            {
              id: "watch",
              label: "Repeated id",
              icon: <svg />,
              onSelect: () => {},
            },
          ],
        });
    },
  }));
  const registry = new SidebarRowsService(root);
  const prefs = createSidebarPreferencesStore({
    read: async () => ({
      sections: [],
      assignments: {},
      starred: [],
      muted: [],
    }),
    available: true,
    writeMute: vi.fn(async () => []),
  });
  const plugin = (id: string) => ({
    manifest: { id, name: id, apiVersion: 1 as const },
    source: "external" as const,
    revision: "one",
    enabled: true,
    previous: null,
    reloadable: true,
    error: null,
  });
  const user = userEvent.setup();
  try {
    await prefs.queries.ensure();
    await act(async () => {
      runtime.reconcile([plugin("watch.rows"), plugin("broken.rows")]);
    });
    await vi.waitFor(() => expect(registry.snapshot()).toHaveLength(2));
    const h = fixture(prefs.queries, "ready", undefined, undefined, registry);
    const sync = {
      capability: "frontier-sync",
      status: "reconciled",
      completeness: "snapshot",
    } as const;
    const snapshots = new Map<string, UnreadSnapshot>();
    h.session.unread = {
      ...h.session.unread,
      sync: () => sync,
      snapshot: (target) => {
        const key = JSON.stringify(target);
        const snapshot = snapshots.get(key) ?? {
          target,
          observedCount: 0,
          attentionCount: 0,
          manual: "none",
          coverage: "observed",
          freshness: "observed",
        };
        snapshots.set(key, snapshot);
        return snapshot;
      },
      subscribe: () => () => {},
      markUnreadLocal: () =>
        new Promise((resolve) => {
          saved = () =>
            resolve({
              operationId: "held",
              durability: "saved",
              sync: "local-only",
            });
        }),
    };
    render(h.view("alpha"));
    fireEvent.keyDown(await screen.findByRole("button", { name: "alpha" }), {
      key: "ContextMenu",
    });
    const items = (await screen.findAllByRole("menuitem")).map(
      (item) => item.textContent,
    );
    expect(items.indexOf("Watch alpha")).toBe(items.indexOf("Mute") + 1);
    expect(items).not.toContain("Plain icon");
    expect(items).not.toContain("Repeated id");
    expect(
      screen.getByRole("menuitem", { name: "Watch alpha" }),
    ).toContainElement(screen.getByTestId("watch-icon"));
    await user.click(screen.getByRole("menuitem", { name: "Watch alpha" }));
    expect(selected).toHaveBeenCalledExactlyOnceWith("alpha");
    fireEvent.keyDown(screen.getByRole("button", { name: "alpha" }), {
      key: "ContextMenu",
    });
    expect(
      await screen.findByRole("menuitem", { name: "Unwatch alpha" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Unwatch alpha" }),
    ).not.toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Mark as unread" }));
    expect(saved).toBeTypeOf("function");
    for (const name of ["Mute", "Unwatch alpha"])
      expect(screen.getByRole("menuitem", { name })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    await act(async () => saved?.());
    await user.keyboard("{Escape}");

    await act(async () => {
      runtime.reconcile([plugin("broken.rows")]);
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "alpha" }), {
      key: "ContextMenu",
    });
    await screen.findByRole("menuitem", { name: "Mute" });
    expect(screen.queryByRole("menuitem", { name: /watch/i })).toBeNull();
  } finally {
    cleanup();
    prefs.dispose();
    await runtime.dispose();
    await root.fiber.dispose();
  }
});

it.each(["row", "header"] as const)(
  "keeps Mute usable and restores focus in the %s menu when a grouped plugin icon throws",
  async (menu) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const preferences = createSidebarPreferencesStore({
      read: async () => ({
        sections: [],
        assignments: {},
        starred: [],
        muted: [],
      }),
      available: true,
      writeMute: async () => ["alpha"],
    });
    try {
      await preferences.queries.ensure();
      const h = fixture(
        preferences.queries,
        "ready",
        undefined,
        undefined,
        rowRegistry({
          version: 1,
          id: "snooze",
          menuItems: () => [
            {
              id: "broken",
              label: "Broken icon",
              icon: <BrokenRow />,
              group: [{ id: "notifications", label: "Other title" }],
              onSelect: () => {},
            },
            {
              id: "hour",
              label: "Snooze for an hour",
              icon: <svg />,
              group: [{ id: "notifications", label: "Snooze" }],
              onSelect: () => {},
            },
            {
              id: "healthy",
              label: "Healthy item",
              icon: <svg />,
              group: [{ id: "notifications", label: " " }],
              onSelect: () => {},
            },
          ],
        }),
      );
      render(
        h.view(
          "alpha",
          <ChannelHeaderMenu
            channel={h.list.channels[0]}
            session={h.session}
            trigger={createRef<HTMLButtonElement>()}
            openDetails={() => {}}
          />,
        ),
      );
      const user = userEvent.setup();
      const row = await screen.findByRole("button", { name: "alpha" });
      const header = screen.getByRole("button", { name: "Channel actions" });
      const opener = { row, header }[menu];
      if (menu === "row") fireEvent.keyDown(opener, { key: "ContextMenu" });
      else await user.click(opener);
      expect(
        await screen.findByRole("menuitem", { name: "Healthy item" }),
      ).toBeVisible();
      expect(screen.queryByRole("menuitem", { name: "Mute" })).toBeNull();
      screen.getByRole("menuitem", { name: "Notifications" }).focus();
      await user.keyboard("{ArrowRight}");
      const notifications = await screen.findByRole("menu", {
        name: "Notifications for alpha",
      });
      expect(
        within(notifications)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Mute", "Snooze for an hour"]);
      within(notifications).getByRole("menuitem", { name: "Mute" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() =>
        expect(preferences.queries.snapshot().data?.muted).toEqual(["alpha"]),
      );
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await waitFor(() => expect(opener).toHaveFocus());
      for (const name of [/^alpha/, "beta", "gamma"])
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      error.mockRestore();
      preferences.dispose();
    }
  },
);

it("combines nested groups across plugins by parent path, flattens singletons and invalid paths, and restores focus", async () => {
  const user = userEvent.setup();
  const downloaded: string[] = [];
  const registry = rowRegistry(
    {
      version: 1,
      id: "files",
      menuItems: () => [
        {
          id: "broken",
          label: "Broken icon",
          icon: <BrokenRow />,
          group: [
            { id: "export", label: "Export" },
            { id: "formats", label: "Formats" },
          ],
          onSelect: () => {},
        },
        {
          id: "text",
          label: "Text file",
          icon: <svg />,
          group: [
            { id: "export", label: "Export" },
            { id: "formats", label: "Formats" },
          ],
          onSelect: () => {},
        },
        {
          id: "summary",
          label: "Summary",
          icon: <svg />,
          group: [
            { id: "export", label: "Export" },
            { id: "only-one", label: "Only one" },
          ],
          onSelect: () => {},
        },
        {
          id: "pin",
          label: "Pin channel",
          icon: <svg />,
          group: [{ id: "files.pin", label: "Pin" }],
          onSelect: () => {},
        },
        {
          id: "bad-nested",
          label: "Invalid nested",
          icon: <svg />,
          group: [
            { id: "export", label: "Export" },
            { id: "bad", label: " " },
          ],
          onSelect: () => {},
        },
        ...["email", "link"].map((id) => ({
          id,
          label: id,
          icon: <BrokenRow />,
          group: [{ id: "share", label: "Share" }],
          onSelect: () => {},
        })),
        {
          id: "archive-csv",
          label: "Archive CSV",
          icon: <svg />,
          group: [
            { id: "archive", label: "Archive" },
            { id: "formats", label: "Archive formats" },
          ],
          onSelect: () => {},
        },
        {
          id: "archive-json",
          label: "Archive JSON",
          icon: <svg />,
          group: [
            { id: "archive", label: "Archive" },
            { id: "formats", label: "Archive formats" },
          ],
          onSelect: () => {},
        },
      ],
    },
    {
      version: 1,
      id: "calendar",
      menuItems: (row) => [
        {
          id: "events",
          label: "Calendar events",
          icon: <svg />,
          group: [
            { id: "export", label: "Download" },
            { id: "formats", label: "File types" },
          ],
          onSelect: () => {
            downloaded.push(row.id);
          },
        },
      ],
    },
  );
  const h = fixture(undefined, "ready", undefined, undefined, registry);
  render(h.view("alpha"), {
    onCaughtError(error) {
      if (!(error instanceof Error && error.message === "broken child"))
        throw error;
    },
  });
  const row = await screen.findByRole("button", { name: "alpha" });
  fireEvent.keyDown(row, { key: "ContextMenu" });
  const exportTrigger = await screen.findByRole("menuitem", { name: "Export" });
  expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
  const items = screen.getAllByRole("menuitem");
  expect(items[items.indexOf(exportTrigger) + 1]).toHaveAccessibleName(
    "Pin channel",
  );
  expect(items[items.indexOf(exportTrigger) + 2]).toHaveAccessibleName(
    "Invalid nested",
  );
  expect(items[items.indexOf(exportTrigger) + 3]).toHaveAccessibleName(
    "Archive",
  );

  // Same child group id ("formats") under a second parent stays separate.
  const archiveTrigger = screen.getByRole("menuitem", { name: "Archive" });
  archiveTrigger.focus();
  await user.keyboard("{ArrowRight}");
  const archivePopup = await screen.findByRole("menu", {
    name: "Archive for alpha",
  });
  expect(
    within(archivePopup)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Archive formats"]);
  within(archivePopup)
    .getByRole("menuitem", { name: "Archive formats" })
    .focus();
  await user.keyboard("{ArrowRight}");
  const archiveFormats = await screen.findByRole("menu", {
    name: "Archive formats for alpha",
  });
  expect(
    within(archiveFormats)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Archive CSV", "Archive JSON"]);
  await user.keyboard("{ArrowLeft}");
  await waitFor(() =>
    expect(
      screen.queryByRole("menu", { name: "Archive formats for alpha" }),
    ).toBeNull(),
  );
  await user.keyboard("{ArrowLeft}");
  await waitFor(() =>
    expect(
      screen.queryByRole("menu", { name: "Archive for alpha" }),
    ).toBeNull(),
  );

  // First parent combines cross-plugin nested group and flattens singleton child.
  exportTrigger.focus();
  await user.keyboard("{ArrowRight}");
  const exportPopup = await screen.findByRole("menu", {
    name: "Export for alpha",
  });
  expect(
    within(exportPopup)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Formats", "Summary"]);
  within(exportPopup).getByRole("menuitem", { name: "Formats" }).focus();
  await user.keyboard("{ArrowRight}");
  const formatsPopup = await screen.findByRole("menu", {
    name: "Formats for alpha",
  });
  expect(
    within(formatsPopup)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Text file", "Calendar events"]);
  within(formatsPopup)
    .getByRole("menuitem", { name: "Calendar events" })
    .focus();
  await user.keyboard("{Enter}");
  expect(downloaded).toEqual(["alpha"]);
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await waitFor(() => expect(row).toHaveFocus());
});

it("gives a Solo row's plugin menu items the same section key as its render", async () => {
  const keys = vi.fn();
  const h = fixture(
    undefined,
    "ready",
    [...soloChats(1), { id: "gamma", name: "gamma", channelType: "stream" }],
    undefined,
    rowRegistry({
      version: 1,
      id: "keys",
      menuItems: (row) => {
        keys(row.id, row.sectionKey);
        return [];
      },
    }),
  );
  render(h.view("gamma"));
  fireEvent.keyDown(await screen.findByRole("button", { name: "Chat 0" }), {
    key: "ContextMenu",
  });
  expect(
    await screen.findByRole("menuitem", { name: "Copy link" }),
  ).toBeVisible();
  expect(keys).toHaveBeenCalledWith("chat-0", "");
  expect(keys).not.toHaveBeenCalledWith("chat-0", "solo");
});

it("gives a Solo row's plugin sort modifier the same normalized section key as its render", async () => {
  const keys = vi.fn();
  const saved = {
    sections: [{ id: "work", name: "Work", icon: "💼", order: 0 }],
    assignments: { "chat-2": "work", "chat-3": "work" },
    starred: [],
    muted: [],
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  try {
    const h = fixture(
      preferences.queries,
      "ready",
      [...soloChats(4), { id: "gamma", name: "gamma", channelType: "stream" }],
      undefined,
      rowRegistry({
        version: 1,
        id: "keys",
        sortModifiers: [
          {
            id: "record-keys",
            label: "Record keys",
            defaultEnabled: true,
            compare: (a, b) => {
              keys(a.id, a.sectionKey);
              keys(b.id, b.sectionKey);
              return 0;
            },
          },
        ],
      }),
    );
    render(h.view("gamma"));
    await waitFor(() => expect(keys).toHaveBeenCalledWith("chat-0", ""));
    expect(keys).not.toHaveBeenCalledWith("chat-0", "solo");
    expect(keys).toHaveBeenCalledWith("chat-2", "work");
    expect(keys).not.toHaveBeenCalledWith("chat-2", "group:work");
  } finally {
    preferences.dispose();
  }
});

it("brings an expired row back under Active when a message leaves the order unchanged", async () => {
  const day = 86400;
  const now = Math.floor(Date.now() / 1000);
  const saved = {
    sections: [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }],
    assignments: { alpha: "laptop" },
    starred: [],
    muted: [],
    filters: { "section:laptop": "active" as const },
    activeWindowSeconds: { "section:laptop": day },
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  // alpha leads by recency but has aged out of Laptop's one-day window.
  const h = fixture(preferences.queries, "ready", [
    {
      id: "alpha",
      name: "alpha",
      channelType: "stream",
      lastActivityAt: now - 3 * day,
    },
    {
      id: "beta",
      name: "beta",
      channelType: "stream",
      lastActivityAt: now - 5 * day,
    },
    {
      id: "gamma",
      name: "gamma",
      channelType: "stream",
      lastActivityAt: now - 6 * day,
    },
  ]);
  try {
    render(h.view("gamma"));
    await screen.findByRole("button", { name: "More actions for Laptop" });
    expect(screen.queryByRole("button", { name: "alpha" })).toBeNull();
    // A new message keeps alpha first, so Recent order alone would not change.
    h.publish("alpha", { lastActivityAt: now });
    expect(
      await screen.findByRole("button", { name: "alpha" }),
    ).toBeInTheDocument();
  } finally {
    preferences.dispose();
  }
});

it("shows only conversations with unreads in an Unreads card, keeping a row you mark read", async () => {
  const saved = {
    sections: [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }],
    assignments: { alpha: "laptop", beta: "laptop" },
    starred: [],
    muted: [],
    filters: { "section:laptop": "unreads" as const },
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries, "ready");
  const unread = h.session.unread;
  const beta = { kind: "channel" as const, channelId: "beta" };
  // One stable snapshot, as the store gives, so subscribers settle.
  const marked = { ...unread.snapshot(beta), manual: "local-only" as const };
  const read = unread.snapshot(beta);
  let betaUnread = true;
  const listeners = new Set<() => void>();
  // Read state that offers Mark as read in the row menu.
  const sync = {
    capability: "frontier-sync",
    status: "reconciled",
    completeness: "snapshot",
  } as const;
  h.session.unread = {
    ...unread,
    sync: () => sync,
    snapshot: (target) =>
      target.kind === "channel" && target.channelId === "beta"
        ? betaUnread
          ? marked
          : read
        : unread.snapshot(target),
    subscribe: (target, listener) => {
      if (target.kind !== "channel" || target.channelId !== "beta")
        return unread.subscribe(target, listener);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    markChannelRead: async (channelId) => {
      if (channelId !== "beta") return unread.markChannelRead(channelId);
      betaUnread = false;
      act(() => {
        for (const listener of listeners) listener();
      });
      return {
        operationId: "read-beta",
        durability: "saved",
        sync: "local-only",
      } as const;
    },
  };
  try {
    const user = userEvent.setup();
    render(h.view("gamma"));
    // Its row's name ends with its unread.
    const row = await screen.findByRole("button", { name: /^beta/ });
    expect(screen.queryByRole("button", { name: "alpha" })).toBeNull();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.click(
      await screen.findByRole("menuitem", { name: "Mark as read" }),
    );
    // Read now, it stays where you were until focus leaves it.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "beta" })).toHaveFocus(),
    );
  } finally {
    preferences.dispose();
  }
});

it("keeps a channel just moved into an Active card shown and focused until focus leaves it", async () => {
  const day = 86400;
  const now = Math.floor(Date.now() / 1000);
  const sections = [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }];
  let assignments: Record<string, string> = {};
  const preferences = createSidebarPreferencesStore({
    read: async () => ({
      sections,
      assignments,
      starred: [],
      muted: [],
      filters: { "section:laptop": "active" as const },
      activeWindowSeconds: { "section:laptop": day },
    }),
    available: true,
    write: async ({ channelId, sectionId }) => {
      if (channelId && sectionId)
        assignments = { ...assignments, [channelId]: sectionId };
      return { sections, assignments };
    },
    writeStar: async () => [],
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries, "ready", [
    {
      id: "alpha",
      name: "alpha",
      channelType: "stream",
      lastActivityAt: now - 5 * day,
    },
    { id: "gamma", name: "gamma", channelType: "stream", lastActivityAt: now },
  ]);
  const user = userEvent.setup();
  try {
    render(h.view("gamma"));
    const row = await screen.findByRole("button", { name: "alpha" });
    fireEvent.keyDown(row, { key: "ContextMenu" });
    await user.hover(await screen.findByRole("menuitem", { name: "Move to" }));
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Laptop" }),
    );
    // Too quiet for Laptop's filter, it still lands there with focus on it.
    await waitFor(() => {
      const moved = screen.getByRole("button", { name: "alpha" });
      expect(
        document.querySelector('[data-sidebar-section="group:laptop"]'),
      ).toContainElement(moved);
      expect(moved).toHaveFocus();
    });
    expect(
      screen
        .getAllByRole("status")
        .some((status) => status.textContent === "Moved to Laptop."),
    ).toBe(true);
    // Once focus leaves it, the filter applies as usual.
    act(() => screen.getByRole("button", { name: "gamma" }).focus());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "alpha" })).toBeNull(),
    );
  } finally {
    preferences.dispose();
  }
});

it("holds a row in view while its menu is open and gives focus back to it", async () => {
  const h = fixture(undefined, "ready", [
    { id: "alpha", name: "alpha", channelType: "stream" },
    { id: "gamma", name: "gamma", channelType: "stream" },
  ]);
  render(h.view("gamma"));
  const row = await screen.findByRole("button", { name: "alpha" });
  expect(row).not.toHaveAttribute("data-card-held");
  row.focus();
  fireEvent.keyDown(row, { key: "ContextMenu" });
  await screen.findByRole("menu", { name: /Actions for alpha/ });
  // Held while the menu is open, so its card pins it past the edge. The open
  // menu hides the rest of the page from assistive technology, so query it.
  const alpha = () =>
    document.querySelector<HTMLElement>('button[data-channel-id="alpha"]');
  expect(alpha()).toHaveAttribute("data-card-held");
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });
  await waitFor(() =>
    expect(
      screen.queryByRole("menu", { name: /Actions for alpha/ }),
    ).toBeNull(),
  );
  // Still held with focus back on it, until focus moves on.
  await waitFor(() => expect(alpha()).toHaveFocus());
  expect(alpha()).toHaveAttribute("data-card-held");
  act(() => screen.getByRole("button", { name: "gamma" }).focus());
  expect(alpha()).not.toHaveAttribute("data-card-held");
});

it("retries a workspace's failed All filter under its saved key", async () => {
  const saved = {
    sections: [{ id: "laptop", name: "Laptop", icon: "💻", order: 0 }],
    assignments: { beta: "laptop" },
    starred: [],
    muted: [],
    filters: { "section:laptop": "active" as const },
    activeWindowSeconds: { "section:laptop": 7 * 86400 },
  };
  const writeFilter = vi
    .fn()
    .mockRejectedValueOnce(new Error("HTTP 502"))
    .mockResolvedValueOnce({ filters: {}, activeWindowSeconds: {} });
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
    writeFilter,
  });
  await preferences.queries.ensure();
  const h = fixture(preferences.queries);
  const user = userEvent.setup();
  render(h.view("beta"));
  await user.click(
    await screen.findByRole("button", { name: "More actions for Laptop" }),
  );
  await user.click(await screen.findByRole("menuitem", { name: "Filter" }));
  fireEvent.click(
    within(
      await screen.findByRole("menu", { name: "Filter Laptop" }),
    ).getByRole("menuitemradio", { name: "All" }),
  );
  await user.click(await screen.findByRole("button", { name: "Retry filter" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Retry filter" })).toBeNull(),
  );
  // The card reads group:laptop; both writes must use the saved section key.
  expect(writeFilter.mock.calls.map(([group, mode]) => [group, mode])).toEqual([
    ["section:laptop", "all"],
    ["section:laptop", "all"],
  ]);
  await user.click(
    screen.getByRole("button", { name: "More actions for Laptop" }),
  );
  await user.click(await screen.findByRole("menuitem", { name: "Filter" }));
  expect(
    within(
      await screen.findByRole("menu", { name: "Filter Laptop" }),
    ).getByRole("menuitemradio", { name: "All" }),
  ).toHaveAttribute("aria-checked", "true");
});

it("omits hidden plugin cards from visible order while preserving saved placement on return", async () => {
  const stateListeners = new Set<() => void>();
  let hidden = false;
  const firstCard: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    collapsible: false,
    state: {
      snapshot: () => ({ hidden, metadata: hidden ? undefined : "1" }),
      subscribe(listener) {
        stateListeners.add(listener);
        return () => stateListeners.delete(listener);
      },
    },
    component: ({ Row }) => (
      <Row
        conversation={{
          channelId: "alpha",
          open: { threadRootId: "e".repeat(64) },
        }}
        subtitle="Waiting for review"
        trailing="5m"
      />
    ),
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const secondCard: RegisteredSidebarCard = {
    id: "notes",
    title: "Quick notes",
    component: () => <p>Saved notes</p>,
    key: "fixture/notes",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [firstCard, secondCard];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };
  const h = fixture(
    undefined,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      { id: "beta", name: "beta", channelType: "stream" },
    ],
    sidebarSections,
  );
  const user = userEvent.setup();
  render(h.view("beta"));

  const sectionOrder = () =>
    [...document.querySelectorAll("[data-sidebar-section]")].map((el) =>
      el.getAttribute("data-sidebar-section"),
    );

  // Move Review queue above Quick notes / verify initial placement and host-drawn conversation row.
  await screen.findByText("Review queue");
  const initialOrder = sectionOrder();
  const queueIndex = initialOrder.indexOf("plugin:fixture/queue");
  const notesIndex = initialOrder.indexOf("plugin:fixture/notes");
  expect(queueIndex).toBeGreaterThanOrEqual(0);
  expect(notesIndex).toBeGreaterThan(queueIndex);

  // Host-drawn conversation row inside ChannelInventory gets live title, subtitle, trailing, and native menu.
  const cardRow = document.querySelector<HTMLButtonElement>(
    '[data-sidebar-section="plugin:fixture/queue"] button[data-sidebar-row-id="alpha"]',
  );
  expect(cardRow).not.toBeNull();
  expect(cardRow).toHaveAttribute("data-sidebar-channel-id", "alpha");
  expect(cardRow).toHaveTextContent("alpha");
  expect(cardRow).toHaveTextContent("Waiting for review");
  expect(cardRow).toHaveTextContent("5m");

  const cardOverflow = document.querySelector<HTMLButtonElement>(
    '[data-sidebar-section="plugin:fixture/queue"] button[data-card-row-overflow]',
  );
  expect(cardOverflow).not.toBeNull();
  if (!cardOverflow) throw new Error("expected card overflow button");
  await user.click(cardOverflow);
  expect(
    await screen.findByRole("menuitem", { name: "Open channel" }),
  ).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  // Hide the card via state observable: omitted from DOM, then returns in its preserved slot.
  act(() => {
    hidden = true;
    for (const listener of stateListeners) listener();
  });
  expect(screen.queryByText("Review queue")).toBeNull();
  expect(sectionOrder()).not.toContain("plugin:fixture/queue");

  act(() => {
    hidden = false;
    for (const listener of stateListeners) listener();
  });
  expect(await screen.findByText("Review queue")).toBeVisible();
  const restoredOrder = sectionOrder();
  expect(restoredOrder.indexOf("plugin:fixture/queue")).toBeLessThan(
    restoredOrder.indexOf("plugin:fixture/notes"),
  );
});

it("omits Rename from a thread-only card row menu for an editable Solo chat", async () => {
  const card: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    component: ({ Row }) => (
      <>
        <Row
          key="whole"
          conversation={{ channelId: "solo-chat" }}
          label="Solo chat"
        />
        <Row
          key="thread"
          conversation={{
            channelId: "solo-chat",
            threadRootId: "thread-root-1",
          }}
          label="Solo thread"
        />
      </>
    ),
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [card];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };
  const h = fixture(
    undefined,
    "ready",
    [{ id: "solo-chat", name: "Solo chat", channelType: "solo" }],
    sidebarSections,
  );
  const idleDetails = { status: "idle" };
  Object.assign(h.session, {
    channelDetails: {
      available: true,
      snapshot: () => idleDetails,
      subscribe: () => () => {},
      read: async () => undefined,
      save: async () => ({ status: "saved" }),
    },
  });
  const user = userEvent.setup();
  render(h.view("solo-chat"));

  const overflowButtons = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-sidebar-section="plugin:fixture/queue"] button[data-card-row-overflow]',
    ),
  ];
  expect(overflowButtons).toHaveLength(2);
  const [wholeOverflow, threadOverflow] = overflowButtons;
  if (!wholeOverflow || !threadOverflow)
    throw new Error("expected whole and thread card overflow buttons");

  // Whole-channel Solo card row includes Rename.
  await user.click(wholeOverflow);
  expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  // Thread-only Solo card row preserves its omitted onRename callback.
  await user.click(threadOverflow);
  expect(
    await screen.findByRole("menuitem", { name: "Copy link" }),
  ).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
});

it("excludes hidden plugin cards from sidebar slot readiness", async () => {
  const hiddenState = { hidden: true };
  const hiddenCard: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    component: () => <div>Queue body</div>,
    state: {
      snapshot: () => hiddenState,
      subscribe: () => () => {},
    },
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [hiddenCard];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };
  const h = fixture(undefined, "ready", undefined, sidebarSections);
  writeView(h.session.scope, "channel-sidebar", {
    collapsed: [],
    contributionOrder: [],
    scrollTop: 120,
    location: "conversation:alpha",
  });
  render(h.view("alpha"));
  expect(screen.queryByText("Review queue")).toBeNull();
  const viewport = screen.getByRole("navigation", {
    name: "Subscribed channels",
  });
  await waitFor(() => expect(viewport.scrollTop).toBe(120));
});

it("renders the Shared indicator on a shared Solo card row alongside card row actions", async () => {
  const peerPubkey = "b".repeat(64);
  const card: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    component: ({ Row }) => (
      <Row conversation={{ channelId: "solo-chat" }} label="Shared solo" />
    ),
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [card];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };
  const h = fixture(
    undefined,
    "ready",
    [
      {
        id: "solo-chat",
        name: "Solo chat",
        channelType: "solo",
        members: ["a".repeat(64), peerPubkey],
      },
    ],
    sidebarSections,
  );
  const profiles = new Map([
    [
      peerPubkey,
      {
        pubkey: peerPubkey,
        name: "Peer",
        nameIsFallback: false,
        isAgent: false,
      },
    ],
  ]);
  Object.assign(h.session, {
    profiles: {
      ...h.session.profiles,
      snapshot: () => profiles,
      subscribe: () => () => {},
    },
  });
  render(h.view("solo-chat"));

  const cardRow = document.querySelector<HTMLElement>(
    '[data-sidebar-section="plugin:fixture/queue"] [data-channel-sidebar-row]',
  );
  expect(cardRow).not.toBeNull();
  expect(cardRow).toHaveAttribute("data-row-action", "card");
  expect(
    cardRow?.querySelector("button[data-card-row-overflow]"),
  ).not.toBeNull();
  expect(cardRow?.querySelector("[data-solo-shared]")).not.toBeNull();
  expect(
    cardRow?.querySelector<HTMLButtonElement>("button[data-sidebar-row-id]"),
  ).toHaveAccessibleDescription("Shared");
});

it("claims non-Favorites conversations with union semantics, restores on collapse, and preserves workspace counts", async () => {
  const saved = {
    sections: [{ id: "work", name: "Work", icon: "🗂️", order: 0 }],
    assignments: { beta: "work" },
    starred: ["gamma"],
    muted: [],
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => saved.starred,
    writeSort: async () => ({}),
    removeSection: async () => saved,
  });
  await preferences.queries.ensure();

  let firstClaimed = ["alpha", "beta", "gamma"];
  let secondClaimed = ["alpha"];
  const firstListeners = new Set<() => void>();
  const secondListeners = new Set<() => void>();
  const subscribeFirst = (listener: () => void) => {
    firstListeners.add(listener);
    return () => firstListeners.delete(listener);
  };
  const subscribeSecond = (listener: () => void) => {
    secondListeners.add(listener);
    return () => secondListeners.delete(listener);
  };

  const firstCard: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    component: ({ Row }) => {
      const ids = useSyncExternalStore(subscribeFirst, () => firstClaimed);
      return (
        <>
          {ids.map((id) => (
            <Row key={id} conversation={{ channelId: id, claim: true }} />
          ))}
          <Row
            conversation={{
              channelId: "delta",
              threadRootId: "thread-1",
              claim: true,
            }}
          />
        </>
      );
    },
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const secondCard: RegisteredSidebarCard = {
    id: "follow-ups",
    title: "Follow-ups",
    component: ({ Row }) => {
      const ids = useSyncExternalStore(subscribeSecond, () => secondClaimed);
      return (
        <>
          {ids.map((id) => (
            <Row key={id} conversation={{ channelId: id, claim: true }} />
          ))}
        </>
      );
    },
    key: "fixture/follow-ups",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [firstCard, secondCard];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    conversationClaiming: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };

  const h = fixture(
    preferences.queries,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      { id: "beta", name: "beta", channelType: "stream" },
      { id: "gamma", name: "gamma", channelType: "stream" },
      { id: "delta", name: "delta", channelType: "stream" },
      { id: "epsilon", name: "epsilon", channelType: "stream" },
    ],
    sidebarSections,
  );
  const user = userEvent.setup();
  try {
    const view = render(h.view("epsilon"));
    await screen.findByText("Review queue");

    const sectionRow = (sectionKey: string, channelId: string) =>
      document.querySelector<HTMLButtonElement>(
        `[data-sidebar-section="${sectionKey}"] button[data-channel-id="${channelId}"]`,
      );

    // Whole-channel claims omit alpha from Channels and beta from Work,
    // while Favorites (gamma) and thread-only claims (delta) stay in built-ins.
    expect(sectionRow("channels", "alpha")).toBeNull();
    expect(sectionRow("group:work", "beta")).toBeNull();
    expect(sectionRow("starred", "gamma")).not.toBeNull();
    expect(sectionRow("channels", "delta")).not.toBeNull();
    expect(sectionRow("channels", "epsilon")).not.toBeNull();

    // Multiple claiming cards render alpha without hiding one another's rows.
    expect(
      document.querySelector(
        '[data-sidebar-section="plugin:fixture/queue"] button[data-sidebar-channel-id="alpha"]',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[data-sidebar-section="plugin:fixture/follow-ups"] button[data-sidebar-channel-id="alpha"]',
      ),
    ).not.toBeNull();

    // Remove workspace dialog still reports the true assigned channel count (1).
    await user.click(
      screen.getByRole("button", { name: "More actions for Work" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Remove workspace" }),
    );
    expect(
      await screen.findByText(
        "1 conversation will return to their default sections.",
      ),
    ).toBeVisible();
    await user.keyboard("{Escape}");

    // Union semantics: dropping alpha from the first card keeps it omitted from Channels
    // while the second card still claims it.
    act(() => {
      firstClaimed = ["beta", "gamma"];
      for (const listener of firstListeners) listener();
    });
    expect(sectionRow("channels", "alpha")).toBeNull();

    // Clicking a claimed channel does not auto-expand its collapsed home section.
    const channelsSummary = document.querySelector<HTMLElement>(
      '[data-sidebar-section="channels"] details > summary',
    );
    if (!channelsSummary) throw new Error("expected Channels summary");
    await user.click(channelsSummary);
    expect(
      document
        .querySelector('[data-sidebar-section="channels"] details')
        ?.hasAttribute("open"),
    ).toBe(false);
    view.rerender(h.view("alpha"));
    expect(
      document
        .querySelector('[data-sidebar-section="channels"] details')
        ?.hasAttribute("open"),
    ).toBe(false);
    // Re-open Channels and release the second claim: alpha returns to Channels.
    await user.click(channelsSummary);
    act(() => {
      secondClaimed = [];
      for (const listener of secondListeners) listener();
    });
    expect(sectionRow("channels", "alpha")).not.toBeNull();

    // Collapsing Review queue releases beta back to Work without holding it;
    // re-expanding re-claims beta.
    const queueSummary = document.querySelector<HTMLElement>(
      '[data-sidebar-section="plugin:fixture/queue"] details > summary',
    );
    if (!queueSummary) throw new Error("expected Review queue summary");
    await user.click(queueSummary);
    const restoredBeta = sectionRow("group:work", "beta");
    expect(restoredBeta).not.toBeNull();
    expect(restoredBeta?.closest("[data-card-held]")).toBeNull();

    await user.click(queueSummary);
    await waitFor(() => expect(sectionRow("group:work", "beta")).toBeNull());
  } finally {
    preferences.dispose();
  }
});

it("holds a single unclaimed conversation past its home filter without announcing a move, even when the card hides", async () => {
  const saved = {
    sections: [{ id: "work", name: "Work", icon: "🗂️", order: 0 }],
    assignments: { alpha: "work", beta: "work" },
    starred: [],
    muted: [],
    filters: { "section:work": "unreads" as const },
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();

  let claimed = ["beta"];
  let hidden = false;
  const rowListeners = new Set<() => void>();
  const stateListeners = new Set<() => void>();
  const subscribeRows = (listener: () => void) => {
    rowListeners.add(listener);
    return () => rowListeners.delete(listener);
  };

  const card: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    state: {
      snapshot: () => ({ hidden }),
      subscribe: (listener) => {
        stateListeners.add(listener);
        return () => stateListeners.delete(listener);
      },
    },
    component: ({ Row }) => {
      const ids = useSyncExternalStore(subscribeRows, () => claimed);
      return (
        <>
          {ids.map((id) => (
            <Row key={id} conversation={{ channelId: id, claim: true }} />
          ))}
        </>
      );
    },
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  const cards = [card];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    conversationClaiming: true,
    snapshot: () => cards,
    subscribe: () => () => {},
    register: () => {},
    registerCard: () => {},
  };

  const h = fixture(
    preferences.queries,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      { id: "beta", name: "beta", channelType: "stream" },
      { id: "gamma", name: "gamma", channelType: "stream" },
    ],
    sidebarSections,
  );
  try {
    render(h.view("alpha"));
    await screen.findByText("Review queue");

    const workBeta = () =>
      document.querySelector<HTMLButtonElement>(
        '[data-sidebar-section="group:work"] button[data-channel-id="beta"]',
      );
    expect(workBeta()).toBeNull();

    // Completing the card's last item removes the row and hides the card in one commit.
    act(() => {
      claimed = [];
      hidden = true;
      for (const listener of rowListeners) listener();
      for (const listener of stateListeners) listener();
    });

    // beta is held visible in Work past its Unreads filter, without a "Moved to" announcement.
    const heldRow = workBeta();
    expect(heldRow).not.toBeNull();
    expect(heldRow?.closest("[data-card-held]")).not.toBeNull();
    expect(screen.queryByText(/Moved to Work/)).toBeNull();

    // Moving focus elsewhere releases the hold and lets the Unreads filter apply.
    const alphaRow = document.querySelector<HTMLButtonElement>(
      '[data-sidebar-section="group:work"] button[data-channel-id="alpha"]',
    );
    if (!alphaRow) throw new Error("expected alpha row");
    act(() => alphaRow.focus());
    expect(screen.queryByRole("button", { name: "beta" })).toBeNull();
    await waitFor(() => expect(workBeta()).toBeNull());
  } finally {
    preferences.dispose();
  }
});

it("does not hold rows when multiple conversations unclaim at once, on card error fallback, or on plugin unload", async () => {
  const saved = {
    sections: [{ id: "work", name: "Work", icon: "🗂️", order: 0 }],
    assignments: { alpha: "work", beta: "work", gamma: "work" },
    starred: [],
    muted: [],
    filters: { "section:work": "unreads" as const },
  };
  const preferences = createSidebarPreferencesStore({
    read: async () => saved,
    available: true,
    write: async () => saved,
    writeStar: async () => [],
  });
  await preferences.queries.ensure();

  let rowSnapshot = { claimed: ["beta", "gamma"], shouldThrow: false };
  const rowListeners = new Set<() => void>();
  const cardListeners = new Set<() => void>();
  const subscribeRows = (listener: () => void) => {
    rowListeners.add(listener);
    return () => rowListeners.delete(listener);
  };

  const card: RegisteredSidebarCard = {
    id: "queue",
    title: "Review queue",
    component: ({ Row }) => {
      const snap = useSyncExternalStore(subscribeRows, () => rowSnapshot);
      if (snap.shouldThrow) throw new Error("card crash");
      return (
        <>
          {snap.claimed.map((id) => (
            <Row key={id} conversation={{ channelId: id, claim: true }} />
          ))}
        </>
      );
    },
    key: "fixture/queue",
    pluginId: "fixture",
    revision: "one",
  };
  let cards: readonly RegisteredSidebarCard[] = [card];
  const sidebarSections: SidebarSections = {
    version: 1,
    conversationRows: true,
    cardLifecycle: true,
    conversationClaiming: true,
    snapshot: () => cards,
    subscribe: (listener) => {
      cardListeners.add(listener);
      return () => cardListeners.delete(listener);
    },
    register: () => {},
    registerCard: () => {},
  };

  const h = fixture(
    preferences.queries,
    "ready",
    [
      { id: "alpha", name: "alpha", channelType: "stream" },
      { id: "beta", name: "beta", channelType: "stream" },
      { id: "gamma", name: "gamma", channelType: "stream" },
    ],
    sidebarSections,
  );
  try {
    render(h.view("alpha"));
    await screen.findByText("Review queue");

    const workRow = (id: string) =>
      document.querySelector<HTMLButtonElement>(
        `[data-sidebar-section="group:work"] button[data-channel-id="${id}"]`,
      );

    // Dropping multiple rows at once does not hold either past the Unreads filter.
    act(() => {
      rowSnapshot = { claimed: [], shouldThrow: false };
      for (const listener of rowListeners) listener();
    });
    expect(workRow("beta")).toBeNull();
    expect(workRow("gamma")).toBeNull();

    // Re-claiming a single row, then crashing into error fallback does not hold it.
    act(() => {
      rowSnapshot = { claimed: ["beta"], shouldThrow: false };
      for (const listener of rowListeners) listener();
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    try {
      act(() => {
        rowSnapshot = { claimed: ["beta"], shouldThrow: true };
        for (const listener of rowListeners) listener();
      });
    } finally {
      consoleError.mockRestore();
    }
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Review queue is unavailable",
    );
    expect(workRow("beta")).toBeNull();

    // Recover via Retry, then unload the plugin card: beta is not held.
    rowSnapshot = { claimed: ["beta"], shouldThrow: false };
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      document.querySelector(
        '[data-sidebar-section="plugin:fixture/queue"] button[data-sidebar-channel-id="beta"]',
      ),
    ).not.toBeNull();
    act(() => {
      cards = [];
      for (const listener of cardListeners) listener();
    });
    expect(workRow("beta")).toBeNull();
  } finally {
    preferences.dispose();
  }
});
