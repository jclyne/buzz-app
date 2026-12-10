import { verifySharedReceipts } from "../../../features/shared-agents/receipts";

/** Beekeeper's answer to attesting a shared agent that it hasn't finished. */
export const SHARED_AGENT_NOT_READY =
  "The shared agent isn't ready yet. Try again in a moment.";
const refusals = new Map<unknown, string>([
  [
    18,
    "Only members of this community can create a shared agent here. Join it, then try again.",
  ],
  [
    "ATTEST_AGENT_STATUS_NOT_COMMUNITY_MEMBER",
    "Only members of this community can create a shared agent here. Join it, then try again.",
  ],
]);
const REFUSED =
  "This community refused to set up the shared agent. Delete it and ask a community admin for help.";
const GONE = "This agent no longer exists. Delete it and create a new one.";
const UNFINISHED = "The provider couldn't set up this shared agent. Try again.";

/** Raised for an attestation that ended without activating the agent.
 * `terminal` says a retry can't recover its registration. */
export class SharedAttestationError extends Error {
  constructor(
    message: string,
    readonly terminal = false,
  ) {
    super(message);
  }
}

/** Reads Beekeeper's attestation of a shared agent. Returns when it is ACTIVE
 * and both of its group receipts are the community relay's, for this agent. */
export function readSharedAttestation(
  attested: Record<string, unknown>,
  agent: string,
  relay: string | undefined,
) {
  const { status } = attested;
  if (status === 1 || status === "ATTEST_AGENT_STATUS_ACTIVE")
    return verifySharedReceipts(attested.binding_receipts_json, relay, agent);
  if (
    status === 17 ||
    status === "ATTEST_AGENT_STATUS_BOUND_PENDING_ACTIVATION"
  )
    throw new SharedAttestationError(SHARED_AGENT_NOT_READY);
  if (status === 3 || status === "ATTEST_AGENT_STATUS_AGENT_NOT_FOUND")
    throw new SharedAttestationError(GONE, true);
  // The relay refused Beekeeper outright, for a reason no retry changes.
  if (status === 11 || status === "ATTEST_AGENT_STATUS_INVALID_AUTHORIZATION")
    throw new SharedAttestationError(REFUSED, true);
  throw new SharedAttestationError(refusals.get(status) ?? UNFINISHED);
}
