// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createAgentActivity } from "../agents/activity";
import type { ChannelMessage } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import { keypair, signed } from "../relay/testing";
import { createTyping } from "../relay/typing";
import { fixture } from "./typing-indicator-testing";
import { useActivityIndicator } from "./use-activity-indicator";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const agent = keypair();
const viewer = keypair();
const epoch = 1_800_000_000;
const thread = "c".repeat(64);
const otherThread = "d".repeat(64);
const row = (id: string, threadRootId?: string): ChannelMessage => ({
  id,
  channelId: "here",
  ...(threadRootId ? { threadRootId, replyParentId: threadRootId } : {}),
  authorId: agent.pubkey,
  createdAt: 100,
  content: "",
  mentions: [],
  attachments: [],
  reactions: [],
  participants: [],
  replyCount: 0,
});
const pulse = (channelId: string, root?: string) =>
  signed(agent, {
    kind: 20002,
    content: "",
    tags: [["h", channelId], ...(root ? [["e", root, "", "reply"]] : [])],
    created_at: epoch,
  });

it("shows typing only in its own conversation and thread until it expires", () => {
  vi.useFakeTimers();
  vi.setSystemTime(epoch * 1000);
  const typing = createTyping(
    viewer.pubkey,
    () => true,
    (listener) => listener(),
  );
  const session = { typing: typing.capability } as unknown as RelaySession;
  function Indicator(props: { label: string; message: ChannelMessage }) {
    const live = useActivityIndicator(session, props.message, true);
    return live ? <span>{props.label}</span> : null;
  }
  try {
    render(
      <>
        <Indicator label="Channel typing" message={row("top")} />
        <Indicator label="Thread typing" message={row("reply", thread)} />
      </>,
    );

    act(() =>
      typing.accept([pulse("elsewhere"), pulse("elsewhere", thread)], true),
    );
    expect(screen.queryByText("Channel typing")).toBeNull();
    expect(screen.queryByText("Thread typing")).toBeNull();
    act(() => typing.accept([pulse("here", otherThread)], true));
    expect(screen.queryByText("Thread typing")).toBeNull();

    act(() => typing.accept([pulse("here")], true));
    expect(screen.getByText("Channel typing")).toBeVisible();
    expect(screen.queryByText("Thread typing")).toBeNull();
    act(() => typing.accept([pulse("here", thread)], true));
    expect(screen.getByText("Thread typing")).toBeVisible();

    act(() => vi.advanceTimersByTime(8_000));
    expect(screen.queryByText("Channel typing")).toBeNull();
    expect(screen.queryByText("Thread typing")).toBeNull();
  } finally {
    typing.dispose();
  }
});

it("keeps an old update idle when the current trigger is ambiguous", () => {
  const f = fixture();
  const update = row("old", thread);
  const pulse = {
    pubkey: agent.pubkey,
    channelId: "here",
    threadRootId: thread,
  };
  function Indicator() {
    const live = useActivityIndicator(
      f.session,
      update,
      true,
      undefined,
      "earlier",
    );
    return live ? <span>Working</span> : null;
  }
  f.update([pulse]);
  render(<Indicator />);
  expect(screen.getByText("Working")).toBeVisible();
  f.update([pulse], {
    turns: [
      {
        agent: agent.pubkey,
        channelId: "here",
        threadRootId: thread,
        turnId: "turn",
        timestamp: Date.now(),
        state: "working",
        ambiguous: true,
        triggeringEventIds: ["new"],
      },
    ],
  });
  expect(screen.queryByText("Working")).toBeNull();
});

it("keeps a delayed thread start's root so steered updates respect indicator ownership", () => {
  vi.useFakeTimers();
  vi.setSystemTime(epoch * 1000);
  const reqA = "1".repeat(64);
  const reqB = "2".repeat(64);
  const messages = new Map(
    [reqA, reqB].map((id) => [
      id,
      {
        id,
        pubkey: viewer.pubkey,
        kind: 9,
        created_at: epoch,
        content: "work",
        tags: [
          ["h", "here"],
          ["e", thread, "", "reply"],
        ],
      },
    ]),
  );
  let generation = 0;
  let serial = 0;
  const activity = createAgentActivity(
    true,
    (next) => {
      generation = next ?? 0;
    },
    () => true,
    undefined,
    (id) => messages.get(id),
  );
  activity.queries.activate();
  activity.state({
    status: "connected",
    routes: [{ id: "observer", status: "live", replay: "unknown" }],
  });
  const send = (item: Record<string, unknown>) =>
    act(() =>
      activity.receive(
        {
          id: (++serial).toString(16).padStart(64, "0"),
          agent: agent.pubkey,
          createdAt: epoch,
          plaintext: JSON.stringify({
            channelId: "here",
            turnId: "turn-r",
            ...item,
          }),
        },
        generation,
      ),
    );
  const session = {
    agentActivity: activity.queries,
    typing: { snapshot: () => [], subscribe: () => () => {} },
    profiles: { snapshot: () => new Map(), subscribe: () => () => {} },
    agentChoices: {
      snapshot: () => ({ identities: [] }),
      subscribe: () => () => {},
    },
  } as unknown as RelaySession;
  function Indicator({
    label,
    requestId,
  }: {
    label: string;
    requestId: string;
  }) {
    const live = useActivityIndicator(
      session,
      row(`update-${requestId}`, thread),
      true,
      undefined,
      requestId,
    );
    return live ? <span>{label}</span> : null;
  }
  try {
    render(
      <>
        <Indicator label="Update A" requestId={reqA} />
        <Indicator label="Update B" requestId={reqB} />
      </>,
    );
    const liveAt = Date.now();
    // Rootless liveness arrives before an older start carrying thread R,
    // followed by a rootless steer for B in R.
    send({
      kind: "turn_liveness",
      seq: 2,
      timestamp: new Date(liveAt).toISOString(),
      payload: {},
    });
    send({
      kind: "turn_started",
      seq: 1,
      timestamp: new Date(liveAt - 1000).toISOString(),
      payload: { triggeringEventIds: [reqA], threadRootEventId: thread },
    });
    expect(activity.queries.snapshot("here").turns[0]).toMatchObject({
      threadRootId: thread,
      timestamp: liveAt,
    });
    send({
      kind: "turn_steered",
      seq: 3,
      timestamp: new Date(liveAt + 1000).toISOString(),
      payload: { triggeringEventIds: [reqB] },
    });
    expect(screen.getByText("Update A")).toBeVisible();
    expect(screen.queryByText("Update B")).toBeNull();
  } finally {
    activity.dispose();
  }
});
