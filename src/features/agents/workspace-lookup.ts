import { regionLabels } from "../solo/region-labels";
import { channelIdentity } from "../relay/channel-labels";
import {
  metadataName,
  openMetadata,
  soloChannelMetadata,
} from "../relay/discovery";
import { type RelayEvent, hasTag, tag } from "../relay/events";
import { rosterSigner } from "../relay/membership-authority";
import { scanRelayEvents } from "../relay/scan-events";
import type { SidebarGroups } from "../relay/sidebar-preferences";

export type WorkspaceSummary = Readonly<{ id: string; name: string }>;
export type WorkspaceInventory = Readonly<{
  workspace: WorkspaceSummary;
  complete: boolean;
  conversations: readonly Readonly<{
    id: string;
    name: string;
    type: string;
    archived: boolean;
    url: string;
  }>[];
}>;

/** The signed-in host joins its filing to metadata read under the agent key. */
export function workspaceLookups(
  filing: Pick<SidebarGroups, "sections" | "assignments">,
  agent: string,
  owner: string,
  authority: string,
  read: (filters: readonly object[]) => Promise<readonly RelayEvent[]>,
  /** The relay supports NIP-MA: a channel whose metadata names a membership
   * authority has its kind:39002 signed by that authority. */
  membershipAuthority = false,
  /** The roster signer of a channel the viewer's session has settled on
   * (NIP-MA), which rejects while the channel's authority is changing. Without
   * it the metadata names the signer. */
  settledSigner?: (
    channel: string,
    metadata: RelayEvent,
    /** Whether it may read to settle the channel. */
    read: boolean,
  ) => Promise<string>,
) {
  const query = async (
    filters: readonly object[],
    authors: readonly string[] = [authority],
  ) =>
    read(
      filters.map((filter) => ({
        ...filter,
        authors,
        consistency: "strong",
      })),
    );
  const signer = (metadata: RelayEvent | undefined) =>
    rosterSigner(metadata, authority, membershipAuthority);
  const settled = (channel: string, metadata: RelayEvent, read: boolean) =>
    membershipAuthority && settledSigner
      ? settledSigner(channel, metadata, read)
      : Promise.resolve(signer(metadata));
  const workspace = (id: string | undefined): WorkspaceSummary | undefined => {
    const section = filing.sections.find((section) => section.id === id);
    return section && { id: section.id, name: section.name };
  };
  const isMember = (event: RelayEvent, signedBy: string) =>
    event.pubkey === signedBy &&
    event.kind === 39002 &&
    hasTag(event, "p", agent);

  const regional = (event: RelayEvent) =>
    regionLabels(channelIdentity(event).labels).length > 0;

  return {
    async conversations(
      id: string,
      includeArchived: boolean,
    ): Promise<WorkspaceInventory> {
      const selected = workspace(id);
      if (!selected) throw new Error("No such workspace; use workspace_list");
      // Query ordinary agent discovery. A relay request naming the filed IDs
      // would disclose which conversations the owner grouped together.
      const candidates = new Map<string, RelayEvent>();
      // Every channel's roster signer, filed here or not: naming only this
      // workspace's authorities would disclose its filing too.
      const signers = new Set([authority]);
      const metadataComplete = await scanRelayEvents(
        query,
        { kinds: [39000] },
        (event) => {
          const channel = tag(event, "d");
          if (event.pubkey === authority && event.kind === 39000)
            signers.add(signer(event));
          if (
            event.pubkey === authority &&
            event.kind === 39000 &&
            channel &&
            filing.assignments[channel] === id &&
            !candidates.has(channel)
          )
            candidates.set(channel, event);
          return true;
        },
      );
      // A filed channel the viewer's session hasn't settled can't be
      // confirmed now: it is left out, and the listing says it is incomplete.
      // This never reads to settle one, since a read by id would name the
      // channels filed in this workspace to the relay.
      const rosterSigners = new Map<string, string>();
      let confirmed = true;
      for (const [channel, event] of [...candidates]) {
        try {
          const settledBy = await settled(channel, event, false);
          rosterSigners.set(channel, settledBy);
          signers.add(settledBy);
        } catch {
          candidates.delete(channel);
          confirmed = false;
        }
      }
      const members = new Map<string, RelayEvent>();
      const membershipsComplete = await scanRelayEvents(
        (filters) => query(filters, [...signers]),
        { kinds: [39002], "#p": [agent] },
        (event) => {
          const channel = tag(event, "d");
          const signedBy = channel && rosterSigners.get(channel);
          if (
            channel &&
            signedBy &&
            isMember(event, signedBy) &&
            !members.has(channel)
          )
            members.set(channel, event);
          return true;
        },
      );
      const conversations = [];
      for (const [channel, event] of candidates) {
        if (regional(event)) continue;
        const open = openMetadata(event);
        const roster = members.get(channel);
        if (!open && (!roster || !hasTag(roster, "p", owner))) continue;
        const listed = open && !event.tags.some(([key]) => key === "unlisted");
        if (!listed && !members.has(channel)) continue;
        const archived = event.tags.some(([key]) => key === "archived");
        if (archived && !includeArchived) continue;
        conversations.push({
          id: channel,
          name: metadataName(event) ?? "",
          type: soloChannelMetadata(event)
            ? "solo"
            : (tag(event, "t") ?? "stream"),
          archived,
          url: `buzz://channel/${encodeURIComponent(channel)}`,
        });
      }
      return {
        workspace: selected,
        conversations,
        complete: confirmed && metadataComplete && membershipsComplete,
      };
    },
    async locate(channel: string): Promise<WorkspaceSummary | null> {
      // This ID comes from the caller. Run the same read for filed and unfiled
      // IDs so the request itself does not disclose whether a filing exists.
      const events = await query([
        { kinds: [39000, 39002], "#d": [channel], limit: 2 },
      ]);
      const matching = events.filter(
        (event) => event.pubkey === authority && tag(event, "d") === channel,
      );
      const metadata = matching.find((event) => event.kind === 39000);
      if (!metadata || regional(metadata)) return null;
      // Settled on first: a channel whose authority is changing has none yet.
      const signedBy = await settled(channel, metadata, true);
      // An authority's roster needs its own read, once the metadata names it.
      const rosters =
        signedBy === authority
          ? matching
          : (
              await query(
                [{ kinds: [39002], "#d": [channel], limit: 1 }],
                [signedBy],
              )
            ).filter((event) => tag(event, "d") === channel);
      if (
        !openMetadata(metadata) &&
        !rosters.some(
          (event) => isMember(event, signedBy) && hasTag(event, "p", owner),
        )
      )
        return null;
      return workspace(filing.assignments[channel]) ?? null;
    },
  };
}
