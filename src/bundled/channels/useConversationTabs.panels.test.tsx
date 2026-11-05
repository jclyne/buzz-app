// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  PanelWorkspace,
  usePanelTabTitle,
} from "../../features/panels/PanelWorkspace";
import type {
  PanelProps,
  Panels,
  RegisteredPanel,
} from "../../features/panels/service";
import type { RelayData } from "../../features/relay/service";
import type { RelaySession } from "../../features/relay/session";
import { useChannelTabState } from "./useChannelTabState";
import { useConversationTabs } from "./useConversationTabs";

afterEach(cleanup);

it.each([
  ["main", true],
  ["side", true],
  ["main", false],
  ["side", false],
  ["main", undefined],
  ["side", undefined],
] as const)(
  "preserves %s panel lifetimes with deferred mounting=%s",
  (pane, deferUntilShown) => {
    const channels = [
      { id: "alpha", name: "Alpha" },
      { id: "beta", name: "Beta" },
    ];
    const mounted = new Set<string>();
    const disposed: string[] = [];
    let revision = 0;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
    const snapshot = () => revision;
    const panel = {
      key: "app",
      title: "App",
      keepOpen: true,
      ...(deferUntilShown !== undefined && { deferUntilShown }),
      component: function Content({ target }: PanelProps) {
        usePanelTabTitle(target);
        const current = useSyncExternalStore(subscribe, snapshot, snapshot);
        useEffect(() => {
          mounted.add(target);
          return () => {
            mounted.delete(target);
            disposed.push(target);
          };
        }, [target]);
        return (
          <input
            aria-label={`Draft ${target}`}
            aria-description={`Background revision ${current}`}
          />
        );
      },
    } as RegisteredPanel;
    const available = [panel];
    const panels = {
      snapshot: () => available,
      subscribe: () => () => {},
    } as unknown as Panels;
    const session = {
      viewer: "viewer",
      channels: { list: () => ({ channels }), window: () => ({ rows: [] }) },
    } as unknown as RelaySession;
    const relay = {
      snapshot: () => ({ status: "ready", session }),
    } as unknown as RelayData;
    let state!: ReturnType<typeof useChannelTabState>;
    let workspace!: ReturnType<typeof useConversationTabs>;
    function Harness({ channelId }: { channelId: string }) {
      const previous = useRef<string>(undefined);
      const continuingVisit = previous.current === channelId;
      useLayoutEffect(() => {
        previous.current = channelId;
      }, [channelId]);
      state = useChannelTabState(session, channelId);
      workspace = useConversationTabs({
        profiles: new Map(),
        state,
        relay,
        session,
        panels,
        current: channels.find((channel) => channel.id === channelId),
        channels,
        scope: "scope:viewer",
        conversationIcon: () => null,
        leadingIds: [],
        continuingVisit,
        mainPane: true,
        isLive: () => true,
        openLink: () => false,
      });
      return (
        <PanelWorkspace
          key={channelId}
          main={pane === "main"}
          value={
            pane === "main" ? workspace.selectedMain : workspace.selectedTab
          }
          select={(id) =>
            pane === "main"
              ? state.selectMain(id)
              : workspace.selectPanelTab(id)
          }
          items={pane === "main" ? workspace.mainItems : workspace.items}
        />
      );
    }
    const view = render(
      <StrictMode>
        <Harness channelId="alpha" />
      </StrictMode>,
    );
    const entries = Array.from({ length: 50 }, (_, index) => ({
      panel,
      channelId: "alpha",
      target: `target-${index}`,
    }));
    act(() => {
      for (const entry of entries) workspace.open(entry, true);
      if (pane === "main")
        for (const entry of entries)
          state.moveEntry(`app:${entry.target}`, "main");
      else {
        state.select("app:target-49");
        state.setPaneOpen(false);
      }
    });
    expect(screen.getAllByRole("tab")).toHaveLength(50);
    if (pane === "side") {
      expect(mounted.size).toBe(deferUntilShown ? 0 : 50);
      act(() => state.setPaneOpen(true));
    }
    const allTargets = entries.map((entry) => entry.target);
    expect([...mounted]).toEqual(deferUntilShown ? ["target-49"] : allTargets);
    if (!deferUntilShown)
      expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
        allTargets,
      );
    const draft = screen.getByRole("textbox", { name: "Draft target-49" });
    fireEvent.change(draft, { target: { value: "Unfinished reply" } });
    act(() =>
      pane === "main"
        ? state.selectMain("app:target-0")
        : workspace.selectPanelTab("app:target-0"),
    );
    expect([...mounted].sort()).toEqual(
      deferUntilShown ? ["target-0", "target-49"] : [...allTargets].sort(),
    );
    expect(draft).toBeInTheDocument();
    act(() => {
      revision++;
      for (const listener of listeners) listener();
    });
    expect(draft).toHaveAttribute("aria-description", "Background revision 1");
    act(() =>
      pane === "main"
        ? state.selectMain("app:target-49")
        : workspace.selectPanelTab("app:target-49"),
    );
    expect(screen.getByRole("textbox", { name: "Draft target-49" })).toBe(
      draft,
    );
    expect(draft).toHaveValue("Unfinished reply");
    if (pane === "side") {
      act(() => {
        state.moveEntry("app:target-49", "main");
        workspace.open(entries[49], true, "side");
      });
      expect(
        document.querySelector("[data-panel-workspace]")?.contains(draft),
      ).toBe(true);
      expect(draft).toHaveValue("Unfinished reply");
    }
    view.rerender(
      <StrictMode>
        <Harness channelId="beta" />
      </StrictMode>,
    );
    expect(mounted.size).toBe(0);
    view.rerender(
      <StrictMode>
        <Harness channelId="alpha" />
      </StrictMode>,
    );
    expect([...mounted]).toEqual(deferUntilShown ? ["target-49"] : allTargets);
    expect(screen.getAllByRole("tab")).toHaveLength(50);
    expect(
      screen
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("data-tab-value")),
    ).toEqual(entries.map((entry) => `app:${entry.target}`));
    act(() => workspace.closeOtherTabs("app:target-49"));
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    act(() => workspace.closeAllTabs());
    expect(mounted.size).toBe(0);
    expect(disposed).toContain("target-0");
    act(() => {
      workspace.open({ panel, channelId: "alpha", target: "target-0" }, true);
      if (pane === "main") state.moveEntry("app:target-0", "main");
    });
    expect(screen.getByRole("textbox", { name: "Draft target-0" })).toHaveValue(
      "",
    );
    view.unmount();
    expect(mounted.size).toBe(0);
    expect(listeners.size).toBe(0);
  },
);

it("keeps a channel's menu tab while away and drops it if the channel became ineligible", () => {
  const channels = [
    { id: "alpha", name: "Alpha" },
    { id: "beta", name: "Beta" },
  ];
  const panel = {
    key: "canvas",
    title: "Canvas",
    channelMenu: { label: "View canvas", eligible: () => true },
    component: () => <p>Canvas contents</p>,
  } as unknown as RegisteredPanel;
  const available = [panel];
  const panels = {
    snapshot: () => available,
    subscribe: () => () => {},
  } as unknown as Panels;
  const session = {
    viewer: "viewer",
    channels: { list: () => ({ channels }), window: () => ({ rows: [] }) },
  } as unknown as RelaySession;
  const relay = {
    snapshot: () => ({ status: "ready", session }),
  } as unknown as RelayData;
  // Stands in for ChannelsPage's membership/archive eligibility check.
  const eligibleChannels = new Set(["alpha", "beta"]);
  let state!: ReturnType<typeof useChannelTabState>;
  let workspace!: ReturnType<typeof useConversationTabs>;
  function Harness({ channelId }: { channelId: string }) {
    state = useChannelTabState(session, channelId);
    workspace = useConversationTabs({
      profiles: new Map(),
      state,
      relay,
      session,
      panels,
      current: channels.find((channel) => channel.id === channelId),
      channels,
      scope: "scope:viewer",
      conversationIcon: () => null,
      leadingIds: [],
      continuingVisit: false,
      mainPane: true,
      isLive: () => true,
      openLink: () => false,
      eligible: (entry) =>
        entry.channelId === channelId && eligibleChannels.has(channelId),
    });
    return (
      <PanelWorkspace
        key={channelId}
        value={workspace.selectedTab}
        select={(id) => workspace.selectPanelTab(id)}
        items={workspace.items}
      />
    );
  }
  const view = render(<Harness channelId="alpha" />);
  act(() =>
    workspace.open({ panel, channelId: "alpha", target: "alpha" }, true),
  );
  expect(screen.getByText("Canvas contents")).toBeInTheDocument();
  view.rerender(<Harness channelId="beta" />);
  expect(screen.queryByText("Canvas contents")).not.toBeInTheDocument();
  view.rerender(<Harness channelId="alpha" />);
  expect(screen.getByText("Canvas contents")).toBeInTheDocument();
  view.rerender(<Harness channelId="beta" />);
  eligibleChannels.delete("alpha");
  view.rerender(<Harness channelId="alpha" />);
  expect(screen.queryByText("Canvas contents")).not.toBeInTheDocument();
  expect(state.entries).toEqual([]);
  // Regaining eligibility does not reopen what was dropped.
  eligibleChannels.add("alpha");
  view.rerender(<Harness channelId="beta" />);
  view.rerender(<Harness channelId="alpha" />);
  expect(screen.queryByText("Canvas contents")).not.toBeInTheDocument();
});

vi.mock("../../features/messages/MediaReviewViewer", () => ({
  MediaReviewViewer: () => <div>Open media viewer</div>,
}));

it.each(["side", "main"] as const)(
  "only allows visible %s panels to open media, including captured callbacks",
  (pane) => {
    let context: PanelProps["context"];
    const panel = {
      key: "media",
      title: "Media",
      keepOpen: true,
      component: (props: PanelProps) => {
        context = props.context;
        return <p>Panel contents</p>;
      },
    } as RegisteredPanel;
    const channels = [{ id: "alpha", name: "Alpha" }];
    const available = [panel];
    const panels = {
      snapshot: () => available,
      subscribe: () => () => {},
    } as unknown as Panels;
    const session = {
      viewer: "viewer",
      channels: { list: () => ({ channels }), window: () => ({ rows: [] }) },
    } as unknown as RelaySession;
    const relay = {
      snapshot: () => ({ status: "ready", session }),
    } as unknown as RelayData;
    let state!: ReturnType<typeof useChannelTabState>;
    let workspace!: ReturnType<typeof useConversationTabs>;
    function Harness() {
      state = useChannelTabState(session, "alpha");
      workspace = useConversationTabs({
        profiles: new Map(),
        state,
        relay,
        session,
        panels,
        current: channels[0],
        channels,
        scope: "scope:viewer",
        conversationIcon: () => null,
        leadingIds: [],
        continuingVisit: true,
        mainPane: true,
        isLive: () => true,
        openLink: () => false,
      });
      return (
        <PanelWorkspace
          main={pane === "main"}
          value={
            pane === "main" ? workspace.selectedMain : workspace.selectedTab
          }
          select={() => {}}
          items={pane === "main" ? workspace.mainItems : workspace.items}
        />
      );
    }
    render(<Harness />);
    act(() => {
      workspace.open({ panel, channelId: "alpha", target: "alpha" }, true);
      if (pane === "main") state.moveEntry("media:alpha", "main");
    });
    const open = context?.openMedia;
    expect(open).toBeDefined();
    const attachment = {
      url: "https://example.org/image.png",
      kind: "image" as const,
    };
    act(() => {
      expect(open?.("message", attachment)).toBe(true);
    });
    expect(screen.getByText("Open media viewer")).toBeInTheDocument();
    act(() => state.setPaneOpen(false));
    expect(screen.getByText("Panel contents")).toBeInTheDocument();
    act(() => {
      expect(open?.("message", attachment)).toBe(pane === "main");
    });
    if (pane === "side")
      expect(screen.queryByText("Open media viewer")).toBeNull();
    else expect(screen.getByText("Open media viewer")).toBeInTheDocument();
    act(() => state.setPaneOpen(true));
    act(() => {
      expect(context?.openMedia?.("message", attachment)).toBe(true);
    });
    expect(screen.getByText("Open media viewer")).toBeInTheDocument();
  },
);

it("keeps layer panel callbacks live across host renders with fresh opening objects", () => {
  const seen: Array<{
    close: () => void;
    open: ((target: string) => boolean) | undefined;
    push: ((target: string) => boolean) | undefined;
  }> = [];
  const panel = {
    key: "fixture/layer",
    title: "Layer",
    component: ({ close, context }: PanelProps) => {
      seen.push({ close, open: context?.open, push: context?.push });
      return <p>Layer contents</p>;
    },
  } as RegisteredPanel;
  const available = [panel];
  const panels = {
    snapshot: () => available,
    subscribe: () => () => {},
    resolve: () => panel,
  } as unknown as Panels;
  const channels = [{ id: "alpha", name: "Alpha", kind: "channel" as const }];
  const session = {
    viewer: "a".repeat(64),
    channels: {
      list: () => ({ channels }),
      subscribe: () => () => {},
    },
  } as unknown as RelaySession;
  const relay = {
    snapshot: () => ({ status: "ready", session }),
  } as unknown as RelayData;
  const navigate = vi.fn(() => true);
  const close = vi.fn();
  function Harness({ target }: { target: string }) {
    const state = useChannelTabState(session, "alpha");
    const workspace = useConversationTabs({
      profiles: new Map(),
      state,
      relay,
      session,
      panels,
      current: channels[0],
      channels,
      scope: "scope:viewer",
      conversationIcon: () => null,
      leadingIds: [],
      continuingVisit: true,
      mainPane: true,
      isLive: () => true,
      openLink: () => false,
    });
    // ChannelsPage.renderLayer creates a fresh opening object on every render.
    return workspace.renderLayerPanel(
      { panel, channelId: "alpha", target },
      { navigate, close },
    );
  }
  const view = render(<Harness target="doc-1" />);
  expect(seen).toHaveLength(1);
  const captured = seen[0];
  view.rerender(<Harness target="doc-1" />);
  expect(seen).toHaveLength(1);
  expect(captured?.open?.("doc-2")).toBe(true);
  expect(captured?.push?.("doc-3")).toBe(true);
  captured?.close();
  expect(navigate).toHaveBeenCalledWith("doc-2");
  expect(navigate).toHaveBeenCalledWith("doc-3");
  expect(close).toHaveBeenCalledTimes(1);
  // Changing target retires the earlier layer's callbacks.
  view.rerender(<Harness target="doc-2" />);
  expect(seen).toHaveLength(2);
  expect(captured?.open?.("stale")).toBe(false);
  captured?.close();
  expect(navigate).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(1);
});

it("returns a link's named focus target when its panel closes, and hands it to the host", () => {
  const profile: RegisteredPanel = {
    id: "profile",
    key: "fixture:profile",
    pluginId: "fixture",
    revision: "1",
    title: "Profile",
    matches: (target) => target === "fixture:profile",
    component: () => <p>Profile content</p>,
  };
  const available = [profile];
  const panels = {
    snapshot: () => available,
    subscribe: () => () => {},
    resolve: (target: string) =>
      profile.matches(target) ? profile : undefined,
  } as unknown as Panels;
  const channels = [{ id: "alpha", name: "Alpha" }];
  const session = {
    viewer: "viewer",
    channels: { list: () => ({ channels }), window: () => ({ rows: [] }) },
  } as unknown as RelaySession;
  const relay = {
    snapshot: () => ({ status: "ready", session }),
  } as unknown as RelayData;
  const openLink = vi.fn(() => true);
  let workspace!: ReturnType<typeof useConversationTabs>;
  function Harness({ comment }: { comment: boolean }) {
    const state = useChannelTabState(session, "alpha");
    workspace = useConversationTabs({
      profiles: new Map(),
      state,
      relay,
      session,
      panels,
      current: channels[0],
      channels,
      scope: "scope:viewer",
      conversationIcon: () => null,
      leadingIds: [],
      continuingVisit: true,
      isLive: () => true,
      openLink,
    });
    return (
      <>
        <button type="button">View image</button>
        {/* A review comment, which leaves with its review. */}
        {comment && <button type="button">View Sam profile</button>}
        <PanelWorkspace
          value={workspace.selectedTab}
          select={(id) => workspace.selectPanelTab(id)}
          items={workspace.items}
        />
      </>
    );
  }
  const view = render(<Harness comment />);
  const opener = screen.getByRole("button", { name: "View image" });
  screen.getByRole("button", { name: "View Sam profile" }).focus();
  const message = `buzz://message?channel=alpha&id=${"a".repeat(64)}`;
  act(() => {
    expect(
      workspace.openConversationLink("alpha", message, {
        returnFocus: opener,
      }),
    ).toBe(true);
  });
  expect(openLink).toHaveBeenCalledWith(message, undefined, opener);
  act(() => {
    expect(
      workspace.openConversationLink("alpha", "fixture:profile", {
        returnFocus: opener,
      }),
    ).toBe(true);
  });
  view.rerender(<Harness comment={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Close Profile tab" }));
  expect(opener).toHaveFocus();
});
