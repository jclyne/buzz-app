import { type Key, signed } from "../relay/testing";
import type { SharedAgentRole } from "./receipts";

/** A relay-signed kind 39011 receipt, as `relay` writes it for a shared agent's group. */
export function groupReceipt(
  relay: Key,
  input: {
    agent: string;
    group: string;
    role: SharedAgentRole;
    state?: string;
  },
) {
  return signed(relay, {
    kind: 39011,
    content: "",
    tags: [
      ["d", `${input.agent}:${input.role}`],
      ["p", input.agent],
      ["a", `39000:${relay.pubkey}:${input.group}`],
      ["role", input.role],
      ["state", input.state ?? "active"],
      ["binding", "66666666-6666-4666-8666-666666666666"],
      ["rev", "1"],
      ["creator", "9".repeat(64)],
      ["e", "8".repeat(64)],
    ],
  });
}

export const adminGroup = "22222222-2222-4222-8222-222222222222";
export const useGroup = "33333333-3333-4333-8333-333333333333";
