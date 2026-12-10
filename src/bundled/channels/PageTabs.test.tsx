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
import { createRef, use, type ContextType } from "react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { ConversationHostServices } from "../../features/conversation/ConversationHost";
import type {
  ConversationExtensions,
  ConversationWorkspaceHandle,
} from "../../features/conversation/contracts";
import { LinkThreadTabContext } from "../../features/conversation/LinkLabelContext";
import { MessageMarkdown } from "../../features/messages/MessageMarkdown";
import { setThreadPlacementPreference } from "../../features/messages/thread-preferences";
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
const panelLinkMessage: ChannelMessage = {
  id: "panel-link-message",
  channelId: "alpha",
  authorId: "author",
  content: `[Open task](${panelTarget})`,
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
      onDifferentThread,
      parent,
      intro,
      trailing,
      canOpenLink,
      openLink,
      sheet,
    }: {
      intro?: import("react").ReactNode;
      trailing?: { content(state: object): import("react").ReactNode };
      tab: Tab;
      channel: { name: string };
      visit: boolean;
      onResolvedRoot?: (rootId: string) => void;
      onDifferentThread?: (requested: string, kept: string) => void;
      parent?: { label: string; open(): void };
      canOpenLink(target: string): boolean;
      openLink(target: string): boolean;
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
        {onDifferentThread && tab.messageId && (
          <button
            type="button"
            onClick={() => onDifferentThread(tab.messageId as string, "root")}
          >
            Different thread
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

// The page's message links open threads through this, as its rows do.
let linkedOpener: ContextType<typeof LinkThreadTabContext>;
function LinkedOpener() {
  linkedOpener = use(LinkThreadTabContext);
  return null;
}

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
  const list = { channels };
  const rows = { rows: [{ id: "root", content: "Root text" }] };
  const profiles = new Map([
    ["a".repeat(64), { name: "Ann" }],
    ["b".repeat(64), { name: "Bob" }],
    ["z".repeat(64), { name: "Zed" }],
  ]);
  const available: never[] = [];
  const session = {
    viewer: "viewer",
    outbox: { supports: () => true },
    channels: {
      ensureList: () => () => {},
      subscribeList: () => () => {},
      list: () => list,
      window: () => rows,
    },
    profiles: {
      snapshot: () => profiles,
      subscribe: () => () => {},
      ensure: () => Promise.resolve(),
    },
  } as unknown as RelaySession;
  const connection = { status: "ready", session, scope: "origin:viewer" };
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
            <LinkedOpener />
          </>
        );
      }}
    </PageTabs>,
  );
  return {
    host,
    session,
    openers,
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
        opened = !!linkedOpener?.(channelId, rootId, rootId);
      });
      return opened;
    },
    openLinked(
      channelId: string,
      messageId: string,
      rootId: string,
      returnFocus?: HTMLElement,
    ) {
      let opened = false;
      act(() => {
        opened = !!linkedOpener?.(channelId, messageId, rootId, returnFocus);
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
  // Opening the thread itself asks for no reveal.
  page.open({ channelId: "alpha", threadId: "root" });
  expect(thread()).toHaveAttribute("data-message", "root");
  expect(thread()).toHaveAttribute("data-reveal", "2");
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

it.each([
  ["in its tab", false],
  ["in the thread's open tab it merges with", true],
] as const)(
  "a thread linked at a reply returns focus where its link named once its root resolves, %s",
  (_, merging) => {
    setThreadPlacementPreference("side");
    const page = fixture();
    // The media that opened a review, which the followed link left.
    const media = document.createElement("button");
    document.body.append(media);
    onTestFinished(() => media.remove());
    if (merging) page.open({ channelId: "alpha", threadId: "older" });
    // A link at a reply, without its thread, hints the reply as the root.
    expect(page.openLinked("alpha", "reply", "reply", media)).toBe(true);
    const reader = screen
      .getAllByText("thread in alpha")
      .find((item) => item.dataset.tab === "thread:alpha:reply");
    fireEvent.click(
      within(reader as HTMLElement).getByRole("button", {
        name: "Resolve root",
      }),
    );
    expect(side()).toHaveLength(1);
    expect(page.isOpen({ channelId: "alpha", threadId: "older" })).toBe(true);

    const pane = screen
      .getAllByRole("tablist")
      .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs")
      ?.closest<HTMLElement>("[data-panel-workspace]");
    fireEvent.click(
      within(pane as HTMLElement).getByRole("button", {
        name: /^Close .* tab$/,
      }),
    );
    expect(page.isOpen({ channelId: "alpha", threadId: "older" })).toBe(false);
    expect(media).toHaveFocus();
  },
);

it.each([
  ["a reply link and then a root link keep the root link's target", true],
  ["a root link and then a reply link keep the reply link's target", false],
] as const)(
  "merging a resolved reply tab into its thread's tab keeps the latest link's return target: %s",
  (_, replyFirst) => {
    setThreadPlacementPreference("side");
    const page = fixture();
    const target = () => {
      const media = document.createElement("button");
      document.body.append(media);
      onTestFinished(() => media.remove());
      return media;
    };
    const first = target();
    const latest = target();
    // A link at a reply, without its thread, hints the reply as the root.
    const reply = (media: HTMLElement) =>
      expect(page.openLinked("alpha", "reply", "reply", media)).toBe(true);
    const root = (media: HTMLElement) =>
      expect(page.openLinked("alpha", "older", "older", media)).toBe(true);
    if (replyFirst) {
      reply(first);
      root(latest);
    } else {
      root(first);
      reply(latest);
    }
    const reader = screen
      .getAllByText("thread in alpha")
      .find((item) => item.dataset.tab === "thread:alpha:reply");
    fireEvent.click(
      // The reply's tab is unselected when the root link came last.
      within(reader as HTMLElement).getByRole("button", {
        name: "Resolve root",
        hidden: true,
      }),
    );
    expect(side()).toHaveLength(1);

    const pane = screen
      .getAllByRole("tablist")
      .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs")
      ?.closest<HTMLElement>("[data-panel-workspace]");
    fireEvent.click(
      within(pane as HTMLElement).getByRole("button", {
        name: /^Close .* tab$/,
      }),
    );
    expect(page.isOpen({ channelId: "alpha", threadId: "older" })).toBe(false);
    expect(latest).toHaveFocus();
  },
);

it("an ordinary reply link that merges into its thread's tab replaces the earlier link's return target", () => {
  setThreadPlacementPreference("side");
  const page = fixture();
  const media = document.createElement("button");
  document.body.append(media);
  onTestFinished(() => media.remove());
  expect(page.openLinked("alpha", "older", "older", media)).toBe(true);
  expect(page.openLinked("alpha", "reply", "reply")).toBe(true);
  const reader = screen
    .getAllByText("thread in alpha")
    .find((item) => item.dataset.tab === "thread:alpha:reply");
  fireEvent.click(
    within(reader as HTMLElement).getByRole("button", { name: "Resolve root" }),
  );
  expect(side()).toHaveLength(1);
  const pane = screen
    .getAllByRole("tablist")
    .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs")
    ?.closest<HTMLElement>("[data-panel-workspace]");
  fireEvent.click(
    within(pane as HTMLElement).getByRole("button", { name: /^Close .* tab$/ }),
  );
  expect(page.isOpen({ channelId: "alpha", threadId: "older" })).toBe(false);
  expect(media).not.toHaveFocus();
});

it.each([
  ["the linked thread returns focus where its link named", true],
  ["the hinted thread returns focus where its own link named", false],
] as const)(
  "a link whose root hint named another open thread takes its return target to the thread it resolves to: %s",
  (_, linkedLast) => {
    setThreadPlacementPreference("side");
    const page = fixture();
    const target = () => {
      const media = document.createElement("button");
      document.body.append(media);
      onTestFinished(() => media.remove());
      return media;
    };
    const own = target();
    const media = target();
    expect(page.openLinked("alpha", "root", "root", own)).toBe(true);
    // A comment's link names a reply in another thread, hinting this one.
    expect(page.openLinked("alpha", "reply", "root", media)).toBe(true);
    const reader = (id: string) =>
      screen
        .getAllByText("thread in alpha")
        .find((item) => item.dataset.tab === id) as HTMLElement;
    // The hinted thread's reader rejects the reply; a provisional tab takes it.
    fireEvent.click(
      within(reader("thread:alpha:root")).getByRole("button", {
        name: "Different thread",
      }),
    );
    fireEvent.click(
      within(reader("thread:alpha:reply")).getByRole("button", {
        name: "Resolve root",
      }),
    );
    expect(side()).toEqual(["Root text", "Thread · alpha"]);

    const close = (name: string) =>
      fireEvent.click(
        screen.getByRole("button", { name: `Close ${name} tab` }),
      );
    // Only the side pane's last tab returns focus to its link's target.
    close(linkedLast ? "Root text" : "Thread · alpha");
    expect(own).not.toHaveFocus();
    expect(media).not.toHaveFocus();
    close(linkedLast ? "Thread · alpha" : "Root text");
    expect(linkedLast ? media : own).toHaveFocus();
  },
);

// jsdom applies no stylesheet; the dock's computed position is what tells the
// page that its side pane floats over it (useCoveredByDock).
function floatSidePane() {
  const computed = window.getComputedStyle.bind(window);
  const spy = vi
    .spyOn(window, "getComputedStyle")
    .mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      return element.matches("[data-panel-dock]")
        ? new Proxy(style, {
            get: (target, key) =>
              key === "position" ? "absolute" : Reflect.get(target, key),
          })
        : style;
    });
  onTestFinished(() => spy.mockRestore());
}

it.each([
  ["returns focus where its link named once the close uncovers it", true],
  ["leaves a target in an unselected main tab to the page", false],
] as const)(
  "closing the only side thread of a floating pane %s",
  (_, selected) => {
    setThreadPlacementPreference("side");
    floatSidePane();
    const page = fixture();
    // The media that opened a review, in a thread moved to the main pane.
    page.open({ channelId: "alpha", threadId: "root" });
    act(() => {
      fireEvent.keyDown(screen.getByRole("tab", { name: /Root text/ }), {
        key: "ArrowLeft",
        altKey: true,
        shiftKey: true,
      });
    });
    const media = screen.getByRole("button", { name: "Resolve root" });
    const main = screen.getByRole("tablist", { name: "Switchboard tabs" });
    if (!selected)
      fireEvent.click(screen.getByRole("tab", { name: "Switchboard" }));
    expect(page.openLinked("alpha", "linked", "linked", media)).toBe(true);
    // The pane covers the page, and with it the media, until the close commits.
    expect(main.closest('[inert][aria-hidden="true"]')).toContainElement(media);

    const pane = screen
      .getAllByRole("tablist")
      .find((item) => item.getAttribute("aria-label") !== "Switchboard tabs")
      ?.closest<HTMLElement>("[data-panel-workspace]");
    fireEvent.click(
      within(pane as HTMLElement).getByRole("button", {
        name: /^Close .* tab$/,
      }),
    );
    expect(page.isOpen({ channelId: "alpha", threadId: "linked" })).toBe(false);
    expect(main.closest("[inert]")).toBeNull();
    if (selected) expect(media).toHaveFocus();
    else expect(main.closest('[tabindex="-1"]')).toHaveFocus();
  },
);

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

it("updates links in the main reader when a panel is added or removed", async () => {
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
        id: "task",
        title: "Task details",
        matches: (target) => target === panelTarget,
        component: () => <p>Task details panel</p>,
      });
    });
    await act(() => fiber.await());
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
});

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
  "a workspace shows its header actions before the actions menu (menu=%s)",
  (menu) => {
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
    ).toEqual(menu ? ["Dashboard", "Conversation actions"] : ["Dashboard"]);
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
