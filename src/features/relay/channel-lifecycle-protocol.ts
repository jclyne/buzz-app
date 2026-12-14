import { viewerMember } from "./membership.ts";
import type { EventTemplate } from "nostr-tools";
import type { ChannelSummary } from "./contracts.ts";
import { newer, type RelayEvent } from "./events.ts";

export type ChannelLifecycleAction =
  | "archive"
  | "unarchive"
  | "delete"
  | "leave"
  | "hide";
/** Join is not a confirmed member action: it starts from a nonmember preview.
 * The auto-join switch is a relay owner/admin metadata edit without confirmation. */
export type ChannelLifecycleCommand =
  | ChannelLifecycleAction
  | "join"
  | "auto-join-on"
  | "auto-join-off";
export const CHANNEL_LIFECYCLE_KINDS = [9002, 9008, 9021, 9022, 41012] as const;
export const DM_VISIBILITY_KIND = 30622;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PUBKEY = /^[0-9a-f]{64}$/;

export function lifecycleChannelId(value: string): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new Error("Invalid channel ID");
  return value;
}

export function lifecycleTemplate(
  action: ChannelLifecycleCommand,
  channelId: string,
): EventTemplate {
  const kind = {
    archive: 9002,
    unarchive: 9002,
    "auto-join-on": 9002,
    "auto-join-off": 9002,
    delete: 9008,
    join: 9021,
    leave: 9022,
    hide: 41012,
  }[action];
  const event = {
    kind,
    created_at: Math.floor(Date.now() / 1000),
    content: "",
    tags: [
      ["h", lifecycleChannelId(channelId)],
      ...(action === "archive" || action === "unarchive"
        ? [["archived", action === "archive" ? "true" : "false"]]
        : action === "auto-join-on" || action === "auto-join-off"
          ? [["auto_join", action === "auto-join-on" ? "true" : "false"]]
          : []),
    ],
  };
  validateLifecycleTemplate(event);
  return event;
}

/** The host never accepts generic metadata edits or other-member removal. */
export function validateLifecycleTemplate(event: EventTemplate): void {
  if (
    !event ||
    !CHANNEL_LIFECYCLE_KINDS.some((kind) => kind === event.kind) ||
    event.content !== "" ||
    !Number.isSafeInteger(event.created_at) ||
    event.created_at < 0 ||
    !Array.isArray(event.tags) ||
    event.tags.length !== (event.kind === 9002 ? 2 : 1) ||
    event.tags[0]?.length !== 2 ||
    event.tags[0]?.[0] !== "h"
  )
    throw new Error("Invalid channel lifecycle command");
  lifecycleChannelId(event.tags[0]?.[1] ?? "");
  if (
    event.kind === 9002 &&
    !["archived", "auto_join"].some((name) =>
      ["true", "false"].some(
        (value) =>
          JSON.stringify(event.tags[1]) === JSON.stringify([name, value]),
      ),
    )
  )
    throw new Error("Only archive or auto-join metadata may be changed here");
}

export function exactLifecycleTag(event: RelayEvent, name: string) {
  const matches = event.tags.filter(([key]) => key === name);
  if (matches.length > 1 || matches.some((entry) => entry.length !== 2))
    throw new Error(`Malformed channel ${name} state`);
  return matches[0]?.[1];
}

/**
 * The channel type of relay-signed channel state. NIP-CL puts the type in
 * the first `t` tag; later `t` tags are channel labels, not a second type.
 */
export function channelTypeTag(event: RelayEvent) {
  const first = event.tags.find(([key]) => key === "t");
  if (first && first.length !== 2) throw new Error("Malformed channel t state");
  return first?.[1];
}

export function lifecycleRecord(
  events: readonly RelayEvent[],
  kind: number,
  id: string,
  relayAuthor: string,
) {
  let selected: RelayEvent | undefined;
  for (const event of events) {
    if (event.kind !== kind) continue;
    if (event.pubkey !== relayAuthor || exactLifecycleTag(event, "d") !== id)
      throw new Error("Channel state did not match the requested authority");
    selected = newer(selected, event);
  }
  return selected;
}

export type ChannelLifecycleSettings = Readonly<{
  channelId: string;
  channelType: "stream" | "forum" | "dm" | "system";
  canArchive: boolean;
  canUnarchive: boolean;
  canDelete: boolean;
  deleteUnavailable?: boolean;
  canLeave: boolean;
  canHide: boolean;
  leaveReason?: string;
}>;

export function lifecycleSettings(
  events: readonly RelayEvent[],
  id: string,
  viewer: string,
  relayAuthor: string,
  /** The roster's signer: the channel's membership authority, if any. */
  rosterAuthor = relayAuthor,
): ChannelLifecycleSettings {
  const metadata = lifecycleRecord(events, 39000, id, relayAuthor);
  const admins = lifecycleRecord(events, 39001, id, relayAuthor);
  const roster = lifecycleRecord(events, 39002, id, rosterAuthor);
  if (!metadata || !admins || !roster)
    throw new Error("Current channel permissions could not be verified");
  const type = channelTypeTag(metadata);
  if (
    type !== "stream" &&
    type !== "forum" &&
    type !== "dm" &&
    type !== "system"
  )
    throw new Error("Current channel type could not be verified");
  const members = new Set<string>();
  for (const entry of roster.tags.filter(([key]) => key === "p")) {
    const member = entry[1];
    if (
      // NIP-29 membership permits ["p", key, relay_hint?, role?].
      // These hints do not grant authority; roles come from the 39001 record.
      entry.length < 2 ||
      entry.length > 4 ||
      !member ||
      !PUBKEY.test(member) ||
      members.has(member)
    )
      throw new Error("Malformed channel membership state");
    members.add(member);
  }
  const roles = new Map<string, string>();
  for (const entry of admins.tags.filter(([key]) => key === "p")) {
    const [, pubkey, role] = entry;
    if (
      entry.length !== 3 ||
      !pubkey ||
      !PUBKEY.test(pubkey) ||
      (role !== "owner" && role !== "admin") ||
      roles.has(pubkey) ||
      !members.has(pubkey)
    )
      throw new Error("Malformed channel administrator state");
    roles.set(pubkey, role);
  }
  if (!members.has(viewer))
    throw new Error("You are no longer a channel member");
  const archived = exactLifecycleTag(metadata, "archived");
  if (archived !== undefined && archived !== "true" && archived !== "false")
    throw new Error("Malformed channel archive state");
  return lifecycleRules(
    id,
    type,
    archived === "true",
    roles.get(viewer),
    [...roles.values()].filter((value) => value === "owner").length,
  );
}

/**
 * Actions to offer from the session's live channel state, without a read:
 * the signed roster's role hints match its administrator record. `run`
 * still checks fresh relay state before publishing, and the relay decides.
 */
export function lifecycleOffer(
  channel: ChannelSummary,
  viewer: string,
  agentOwner: boolean,
): ChannelLifecycleSettings | undefined {
  const type = channel.channelType === "solo" ? "stream" : channel.channelType;
  // Restored membership is display-only until the relay confirms it, and a
  // revoked roster stays read-only (guests read through their membership).
  if (
    !type ||
    channel.cached ||
    (channel.readOnly && channel.viewerRole !== "guest") ||
    !UUID.test(channel.id) ||
    !channel.owners ||
    !viewerMember(channel, viewer)
  )
    return;
  const archived = !!channel.archived;
  const settings = lifecycleRules(
    channel.id,
    type,
    archived,
    channel.viewerRole,
    channel.owners.length,
  );
  return agentOwner && type !== "dm"
    ? ownerAgentGrant(settings, archived)
    : settings;
}

const noOwners: readonly string[] = Object.freeze([]);

/** Owners whose verified agent profile could grant the viewer more: none
 * where nothing is offered or a direct role already permits Delete or, if
 * archived, Unarchive. */
export function ownerEvidence(
  channel: ChannelSummary,
  viewer: string,
): readonly string[] {
  const offer = lifecycleOffer(channel, viewer, false);
  return !offer ||
    offer.channelType === "dm" ||
    offer.canDelete ||
    offer.canUnarchive
    ? noOwners
    : (channel.owners ?? noOwners);
}

/** An owner-role agent's human may archive, unarchive and delete like an owner. */
export function ownerAgentGrant(
  settings: ChannelLifecycleSettings,
  archived: boolean,
): ChannelLifecycleSettings {
  return Object.freeze({
    ...settings,
    canArchive: !archived,
    canUnarchive: archived,
    canDelete: !archived,
  });
}

function lifecycleRules(
  id: string,
  type: ChannelLifecycleSettings["channelType"],
  archived: boolean,
  role: string | undefined,
  owners: number,
): ChannelLifecycleSettings {
  const lastOwner = role === "owner" && owners === 1;
  const admin = role === "owner" || role === "admin";
  return Object.freeze({
    channelId: id,
    channelType: type,
    canArchive: type !== "dm" && !archived && admin,
    canUnarchive: type !== "dm" && archived && admin,
    canDelete: type !== "dm" && !archived && role === "owner",
    canLeave: type !== "dm" && !lastOwner,
    canHide: type === "dm",
    ...(lastOwner && type !== "dm"
      ? { leaveReason: "Transfer ownership before leaving the channel." }
      : {}),
  });
}
