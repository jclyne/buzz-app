import { expect, it, vi } from "vitest";
import { keypair, signed } from "../relay/testing";
import { readSharedGrants, verifySharedGrants } from "./grants";
import {
  adminGroup,
  agentGrant,
  useGroup,
  type AgentGrantInput,
} from "./testing";

const relay = keypair().pubkey;
const owner = keypair();
const agent = "ab".repeat(32);
const admin: AgentGrantInput = { agent, group: adminGroup, role: "admin" };
const use: AgentGrantInput = { agent, group: useGroup, role: "use" };
const grant = (input = admin, by = owner) => agentGrant(by, relay, input);
const verify = (events: ReturnType<typeof grant>[]) =>
  verifySharedGrants(events, relay, agent);

it("accepts one active admin grant and an active use grant for another group", () => {
  const other = "44444444-4444-4444-8444-444444444444";
  expect(
    verify([grant(), grant(use), grant({ ...use, group: other })]),
  ).toEqual({ admin: adminGroup, use: [useGroup, other] });
});

it("reads the current grant at an address, so a retirement ends it", () => {
  const first = grant(use);
  const retired = grant({
    ...use,
    retires: first.id,
    created_at: first.created_at + 1,
  });
  expect(() => verify([grant(), first, retired])).toThrow(
    /couldn't be verified/,
  );
  // Whichever order the relay lists them in.
  expect(() => verify([retired, first, grant()])).toThrow(
    /couldn't be verified/,
  );
  // Granting the group again replaces the retirement.
  const again = grant({ ...use, created_at: first.created_at + 2 });
  expect(verify([grant(), again, retired, first]).use).toEqual([useGroup]);
});

it.each([
  ["no grants", () => []],
  ["no use grant", () => [grant()]],
  ["no admin grant", () => [grant(use)]],
  [
    "an admin grant that is retired",
    () => [grant({ ...admin, state: "retired" }), grant(use)],
  ],
  [
    "two groups holding admin",
    () => [grant(), grant({ ...admin, group: useGroup }), grant(use)],
  ],
  [
    "admin and use on one group",
    () => [grant(), grant({ ...use, group: adminGroup })],
  ],
  ["a use grant another signer made", () => [grant(), grant(use, keypair())]],
  [
    "a grant for another agent",
    () => [grant(), grant({ ...use, agent: "cd".repeat(32) })],
  ],
  [
    "a grant naming another relay's group",
    () => [grant(), agentGrant(owner, "cd".repeat(32), use)],
  ],
  [
    // The relay refuses these shapes on write; one case covers the reader.
    "a malformed grant",
    () => [
      grant(),
      signed(owner, {
        kind: 30181,
        content: "",
        tags: [
          ["d", `${agent}:use:${adminGroup}`],
          ["p", agent],
          ["role", "use"],
          ["a", `39000:${relay}:${useGroup}`],
          ["state", "active"],
        ],
      }),
    ],
  ],
])("refuses %s", (_case, events) => {
  expect(() => verify(events())).toThrow(/couldn't be verified/);
});

it("refuses grants without the community relay's key to check them against", () => {
  expect(() =>
    verifySharedGrants([grant(), grant(use)], undefined, agent),
  ).toThrow(/couldn't be verified/);
  expect(() =>
    verifySharedGrants([grant(), grant(use)], "relay", agent),
  ).toThrow(/couldn't be verified/);
});

it("asks the relay for the agent's grants, and refuses a failed read", async () => {
  const signal = new AbortController().signal;
  const read = vi.fn().mockResolvedValueOnce([grant(), grant(use)]);
  await expect(readSharedGrants(read, relay, agent, signal)).resolves.toEqual({
    admin: adminGroup,
    use: [useGroup],
  });
  expect(read.mock.calls[0]?.[0]).toEqual([
    expect.objectContaining({ kinds: [30181], "#p": [agent] }),
  ]);
  read.mockRejectedValueOnce(new Error("offline"));
  await expect(readSharedGrants(read, relay, agent, signal)).rejects.toThrow(
    /couldn't be verified/,
  );
});
