import type { RelayEvent } from "./events";

/** NIP-11 `supported_extensions` entry for NIP-MA (membership authority). */
export const MEMBERSHIP_AUTHORITY_EXTENSION = "buzz-membership-authority";

const hexKey = /^[0-9a-f]{64}$/;

/** The membership authority a channel's relay-signed kind:39000 names: the
 * one key that signs its kind:39002, in place of the relay. Exactly one
 * well-formed tag counts; anything else names no authority. */
export function metadataMembershipAuthority(
  metadata: Pick<RelayEvent, "kind" | "tags"> | undefined,
): string | undefined {
  if (metadata?.kind !== 39000) return;
  const tags = metadata.tags.filter(
    ([name]) => name === "membership_authority",
  );
  const value = tags.length === 1 ? tags[0]?.[1] : undefined;
  return value && hexKey.test(value) ? value : undefined;
}

const communityId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The community a channel's relay-signed kind:39000 carries, in NIP-GG's
 * `community` tag format. A NIP-MA relay puts it on every channel. */
export function metadataCommunity(
  metadata: Pick<RelayEvent, "kind" | "tags"> | undefined,
): string | undefined {
  if (metadata?.kind !== 39000) return;
  const tags = metadata.tags.filter(([name]) => name === "community");
  const [entry] = tags;
  const value = tags.length === 1 && entry?.length === 2 ? entry[1] : undefined;
  return value && communityId.test(value) ? value : undefined;
}

/** NIP-MA: a kind:39002 is malformed unless it carries exactly one
 * `community`, the name and the value, equal to its channel's community.
 * This keeps a list from being replayed into another community. With the
 * community unknown there is nothing to compare, and the relay's own accept
 * check is the only one. */
export function listCommunityMatches(
  list: Pick<RelayEvent, "tags">,
  community: string | undefined,
): boolean {
  if (!community) return true;
  const tags = list.tags.filter(([name]) => name === "community");
  return tags.length === 1 && tags[0]?.length === 2 && tags[0][1] === community;
}

/** Who signs a channel's kind:39002: its membership authority when the relay
 * supports NIP-MA and the channel's metadata names one, else the relay. */
export function rosterSigner(
  metadata: Pick<RelayEvent, "kind" | "tags"> | undefined,
  relayAuthor: string,
  supported: boolean,
): string {
  return (supported && metadataMembershipAuthority(metadata)) || relayAuthor;
}

/** NIP-MA: the `membership_authority` a kind:39002 carries, which moves its
 * channel to another authority: the next key, `null` for `none` (back to the
 * relay), `undefined` when it carries none, or `false` when the tag is
 * malformed, which makes the whole list malformed. */
export function listMembershipAuthority(
  list: Pick<RelayEvent, "tags">,
): string | null | undefined | false {
  const tags = list.tags.filter(([name]) => name === "membership_authority");
  const [entry] = tags;
  if (!entry) return undefined;
  if (tags.length > 1 || entry.length !== 2) return false;
  const value = entry[1];
  if (value === "none") return null;
  return value && hexKey.test(value) ? value : false;
}

/** Whether a kind:39002 can be the first list taken for a channel whose
 * metadata is `metadata`: one from the key `rosterSigner` names, or, on a
 * NIP-MA relay, another key's list that names that same authority, or `none`
 * for a channel back with the relay. That list is the upgrade or handoff that
 * made it so, and the relay stops serving any other until the authority
 * publishes. Before the first list, the relay's metadata is the only word on
 * who the authority is, so this trusts the relay no further than that. */
export function firstListCounts(
  metadata: Pick<RelayEvent, "kind" | "tags"> | undefined,
  list: Pick<RelayEvent, "pubkey" | "tags">,
  relayAuthor: string,
  supported: boolean,
  relayCommunity?: string,
): boolean {
  const signer = rosterSigner(metadata, relayAuthor, supported);
  if (!supported) return list.pubkey === signer;
  if (
    list.pubkey !== relayAuthor &&
    !listCommunityMatches(list, metadataCommunity(metadata) ?? relayCommunity)
  )
    return false;
  const named = listMembershipAuthority(list);
  if (named === false) return false;
  if (list.pubkey === signer) return true;
  return (
    list.pubkey !== relayAuthor &&
    named === (metadataMembershipAuthority(metadata) ?? null)
  );
}

/** NIP-MA: an `OK true` whose message starts `pending:` means the relay
 * stored a membership request for the channel's authority to decide, not
 * applied it. */
export function pendingReceipt(receipt: unknown): boolean {
  return typeof receipt === "string" && receipt.startsWith("pending:");
}
