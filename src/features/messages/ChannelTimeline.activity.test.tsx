// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { ActivityAccessory } from "../../bundled/agent-activity/ActivityAccessory";
import { createLocalAgentActivity } from "../agents/local-activity";
import { ActivityIndicatorPresentation } from "../conversation/typing-presentation";
import type { ConversationExtensions } from "../conversation/contracts";
import type { RelayEvent } from "../relay/events";
import type { LiveCallbacks } from "../relay/live";
import { transportPartition } from "../relay/partition";
import { createRelaySession } from "../relay/session";
import {
  completeHeads,
  flush,
  keypair,
  message,
  roster,
  scriptedTransport,
} from "../relay/testing";
import { ChannelTimeline } from "./ChannelTimeline";
import { setThreadTitlePresentation } from "./thread-title-preference";
import type { ChannelMessage, ChannelWindow } from "../relay/contracts";

// The timeline's own wiring for agent work, with the real rows, accessory,
// end cue and session: the timeline works out which agents posted after each
// message, and its cue names the agents it shows. The accessory's rules have
// their own suite. The virtualizer's layout is browser-tested; every row is
// mounted here.
vi.mock("virtua", async () => {
  const { Children, forwardRef, useImperativeHandle } = await import("react");
  return {
    Virtualizer: forwardRef(function Virtualizer(
      {
        children,
        data = [],
      }: {
        children: ReactNode | ((row: unknown, index: number) => ReactNode);
        data?: readonly unknown[];
      },
      ref,
    ) {
      useImperativeHandle(ref, () => ({
        cache: undefined,
        findItemIndex: () => 0,
        getItemOffset: () => 0,
        scrollOffset: 0,
        scrollSize: 0,
        viewportSize: 0,
        scrollTo() {},
        scrollToIndex() {},
      }));
      return (
        <ol>
          {Children.toArray(
            typeof children === "function" ? data.map(children) : children,
          ).map((child) => (
            <li key={(child as ReactElement).key}>{child}</li>
          ))}
        </ol>
      );
    }),
  };
});

const owners: { dispose(): void }[] = [];
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  for (const owner of owners.splice(0)) owner.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("shows running work once, in the end cue, once its agent has posted after the request", async () => {
  const viewer = keypair(),
    relay = keypair();
  // A cue with several agents shows the step of the first by key: Blossom's.
  const [blossom, bubbles] = [keypair(), keypair()].sort((a, b) =>
    a.pubkey < b.pubkey ? -1 : 1,
  ) as [ReturnType<typeof keypair>, ReturnType<typeof keypair>];
  const wire = scriptedTransport(viewer.pubkey, relay.pubkey);
  const local = createLocalAgentActivity();
  let live: LiveCallbacks | undefined;
  const owner = createRelaySession(
    {
      ...wire.transport,
      agentActivity: true,
      subscribe(callbacks) {
        live = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    { localAgents: local.reader },
  );
  owners.push(owner);
  const profiles = new Map([
    [blossom.pubkey, { name: "Blossom", isAgent: true as const }],
    [bubbles.pubkey, { name: "Bubbles", isAgent: true as const }],
  ]);
  const session = {
    ...owner.session,
    profiles: { ...owner.session.profiles, snapshot: () => profiles },
  };
  const none: readonly never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  // As the bundled agent-activity plugin registers it.
  const accessories = [
    {
      key: "activity",
      pluginId: "activity",
      revision: "1",
      id: "activity",
      title: "Agent Activity",
      placement: "response" as const,
      component: ActivityAccessory,
    },
  ];
  const extensions: ConversationExtensions = {
    inline: empty,
    tools: empty,
    accessories: { snapshot: () => accessories, subscribe: () => () => {} },
  };
  const request = message(viewer, "c", "First request", 1);
  owner.session.channels.ensure("c");
  owner.session.agentActivity.activate();
  live?.state({
    status: "connected",
    routes: [{ id: "observer", status: "live", replay: "unknown" }],
  });
  live?.receive([roster(relay, "c", [viewer.pubkey], 1), request]);
  completeHeads(wire, relay, [request]);
  await flush();
  // The conversation's view gives its timeline one presentation scope.
  const tree = () => (
    <ActivityIndicatorPresentation>
      <ChannelTimeline
        channelId="c"
        scope="viewer"
        queries={session}
        window={owner.session.channels.window("c")}
        onOpenLink={() => true}
        canOpenLink={() => true}
        extensions={extensions}
      />
    </ActivityIndicatorPresentation>
  );
  const view = render(tree());
  const post = (event: RelayEvent) =>
    act(() => {
      live?.receive([event]);
      view.rerender(tree());
    });
  const begin = (agent: string, messageId: string) =>
    local.begin({
      scope: transportPartition(wire.transport),
      agent,
      channelId: "c",
      messageId,
      threadRootId: messageId,
    });
  const row = (event: RelayEvent) => {
    const element = document.querySelector<HTMLElement>(
      `[data-message-id="${event.id}"]`,
    );
    if (!element) throw new Error("Missing message row");
    return element;
  };
  /** The work shown under a message, one entry for each agent. */
  const under = (event: RelayEvent) =>
    within(row(event))
      .queryAllByRole("button", { name: /^View agent activity: / })
      .flatMap((button) =>
        (button.getAttribute("aria-label") ?? "")
          .replace("View agent activity: ", "")
          .split("; "),
      )
      .sort();
  const cue = () =>
    document.querySelector<HTMLElement>(
      "[data-conversation-activity][data-in-flow]",
    );
  /** The agents the cue at the end of the chat shows working. */
  const cued = () => {
    const element = cue();
    return element
      ? within(element)
          .getAllByRole("button", { name: /^View .+ profile$/ })
          .map((button) => button.title)
          .sort()
      : [];
  };
  const reading = () => screen.queryAllByRole("button", { name: /file\.ts/ });

  // Two agents work on the chat's latest message. Each shows under it, and
  // no cue shows either, so the work stays there.
  const work = begin(blossom.pubkey, request.id);
  act(() => work.step("Read", "file.ts"));
  const other = begin(bubbles.pubkey, request.id);
  act(() => other.step("Read", "other.ts"));
  expect(under(request)).toEqual([
    "Blossom, Reading file.ts",
    "Bubbles, Reading other.ts",
  ]);
  expect(cue()).toBeNull();

  // Blossom posts and keeps working. The cue shows it below that message,
  // and the request's bubble drops it: its work shows once. Bubbles has not
  // posted, so it stays under the request as well as in the cue.
  const update = message(blossom, "c", "Blossom's update", 2);
  post(update);
  expect(under(request)).toEqual(["Bubbles, Reading other.ts"]);
  expect(under(update)).toEqual([]);
  expect(cued()).toEqual(["Blossom", "Bubbles"]);
  expect(reading()).toHaveLength(1);
  expect(cue()).toContainElement(reading()[0] ?? null);
  expect(
    row(update).compareDocumentPosition(cue() ?? document.body) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // Two agents are live in the cue, so Blossom's preceding message does not
  // stack onto the multi-agent preview.
  expect(
    row(update).querySelector("[data-highlight-surface]"),
  ).not.toHaveAttribute("data-stack-next");
  expect(
    cue()?.querySelector("[data-agent-response-preview]"),
  ).not.toHaveAttribute("data-stack-previous");

  // A request queued behind that work has not started: it keeps its own row
  // under it, and the running work is still shown once, in the cue.
  const second = message(viewer, "c", "Second request", 3);
  post(second);
  act(() => void begin(blossom.pubkey, second.id));
  expect(under(second)).toEqual(["Blossom, Received · waiting to start"]);
  expect(under(request)).toEqual(["Bubbles, Reading other.ts"]);
  expect(reading()).toHaveLength(1);
  expect(cue()).toContainElement(reading()[0] ?? null);

  // Work that fails leaves the cue. Its outcome is under its agent's later
  // message, or under the request for an agent that has posted nothing since.
  act(() => work.finish({ ok: false, error: "Provider unavailable" }));
  act(() => other.finish({ ok: false, error: "Model unavailable" }));
  const outcome = (event: RelayEvent, name: RegExp) =>
    within(row(event)).queryByRole("button", { name });
  expect(outcome(update, /Blossom, Provider unavailable$/)).toBeVisible();
  expect(outcome(request, /Bubbles, Model unavailable$/)).toBeVisible();
  expect(
    screen.getAllByRole("button", { name: /(Provider|Model) unavailable$/ }),
  ).toHaveLength(2);
  expect(cue()).toBeNull();
  expect(under(second)).toEqual(["Blossom, Received · waiting to start"]);
});

it("keeps a manually dismissed lone gutter relay closed when its first reply arrives", () => {
  localStorage.clear();
  const scope = "gutter-dismiss-first-reply";
  setThreadTitlePresentation(scope, "c", "gutter");
  const owner = createRelaySession(null);
  const viewerId = owner.session.viewer ?? "viewer";
  const agentId = "agent-nova";
  const profiles = new Map([
    [viewerId, { name: "Avery" }],
    [agentId, { name: "Nova", isAgent: true as const }],
  ]);
  const session = {
    ...owner.session,
    viewer: viewerId,
    profiles: {
      ...owner.session.profiles,
      snapshot: () => profiles,
      subscribe: () => () => {},
      ensure: async () => {},
    },
  };
  const relayRow = (replyCount: number): ChannelMessage => ({
    id: "1".repeat(64),
    channelId: "c",
    authorId: viewerId,
    createdAt: 1,
    content: "Relayed for Nova\n\nLone gutter relay body",
    mentions: [],
    participants: [],
    attachments: [],
    reactions: [],
    replyCount,
    relayedFrom: {
      agent: agentId,
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  const makeWindow = (replyCount: number): ChannelWindow => ({
    channelId: "c",
    rows: [relayRow(replyCount)],
    status: "ready",
    hasMore: false,
    loadingOlder: false,
    freshness: "verified",
    error: undefined,
  });
  const inlineTarget = {
    messageId: "1".repeat(64),
    signal: new AbortController().signal,
  };
  try {
    const view = render(
      <ChannelTimeline
        channelId="c"
        scope={scope}
        viewer={viewerId}
        queries={session}
        window={makeWindow(0)}
        inlineTarget={inlineTarget}
        transient
        marksRead={false}
        onOpenLink={() => false}
      />,
    );
    const tray = screen.getByRole("region", { name: "1 update" });
    const trigger = within(tray).getByRole("button", {
      name: /^Nova: Lone gutter relay body/,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    // Manually collapse the relay body.
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // First reply arrives: the relay leaves the gutter run and renders inline,
    // but must stay collapsed rather than issuing a new open token.
    view.rerender(
      <ChannelTimeline
        channelId="c"
        scope={scope}
        viewer={viewerId}
        queries={session}
        window={makeWindow(1)}
        inlineTarget={inlineTarget}
        transient
        marksRead={false}
        onOpenLink={() => false}
      />,
    );
    expect(screen.queryByRole("region", { name: "1 update" })).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Nova: Lone gutter relay body/ }),
    ).toHaveAttribute("aria-expanded", "false");
  } finally {
    cleanup();
    owner.dispose();
    localStorage.clear();
  }
});

it("keeps a manually expanded gutter relay open when its first reply moves it inline", () => {
  localStorage.clear();
  const scope = "gutter-manual-open-persist";
  setThreadTitlePresentation(scope, "c", "gutter");
  const owner = createRelaySession(null);
  const viewerId = owner.session.viewer ?? "viewer";
  const agentId = "agent-nova";
  const profiles = new Map([
    [viewerId, { name: "Avery" }],
    [agentId, { name: "Nova", isAgent: true as const }],
  ]);
  const session = {
    ...owner.session,
    profiles: {
      ...owner.session.profiles,
      snapshot: () => profiles,
      subscribe: () => () => {},
      ensure: async () => {},
    },
  };
  const relayRow = (replyCount: number): ChannelMessage => ({
    id: "2".repeat(64),
    channelId: "c",
    authorId: viewerId,
    content:
      "Relayed for Nova\n\nDeployment status body\nAll smoke checks green",
    createdAt: 10,
    mentions: [],
    participants: [],
    attachments: [],
    reactions: [],
    replyCount,
    relayedFrom: {
      agent: agentId,
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  const makeWindow = (replyCount: number): ChannelWindow => ({
    channelId: "c",
    rows: [relayRow(replyCount)],
    status: "ready",
    hasMore: false,
    loadingOlder: false,
    freshness: "verified",
    error: undefined,
  });
  try {
    const view = render(
      <ChannelTimeline
        channelId="c"
        scope={scope}
        viewer={viewerId}
        queries={session}
        window={makeWindow(0)}
        transient
        marksRead={false}
        onOpenLink={() => false}
      />,
    );
    // Plain-click the gutter mark, then plain-click the relay open.
    fireEvent.click(
      screen.getByRole("button", { name: /^Nova: Deployment status body/ }),
    );
    const tray = screen.getByRole("region", { name: "1 update" });
    const trigger = within(tray).getByRole("button", {
      name: /^Nova: Deployment status body/,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/All smoke checks green/)).toBeVisible();

    // First reply arrives: relay moves out of the gutter tray inline and stays open.
    view.rerender(
      <ChannelTimeline
        channelId="c"
        scope={scope}
        viewer={viewerId}
        queries={session}
        window={makeWindow(1)}
        transient
        marksRead={false}
        onOpenLink={() => false}
      />,
    );
    expect(screen.queryByRole("region", { name: "1 update" })).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Nova: Deployment status body/ }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/All smoke checks green/)).toBeVisible();
  } finally {
    cleanup();
    owner.dispose();
    localStorage.clear();
  }
});
