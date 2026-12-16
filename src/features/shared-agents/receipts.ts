import { eventDto } from "../relay/events";

/** What a relay-signed kind 39011 receipt grants the group it names. */
export type SharedAgentRole = "admin" | "use";
const roles: readonly SharedAgentRole[] = ["admin", "use"];
const publicKey = /^[a-f0-9]{64}$/;
const groupId = /^[\w-]{1,64}$/;
export const BINDING_RECEIPT_KIND = 39011;

export const SHARED_RECEIPTS_UNVERIFIED =
  "The shared agent's access couldn't be verified. Try again.";

function singleTag(tags: readonly string[][], name: string) {
  const matches = tags.filter(([key]) => key === name);
  return matches.length === 1 ? matches[0]?.[1] : undefined;
}

/** One receipt as the agent's binding to a group: the relay signed it, it
 * names this agent, and it says what the group may do. */
function receipt(value: unknown, relay: string, agent: string) {
  if (typeof value !== "string") throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  let event: ReturnType<typeof eventDto>;
  try {
    event = eventDto(JSON.parse(value));
  } catch {
    throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  }
  const { tags } = event;
  const role = singleTag(tags, "role");
  const address = singleTag(tags, "a")?.split(":");
  const group =
    address?.length === 3 && address[0] === "39000" && address[1] === relay
      ? address[2]
      : undefined;
  if (
    event.kind !== BINDING_RECEIPT_KIND ||
    event.pubkey !== relay ||
    singleTag(tags, "p") !== agent ||
    !roles.includes(role as SharedAgentRole) ||
    !group ||
    !groupId.test(group) ||
    !singleTag(tags, "binding")
  )
    throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  return {
    role: role as SharedAgentRole,
    group,
    active: singleTag(tags, "state") === "active",
  };
}

/** The agent's two groups, from the receipts Beekeeper returned. Each must be
 * signed by the community's relay (`relay`, its NIP-11 `self`) for this agent;
 * there must be exactly one active receipt per role, for different groups.
 * Throws otherwise: a short or foreign list proves nothing. */
export function verifySharedReceipts(
  receipts: unknown,
  relay: string | undefined,
  agent: string,
): Readonly<Record<SharedAgentRole, string>> {
  if (!relay || !publicKey.test(relay) || !publicKey.test(agent))
    throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  if (!Array.isArray(receipts)) throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  const active = receipts
    .map((value) => receipt(value, relay, agent))
    .filter(({ active }) => active);
  const groups = Object.fromEntries(
    roles.map((role) => {
      const held = active.filter((entry) => entry.role === role);
      if (held.length !== 1) throw new Error(SHARED_RECEIPTS_UNVERIFIED);
      return [role, (held[0] as { group: string }).group];
    }),
  ) as Record<SharedAgentRole, string>;
  if (groups.admin === groups.use) throw new Error(SHARED_RECEIPTS_UNVERIFIED);
  return groups;
}
