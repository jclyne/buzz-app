import type { RelayEvent } from "../relay/events";
import { rosterSigner } from "../relay/membership-authority";
import type { RelaySession } from "../relay/session";

/** Who signs a channel's kind:39002 (NIP-MA: its membership authority, else
 * the relay), once the viewer's session has followed the channel's chain to
 * what the relay's `metadata` says. A channel whose authority is changing has
 * no signer yet: this settles it first, as the write check does, and rejects
 * when it can't, so the caller reports the change as unconfirmed.
 *
 * `read: false` asks only what the session already knows, and sends nothing:
 * for a caller that holds many ids, whose reads would name them to the relay.
 * A channel in transition, or settled on another signer than the metadata
 * names, is then rejected. One nobody has seen (`unknown`) isn't in transition:
 * the relay's metadata is the only word on who signs it, as for a first list. */
export async function settledRosterSigner(
  session: Pick<
    RelaySession,
    "channels" | "membershipAuthority" | "relayAuthor"
  >,
  id: string,
  metadata: RelayEvent | undefined,
  signal: AbortSignal,
  read = true,
): Promise<string> {
  const relayAuthor = session.relayAuthor ?? "";
  if (session.membershipAuthority !== true) return relayAuthor;
  const named = rosterSigner(metadata, relayAuthor, true);
  const queries = session.channels;
  // Without discovery's answer (a session that keeps none), the metadata is
  // all there is.
  if (!queries?.membership) return named;
  const answer = () => queries.membership?.(id);
  if (!read) {
    const known = answer();
    if (known?.status === "unknown") return named;
    if (known?.status !== "settled" || known.signer !== named)
      throw new Error("Channel membership is changing; refresh and retry");
    return known.signer;
  }
  if (answer()?.status !== "settled" || answer()?.signer !== named) {
    // The relay's current metadata may be ahead of this session's: a strong
    // lookup applies it, which puts a missed handoff in transition.
    await queries
      .resolve?.([id], { signal, consistency: "strong" })
      .catch(() => {});
    signal.throwIfAborted();
    if (answer()?.status !== "settled")
      await queries.settleMembership?.([id], {
        signal,
        consistency: "strong",
      });
  }
  const now = answer();
  if (now?.status !== "settled")
    throw new Error("Channel membership is changing; refresh and retry");
  return now.signer;
}
