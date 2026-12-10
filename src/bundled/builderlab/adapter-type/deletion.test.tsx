// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Host, HostResponse } from "../../../features/host/service";
import { AgentDelete } from "../../../features/agents/AgentManage";
import type { Agent, Agents } from "../../../features/agents/service";
import type { RelayData } from "../../../features/relay/service";
import { createAgentClient } from "../agents/client";
import { createTestSession } from "../test-helpers";
import { builderlabType } from "./index";

beforeEach(() => {
  vi.stubEnv("VITE_BUZZ_BUILDERLAB_URL", "https://builderlab.example");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const X = "ab".repeat(32);
const Y = "cd".repeat(32);
const agentFor = (pubkey: string) =>
  ({
    key: pubkey,
    pubkey,
    name: pubkey === X ? "Xena" : "Yara",
    type: "block.builderlab/builderlab",
    owner: "f".repeat(64),
    relay: "wss://agent.example",
    place: "hosted",
    config: {},
    attention: {},
    skipped: {},
    timers: {},
    attentionEnabled: true,
  }) satisfies Agent;

/** A provider whose list answers when the test releases each request. */
async function provider() {
  const holds: ((response: HostResponse) => void)[] = [];
  const requests = vi.fn();
  const host: Host = {
    runCommand: vi.fn(),
    request: (input) => {
      requests(input);
      return new Promise<HostResponse>((resolve) => holds.push(resolve));
    },
  };
  const session = createTestSession(
    async () => ({
      revision: "credential",
      account: {
        subject: "account-a",
        email: "a@example.com",
        canUseRemoteAgents: true,
        canUseBuilderlabDecisions: false,
        canUseHostedTranscription: false,
      },
    }),
    undefined,
    { request: (input) => host.request(input) },
  );
  await session.signIn();
  const relay = {
    snapshot: () => ({ status: "disconnected", generation: 0 }),
    subscribe: () => () => {},
  } as unknown as RelayData;
  const remote = builderlabType(
    createAgentClient(session),
    session,
    relay,
  ).remote;
  if (!remote?.canDelete || !remote.canDeleteChanges)
    throw new Error("Missing deletion check");
  const { canDelete, canDeleteChanges } = remote;
  // As core asks it for a card.
  const agents = {
    memberships: () => [],
    deletion: (key: string) => ({
      ask: async (signal: AbortSignal) =>
        (await canDelete({
          pubkey: key,
          community: "wss://agent.example",
          signal,
        })) !== false,
      watch: (listener: (allowed: boolean | undefined) => void) =>
        canDeleteChanges(key, listener),
    }),
  } as unknown as Agents;
  return {
    agents,
    requests,
    /** Releases the n-th request (from 0) with these answers. */
    answer: (n: number, can: Record<string, boolean>) =>
      holds[n]?.({
        status: 200,
        headers: {},
        body: JSON.stringify({
          status: 1,
          agents: Object.entries(can).map(([agent_pubkey, can_delete]) => ({
            agent_id: agent_pubkey.slice(0, 8),
            agent_name: "Helper",
            agent_pubkey,
            status: 2,
            can_delete,
          })),
        }),
      }),
  };
}

/** One surface's control for an agent, and every state it was drawn in. */
function Card({
  agents,
  agent,
  states,
}: {
  agents: Agents;
  agent: Agent;
  states?: string[];
}) {
  return (
    <section aria-label={agent.name}>
      <AgentDelete
        agents={agents}
        agent={agent}
        onRemoved={() => {}}
        trigger={(open, deletion) => {
          states?.push(deletion);
          return (
            <>
              <button type="button">
                Remove {agent.name} from this community
              </button>
              {deletion !== "denied" && (
                <button
                  type="button"
                  disabled={deletion === "pending"}
                  onClick={open}
                >
                  Delete {agent.name}
                </button>
              )}
            </>
          );
        }}
      />
    </section>
  );
}
const deleteButton = (name: string) =>
  screen.queryByRole("button", { name: `Delete ${name}`, hidden: true });
const delay = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const clock = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

it("shows every control the latest answer for its agent, however its own read ended", async () => {
  const h = await provider();
  clock();
  const xena = agentFor(X);
  const first = render(<Card agents={h.agents} agent={xena} />);
  const control = deleteButton("Xena");
  const sibling = screen.getByRole("button", {
    name: "Remove Xena from this community",
  });
  expect(control).toBeDisabled();
  sibling.focus();
  // Its own wait ran out: Delete is offered. Then its read is given up on.
  await delay(8_000);
  expect(control).toBeEnabled();
  await delay(22_000);
  expect(h.requests).toHaveBeenCalledOnce();
  expect(control).toBeEnabled();
  // Another surface asks again; its read says no, and both controls hear it.
  render(<Card agents={h.agents} agent={xena} />);
  await delay(0);
  expect(h.requests).toHaveBeenCalledTimes(2);
  h.answer(1, { [X]: false });
  await delay(0);
  expect(deleteButton("Xena")).toBeNull();
  // The first surface never remounted and kept its focus.
  expect(
    screen.getAllByRole("button", {
      name: "Remove Xena from this community",
    })[0],
  ).toBe(sibling);
  expect(sibling).toHaveFocus();
  first.unmount();
});

it("sends only the denied agent's controls the late answer", async () => {
  const h = await provider();
  clock();
  const yStates: string[] = [];
  render(
    <>
      <Card agents={h.agents} agent={agentFor(X)} />
      <Card agents={h.agents} agent={agentFor(Y)} states={yStates} />
    </>,
  );
  await delay(8_000);
  const yara = deleteButton("Yara");
  expect(yara).toBeEnabled();
  fireEvent.click(yara as HTMLElement);
  expect(screen.getByRole("dialog")).toBeVisible();
  yStates.length = 0;
  // The read X and Y waited on settles late: X may not delete, Y may.
  await delay(1_000);
  h.answer(0, { [X]: false, [Y]: true });
  await delay(0);
  expect(deleteButton("Xena")).toBeNull();
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(yStates).not.toContain("pending");
  expect(yStates).not.toContain("denied");
  expect(deleteButton("Yara")).toBeEnabled();
  // Y's own later denial does close it.
  await delay(4_000);
  const again = h.agents.deletion?.(Y);
  void again?.ask(new AbortController().signal);
  await delay(0);
  h.answer(1, { [X]: false, [Y]: false });
  await delay(0);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(deleteButton("Yara")).toBeNull();
});

it("tells a control only when its agent's answer is new or has changed", async () => {
  const h = await provider();
  clock();
  const heard: unknown[] = [];
  const check = h.agents.deletion?.(X);
  const off = check?.watch((allowed) => heard.push(allowed));
  const ask = () => check?.ask(new AbortController().signal);
  const first = ask();
  await delay(0);
  h.answer(0, { [X]: false });
  await first;
  expect(heard).toEqual([false]);
  // Later reads that say the same don't tell it again.
  await delay(4_000);
  const second = ask();
  await delay(0);
  h.answer(1, { [X]: false });
  await second;
  expect(heard).toEqual([false]);
  // One that changes it does.
  await delay(4_000);
  const third = ask();
  await delay(0);
  h.answer(2, { [X]: true });
  await third;
  expect(heard).toEqual([false, true]);
  off?.();
});
