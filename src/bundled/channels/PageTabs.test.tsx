// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { Context } from "@deepseek-ai/cordis";
import { formatPublicKey } from "../../shared/identity/public-key";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, use } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConversationHostServices } from "../../features/conversation/ConversationHost";
import type {
  ConversationExtensions,
  ConversationWorkspaceHandle,
} from "../../features/conversation/contracts";
import { LinkThreadTabContext } from "../../features/conversation/LinkLabelContext";
import { MessageMarkdown } from "../../features/messages/MessageMarkdown";
import { setThreadPlacementPreference } from "../../features/messages/thread-preferences";
import {
  setReplyTarget,
  replyTarget,
  threadDraftKey,
} from "../../features/messages/reply-target";
import { PanelsService } from "../../features/panels/service";
import type { ChannelMessage } from "../../features/relay/contracts";
import type { RelaySession } from "../../features/relay/session";
import type { ConversationTab as Tab } from "./useChannelTabState";
import {
  ConversationWorkspace,
  PageTabs,
  type PageTabOptions,
  type PageTabTarget,
} from "./PageTabs";

const panelTarget = "example-plugin://task/123";
const tabOnlyUrl = "https://example.org/app";
const panelLinkMessage: ChannelMessage = {
  id: "panel-link-message",
  channelId: "alpha",
  authorId: "author",
  content: `[Open task](${panelTarget}) [Visit app](${tabOnlyUrl}) [App panel](example-plugin://app) [Settings](buzz://settings)`,
  createdAt: 1,
  mentions: [],
  participants: [],
  attachments: [],
  reactions: [],
  replyCount: 0,
  emoji: [],
};

// The tab's own conversation has its mounted suite; this owner places it.
vi.mock("./ConversationTab", async () => {
  const { LayerReader } = await import("../../features/messages/LayerReader");
  const { ComposerScopeProvider } = await import(
    "../../features/messages/composer-overlay"
  );
  const hold = await import("../../features/messages/reply-hold");
  // What the tab's own composer reads, as the real tab claims it.
  const Composer = () => {
    const { composerDefault } = hold.useReplyHold();
    return composerDefault ? (
      <p>Composer addressed to {composerDefault}</p>
    ) : null;
  };
  return {
    ConversationTab: ({
      tab,
      channel,
      visit,
      onResolvedRoot,
      parent,
      intro,
      trailing,
      canOpenLink,
      openLink,
      openThread,
      sheet,
    }: {
      intro?: import("react").ReactNode;
      trailing?: { content(state: object): import("react").ReactNode };
      tab: Tab;
      channel: { name: string };
      visit: boolean;
      onResolvedRoot?: (rootId: string) => void;
      parent?: { label: string; open(): void };
      canOpenLink(target: string): boolean;
      openLink(target: string): boolean;
      openThread(id: string, root: string, intent?: "reply"): void;
      sheet?: import("react").ReactNode;
    }) => (
      <div
        data-tab={tab.id}
        data-message={tab.messageId}
        data-reveal={tab.revealRequest}
        data-mark-read={tab.kind === "conversation" ? tab.markRead : undefined}
        data-focus={tab.focusRequest}
        data-reply={tab.kind === "thread" ? tab.replyRequest : undefined}
      >
        {intro}
        {tab.kind === "conversation" && (
          <>
            <button type="button" onClick={() => openThread("root", "root")}>
              View replies
            </button>
            <button
              type="button"
              onClick={() => openThread("root", "root", "reply")}
            >
              Reply to root
            </button>
          </>
        )}
        {tab.kind} in {channel.name}
        {trailing?.content({ expanded: false, toggle() {} })}
        {tab.messageId === panelLinkMessage.id && (
          <MessageMarkdown
            row={panelLinkMessage}
            media={() => undefined}
            canOpenLink={canOpenLink}
            onOpenLink={openLink}
          />
        )}
        {!visit && " unvisited"}
        {onResolvedRoot && (
          <button type="button" onClick={() => onResolvedRoot("older")}>
            Resolve root
          </button>
        )}
        {parent && (
          <button type="button" onClick={parent.open}>
            {parent.label}
          </button>
        )}
        <hold.ClaimMainDraft>
          <hold.MainComposer>
            <Composer />
          </hold.MainComposer>
        </hold.ClaimMainDraft>
        {sheet}
        <ComposerScopeProvider>
          <LayerReader channelId={tab.channelId} />
        </ComposerScopeProvider>
      </div>
    ),
  };
});
// The sheet draws itself over a mounted composer; this owner decides it shows.
vi.mock("./InlineThreadSheet", () => ({
  InlineThreadSheet: ({
    channelId,
    rootId,
    messageId,
    close,
    onResolvedRoot,
  }: {
    channelId: string;
    rootId: string;
    messageId?: string;
    close(): void;
    onResolvedRoot?: (rootId: string) => void;
  }) => (
    <section aria-label="Inline thread">
      {`${rootId} in ${channelId} at ${messageId ?? rootId}`}
      <button type="button" onClick={close}>
        Close thread
      </button>
      <button type="button" onClick={() => onResolvedRoot?.("root")}>
        Resolve root
      </button>
    </section>
  ),
}));
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function fixture(visits?: boolean) {
  const channels = [
    { id: "alpha", name: "alpha" },
    { id: "beta", name: "beta" },
    { id: "pending", name: "pending", cached: true },
    // Joined, but not shown in a channel list.
    { id: "archive", name: "archive", archived: true },
    { id: "guest", name: "guest", readOnly: true, viewerRole: "guest" },
    { id: "dm", name: "Alice", channelType: "dm" },
    {
      id: "group",
      name: "Everyone",
      channelType: "dm",
      participants: ["a", "b", "e", "z"].map((c) => c.repeat(64)),
    },
  ];
  let list = { channels };
  const listeners = new Set<() => void>();
  const rows = { rows: [{ id: "root", content: "Root text" }] };
  const profiles = new Map([
    ["a".repeat(64), { name: "Ann" }],
    ["b".repeat(64), { name: "Bob" }],
    ["z".repeat(64), { name: "Zed" }],
  ]);
  const available: never[] = [];
  const session = {
    viewer: "viewer",
    live: {
      subscribe: () => () => {},
      snapshot: () => ({ roster: { state: "loading" } }),
    },
    outbox: { supports: () => true },
    channels: {
      ensureList: () => () => {},
      subscribeList: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      list: () => list,
      window: () => rows,
    },
    profiles: {
      snapshot: () => profiles,
      subscribe: () => () => {},
      ensure: () => Promise.resolve(),
    },
  } as unknown as RelaySession;
  const connection = {
    status: "ready",
    session,
    scope: "origin:viewer",
    viewer: "viewer",
    origin: "origin",
  };
  const host = {
    relay: { snapshot: () => connection },
    panels: {
      snapshot: () => available,
      subscribe: () => () => {},
      resolve: () => undefined,
      handleOpenRequests: () => () => {},
    },
    navigation: { open: vi.fn() },
  } as unknown as ConversationHostServices;
  let open: (target: PageTabTarget, options?: PageTabOptions) => boolean = () =>
    false;
  let close: (target: PageTabTarget) => boolean = () => false;
  let isOpen: (target: PageTabTarget) => boolean = () => false;
  const openers = new Set<typeof open>();
  // What a message link's Open link calls for a thread in another channel.
  let link: (channelId: string, rootId: string) => boolean = () => false;
  function Links() {
    const linked = use(LinkThreadTabContext);
    link = (channelId, rootId) => !!linked?.(channelId, rootId, rootId);
    return null;
  }
  render(
    <PageTabs
      id="switchboard"
      session={session}
      scope="origin:viewer"
      label="Switchboard"
      host={host}
      extensions={{} as ConversationExtensions}
      visits={visits}
    >
      {(next, closer, opened) => {
        open = next;
        close = closer;
        isOpen = opened;
        openers.add(next);
        return (
          <>
            <p>Chat list</p>
            <Links />
          </>
        );
      }}
    </PageTabs>,
  );
  return {
    host,
    session,
    openers,
    confirmPending() {
      list = {
        channels: channels.map((c) => (c.cached ? { ...c, cached: false } : c)),
      };
      act(() => {
        for (const notify of listeners) notify();
      });
    },
    navigation: host.navigation,
    open(target: PageTabTarget, options?: PageTabOptions) {
      let opened = false;
      act(() => {
        opened = open(target, options);
      });
      return opened;
    },
    isOpen: (target: PageTabTarget) => isOpen(target),
    link(channelId: string, rootId: string) {
      let opened = false;
      act(() => {
        opened = link(channelId, rootId);
      });
      return opened;
    },
    close(target: PageTabTarget) {
      let closed = false;
      act(() => {
        closed = close(target);
      });
      return closed;
    },
  };
}
const tabs = (name: string) =>
  within(screen.getByRole("tablist", { name }))
    .getAllByRole("tab")
    .map((tab) => tab.textContent);

const side = () => {
  const list = screen
    .getAllByRole("tablist")
    .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs");
  return within(list as HTMLElement)
    .getAllByRole("tab")
    .map((tab) => tab.textContent);
};

it("keeps the page in view, opening threads in the side pane", () => {
  setThreadPlacementPreference("main");
  const page = fixture();
  expect(screen.getByText("Chat list")).toBeVisible();
  expect(page.open({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(tabs("Switchboard tabs")).toEqual(["Switchboard"]);
  expect(side()).toEqual(["Root text"]);
  expect(screen.getByText("Chat list")).toBeVisible();
  expect(screen.getByText("thread in alpha")).toBeVisible();
});

it("replaces the last opened tab unless asked to keep it", () => {
  const page = fixture();
  expect(page.open({ channelId: "missing" })).toBe(false);
  // Membership a cached channel has not confirmed cannot show a tab.
  expect(page.open({ channelId: "pending" })).toBe(false);
  expect(page.open({ channelId: "beta" })).toBe(true);
  expect(page.open({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(side()).toEqual(["Root text"]);
  expect(page.open({ channelId: "beta" }, { keep: true })).toBe(true);
  expect(page.open({ channelId: "alpha" })).toBe(true);
  expect(side()).toEqual(["beta", "alpha"]);
  // Opening a kept tab's conversation again selects it in place.
  expect(page.open({ channelId: "beta" })).toBe(true);
  expect(side()).toEqual(["beta", "alpha"]);
  expect(screen.getByText("conversation in beta")).toBeVisible();
  // Pages can depend on one opener across the renders its tabs cause.
  expect(page.openers.size).toBe(1);
});

// A thread tab reads its channel; only a conversation tab, which mounts a
// composer, needs one the viewer can post in. Neither kind of channel is in
// the page's own rows: the sidebar leaves an archived channel out.
it.each(["archive", "guest"])(
  "opens a thread of the %s channel from a row and from a link, but not its conversation",
  (channelId) => {
    const page = fixture();
    expect(page.open({ channelId })).toBe(false);
    expect(page.open({ channelId, threadId: "root" })).toBe(true);
    expect(screen.getByText(`thread in ${channelId}`)).toBeVisible();
    expect(page.close({ channelId, threadId: "root" })).toBe(true);
    // Under Inline, Open link opens as a click does, so only a pane
    // setting opens its tab here.
    setThreadPlacementPreference("side");
    expect(page.link(channelId, "root")).toBe(true);
    expect(screen.getByText(`thread in ${channelId}`)).toBeVisible();
  },
);

it("gives each conversation tab its sidebar icon", () => {
  const page = fixture();
  expect(page.open({ channelId: "beta" })).toBe(true);
  expect(page.open({ channelId: "dm" }, { keep: true })).toBe(true);
  const list = screen
    .getAllByRole("tablist")
    .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs");
  expect(
    within(list as HTMLElement)
      .getAllByRole("tab")
      .map(
        (tab) =>
          `${
            tab
              .querySelector("svg")
              ?.getAttribute("class")
              ?.match(/tabler-icon-[\w-]+/)?.[0]
          } ${tab.textContent}`,
      ),
  ).toEqual(["tabler-icon-hash beta", "tabler-icon-message-circle Alice"]);
});

it("opens a thread moved to the main pane where it is", () => {
  const page = fixture();
  expect(page.open({ channelId: "alpha", threadId: "root" })).toBe(true);
  act(() => {
    fireEvent.keyDown(screen.getByRole("tab", { name: /Root text/ }), {
      key: "ArrowLeft",
      altKey: true,
      shiftKey: true,
    });
  });
  expect(tabs("Switchboard tabs")).toEqual(["Switchboard", "Root text"]);
  expect(page.open({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(tabs("Switchboard tabs")).toEqual(["Switchboard", "Root text"]);
  // The next plain open does not replace it.
  expect(page.open({ channelId: "beta" })).toBe(true);
  expect(tabs("Switchboard tabs")).toEqual(["Switchboard", "Root text"]);
  expect(side()).toEqual(["beta"]);
});

it("opens at a message, asking again on each open, with the page's read choice", () => {
  const page = fixture();
  expect(
    page.open({ channelId: "beta", messageId: "post" }, { markRead: false }),
  ).toBe(true);
  const tab = () => screen.getByText("conversation in beta");
  expect(tab()).toHaveAttribute("data-message", "post");
  expect(tab()).toHaveAttribute("data-reveal", "1");
  expect(tab()).toHaveAttribute("data-mark-read", "false");
  // The same message again reveals it again; a later open sets the read choice.
  page.open({ channelId: "beta", messageId: "post" }, { markRead: false });
  expect(tab()).toHaveAttribute("data-reveal", "2");
  page.open({ channelId: "beta" });
  expect(tab()).not.toHaveAttribute("data-message");
  expect(tab()).not.toHaveAttribute("data-mark-read");
  expect(side()).toEqual(["beta"]);
});

it("opens a thread at one of its messages", () => {
  const page = fixture();
  page.open({ channelId: "alpha", threadId: "root", messageId: "reply" });
  const thread = () => screen.getByText("thread in alpha");
  expect(thread()).toHaveAttribute("data-message", "reply");
  expect(thread()).toHaveAttribute("data-reveal", "1");
  // Each open at a message asks the reader to show it again.
  page.open({ channelId: "alpha", threadId: "root", messageId: "reply" });
  expect(thread()).toHaveAttribute("data-reveal", "2");
  // Opening the thread itself asks for no reveal, and drops the reply's.
  page.open({ channelId: "alpha", threadId: "root" });
  expect(thread()).toHaveAttribute("data-message", "root");
  expect(thread()).not.toHaveAttribute("data-reveal");
});

it("reopens a thread opened at a reply in its tab once its root resolves", () => {
  const page = fixture();
  page.open({ channelId: "alpha", threadId: "reply" });
  const thread = () => screen.getByText("thread in alpha");
  const id = thread().getAttribute("data-tab");
  fireEvent.click(screen.getByRole("button", { name: "Resolve root" }));
  expect(
    page.open({ channelId: "alpha", threadId: "reply", messageId: "reply" }),
  ).toBe(true);
  expect(thread()).toHaveAttribute("data-tab", id);
  expect(thread()).toHaveAttribute("data-reveal", "1");
  expect(page.isOpen({ channelId: "alpha", threadId: "older" })).toBe(true);
});

it("opens a page's tabs without visiting their conversations when it asks", () => {
  const page = fixture(false);
  expect(
    page.open({ channelId: "alpha", threadId: "root", messageId: "reply" }),
  ).toBe(true);
  expect(screen.getByText("thread in alpha unvisited")).toHaveAttribute(
    "data-message",
    "reply",
  );
  expect(page.open({ channelId: "beta" })).toBe(true);
  expect(screen.getByText("conversation in beta unvisited")).toBeVisible();
});

it("closes a conversation's tab only when one is open", () => {
  const page = fixture();
  expect(page.close({ channelId: "alpha", threadId: "root" })).toBe(false);
  expect(page.open({ channelId: "beta" }, { keep: true })).toBe(true);
  expect(page.open({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(page.isOpen({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(page.close({ channelId: "alpha", threadId: "root" })).toBe(true);
  expect(page.isOpen({ channelId: "alpha", threadId: "root" })).toBe(false);
  expect(side()).toEqual(["beta"]);
  expect(page.close({ channelId: "beta" })).toBe(true);
  expect(screen.getAllByRole("tablist")).toHaveLength(1);
});

it("focuses the composer of each tab it opens, except at a message", () => {
  const page = fixture();
  const tab = () => screen.getByText("conversation in beta");
  const thread = () => screen.getByText("thread in alpha");
  page.open({ channelId: "beta" });
  expect(tab()).toHaveAttribute("data-focus", "1");
  page.open({ channelId: "beta" });
  expect(tab()).toHaveAttribute("data-focus", "2");
  page.open({ channelId: "beta", messageId: "post" });
  expect(tab()).toHaveAttribute("data-focus", "2");
  page.open({ channelId: "alpha", threadId: "root" }, { keep: true });
  expect(thread()).toHaveAttribute("data-focus", "1");
  page.open({ channelId: "alpha", threadId: "root", messageId: "reply" });
  expect(thread()).toHaveAttribute("data-focus", "1");
  page.open({ channelId: "alpha", threadId: "root" });
  expect(thread()).toHaveAttribute("data-focus", "2");
  // Focus is not a Reply, which would retarget the reply box at the root.
  expect(thread()).not.toHaveAttribute("data-reply");
});

it("names a thread's conversation inside it, linking where the menu's Open in channel goes", async () => {
  const user = userEvent.setup();
  const page = fixture();
  page.open({ channelId: "alpha", threadId: "root", messageId: "reply" });
  await user.click(screen.getByRole("button", { name: "#alpha" }));
  expect(page.navigation.open).toHaveBeenLastCalledWith({
    version: 1,
    kind: "conversation",
    scope: { viewer: "viewer", communityOrigin: "origin" },
    channelId: "alpha",
    messageId: "root",
    context: "channel",
  });
  page.open({ channelId: "dm", threadId: "root" });
  expect(screen.getByRole("button", { name: "DM · Alice" })).toBeVisible();
  // A group DM's caption bounds its names as Inbox rows do; its tab lists all.
  page.open({ channelId: "group", threadId: "root" });
  expect(
    screen.getByRole("button", {
      name: `DM · Ann, Bob, ${formatPublicKey("e".repeat(64))} +1`,
    }),
  ).toBeVisible();
  expect(screen.getByRole("tab", { name: "Root text" })).toBeVisible();
});

it("opens a tab's conversation in its channel from the tab's menu", async () => {
  const user = userEvent.setup();
  const page = fixture();
  page.open({ channelId: "alpha", threadId: "root", messageId: "reply" });
  const scope = { viewer: "viewer", communityOrigin: "origin" };
  // The menu has handed focus back to the tab, so the destination can take it.
  let focused: Element | null = null;
  vi.mocked(page.navigation.open).mockImplementation(async () => {
    focused = document.activeElement;
    return { status: "opened" };
  });
  const thread = screen.getByRole("tab", { name: /Root text/ });
  await user.pointer({ keys: "[MouseRight]", target: thread });
  await user.click(
    await screen.findByRole("menuitem", { name: "Open in channel" }),
  );
  await vi.waitFor(() => expect(focused).toBe(thread));
  expect(page.navigation.open).toHaveBeenLastCalledWith({
    version: 1,
    kind: "conversation",
    scope,
    channelId: "alpha",
    messageId: "root",
    context: "channel",
  });
  page.open({ channelId: "beta" });
  await user.pointer({
    keys: "[MouseRight]",
    target: screen.getByRole("tab", { name: /beta/ }),
  });
  await user.click(
    await screen.findByRole("menuitem", { name: "Open in channel" }),
  );
  await vi.waitFor(() =>
    expect(page.navigation.open).toHaveBeenLastCalledWith({
      version: 1,
      kind: "conversation",
      scope,
      channelId: "beta",
    }),
  );
  // A DM's menu names where it goes.
  page.open({ channelId: "dm" });
  await user.pointer({
    keys: "[MouseRight]",
    target: screen.getByRole("tab", { name: /Alice/ }),
  });
  await user.click(await screen.findByRole("menuitem", { name: "Open in DM" }));
  await vi.waitFor(() =>
    expect(page.navigation.open).toHaveBeenLastCalledWith({
      version: 1,
      kind: "conversation",
      scope,
      channelId: "dm",
    }),
  );
});

it("a workspace owns its main reader, intro, menu, and no initial detail", async () => {
  const user = userEvent.setup();
  const f = fixture();
  cleanup();
  const source = vi.fn();
  render(
    <ConversationWorkspace
      id="task"
      session={f.session}
      scope="origin:viewer"
      target={{ channelId: "alpha", threadId: "root" }}
      label="Task"
      host={f.host}
      intro={<a href="buzz://channel/alpha">Source channel: #alpha</a>}
      actions={[{ label: "View in source channel", run: source }]}
    />,
  );
  expect(screen.queryByText("Chat list")).toBeNull();
  expect(screen.getByText("thread in alpha", { exact: false })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Source channel: #alpha" }),
  ).toBeVisible();
  expect(screen.queryAllByRole("tablist")).toHaveLength(1);
  await user.click(
    screen.getByRole("button", { name: "Conversation actions" }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "View in source channel" }),
  );
  expect(source).toHaveBeenCalledOnce();
});

it("a workspace gives its trailing content to its main reader", () => {
  const f = fixture();
  cleanup();
  render(
    <ConversationWorkspace
      id="task"
      session={f.session}
      scope="origin:viewer"
      target={{ channelId: "alpha" }}
      label="Task"
      host={f.host}
      trailing={{ restHeight: 100, content: () => <p>Decision card</p> }}
    />,
  );
  expect(screen.getByText("Decision card")).toBeVisible();
});

it("a workspace gives its composerDefault to its main reader's composer", () => {
  const f = fixture();
  cleanup();
  const workspace = (composerDefault?: string) => (
    <ConversationWorkspace
      id="task"
      session={f.session}
      scope="origin:viewer"
      target={{ channelId: "alpha", threadId: "root" }}
      label="Task"
      host={f.host}
      composerDefault={composerDefault}
    />
  );
  const view = render(workspace("a".repeat(64)));
  expect(
    screen.getByText(`Composer addressed to ${"a".repeat(64)}`),
  ).toBeVisible();
  view.rerender(workspace("b".repeat(64)));
  expect(
    screen.getByText(`Composer addressed to ${"b".repeat(64)}`),
  ).toBeVisible();
  view.rerender(workspace());
  expect(screen.queryByText(/Composer addressed to/)).toBeNull();
});

it.each([false, true])(
  "updates message links when a panel is added or removed (embedded=%s)",
  async (embedded) => {
    const f = fixture();
    cleanup();
    const root = new Context();
    root.provide("pluginStatus", {
      isActive: () => true,
      subscribe: () => () => {},
    });
    const panels = new PanelsService(root);
    try {
      render(
        <ConversationWorkspace
          embedded={embedded}
          id="panel-links"
          session={f.session}
          scope="origin:viewer"
          target={{ channelId: "alpha", messageId: panelLinkMessage.id }}
          label="Task"
          host={{ ...f.host, panels }}
        />,
      );
      expect(screen.getByText("Open task")).toBeVisible();
      expect(screen.queryByRole("link", { name: "Open task" })).toBeNull();
      const plugin = root.extend({
        pluginOwner: { id: "tasks", revision: "one" },
      });
      const fiber = plugin.plugin((ctx) => {
        ctx.panels.register({
          id: "app",
          title: "App",
          inline: false,
          matches: (target) =>
            target === tabOnlyUrl ||
            target === "example-plugin://app" ||
            target === "buzz://settings",
          component: () => <p>App content</p>,
        });
        ctx.panels.register({
          id: "task",
          title: "Task details",
          matches: (target) => target === panelTarget,
          component: () => <p>Task details panel</p>,
        });
      });
      await act(() => fiber.await());
      if (embedded) {
        const link = screen.getByRole("link", { name: "Visit app" });
        expect(link).toHaveAttribute("href", tabOnlyUrl);
        // Observe the browser fallback after React handles the click, then stop jsdom navigation.
        let prevented: boolean | undefined;
        document.addEventListener(
          "click",
          (event) => {
            prevented = event.defaultPrevented;
            event.preventDefault();
          },
          { once: true },
        );
        fireEvent.click(link);
        expect(prevented).toBe(false);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(screen.queryByRole("link", { name: "App panel" })).toBeNull();
        fireEvent.click(screen.getByRole("link", { name: "Settings" }));
        expect(f.host.navigation.open).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "settings" }),
        );
      }
      fireEvent.click(screen.getByRole("link", { name: "Open task" }));
      expect(await screen.findByText("Task details panel")).toBeVisible();
      await act(() => fiber.dispose());
      expect(screen.queryByText("Task details panel")).toBeNull();
      expect(screen.getByText("Open task")).toBeVisible();
      expect(screen.queryByRole("link", { name: "Open task" })).toBeNull();
    } finally {
      cleanup();
      await root.fiber.dispose();
    }
  },
);

it.each([
  ["channel", { channelId: "alpha" }, "conversation in alpha"],
  ["thread", { channelId: "alpha", threadId: "root" }, "thread in alpha"],
] as const)(
  "a workspace docks its aside beside a %s reader",
  (_, target, label) => {
    const f = fixture();
    cleanup();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1200, 600),
    );
    render(
      <ConversationWorkspace
        id="task"
        session={f.session}
        scope="origin:viewer"
        target={target}
        label="Task"
        host={f.host}
        aside={<aside aria-label="Task dashboard" />}
        asideWidth={280}
      />,
    );
    const reader = screen.getByText(label, { exact: false });
    const aside = screen.getByRole("complementary", { name: "Task dashboard" });
    expect(reader.parentElement?.nextElementSibling).toBe(aside.parentElement);
    expect(aside.parentElement).toHaveStyle({ inlineSize: "280px" });
    expect(screen.getByRole("tabpanel")).toContainElement(aside);
  },
);

it.each([false, true])(
  "a workspace shows its header actions before the actions menu, including when no custom actions are supplied (menu=%s)",
  async (menu) => {
    localStorage.clear();
    const f = fixture();
    cleanup();
    render(
      <ConversationWorkspace
        id="task"
        session={f.session}
        scope="origin:viewer"
        target={{ channelId: "alpha" }}
        label="Task"
        host={f.host}
        headerActions={<button type="button">Dashboard</button>}
        {...(menu && { actions: [{ label: "Archive", run() {} }] })}
      />,
    );
    const header = screen.getByRole("banner");
    expect(
      within(header)
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent,
        )
        .filter(
          (name) => name === "Dashboard" || name === "Conversation actions",
        ),
    ).toEqual(["Dashboard", "Conversation actions"]);

    const user = userEvent.setup();
    await user.click(
      within(header).getByRole("button", { name: "Conversation actions" }),
    );
    if (menu) {
      expect(
        await screen.findByRole("menuitem", { name: "Archive" }),
      ).toBeVisible();
    } else {
      expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();
    }
    expect(
      await screen.findByText("Thread titles and agent relays"),
    ).toBeVisible();
    const compact = screen.getByRole("menuitemradio", { name: "Compact rows" });
    const gutter = screen.getByRole("menuitemradio", { name: "Gutter marks" });
    expect(compact).toHaveAttribute("aria-checked", "true");
    await user.click(gutter);
    // Stored under PageTabs's scope + primaryChannel.id.
    expect(gutter).toHaveAttribute("aria-checked", "true");
    // Re-render a fresh workspace with the same scope to confirm persistence.
    cleanup();
    render(
      <ConversationWorkspace
        id="task"
        session={f.session}
        scope="origin:viewer"
        target={{ channelId: "alpha" }}
        label="Task"
        host={f.host}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Conversation actions" }),
    );
    expect(
      await screen.findByRole("menuitemradio", { name: "Gutter marks" }),
    ).toHaveAttribute("aria-checked", "true");
    localStorage.clear();
  },
);

it.each([false, true])(
  "a workspace requests composer focus unless another editor owns it (editing=%s)",
  (editing) => {
    const f = fixture();
    cleanup();
    render(
      editing ? (
        <input aria-label="Chat name" />
      ) : (
        <button type="button">Open task</button>
      ),
    );
    screen.getByRole(editing ? "textbox" : "button").focus();
    render(
      <ConversationWorkspace
        id="task"
        session={f.session}
        scope="origin:viewer"
        target={{ channelId: "alpha" }}
        label="Task"
        host={f.host}
      />,
    );
    const reader = screen.getByText("conversation in alpha", { exact: false });
    if (editing) expect(reader).not.toHaveAttribute("data-focus");
    else expect(reader).toHaveAttribute("data-focus", "1");
  },
);

it.each(["inline", "side"] as const)(
  "a workspace's openMessage shows a message where %s threads go, refuses one the viewer can't read, and closeMessage closes only a sheet",
  (placement) => {
    setThreadPlacementPreference(placement);
    const f = fixture();
    cleanup();
    const workspace = createRef<ConversationWorkspaceHandle>();
    render(
      <ConversationWorkspace
        ref={workspace}
        id="task"
        session={f.session}
        scope="origin:viewer"
        target={{ channelId: "alpha" }}
        label="Task"
        host={f.host}
      />,
    );
    const openMessage = (target: {
      channelId: string;
      messageId: string;
      threadRootId?: string;
    }) => {
      let opened: boolean | undefined;
      act(() => {
        opened = workspace.current?.openMessage(target);
      });
      return opened;
    };
    expect(openMessage({ channelId: "missing", messageId: "reply" })).toBe(
      false,
    );
    expect(
      openMessage({
        channelId: "beta",
        messageId: "reply",
        threadRootId: "root",
      }),
    ).toBe(true);
    if (placement === "inline") {
      expect(
        screen.getByRole("region", { name: "Inline thread" }),
      ).toHaveTextContent("root in beta at reply");
      expect(screen.getAllByRole("tablist")).toHaveLength(1);
      act(() => workspace.current?.closeMessage());
      expect(
        screen.queryByRole("region", { name: "Inline thread" }),
      ).toBeNull();
      expect(
        screen.getByText("conversation in alpha", { exact: false }),
      ).toBeVisible();
      // Without its root, a reply reads as the root until the thread finds
      // the real one, and stays the message the sheet opens at.
      expect(openMessage({ channelId: "beta", messageId: "reply" })).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Resolve root" }));
      expect(
        screen.getByRole("region", { name: "Inline thread" }),
      ).toHaveTextContent("root in beta at reply");
      act(() => workspace.current?.closeMessage());
    } else {
      act(() => workspace.current?.closeMessage());
      expect(
        screen.queryByRole("region", { name: "Inline thread" }),
      ).toBeNull();
      const beside = screen
        .getAllByRole("tablist")
        .find((list) => list.getAttribute("aria-label") !== "Task tabs");
      expect(
        within(beside as HTMLElement)
          .getAllByRole("tab")
          .map((tab) => tab.textContent),
      ).toEqual([expect.stringContaining("Root text")]);
      // A message whose thread already has a tab opens in it, not in a new
      // conversation tab.
      expect(openMessage({ channelId: "beta", messageId: "root" })).toBe(true);
      expect(
        within(beside as HTMLElement)
          .getAllByRole("tab")
          .map((tab) => tab.textContent),
      ).toEqual([expect.stringContaining("Root text")]);
    }
  },
);

it("opens a registered panel inline, dismisses it on return to chat and respects Main and Side", async () => {
  const f = fixture();
  cleanup();
  const root = new Context();
  root.provide("pluginStatus", {
    isActive: () => true,
    subscribe: () => () => {},
  });
  const panels = new PanelsService(root);
  const workspace = createRef<ConversationWorkspaceHandle>();
  const view = (alternate: boolean, id = "outline", detail?: string) => (
    <ConversationWorkspace
      ref={workspace}
      id={id}
      {...(detail && { detail: { target: detail } })}
      body={alternate ? () => <p>Outline</p> : undefined}
      session={f.session}
      scope="origin:viewer"
      target={{ channelId: "alpha" }}
      label="Discussion"
      host={{ ...f.host, panels }}
    />
  );
  try {
    const register = () =>
      root
        .extend({
          pluginOwner: { id: "items", revision: "one" },
        })
        .plugin((ctx) => {
          ctx.panels.register({
            id: "item",
            title: "Item",
            matches: (target) => target === panelTarget,
            component: () => <p>Item details</p>,
          });
          ctx.panels.register({
            id: "second",
            title: "Second",
            matches: (target) => target === "example-plugin://second",
            component: () => <p>Second details</p>,
          });
        });
    const fiber = register();
    await act(() => fiber.await());
    const page = render(view(true, "detail"));
    const open = () => workspace.current?.openPanel?.(panelTarget);
    setThreadPlacementPreference("main");
    expect(open()).toBe(false);
    setThreadPlacementPreference("inline");
    act(() => {
      expect(open()).toBe(true);
    });
    expect(
      within(await screen.findByRole("dialog")).getByText("Item details"),
    ).toBeVisible();
    const fallback = root
      .extend({ pluginOwner: { id: "fallback", revision: "one" } })
      .plugin((ctx) => {
        ctx.panels.register({
          id: "fallback",
          title: "Fallback",
          order: 10,
          inline: false,
          matches: (target) => target === panelTarget,
          component: () => <p>Fallback content</p>,
        });
      });
    await act(() => fallback.await());
    expect(screen.getByText("Item details")).toBeVisible();
    await act(() => fiber.dispose());
    expect(screen.queryByRole("dialog")).toBeNull();
    const restored = register();
    await act(() => restored.await());
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      expect(open()).toBe(true);
    });
    expect(await screen.findByRole("dialog")).toBeVisible();
    page.rerender(view(true, "detail", "example-plugin://second"));
    expect(screen.getByRole("dialog")).toBeVisible();
    page.rerender(view(true, "detail", panelTarget));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByText("Item details")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Item/ })).toBeVisible();

    page.rerender(view(true, "request"));
    act(() => {
      expect(open()).toBe(true);
    });
    expect(await screen.findByRole("dialog")).toBeVisible();
    act(() => {
      expect(
        panels.requestOpen({ channelId: "alpha", target: panelTarget }),
      ).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByText("Item details")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Item/ })).toBeVisible();

    page.rerender(view(true));
    act(() => {
      expect(open()).toBe(true);
    });
    expect(await screen.findByRole("dialog")).toBeVisible();
    page.rerender(view(true, "another"));
    expect(screen.queryByText("Item details")).toBeNull();
    page.rerender(view(true));
    expect(screen.queryByText("Item details")).toBeNull();
    act(() => {
      open();
    });
    expect(await screen.findByText("Item details")).toBeVisible();
    act(() => {
      workspace.current?.openMessage({ channelId: "beta", messageId: "root" });
    });
    expect(screen.getByRole("region", { name: "Inline thread" })).toBeVisible();
    expect(screen.queryByText("Item details")).toBeNull();
    act(() => {
      workspace.current?.closeMessage();
    });
    act(() => {
      open();
    });
    expect(await screen.findByText("Item details")).toBeVisible();
    page.rerender(view(false));
    expect(screen.queryByText("Item details")).toBeNull();
    setThreadPlacementPreference("side");
    act(() => {
      expect(open()).toBe(true);
    });
    expect(await screen.findByText("Item details")).toBeVisible();
    expect(screen.getByRole("tab", { name: /Item/ })).toBeVisible();
    page.rerender(view(false, "another"));
    act(() => {
      expect(workspace.current?.openPanel?.("example-plugin://second")).toBe(
        true,
      );
    });
    expect(await screen.findByText("Second details")).toBeVisible();
    expect(screen.queryByRole("tab", { name: /Item/ })).toBeNull();
    page.rerender(view(false));
    expect(await screen.findByText("Item details")).toBeVisible();
    expect(screen.queryByRole("tab", { name: /Second/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    cleanup();
    await root.fiber.dispose();
  }
});

it("an embedded reader waits for confirmation and explains restricted conversations", () => {
  const f = fixture();
  cleanup();
  const view = (channelId: string) => (
    <ConversationWorkspace
      id="embedded"
      embedded
      session={f.session}
      scope="origin:viewer"
      target={{ channelId }}
      label="Review"
      host={f.host}
    />
  );
  const page = render(view("pending"));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/conversation in pending/)).toBeNull();
  f.confirmPending();
  expect(screen.getByText(/conversation in pending/)).toBeVisible();
  page.rerender(view("archive"));
  expect(screen.getByRole("status")).toHaveTextContent(/archived/i);
  page.rerender(view("guest"));
  expect(screen.getByRole("status")).toHaveTextContent(/read-only/i);
  expect(screen.queryByRole("button", { name: "Reply to root" })).toBeNull();
});

it("an embedded reader keeps its own recipient without a workspace tab strip", () => {
  const f = fixture();
  cleanup();
  render(
    <ConversationWorkspace
      id="embedded"
      embedded
      composerDefault="editor"
      session={f.session}
      scope="origin:viewer"
      target={{ channelId: "alpha", threadId: "root" }}
      label="Review"
      host={f.host}
    />,
  );
  expect(screen.getByText("Composer addressed to editor")).toBeVisible();
  expect(screen.queryByRole("tablist")).toBeNull();
});

it("an embedded channel preserves a child target on view and clears it on explicit Reply", () => {
  const f = fixture();
  cleanup();
  const scope = "origin:viewer";
  const key = threadDraftKey("alpha", "root");
  setReplyTarget(f.session, scope, key, "child");
  render(
    <ConversationWorkspace
      embedded
      id="related"
      session={f.session}
      scope={scope}
      target={{ channelId: "alpha" }}
      label="Related"
      host={f.host}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "View replies" }));
  expect(replyTarget(f.session, scope, key)).toBe("child");
  fireEvent.click(screen.getByRole("button", { name: "Reply to root" }));
  expect(replyTarget(f.session, scope, key)).toBeUndefined();
});
