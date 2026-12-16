import { expect, it } from "vitest";
import { messageActivity, messageWork } from "./message-activity";
import { requestWork } from "../../features/agents/request-work";
import { threadWorkingAgents } from "../../features/agents/thread-working";
import type { RelaySession } from "../../features/relay/session";
const request = "a".repeat(64),
  sibling = "b".repeat(64);
type Snapshot = ReturnType<RelaySession["agentActivity"]["snapshot"]>;
function fixture(): Snapshot {
  return {
    status: "listening",
    trimmed: 0,

    typing: [],
    records: ["agent", "peer"].map((agent) => ({
      id: agent,
      agent,
      kind: "turn_started",
      channelIds: ["channel"],
      receivedAt: 1000,
      createdAt: 1,
      plaintext: JSON.stringify({
        kind: "turn_started",
        channelId: "channel",
        turnId: agent,
        seq: 1,
        timestamp: new Date(1000).toISOString(),
        payload: {
          triggeringEventIds: [agent === "agent" ? request : sibling],
        },
      }),
    })),
    turns: ["agent", "peer"].map((agent) => ({
      agent,
      turnId: agent,
      channelId: "channel",
      timestamp: 1000,
      state: "working",
    })),
  };
}
it("associates activity only with the exact triggering message and channel", () => {
  const source = fixture();
  expect(
    messageActivity(source, "channel", request).map((e) => e.agent),
  ).toEqual(["agent"]);
  expect(
    messageActivity(source, "channel", sibling).map((e) => e.agent),
  ).toEqual(["peer"]);
  expect(messageActivity(source, "other", request)).toEqual([]);
  expect(messageActivity(source, "channel", "c".repeat(64))).toEqual([]);
  expect(
    messageActivity({ ...source, records: [] }, "channel", request),
  ).toEqual([]);
});
it("stops animation on interrupted or stale evidence, retires success and retains failure", () => {
  const source = fixture();
  expect(messageActivity(source, "channel", request)[0]?.working).toBe(true);
  expect(
    messageActivity({ ...source, status: "interrupted" }, "channel", request)[0]
      ?.working,
  ).toBe(false);
  const uncertain = { ...source, turns: [] };
  expect(requestWork(uncertain, "channel", request)[0]?.state).toBe("unknown");
  expect(messageActivity(uncertain, "channel", request)).toEqual([]);
  const start = source.records[0];
  if (!start) throw new Error("Missing start fixture");
  for (const kind of ["turn_completed", "turn_error", "agent_panic"]) {
    const ended: Snapshot = {
      ...source,
      turns: source.turns.map((turn) => ({ ...turn, state: "ended" })),
      records: [
        ...source.records,
        {
          ...start,
          id: "terminal",
          kind,
          plaintext: JSON.stringify({
            kind,
            channelId: "channel",
            turnId: "agent",
            seq: 2,
            timestamp: new Date(1000).toISOString(),
          }),
        },
      ],
    };
    if (kind === "turn_completed")
      expect(messageActivity(ended, "channel", request)).toEqual([]);
    else
      expect(messageActivity(ended, "channel", request)[0]?.state).toBe(
        "error",
      );
  }
});
it("never uses typing as message association or resurrects an ended request", () => {
  const source = fixture();
  const typing = [
    {
      agent: "peer",
      channelId: "channel",
      threadRootId: request,
      timestamp: 1100,
      startedAt: 1100,
      expiresAt: 9000,
      working: true,
    },
  ];
  expect(
    messageActivity({ ...source, records: [], typing }, "channel", request),
  ).toEqual([]);
  expect(
    messageActivity({ ...source, typing }, "channel", request).map(
      (e) => e.agent,
    ),
  ).toEqual(["agent"]);
});

it("keeps one local chat indicator and isolates the same trigger in another channel", () => {
  const delivery = (
    messageId: string,
    channelId = "channel",
    step?: { tool: string; target?: string },
  ) => ({
    agent: "agent",
    scope: "test",
    channelId,
    messageId,
    sourceRootId: null,
    threadRootId: messageId,
    state: "working" as const,
    startedAt: 1,
    ...(step ? { step } : {}),
  });
  const source = {
    ...fixture(),
    records: [],
    turns: [
      {
        agent: "agent",
        turnId: "remote-flat",
        channelId: "channel",
        timestamp: Date.now(),
        state: "working" as const,
        triggeringEventIds: [request, sibling],
        requests: [
          { messageId: request, threadRootId: request },
          { messageId: sibling, threadRootId: sibling },
        ],
      },
    ],
    local: [
      delivery(request),
      delivery(sibling, "channel", { tool: "Read", target: "a.ts" }),
      delivery(sibling, "other"),
    ],
  };
  expect(messageActivity(source, "channel", request)).toEqual([]);
  expect(messageActivity(source, "channel", sibling)).toHaveLength(1);
  expect(messageActivity(source, "other", sibling)).toHaveLength(1);
  expect(threadWorkingAgents(source, ["agent"], "channel", request)).toEqual(
    [],
  );
  expect(threadWorkingAgents(source, ["agent"], "channel", sibling)).toEqual(
    [],
  );
});

it("passes stoppable through from the chosen local row and hides it once stopped", () => {
  const local = {
    scope: "scope",
    agent: "agent",
    channelId: "channel",
    messageId: request,
    threadRootId: request,
    startedAt: 1000,
  } as const;
  const source = (...rows: NonNullable<Snapshot["local"]>): Snapshot => ({
    ...fixture(),
    records: [],
    turns: [],
    local: rows,
  });
  const stoppable = { ...local, state: "working", stoppable: true } as const;
  expect(
    messageActivity(source(stoppable), "channel", request)[0],
  ).toMatchObject({ state: "working", stoppable: true });
  expect(
    messageActivity(
      source({ ...local, state: "working" }),
      "channel",
      request,
    )[0]?.stoppable,
  ).toBeUndefined();
  expect(
    messageActivity(source({ ...local, state: "stopped" }), "channel", request),
  ).toEqual([]);
  // A stopped earlier attempt neither shows nor hides a live one on the same message.
  expect(
    messageActivity(
      source({ ...local, state: "stopped" }, stoppable),
      "channel",
      request,
    ).map(({ state, stoppable }) => [state, stoppable]),
  ).toEqual([["working", true]]);
});

it("keeps a finished request noted only when it carries a notice", () => {
  const local = {
    scope: "scope",
    agent: "agent",
    channelId: "channel",
    messageId: request,
    threadRootId: request,
    startedAt: 1000,
    state: "done",
  } as const;
  const source = (row: NonNullable<Snapshot["local"]>[number]): Snapshot => ({
    ...fixture(),
    records: [],
    turns: [],
    local: [row],
  });
  expect(messageWork(source(local), "channel", request)).toEqual({
    live: [],
    stopped: [],
  });
  const noted = messageWork(
    source({ ...local, notice: "Ran without the gateway." }),
    "channel",
    request,
  );
  expect(noted.live).toEqual([]);
  expect(noted.stopped).toMatchObject([
    { agent: "agent", state: "done", notice: "Ran without the gateway." },
  ]);
});

it("keeps a superseded request's notice, which says where its turn ran", () => {
  const local = {
    scope: "scope",
    agent: "agent",
    channelId: "channel",
    messageId: request,
    threadRootId: request,
    startedAt: 1000,
    state: "superseded",
  } as const;
  const source = (row: NonNullable<Snapshot["local"]>[number]): Snapshot => ({
    ...fixture(),
    records: [],
    turns: [],
    local: [row],
  });
  expect(messageWork(source(local), "channel", request)).toEqual({
    live: [],
    stopped: [],
  });
  const noted = messageWork(
    source({ ...local, notice: "Ran without the gateway." }),
    "channel",
    request,
  );
  expect(noted.live).toEqual([]);
  expect(noted.stopped).toMatchObject([
    {
      agent: "agent",
      state: "superseded",
      notice: "Ran without the gateway.",
    },
  ]);
});
