import type { ReadFilter, RelayEvent } from "../relay/events";

/** What a kind 30181 grant gives the group it names. `admin` covers `use`. */
export type SharedAgentRole = "admin" | "use";
export const AGENT_GRANT_KIND = 30181;

export const SHARED_GRANTS_UNVERIFIED =
  "The shared agent's access couldn't be verified. Try again.";

const roles: readonly SharedAgentRole[] = ["admin", "use"];
const publicKey = /^[a-f0-9]{64}$/;
const groupId = /^[\w-]{1,64}$/;
/** More grants than this on one agent is not a read this app can vouch for. */
const READ_LIMIT = 200;

type Grant = Readonly<{
  owner: string;
  role: SharedAgentRole;
  group: string;
  active: boolean;
}>;

function singleTag(tags: readonly string[][], name: string) {
  const matches = tags.filter(([key]) => key === name);
  return matches.length === 1 ? matches[0]?.[1] : undefined;
}

/** One grant as NIP-OA writes it: the owner's, for this agent, naming a group
 * on this relay. Undefined for anything else. */
function grant(event: RelayEvent, relay: string, agent: string) {
  const { tags } = event;
  const role = singleTag(tags, "role");
  const state = singleTag(tags, "state");
  const address = singleTag(tags, "a")?.split(":");
  const group =
    address?.length === 3 && address[0] === "39000" && address[1] === relay
      ? address[2]
      : undefined;
  if (
    event.kind !== AGENT_GRANT_KIND ||
    event.content !== "" ||
    singleTag(tags, "p") !== agent ||
    !roles.includes(role as SharedAgentRole) ||
    (state !== "active" && state !== "retired") ||
    !group ||
    !groupId.test(group) ||
    singleTag(tags, "d") !== `${agent}:${role}:${group}`
  )
    return undefined;
  return {
    owner: event.pubkey,
    role: role as SharedAgentRole,
    group,
    active: state === "active",
  } satisfies Grant;
}

/** The current grant at each address (owner and `d`): the latest, and of two
 * made in the same second the one with the lower id. A retired head stays the
 * head, so an older active grant never comes back. */
function heads(events: readonly RelayEvent[]) {
  const current = new Map<string, RelayEvent>();
  for (const event of events) {
    const key = `${event.pubkey}:${singleTag(event.tags, "d")}`;
    const held = current.get(key);
    if (
      !held ||
      event.created_at > held.created_at ||
      (event.created_at === held.created_at && event.id < held.id)
    )
      current.set(key, event);
  }
  return [...current.values()];
}

/** The groups a shared agent's owner has granted its roles to, from the
 * grants the relay holds for `agent`. Only the current grant at each address
 * counts, and only while it is active. Exactly one group holds `admin`, and
 * at least one other holds `use`, all granted by the admin grant's signer.
 * Throws otherwise: a short or mixed list proves nothing. */
export function verifySharedGrants(
  events: readonly RelayEvent[],
  relay: string | undefined,
  agent: string,
): Readonly<{ admin: string; use: readonly string[] }> {
  if (!relay || !publicKey.test(relay) || !publicKey.test(agent))
    throw new Error(SHARED_GRANTS_UNVERIFIED);
  const active = heads(events)
    .map((event) => grant(event, relay, agent))
    .filter((held): held is Grant => !!held?.active);
  const admins = active.filter(({ role }) => role === "admin");
  const [admin] = admins;
  if (!admin || admins.length !== 1) throw new Error(SHARED_GRANTS_UNVERIFIED);
  const use = active.filter(
    ({ role, owner, group }) =>
      role === "use" && owner === admin.owner && group !== admin.group,
  );
  if (!use.length) throw new Error(SHARED_GRANTS_UNVERIFIED);
  return { admin: admin.group, use: use.map(({ group }) => group) };
}

/** Reads the agent's grants from the community's relay and verifies them. A
 * read that fails or fills its page is as good as no grants. */
export async function readSharedGrants(
  read: (
    filters: readonly ReadFilter[],
    options: { signal?: AbortSignal | undefined },
  ) => Promise<readonly RelayEvent[]>,
  relay: string | undefined,
  agent: string,
  signal: AbortSignal,
) {
  let events: readonly RelayEvent[];
  try {
    events = await read(
      [
        {
          kinds: [AGENT_GRANT_KIND],
          "#p": [agent],
          limit: READ_LIMIT,
          consistency: "strong",
        },
      ],
      { signal },
    );
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(SHARED_GRANTS_UNVERIFIED);
  }
  if (events.length >= READ_LIMIT) throw new Error(SHARED_GRANTS_UNVERIFIED);
  return verifySharedGrants(events, relay, agent);
}
