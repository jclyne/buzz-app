// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import type { ChannelMessage, Profile } from "../relay/contracts";
import { createRelaySession } from "../relay/session";
import { matchesEvent } from "../relay/projection";
import type { LiveCallbacks } from "../relay/live";
import {
  flush,
  keypair,
  message,
  profile,
  scriptedTransport,
  signed,
  threadWindowPage,
} from "../relay/testing";
import { Context } from "@deepseek-ai/cordis";
import { PluginRuntime } from "../../plugins/runtime";
import {
  ConversationHost,
  type ConversationHostServices,
} from "../conversation/ConversationHost";
import { PanelsService } from "../panels/service";
import { PluginMarkdown } from "./PluginMarkdown";
import { ThreadPanel } from "./ThreadPanel";
import { setThreadTitlePresentation } from "./thread-title-preference";
import type { PageNavigation } from "../navigation/service";
import type { ThreadSnapshot, ThreadView } from "../relay/threads";
import { createAgentActivity } from "../agents/activity";
import { createLocalAgentActivity } from "../agents/local-activity";
import { stubAvatarBrowserApis } from "../agents/avatar-testing";

stubAvatarBrowserApis();

vi.mock("./MessageMarkdown", () => ({
  MessageMarkdown: ({ row }: { row: ChannelMessage }) => (
    <span>{row.content}</span>
  ),
}));
vi.mock("./MessageComposer", () => ({ MessageComposer: () => null }));
vi.mock("./MediaAttachment", () => ({
  MediaAttachment: ({ seekTo }: { seekTo?: number }) => (
    <span data-testid="video-seek">{seekTo ?? "none"}</span>
  ),
}));

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", TestResizeObserver);

afterAll(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it.each([false, true])(
  "retains rows and seeks timestamps with media viewer available=%s",
  async (viewerAvailable) => {
    const openMediaReview = vi.fn();
    const relay = keypair();
    const viewer = keypair();
    const aliceKey = keypair();
    const bobKey = keypair();
    const scope = "https://relay.example";
    const wire = scriptedTransport(viewer.pubkey, relay.pubkey, { scope });
    let traffic!: LiveCallbacks;
    const owner = createRelaySession({
      ...wire.transport,
      query(filters, signal) {
        if (filters[0]?.kinds?.includes(30315)) return Promise.resolve([]);
        if (filters[0]?.kinds?.includes(30623)) return Promise.resolve([]);
        return wire.transport.query(filters, signal);
      },
      subscribe(callbacks) {
        traffic = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
    });
    const root = message(aliceKey, "a", "Root body", 1, [
      ["imeta", "url https://example.com/video.mp4", "m video/mp4"],
    ]);
    const reply = message(bobKey, "a", "⏱ 0:42 — Reply body", 2, [
      ["e", root.id, "", "root"],
      ["e", root.id, "", "reply"],
    ]);
    traffic.receive([
      root,
      reply,
      profile(aliceKey, { name: "Alice" }),
      profile(bobKey, { name: "Bob" }),
    ]);
    const session = owner.session;

    render(
      <StrictMode>
        <ThreadPanel
          session={session}
          scope="identity-test"
          channelName="A"
          channelId="a"
          messageId={root.id}
          {...(viewerAvailable ? { onOpenMediaReview: openMediaReview } : {})}
          close={() => {}}
          onOpenLink={() => false}
        />
      </StrictMode>,
    );

    // The thread reads its root, then its newest window.
    const read = (window: boolean) =>
      waitFor(() => {
        const request = wire.pending.find(
          ({ signal, filters: [filter] }) =>
            !signal?.aborted && !!filter?.thread_window === window,
        );
        if (!request) throw new Error("The thread read was not requested");
        return request;
      });
    (await read(false)).respond([root]);
    const page = await read(true);
    const [window] = page.filters;
    if (!window) throw new Error("The thread window was not requested");
    page.respond(
      await threadWindowPage({ relay, scope, viewer: viewer.pubkey }, window, [
        root,
        reply,
      ]),
    );
    expect(await screen.findByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Loading thread…")).not.toBeInTheDocument(),
    );

    await act(async () => {
      traffic.receive([profile(keypair(), { name: "Other" })]);
    });

    const retainedReply = screen.getByText("Reply body");
    const retainedRow = retainedReply.closest("[data-message-id]");
    const appended = message(bobKey, "a", "Appended reply body", 3, [
      ["e", root.id, "", "root"],
      ["e", root.id, "", "reply"],
    ]);
    await act(async () => traffic.receive([appended]));
    expect(await screen.findByText("Appended reply body")).toBeInTheDocument();
    // The previous last bubble joins the new same-author reply while its
    // mounted content stays intact.
    expect(screen.getByText("Reply body")).toBe(retainedReply);
    expect(retainedRow?.querySelector("[data-stack-next]")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "0:42" }));
    if (viewerAvailable) {
      expect(openMediaReview).toHaveBeenCalledExactlyOnceWith(
        root.id,
        expect.objectContaining({
          url: "https://example.com/video.mp4",
          kind: "video",
        }),
        39,
        true,
        undefined,
      );
    } else {
      expect(screen.getByTestId("video-seek")).toHaveTextContent("42");
    }

    const edited = signed(bobKey, {
      kind: 40003,
      content: "Edited reply body",
      created_at: 4,
      tags: [["e", reply.id]],
    });
    traffic.receive([edited]);
    expect(await screen.findByText("Edited reply body")).toBeInTheDocument();

    await act(async () => {
      traffic.receive([profile(bobKey, { name: "Robert" }, 1_700_000_001)]);
    });
    expect(await screen.findAllByText("Robert")).toHaveLength(2);
    owner.dispose();
  },
);

it("keeps a standalone activity root subscribed to its request through completion", async () => {
  const agent = keypair();
  const root = message(agent, "a", "Checking root activity", 1, [
    ["audience", "agents"],
  ]);
  const wire = scriptedTransport(keypair().pubkey, keypair().pubkey);
  let traffic!: LiveCallbacks;
  const owner = createRelaySession({
    ...wire.transport,
    subscribe(callbacks) {
      traffic = callbacks;
      return { update() {}, retry() {}, dispose() {} };
    },
    query(filters, signal) {
      return filters[0]?.kinds?.includes(30315)
        ? Promise.resolve([])
        : wire.transport.query(filters, signal);
    },
  });
  traffic.receive([root]);
  const local = createLocalAgentActivity();
  const activity = createAgentActivity(
    true,
    () => {},
    () => true,
    undefined,
    undefined,
    { source: local.reader, scope: "root-test" },
  );
  const release = activity.queries.activate();
  const work = local.begin({
    scope: "root-test",
    agent: agent.pubkey,
    channelId: "a",
    messageId: root.id,
    threadRootId: root.id,
  });
  work.started();
  try {
    render(
      <ThreadPanel
        session={{ ...owner.session, agentActivity: activity.queries }}
        scope="activity-root-test"
        channelName="A"
        channelId="a"
        messageId={root.id}
        close={() => {}}
        onOpenLink={() => false}
      />,
    );
    const preview = await screen.findByText("Checking root activity");
    expect(preview).toHaveAttribute("data-active", "true");
    act(() => work.finish({ ok: true }));
    expect(preview).not.toHaveAttribute("data-active");
  } finally {
    cleanup();
    release();
    activity.dispose();
    owner.dispose();
  }
});

it("opens matching PluginMarkdown links from a thread's trailing slot with the thread root while loading and after resolving, and opens desktop modified clicks in the browser", async () => {
  const viewer = keypair();
  const relay = keypair();
  const author = keypair();
  const root = message(author, "a", "Thread root", 1);
  const reply = message(author, "a", "Thread reply", 2, [
    ["e", root.id, "", "root"],
    ["e", root.id, "", "reply"],
  ]);
  const subreply = message(author, "a", "Subthread reply", 3, [
    ["e", root.id, "", "root"],
    ["e", reply.id, "", "reply"],
  ]);
  const scope = `https://community.example:${viewer.pubkey}`;
  const wire = scriptedTransport(viewer.pubkey, relay.pubkey, { scope });
  let releaseRead!: () => void;
  const heldRead = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  const threadEvents = [root, reply, subreply];
  const owner = createRelaySession({
    ...wire.transport,
    subscribe() {
      return { update() {}, retry() {}, dispose() {} };
    },
    async query(filters) {
      if (filters[0]?.kinds?.includes(30315)) return [];
      await heldRead;
      const [window] = filters;
      if (window?.thread_window)
        return threadWindowPage(
          { relay, scope, viewer: viewer.pubkey },
          window,
          threadEvents,
        );
      return threadEvents.filter((event) =>
        filters.some((filter) => matchesEvent(event, filter)),
      );
    },
  });
  const ctx = new Context();
  const runtime = new PluginRuntime(ctx, async () => ({
    apply(pluginCtx: Context) {
      pluginCtx.panels.register({
        id: "docs",
        title: "Document",
        matches: (url) => url.startsWith("https://example.org/docs/"),
        component: ({ target, context }) => (
          <p>
            Doc panel: {target} (root {context?.rootId ?? "none"})
          </p>
        ),
      });
    },
  }));
  const panels = new PanelsService(ctx);
  runtime.reconcile([
    {
      manifest: { id: "example.docs", name: "Docs", apiVersion: 1 },
      enabled: true,
      source: "bundled",
      revision: "1",
      previous: null,
      reloadable: false,
      error: null,
    },
  ]);
  await flush();
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  const host: ConversationHostServices = {
    panels,
    relay: {
      snapshot: () => ({ status: "ready", session: owner.session, scope }),
    } as unknown as ConversationHostServices["relay"],
    navigation: {
      open: async () => ({ status: "opened" as const }),
    } as unknown as ConversationHostServices["navigation"],
  };
  const renderPanel = (
    threadRootId?: string,
    extra?: {
      subthreadId?: string;
      sourceThreadId?: string;
      messageId?: string;
    },
  ) => (
    <ConversationHost
      host={host}
      session={owner.session}
      scope={scope}
      channelId="a"
      channelName="A"
      threadId={root.id}
    >
      {({ onOpenLink, canOpenLink }) => (
        <ThreadPanel
          session={owner.session}
          scope={scope}
          channelName="A"
          channelId="a"
          messageId={extra?.messageId ?? reply.id}
          subthreadId={extra?.subthreadId}
          sourceThreadId={extra?.sourceThreadId}
          threadRootId={threadRootId}
          close={() => {}}
          onOpenLink={onOpenLink}
          canOpenLink={canOpenLink}
          trailing={{
            restHeight: 124,
            content: () => (
              <PluginMarkdown content="[Doc](https://example.org/docs/spec) [Other](https://example.org/docs/other)" />
            ),
          }}
        />
      )}
    </ConversationHost>
  );
  try {
    // Reply-targeted thread with known threadRootId while the thread read is still pending:
    // the panel opens with the thread root, never the reply ID.
    const view = render(renderPanel(root.id));
    fireEvent.click(await screen.findByRole("link", { name: "Doc" }));
    expect(
      await screen.findByText(
        `Doc panel: https://example.org/docs/spec (root ${root.id})`,
      ),
    ).toBeVisible();
    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === "plugin:opener|open_url"),
    ).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Desktop primary-modified click opens in browser without opening the panel.
    const modified = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    fireEvent(screen.getByRole("link", { name: "Other" }), modified);
    expect(modified.defaultPrevented).toBe(true);
    expect(
      screen.queryByText(/Doc panel: https:\/\/example\.org\/docs\/other/),
    ).not.toBeInTheDocument();
    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === "plugin:opener|open_url"),
    ).toEqual([
      [
        "plugin:opener|open_url",
        { url: "https://example.org/docs/other" },
        undefined,
      ],
    ]);

    // Without a known threadRootId while the thread read is pending, do not bind
    // a panel to the reply ID; once the read resolves, open with the resolved root.
    view.unmount();
    const pendingView = render(renderPanel(undefined));
    const docLink = await screen.findByRole("link", { name: "Doc" });
    window.addEventListener("click", (e) => e.preventDefault(), { once: true });
    fireEvent.click(docLink);
    expect(screen.queryByText(/Doc panel:/)).not.toBeInTheDocument();

    // In a subthread with distinct source thread and subthread anchor IDs, the
    // source thread root stays the same both while loading and after resolving.
    pendingView.unmount();
    const subthreadView = render(
      renderPanel(root.id, {
        messageId: subreply.id,
        subthreadId: reply.id,
        sourceThreadId: root.id,
      }),
    );
    fireEvent.click(await screen.findByRole("link", { name: "Doc" }));
    expect(
      await screen.findByText(
        `Doc panel: https://example.org/docs/spec (root ${root.id})`,
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    releaseRead();
    // Subthread loads with the branch anchor (`reply`) as its displayed root,
    // not the source thread root, yet trailing links still keep the source root.
    expect(await screen.findByText("Thread reply")).toBeVisible();
    expect(screen.queryByText("Thread root")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Doc" }));
    expect(
      await screen.findByText(
        `Doc panel: https://example.org/docs/spec (root ${root.id})`,
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Once resolved, an ordinary reply-targeted thread without threadRootId
    // also opens with the resolved thread root.
    subthreadView.unmount();
    render(renderPanel(undefined));
    expect(await screen.findByText("Thread root")).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Doc" }));
    expect(
      await screen.findByText(
        `Doc panel: https://example.org/docs/spec (root ${root.id})`,
      ),
    ).toBeVisible();
  } finally {
    releaseRead();
    cleanup();
    vi.stubGlobal("isTauri", undefined);
    vi.stubGlobal("__TAURI_INTERNALS__", undefined);
    await runtime.dispose();
    await ctx.fiber.dispose();
    owner.dispose();
  }
});

it("reopens a manually folded relayed reply in both Cmd/Ctrl-click and deep-link orders while the gutter tray stays open", async () => {
  localStorage.clear();
  const scrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};
  const scope = "gutter-reopen-test";
  setThreadTitlePresentation(scope, "a", "gutter");
  const owner = createRelaySession(null);
  const viewerId = owner.session.viewer ?? "viewer";
  const agentId = "agent-nova";
  const profiles = new Map<string, Profile>([
    [viewerId, { name: "Avery" }],
    [agentId, { name: "Nova", isAgent: true }],
  ]);
  const root: ChannelMessage = {
    id: "1".repeat(64),
    channelId: "a",
    authorId: viewerId,
    content: "Release rollout thread",
    createdAt: 1,
    mentions: [],
    participants: [viewerId],
    attachments: [],
    reactions: [],
    replyCount: 1,
  };
  const relayedReply: ChannelMessage = {
    id: "2".repeat(64),
    channelId: "a",
    authorId: viewerId,
    threadRootId: root.id,
    replyParentId: root.id,
    content: "Relayed for Nova\n\nDetailed staging status report",
    createdAt: 2,
    mentions: [],
    participants: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    relayedFrom: {
      agent: agentId,
      verified: true,
      notice: "Relayed for Nova",
    },
  };
  let snapshot: ThreadSnapshot = {
    status: "ready",
    root,
    replies: [relayedReply],
    error: undefined,
    canLoadMore: false,
    limited: false,
  };
  const listeners = new Set<() => void>();
  const threadView: ThreadView = {
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: async () => {},
    loadMore: async () => {},
    retarget: async (targetId) => {
      snapshot = {
        ...snapshot,
        target: targetId === relayedReply.id ? relayedReply : root,
        targetStatus: "ready",
      };
      for (const listener of listeners) listener();
      return "selected";
    },
    dispose: () => {},
  };
  const session = {
    ...owner.session,
    viewer: viewerId,
    profiles: {
      ...owner.session.profiles,
      snapshot: () => profiles,
      subscribe: () => () => {},
      ensure: async () => {},
    },
    thread: () => threadView,
  };
  const nav = (
    entryId: string,
    messageId: string,
    threadRootId?: string,
  ): PageNavigation => {
    const navigation: PageNavigation = {
      entryId,
      openingId: entryId,
      target: {
        version: 1,
        kind: "conversation",
        channelId: "a",
        messageId,
        ...(threadRootId ? { threadRootId } : {}),
        scope: { viewer: viewerId, communityOrigin: "https://relay.example" },
      },
      signal: new AbortController().signal,
      complete: () => true,
      resolve: () => true,
      forSession: () => navigation,
      position: () => undefined,
      savePosition: () => {},
      passThrough: () => () => {},
    };
    return navigation;
  };

  try {
    const view = render(
      <ThreadPanel
        active
        retainThread
        session={session}
        scope={scope}
        channelName="A"
        channelId="a"
        messageId={root.id}
        navigation={nav("open-root", root.id, root.id)}
        close={() => {}}
        onOpenLink={() => false}
      />,
    );

    const mark = await screen.findByRole("button", {
      name: "Nova: Detailed staging status report",
    });
    // Order (a): Cmd/Ctrl-click opens tray + real RelayedMessageRow body inline.
    fireEvent.click(mark, { metaKey: true });
    expect(mark).toHaveAttribute("aria-expanded", "true");
    const tray = screen.getByRole("region", { name: "1 update" });
    const relayTrigger = within(tray).getByRole("button", {
      name: /^Nova: Detailed staging status report/,
    });
    expect(relayTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Detailed staging status report")).toBeVisible();
    expect(screen.getByText(/Sent as you/)).toBeVisible();

    // Collapse just the relay body while keeping the tray open, then follow a deep link to it.
    fireEvent.click(relayTrigger);
    expect(relayTrigger).toHaveAttribute("aria-expanded", "false");
    await act(async () => {
      view.rerender(
        <ThreadPanel
          active
          retainThread
          session={session}
          scope={scope}
          channelName="A"
          channelId="a"
          messageId={relayedReply.id}
          navigation={nav("deep-link", relayedReply.id)}
          close={() => {}}
          onOpenLink={() => false}
        />,
      );
    });
    expect(relayTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Detailed staging status report")).toBeVisible();

    // Order (b): collapse just the relay body while keeping the tray open, then Cmd/Ctrl-click the mark.
    fireEvent.click(relayTrigger);
    expect(relayTrigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(mark, { metaKey: true });
    expect(relayTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Detailed staging status report")).toBeVisible();

    // Closing and plain-clicking the mark reopens the tray with the relay body collapsed.
    fireEvent.click(mark);
    expect(mark).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(mark);
    expect(mark).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByRole("region", { name: "1 update" })).getByRole(
        "button",
        { name: /^Nova: Detailed staging status report/ },
      ),
    ).toHaveAttribute("aria-expanded", "false");

    // Back traversal restoring a saved THREAD_PLACE at another reply must not
    // replay messageId to reopen a manually dismissed linked relay.
    const otherReply: ChannelMessage = {
      id: "3".repeat(64),
      channelId: "a",
      authorId: viewerId,
      threadRootId: root.id,
      replyParentId: root.id,
      content: "Later ordinary reply",
      createdAt: 3,
      mentions: [],
      participants: [],
      attachments: [],
      reactions: [],
      replyCount: 0,
    };
    snapshot = { ...snapshot, replies: [relayedReply, otherReply] };
    const backNav: PageNavigation = {
      ...nav("deep-link", relayedReply.id),
      traversal: true,
      position: (key) =>
        key === "thread"
          ? { anchor: { id: otherReply.id, top: 0, ancestors: [] } }
          : undefined,
    };
    await act(async () => {
      view.rerender(
        <ThreadPanel
          active
          retainThread
          session={session}
          scope={scope}
          channelName="A"
          channelId="a"
          messageId={relayedReply.id}
          navigation={backNav}
          close={() => {}}
          onOpenLink={() => false}
        />,
      );
    });
    const trayTrigger = within(
      screen.getByRole("region", { name: "1 update" }),
    ).getByRole("button", { name: /^Nova: Detailed staging status report/ });
    expect(trayTrigger).toHaveAttribute("aria-expanded", "false");

    // Plain-clicking the relay open inside the expanded tray preserves its
    // expanded state if a first nested reply arrives and moves it inline.
    fireEvent.click(trayTrigger);
    expect(trayTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Detailed staging status report/)).toBeVisible();
    const nestedChild: ChannelMessage = {
      id: "4".repeat(64),
      channelId: "a",
      authorId: viewerId,
      threadRootId: root.id,
      replyParentId: relayedReply.id,
      content: "Nested follow-up reply",
      createdAt: 4,
      mentions: [],
      participants: [],
      attachments: [],
      reactions: [],
      replyCount: 0,
    };
    snapshot = {
      ...snapshot,
      replies: [{ ...relayedReply, replyCount: 1 }, nestedChild, otherReply],
    };
    await act(async () => {
      view.rerender(
        <ThreadPanel
          active
          retainThread
          session={session}
          scope={scope}
          channelName="A"
          channelId="a"
          messageId={relayedReply.id}
          navigation={backNav}
          close={() => {}}
          onOpenLink={() => false}
        />,
      );
    });
    expect(screen.queryByRole("region", { name: "1 update" })).toBeNull();
    expect(
      screen.getByRole("button", {
        name: /^Nova: Detailed staging status report/,
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Detailed staging status report/)).toBeVisible();
  } finally {
    cleanup();
    owner.dispose();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    localStorage.clear();
  }
});
