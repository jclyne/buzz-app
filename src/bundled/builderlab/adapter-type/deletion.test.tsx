// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Host, HostResponse } from "../../../features/host/service";
import { AgentDelete } from "../../../features/agents/AgentManage";
import type { Agent, Agents } from "../../../features/agents/service";
import type { RelayData } from "../../../features/relay/service";
import { createAgentClient } from "../agents/client";
import { createTestSession } from "../test-helpers";
import { builderlabType } from "./index";

const pubkey = "ab".repeat(32);
beforeEach(() => {
  vi.stubEnv("VITE_BUZZ_BUILDERLAB_URL", "https://builderlab.example");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const agent = {
  key: pubkey,
  pubkey,
  name: "Helper",
  type: "block.builderlab/builderlab",
  owner: "f".repeat(64),
  relay: "wss://agent.example",
  place: "hosted",
  config: {},
  attention: {},
  skipped: {},
  timers: {},
  attentionEnabled: true,
} satisfies Agent;

/** A provider whose list answers when the test releases it. */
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
    deletion: () => ({
      ask: async (signal: AbortSignal) =>
        (await canDelete({
          pubkey,
          community: agent.relay,
          signal,
        })) !== false,
      watch: canDeleteChanges,
    }),
  } as unknown as Agents;
  return {
    agents,
    requests,
    answer: (can_delete: boolean) =>
      holds.pop()?.({
        status: 200,
        headers: {},
        body: JSON.stringify({
          status: 1,
          agents: [
            {
              agent_id: "id",
              agent_name: "Helper",
              agent_pubkey: pubkey,
              status: 2,
              can_delete,
            },
          ],
        }),
      }),
  };
}

function Card({ agents }: { agents: Agents }) {
  return (
    <AgentDelete
      agents={agents}
      agent={agent}
      onRemoved={() => {}}
      trigger={(open, deletion) => (
        <>
          <button type="button">Remove from this community</button>
          {deletion !== "denied" && (
            <button
              type="button"
              disabled={deletion === "pending"}
              onClick={open}
            >
              Delete agent
            </button>
          )}
        </>
      )}
    />
  );
}
const delay = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

it("withdraws Delete from the card that offered it, when a read it gave up on says no", async () => {
  const h = await provider();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  render(<Card agents={h.agents} />);
  const remove = screen.getByRole("button", { name: "Delete agent" });
  const sibling = screen.getByRole("button", {
    name: "Remove from this community",
  });
  expect(remove).toBeDisabled();
  sibling.focus();
  await delay(8_000);
  // Past its wait, Delete is offered; the server still decides.
  expect(remove).toBeEnabled();
  await delay(1_000);
  h.answer(false);
  await delay(0);
  expect(screen.queryByRole("button", { name: "Delete agent" })).toBeNull();
  // The card stayed mounted and kept its focus.
  expect(
    screen.getByRole("button", { name: "Remove from this community" }),
  ).toBe(sibling);
  expect(sibling).toHaveFocus();
  expect(h.requests).toHaveBeenCalledOnce();
});

it("drops a read that never settles at its cap, and the next ask reads again", async () => {
  const h = await provider();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const first = render(<Card agents={h.agents} />);
  await delay(8_000);
  expect(screen.getByRole("button", { name: "Delete agent" })).toBeEnabled();
  await delay(22_000);
  expect(h.requests).toHaveBeenCalledOnce();
  first.unmount();
  // A card mounted after the cap makes a new request, not another wait.
  render(<Card agents={h.agents} />);
  await delay(0);
  expect(h.requests).toHaveBeenCalledTimes(2);
  h.answer(false);
  await delay(0);
  expect(screen.queryByRole("button", { name: "Delete agent" })).toBeNull();
});
