// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AgentsContext } from "../agents/react";
import type { Agents } from "../agents/service";
import {
  claimProfileTranscript,
  profileActivityViewTarget,
} from "../profiles/target";
import { stubAvatarBrowserApis } from "../agents/avatar-testing";
import { TypingIndicator } from "./TypingIndicator";
import {
  agent,
  other,
  root,
  secondRoot,
  fixture,
  entry,
} from "./typing-indicator-testing";
stubAvatarBrowserApis();
afterEach(cleanup);
afterEach(() => {
  claimProfileTranscript(profileActivityViewTarget(agent) ?? "");
});
const localWork = (pubkey: string, messageId: string) => ({
  scope: "test",
  agent: pubkey,
  channelId: "channel",
  threadRootId: root,
  messageId,
  startedAt: 1,
  state: "working" as const,
  stoppable: true as const,
});
function stoppableSession(f: ReturnType<typeof fixture>) {
  const interrupt = vi.fn(() => new Promise<void>(() => {}));
  return {
    interrupt,
    session: {
      ...f.session,
      agentActivity: { ...f.session.agentActivity, interrupt },
    },
  };
}

it("puts one stoppable agent's Stop on its bubble, which opens Activity directly", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const open = vi.fn(() => true);
  const { interrupt, session } = stoppableSession(f);
  f.update([], { local: [localWork(agent, "request-to-stop")] });
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      threadRootId={root}
      openActivity={open}
      canOpenActivity={() => true}
    />,
  );
  const bubble = screen.getByRole("button", {
    name: "Activity: Agent working",
  });
  expect(bubble).not.toHaveAttribute("aria-haspopup");
  await user.hover(bubble);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Stop Agent" }));
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(
    agent,
    "channel",
    "request-to-stop",
  );
  expect(open).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Stop Agent" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(bubble).toHaveAccessibleName("Activity: Agent stopping");
  expect(bubble).toHaveTextContent("Stopping…");
  await user.click(bubble);
  const activity = profileActivityViewTarget(agent);
  expect(open).toHaveBeenCalledExactlyOnceWith(activity, { rootId: root });
  expect(claimProfileTranscript(activity ?? "")).toBeDefined();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(bubble).toHaveFocus();
});

it("keeps each agent's Stop in the chooser while several work, keeping keyboard focus on the bubble", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const { session } = stoppableSession(f);
  const one = { local: [localWork(agent, "first")] };
  const two = {
    local: [localWork(agent, "first"), localWork(other, "second")],
  };
  f.update([], one);
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      threadRootId={root}
      openActivity={() => true}
      canOpenActivity={() => true}
    />,
  );
  await user.tab();
  expect(
    screen.getByRole("button", { name: "View Agent profile" }),
  ).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Agent" })).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(screen.getByRole("button", { name: "Stop Agent" })).toHaveFocus();
  f.update([], two);
  const bubble = screen.getByRole("button", {
    name: "Activity: 2 agents working",
  });
  // Stop moved into the chooser; focus stays on the bubble, not the page.
  expect(bubble).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Stop Agent" })).toBeNull();
  await user.keyboard("{ArrowDown}");
  const dialog = await screen.findByRole("dialog", { name: "Working now" });
  for (const name of ["Stop Agent", "Stop Other"])
    expect(within(dialog).getByRole("button", { name })).toBeVisible();
  // The open chooser closes once one agent remains, and stays closed after.
  f.update([], one);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(bubble).not.toHaveAttribute("aria-haspopup");
  expect(screen.getByRole("button", { name: "Stop Agent" })).toBeVisible();
  f.update([], two);
  expect(screen.queryByRole("dialog")).toBeNull();
  // A second request in a separate routed session that cannot be stopped keeps the chooser.
  const { stoppable: _stoppable, ...unstoppable } = {
    ...localWork(agent, "second"),
    threadRootId: secondRoot,
    physicalThreadRootId: root,
  };
  f.update([], { local: [localWork(agent, "first"), unstoppable] });
  expect(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  ).toHaveAttribute("aria-haspopup");
  expect(screen.queryByRole("button", { name: "Stop Agent" })).toBeNull();
});

it("keeps inline Stop on the active request while a follow-up queues in the same conversation", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const { interrupt, session } = stoppableSession(f);
  const active = {
    ...localWork(agent, "first"),
    sourceRootId: null,
    threadRootId: "first",
  };
  const queued = {
    ...localWork(agent, "second"),
    sourceRootId: null,
    threadRootId: "second",
    state: "waiting" as const,
  };
  f.update([], { local: [active, queued] });
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      inFlow
      openActivity={() => true}
      canOpenActivity={() => true}
    />,
  );
  const bubble = screen.getByRole("button", {
    name: "Activity: Agent working",
  });
  expect(bubble).not.toHaveAttribute("aria-haspopup");
  await user.click(screen.getByRole("button", { name: /^Stop Agent\b/ }));
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(agent, "channel", "first");
  // If the indicator owner itself cannot be stopped, keep the chooser instead
  // of binding inline Stop to another request.
  const { stoppable: _stoppable, ...unstoppableOwner } = {
    ...queued,
    state: "working" as const,
    step: { tool: "Read", target: "file.ts" },
  };
  f.update([], { local: [active, unstoppableOwner] });
  expect(
    screen.getByRole("button", { name: "Reading file.ts" }),
  ).toHaveAttribute("aria-haspopup");
  expect(screen.queryByRole("button", { name: /^Stop Agent\b/ })).toBeNull();
  // Live thread work alongside a queued flat non-owner still keeps the chooser.
  f.update([], {
    local: [active, queued, { ...localWork(agent, "threaded"), thread: true }],
  });
  expect(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  ).toHaveAttribute("aria-haspopup");
  expect(screen.queryByRole("button", { name: /^Stop Agent\b/ })).toBeNull();
});

it("moves focus from inline Stop back to the bubble when a queued flat request promotes while the cue stays mounted", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const open = vi.fn(() => true);
  const { interrupt, session } = stoppableSession(f);
  const active = {
    ...localWork(agent, "first"),
    sourceRootId: null,
    threadRootId: "first",
  };
  const queued = {
    ...localWork(agent, "second"),
    sourceRootId: null,
    threadRootId: "second",
    state: "waiting" as const,
  };
  f.update([], { local: [active, queued] });
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      latestMessageId="plain-c"
      inFlow
      openActivity={open}
      canOpenActivity={() => true}
    />,
  );
  const stop = screen.getByRole("button", { name: /^Stop Agent\b/ });
  act(() => stop.focus());
  expect(stop).toHaveFocus();
  // First request finishes while a later plain message keeps the end cue mounted.
  // Keying the Stop slot by control key unmounts the old button so focus moves
  // back to the bubble and Enter cannot cancel the newly promoted request.
  f.update([], {
    local: [
      { ...active, state: "done" as const },
      { ...queued, state: "working" as const },
    ],
  });
  const bubble = screen.getByRole("button", {
    name: "Activity: Agent working",
  });
  expect(bubble).toHaveFocus();
  expect(
    screen.getByRole("button", { name: /^Stop Agent\b/ }),
  ).not.toHaveFocus();
  await user.keyboard("{Enter}");
  expect(interrupt).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledOnce();
});

it("moves focus off inline Stop when a remote flat turn hands over to the next turn with identical labels", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const open = vi.fn(() => true);
  const interrupt = vi.fn(async () => true);
  const remote = {
    subscribe: () => () => {},
    snapshot: () => undefined,
    interruptible: (_: string, __: unknown, channelLevel?: string) =>
      channelLevel === "channel",
    interrupt,
  } as unknown as Agents;
  const reqA = "1".repeat(64);
  const reqB = "2".repeat(64);
  const remoteTurn = (
    turnId: string,
    messageId: string,
    state: "working" | "ended",
  ) => ({
    turn: {
      agent,
      channelId: "channel",
      turnId,
      flat: true,
      state,
      timestamp: 100,
      triggeringEventIds: [messageId],
      requests: [{ messageId, threadRootId: messageId }],
    },
    records: [
      ["turn_started", { triggeringEventIds: [messageId] }],
      [
        "acp_write",
        {
          jsonrpc: "2.0",
          id: 1,
          method: "session/prompt",
          params: {
            sessionId: turnId,
            prompt: [
              {
                type: "text",
                text: "<context>\nScope: channel\n</context>\n\nHi",
              },
            ],
          },
        },
      ],
      ...(state === "ended" ? [["turn_completed", {}] as const] : []),
    ].map(([kind, payload], seq) => ({
      id: `${turnId}${seq}`,
      agent,
      channelIds: ["channel"],
      createdAt: 1,
      receivedAt: 100 + seq,
      kind: kind as string,
      plaintext: JSON.stringify({
        kind,
        channelId: "channel",
        turnId,
        seq,
        timestamp: "2026-10-29T12:00:00Z",
        payload,
      }),
    })),
  });
  const update = (...turns: ReturnType<typeof remoteTurn>[]) =>
    f.update([], {
      turns: turns.map((item) => item.turn),
      records: turns.flatMap((item) => item.records),
    });
  update(remoteTurn("turn-a", reqA, "working"));
  render(
    <AgentsContext.Provider value={remote}>
      <TypingIndicator
        session={f.session}
        channelId="channel"
        latestMessageId="plain-c"
        inFlow
        openActivity={open}
        canOpenActivity={() => true}
      />
    </AgentsContext.Provider>,
  );
  const bubble = () =>
    screen.getByRole("button", { name: "Activity: Agent working" });
  const stop = () => screen.getByRole("button", { name: /^Stop Agent\b/ });
  act(() => stop().focus());
  expect(stop()).toHaveFocus();
  // B starts before A's completion reaches the viewer. Even while A still owns
  // the indicator, the remote Stop now covers B too, so focus returns to the
  // bubble and Enter cannot interrupt B during the overlap.
  update(
    remoteTurn("turn-a", reqA, "working"),
    remoteTurn("turn-b", reqB, "working"),
  );
  expect(bubble()).toHaveFocus();
  expect(stop()).not.toHaveFocus();
  await user.keyboard("{Enter}");
  expect(interrupt).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(1);
  // Focus Stop again during the overlap, then let A complete while B keeps
  // the identical "working" label. Focus returns to the bubble again.
  act(() => stop().focus());
  expect(stop()).toHaveFocus();
  update(
    remoteTurn("turn-a", reqA, "ended"),
    remoteTurn("turn-b", reqB, "working"),
  );
  expect(bubble()).toHaveFocus();
  expect(stop()).not.toHaveFocus();
  await user.keyboard("{Enter}");
  expect(interrupt).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(2);
});

it("keeps the chooser in the channel when the agent also works in a thread", () => {
  const f = fixture();
  const { session } = stoppableSession(f);
  // Its channel work cannot be stopped here; only the thread request can.
  const { stoppable: _stoppable, ...channelWork } = {
    ...localWork(agent, "first"),
    threadRootId: "first",
  };
  f.update([], {
    local: [channelWork, { ...localWork(agent, "second"), thread: true }],
  });
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      inFlow
      openActivity={() => true}
      canOpenActivity={() => true}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  ).toHaveAttribute("aria-haspopup");
  expect(screen.queryByRole("button", { name: /^Stop Agent/ })).toBeNull();
});
it("keeps the chooser in the channel when a remote agent types in the channel and a thread", () => {
  const f = fixture();
  const roster = { agents: [{ pubkey: agent, place: "elsewhere" }] };
  const elsewhere = {
    subscribe: () => () => {},
    snapshot: () => roster,
    interruptible: () => true,
    interrupt: vi.fn(async () => true),
  } as unknown as Agents;
  f.update([{ pubkey: agent, channelId: "channel" }, entry(agent, root)]);
  render(
    <AgentsContext.Provider value={elsewhere}>
      <TypingIndicator
        session={f.session}
        channelId="channel"
        inFlow
        openActivity={() => true}
        canOpenActivity={() => true}
      />
    </AgentsContext.Provider>,
  );
  expect(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  ).toHaveAttribute("aria-haspopup");
  expect(screen.queryByRole("button", { name: /^Stop Agent/ })).toBeNull();
});
it("keeps the chooser in the channel when the only stoppable request is in a reply thread", () => {
  const f = fixture();
  const { session } = stoppableSession(f);
  const replied = {
    rows: [{ id: root, content: "First task", replyCount: 2 }],
  };
  const channels = { ...f.session.channels, window: () => replied };
  // Channel typing keeps the cue; the request's root already has replies.
  f.update([{ pubkey: agent, channelId: "channel" }], {
    local: [localWork(agent, "request")],
  });
  render(
    <TypingIndicator
      session={{ ...session, channels } as unknown as typeof session}
      channelId="channel"
      inFlow
      openActivity={() => true}
      canOpenActivity={() => true}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Stop Agent/ })).toBeNull();
});

it("stops the exact controllable request from the general popover and permits retry after failure", async () => {
  const f = fixture();
  const user = userEvent.setup();
  let rejectStop!: (error: Error) => void;
  const pending = new Promise<void>((_resolve, reject) => {
    rejectStop = reject;
  });
  const interrupt = vi
    .fn()
    .mockReturnValueOnce(pending)
    .mockResolvedValue(undefined);
  const session = {
    ...f.session,
    agentActivity: { ...f.session.agentActivity, interrupt },
  };
  f.update([], {
    local: [
      {
        scope: "test",
        agent,
        channelId: "channel",
        threadRootId: root,
        messageId: "request-to-stop",
        startedAt: 1,
        state: "working",
        stoppable: true,
      },
      {
        scope: "test",
        agent: other,
        channelId: "channel",
        threadRootId: secondRoot,
        messageId: "other-request",
        startedAt: 1,
        state: "working",
        stoppable: true,
      },
    ],
  });
  render(
    <TypingIndicator
      session={session}
      channelId="channel"
      threadRootId={root}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  );
  const stop = screen.getByRole("button", { name: "Stop Agent" });
  expect(screen.queryByRole("button", { name: "Stop Other" })).toBeNull();
  try {
    await user.click(stop);
    expect(interrupt).toHaveBeenCalledExactlyOnceWith(
      agent,
      "channel",
      "request-to-stop",
    );
    expect(stop).toHaveAttribute("aria-disabled", "true");
  } finally {
    await act(async () => {
      rejectStop(new Error("Try again"));
    });
  }
  await user.click(stop);
  expect(interrupt).toHaveBeenCalledTimes(2);
  f.update([entry()], { local: [] });
  expect(screen.queryByRole("button", { name: "Stop Agent" })).toBeNull();
});

it("stops hosted work in its known conversation and keeps Stop pending until the work ends", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const interrupt = vi.fn(async () => true);
  const hosted = {
    subscribe: () => () => {},
    snapshot: () => undefined,
    interruptible: () => true,
    interrupt,
  } as unknown as Agents;
  f.update([], {
    turns: [
      {
        agent,
        channelId: "channel",
        turnId: "turn",
        state: "working",
        timestamp: 100,
      },
    ],
    records: [
      {
        id: "record",
        agent,
        channelIds: ["channel"],
        createdAt: 1,
        receivedAt: 100,
        kind: "turn_started",
        plaintext: JSON.stringify({
          kind: "turn_started",
          channelId: "channel",
          turnId: "turn",
          seq: 0,
          timestamp: "2026-10-29T12:00:00Z",
          payload: { threadRootEventId: root },
        }),
      },
    ],
  });
  const open = vi.fn(() => true);
  render(
    <AgentsContext.Provider value={hosted}>
      <TypingIndicator
        session={f.session}
        channelId="channel"
        openActivity={open}
        canOpenActivity={() => true}
      />
    </AgentsContext.Provider>,
  );
  // One hosted request: its Stop is on the bubble, named for its thread.
  const stop = screen.getByRole("button", {
    name: "Stop Agent in Thread · First task",
  });
  await user.click(stop);
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(
    agent,
    {
      channelId: "channel",
      threadRootId: root,
    },
    expect.anything(),
  );
  expect(stop).toHaveAttribute("aria-disabled", "true");
  await user.click(
    screen.getByRole("button", { name: "Activity: Agent stopping" }),
  );
  expect(open).toHaveBeenCalledExactlyOnceWith(
    profileActivityViewTarget(agent),
    { rootId: root },
  );
  f.update([entry()], { turns: [], records: [] });
  expect(
    screen.queryByRole("button", { name: "Stop Agent in Thread · First task" }),
  ).toBeNull();
});

it("identifies each hosted thread and stops only the selected work", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const interrupt = vi.fn(async () => true);
  const hosted = {
    subscribe: () => () => {},
    snapshot: () => undefined,
    interruptible: () => true,
    interrupt,
  } as unknown as Agents;
  const tasks = [
    { root, title: "First task", file: "first.txt" },
    { root: secondRoot, title: "Second task", file: "second.txt" },
  ];
  f.update([], {
    turns: tasks.map((task) => ({
      agent,
      channelId: "channel",
      turnId: task.root,
      state: "working",
      timestamp: 100,
    })),
    records: tasks.flatMap((task) =>
      [
        { kind: "turn_started", payload: { threadRootEventId: task.root } },
        {
          kind: "acp_read",
          payload: {
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call",
                toolCallId: task.file,
                title: "Read file",
                kind: "read",
                status: "in_progress",
                locations: [{ path: task.file }],
              },
            },
          },
        },
      ].map((event, index) => ({
        id: task.root + index,
        agent,
        channelIds: ["channel"],
        createdAt: 1,
        receivedAt: 100,
        kind: event.kind,
        plaintext: JSON.stringify({
          ...event,
          channelId: "channel",
          turnId: task.root,
          seq: index,
          timestamp: "2026-10-29T12:00:00Z",
        }),
      })),
    ),
  });
  render(
    <AgentsContext.Provider value={hosted}>
      <TypingIndicator
        session={f.session}
        channelId="channel"
        openActivity={() => true}
      />
    </AgentsContext.Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Running 2 tools" }));
  const rows = screen.getAllByRole("button", { name: "Open thread for Agent" });
  for (const [index, task] of tasks.entries()) {
    expect(rows[index]).toHaveTextContent("Thread · " + task.title);
    expect(rows[index]).toHaveTextContent("Reading " + task.file);
    expect(rows[index]).not.toHaveTextContent(
      index === 0 ? "Second task" : "First task",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Stop Agent in Thread · " + task.title,
      }),
    );
    expect(interrupt).toHaveBeenNthCalledWith(
      index + 1,
      agent,
      {
        channelId: "channel",
        threadRootId: task.root,
      },
      expect.anything(),
    );
  }
});

it("stops an agent typing in a thread when it can be stopped from here, without its telemetry", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const interrupt = vi.fn(async () => true);
  let interruptible = false;
  const roster = { agents: [{ pubkey: agent, place: "elsewhere" }] };
  const elsewhere = {
    subscribe: () => () => {},
    snapshot: () => roster,
    interruptible: () => interruptible,
    interrupt,
  } as unknown as Agents;
  f.update([entry(agent, root)]);
  const view = (
    <AgentsContext.Provider value={elsewhere}>
      <TypingIndicator
        session={f.session}
        channelId="channel"
        threadRootId={root}
      />
    </AgentsContext.Provider>
  );
  const { rerender } = render(view);
  await user.click(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  );
  // Typing alone is no proof the viewer may stop it.
  expect(screen.queryByRole("button", { name: /^Stop Agent/ })).toBeNull();
  interruptible = true;
  rerender(view);
  f.update([entry(agent, root)]);
  await user.click(screen.getByRole("button", { name: /^Stop Agent/ }));
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(
    agent,
    { channelId: "channel", threadRootId: root },
    expect.anything(),
  );
});

it("stops a turn confirmed at the channel's top level, and offers nothing for one of unknown scope", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const interrupt = vi.fn(async () => true);
  const remote = {
    subscribe: () => () => {},
    snapshot: () => undefined,
    // Only a stop frame reaches a top level, as of a DM: here "channel".
    interruptible: (_: string, __: unknown, channelLevel?: string) =>
      channelLevel === "channel",
    interrupt,
  } as unknown as Agents;
  const turn = (turnId: string, context?: string) => ({
    turn: {
      agent,
      channelId: "channel",
      turnId,
      state: "working" as const,
      timestamp: 100,
    },
    records: [
      ["turn_started", {}],
      ...(context
        ? [
            [
              "acp_write",
              {
                jsonrpc: "2.0",
                id: 1,
                method: "session/prompt",
                params: {
                  sessionId: turnId,
                  prompt: [
                    {
                      type: "text",
                      text: `<context>\n${context}\n</context>\n\nStop?`,
                    },
                  ],
                },
              },
            ] as const,
          ]
        : []),
    ].map(([kind, payload], seq) => ({
      id: `${turnId}${seq}`,
      agent,
      channelIds: ["channel"],
      createdAt: 1,
      receivedAt: 100,
      kind: kind as string,
      plaintext: JSON.stringify({
        kind,
        channelId: "channel",
        turnId,
        seq,
        timestamp: "2026-10-29T12:00:00Z",
        payload,
      }),
    })),
  });
  const update = (...turns: ReturnType<typeof turn>[]) =>
    f.update([], {
      turns: turns.map((entry) => entry.turn),
      records: turns.flatMap((entry) => entry.records),
    });
  update(turn("unknown"));
  render(
    <AgentsContext.Provider value={remote}>
      <TypingIndicator session={f.session} channelId="channel" />
    </AgentsContext.Provider>,
  );
  await user.click(
    screen.getByRole("button", { name: "Activity: Agent working" }),
  );
  expect(screen.queryByRole("button", { name: /^Stop Agent/ })).toBeNull();
  act(() => update(turn("unknown"), turn("channel", "Scope: channel")));
  await user.click(screen.getByRole("button", { name: "Stop Agent" }));
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(
    agent,
    { channelId: "channel", threadRootId: null },
    expect.anything(),
  );
});
