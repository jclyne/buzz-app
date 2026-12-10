// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AgentArchiveRetry, AgentDelete, AgentRemoveHere } from "./AgentManage";
import type { Agent, Agents } from "./service";

afterEach(cleanup);

const agent = {
  key: "1".repeat(64),
  pubkey: "1".repeat(64),
  name: "Ada",
  type: "test/echo",
  owner: "f".repeat(64),
  relay: "wss://relay.example",
  place: "here",
  config: {},
  attention: {},
  skipped: {},
  timers: {},
  attentionEnabled: true,
} satisfies Agent;

it("deletes after confirming, and keeps the dialog open with the error when Delete fails", async () => {
  const user = userEvent.setup();
  const remove = vi
    .fn<Agents["remove"]>()
    .mockRejectedValueOnce(new Error("Credential store refused"))
    .mockResolvedValueOnce(undefined);
  const onRemoved = vi.fn();
  render(
    <AgentDelete
      agents={{ remove, memberships: () => [] } as unknown as Agents}
      agent={agent}
      onRemoved={onRemoved}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Delete agent" }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Credential store refused",
  );
  expect(onRemoved).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
  expect(remove).toHaveBeenCalledWith(agent.key);
});

it("offers Remove from Buzz anyway with the provider's error once its provider can't remove it", async () => {
  const user = userEvent.setup();
  const stranded =
    "Ada was hidden in this community, but couldn't be shut down: Agent not found.";
  const removeFromBuzz = vi.fn<Agents["removeFromBuzz"]>(async () => {});
  const onRemoved = vi.fn();
  render(
    <AgentDelete
      agents={{ removeFromBuzz, memberships: () => [] } as unknown as Agents}
      agent={{ ...agent, place: "hosted", strandedError: stranded }}
      onRemoved={onRemoved}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Delete agent" }));
  expect(screen.getByRole("alert")).toHaveTextContent(stranded);
  expect(screen.getByText(/without deleting it remotely/)).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Remove from Buzz anyway" }),
  );
  await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
  expect(removeFromBuzz).toHaveBeenCalledWith(agent.key);
});

it("forgets a failed Delete's error when its dialog closes", async () => {
  const user = userEvent.setup();
  const remove = vi
    .fn<Agents["remove"]>()
    .mockRejectedValueOnce(new Error("Credential store refused"));
  render(
    <AgentDelete
      agents={{ remove, memberships: () => [] } as unknown as Agents}
      agent={agent}
      onRemoved={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Delete agent" }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Delete agent" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("retries an unchecked archive state and shows what is left", async () => {
  const user = userEvent.setup();
  const unarchive = vi
    .fn<Agents["unarchive"]>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce("Ada is still archived.");
  const { rerender } = render(
    <AgentArchiveRetry agents={{ unarchive }} agent={agent} />,
  );
  expect(screen.queryByText("Archive state")).toBeNull();
  rerender(
    <AgentArchiveRetry
      agents={{ unarchive }}
      agent={{ ...agent, archiveUnchecked: true }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByText("Couldn't check whether it's archived: offline"),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Ada is still archived.")).toBeVisible();
  expect(unarchive).toHaveBeenCalledWith(agent.key);
});

it.each(["delete", "remove"] as const)(
  "%s starts on Cancel and Enter leaves the agent unchanged",
  async (action) => {
    const user = userEvent.setup();
    const remove = vi.fn();
    const leave = vi.fn();
    const onRemoved = vi.fn();
    const agents = {
      remove,
      leave,
      memberships: () => [],
    } as unknown as Agents;
    const props = { agents, agent, onRemoved };
    render(
      action === "delete" ? (
        <AgentDelete {...props} />
      ) : (
        <AgentRemoveHere
          {...props}
          trigger={(open) => (
            <button type="button" onClick={open}>
              Remove agent
            </button>
          )}
        />
      ),
    );
    const trigger = screen.getByRole("button", {
      name: action === "delete" ? "Delete agent" : "Remove agent",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toHaveFocus(),
    );
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
    expect(remove).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
  },
);

/** An agents service whose provider answers when the test says so. */
function asking() {
  let answer = (_allowed: boolean) => {};
  let changed = (_allowed?: boolean) => {};
  const ask = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  const agents = {
    memberships: () => [],
    deletion: () => ({
      ask,
      watch: (listener: (allowed: boolean | undefined) => void) => {
        changed = listener;
        return () => {};
      },
    }),
  } as unknown as Agents;
  return {
    agents,
    ask,
    answer: (allowed: boolean) => answer(allowed),
    changeAccount: () => changed(undefined),
    /** A read settled with a new answer for this agent. */
    settled: (allowed: boolean) => changed(allowed),
  };
}
const hosted = { ...agent, place: "hosted" } satisfies Agent;

/** Delete beside an action that isn't Delete's, as on an agent card. */
function Card({ agents }: { agents: Agents }) {
  return (
    <AgentDelete
      agents={agents}
      agent={hosted}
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

it("holds Delete unavailable until the provider answers, without disturbing the rest", async () => {
  const user = userEvent.setup();
  const h = asking();
  render(<Card agents={h.agents} />);
  const sibling = screen.getByRole("button", {
    name: "Remove from this community",
  });
  const remove = screen.getByRole("button", { name: "Delete agent" });
  expect(remove).toBeDisabled();
  // A click while it is pending opens nothing.
  await user.click(remove);
  expect(screen.queryByRole("dialog")).toBeNull();
  sibling.focus();
  h.answer(true);
  await waitFor(() => expect(remove).toBeEnabled());
  // The same controls: nothing remounted, focus stayed.
  expect(screen.getByRole("button", { name: "Delete agent" })).toBe(remove);
  expect(
    screen.getByRole("button", { name: "Remove from this community" }),
  ).toBe(sibling);
  expect(sibling).toHaveFocus();
  await user.click(remove);
  expect(await screen.findByRole("dialog")).toBeVisible();
});

it("withdraws Delete when the provider says no, keeping the other actions", async () => {
  const h = asking();
  render(<Card agents={h.agents} />);
  const sibling = screen.getByRole("button", {
    name: "Remove from this community",
  });
  sibling.focus();
  h.answer(false);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Delete agent" })).toBeNull(),
  );
  expect(sibling).toBeVisible();
  expect(sibling).toHaveFocus();
});

it("holds Delete again for a new account, and drops the old account's answer", async () => {
  const h = asking();
  render(<Card agents={h.agents} />);
  h.answer(true);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Delete agent" })).toBeEnabled(),
  );
  const firstSignal = h.ask.mock.calls[0]?.[0];
  act(() => h.changeAccount());
  expect(screen.getByRole("button", { name: "Delete agent" })).toBeDisabled();
  expect(firstSignal?.aborted).toBe(true);
  await waitFor(() => expect(h.ask).toHaveBeenCalledTimes(2));
  h.answer(false);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Delete agent" })).toBeNull(),
  );
});

it("offers Delete at once where nothing is asked of the provider", () => {
  render(
    <Card
      agents={
        {
          memberships: () => [],
          deletion: () => undefined,
        } as unknown as Agents
      }
    />,
  );
  expect(screen.getByRole("button", { name: "Delete agent" })).toBeEnabled();
});

it.each([
  ["while the new account's check is pending", undefined],
  ["after the new account is denied", false],
])(
  "won't delete from a confirmation opened for another account, %s",
  async (_case, answer) => {
    const user = userEvent.setup();
    const h = asking();
    const remove = vi.fn(async () => {});
    render(
      <AgentDelete
        agents={{ ...h.agents, remove } as unknown as Agents}
        agent={hosted}
        onRemoved={() => {}}
      />,
    );
    h.answer(true);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Delete agent" }),
      ).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Delete agent" }));
    expect(await screen.findByRole("dialog")).toBeVisible();
    act(() => h.changeAccount());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    if (answer !== undefined) {
      await waitFor(() => expect(h.ask).toHaveBeenCalledTimes(2));
      h.answer(answer);
    }
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  },
);

it("applies a new answer as it is, closing an open confirmation on no without asking again", async () => {
  const user = userEvent.setup();
  const h = asking();
  const remove = vi.fn(async () => {});
  render(
    <AgentDelete
      agents={{ ...h.agents, remove } as unknown as Agents}
      agent={hosted}
      onRemoved={() => {}}
    />,
  );
  h.answer(true);
  await user.click(await screen.findByRole("button", { name: "Delete agent" }));
  expect(await screen.findByRole("dialog")).toBeVisible();
  act(() => h.settled(false));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("button", { name: "Delete agent" })).toBeNull();
  // Not pending, and nothing asked again.
  expect(h.ask).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
});
