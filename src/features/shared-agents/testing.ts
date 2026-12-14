import { type Key, signed } from "../relay/testing";
import type { SharedAgentRole } from "./grants";

/** A kind 30181 grant, as an agent's owner signs it for a group on `relay`.
 * With `retires`, it retires the grant with that id. */
export type AgentGrantInput = {
  agent: string;
  group: string;
  role: SharedAgentRole;
  state?: "active" | "retired";
  retires?: string;
  created_at?: number;
};

export function agentGrant(owner: Key, relay: string, input: AgentGrantInput) {
  const state = input.state ?? (input.retires ? "retired" : "active");
  return signed(owner, {
    kind: 30181,
    content: "",
    ...(input.created_at ? { created_at: input.created_at } : {}),
    tags: [
      ["d", `${input.agent}:${input.role}:${input.group}`],
      ["p", input.agent],
      ["role", input.role],
      ["a", `39000:${relay}:${input.group}`],
      ["state", state],
      ...(input.retires ? [["e", input.retires]] : []),
    ],
  });
}

export const adminGroup = "22222222-2222-4222-8222-222222222222";
export const useGroup = "33333333-3333-4333-8333-333333333333";
