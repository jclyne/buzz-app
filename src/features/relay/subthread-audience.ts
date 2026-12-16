import type { ChannelMessage } from "./contracts";
import { hasEventProof, type EventData } from "./events";
import { threadReference } from "./thread-reference";

const tag = "buzz:subthread-audience";
const validName = /^[a-z][a-z0-9._:-]{0,63}$/;
type Delivery = "thread" | "participants";

// The name describes intent. Delivery is understood even without the plugin.
// Neither grants access, addresses an agent or changes the physical root.
export function subthreadAudienceTag(name: string, delivery: Delivery) {
  if (
    typeof name !== "string" ||
    !validName.test(name) ||
    (name === "everyone" && delivery === "participants") ||
    (delivery !== "thread" && delivery !== "participants")
  )
    throw new Error("Invalid subthread audience");
  return [tag, name, delivery];
}

export function subthreadAudience(event: Pick<EventData, "kind" | "tags">) {
  if (event.kind !== 9) return;
  let match: readonly string[] | undefined;
  for (const item of event.tags) {
    if (item[0] !== tag) continue;
    if (match) return;
    match = item;
  }
  if (
    !match ||
    !threadReference(event) ||
    event.tags.some(([key, value]) => key === "broadcast" && value === "1")
  )
    return;
  const [, name, delivery, ...extra] = match;
  if (
    !name ||
    !validName.test(name) ||
    (name === "everyone" && delivery === "participants") ||
    extra.length ||
    (delivery !== "thread" && delivery !== "participants")
  )
    return;
  return { name, delivery } as const;
}

export function sessionBoundary(
  audience: ReturnType<typeof subthreadAudience>,
) {
  if (!audience) return;
  return audience.name === "agents" && audience.delivery === "participants"
    ? ("agents" as const)
    : ("thread" as const);
}

export function verifiedSessionRecipient(event: EventData, channelId: string) {
  const thread = threadReference(event);
  if (
    !thread ||
    thread.parentId === event.id ||
    thread.rootId === event.id ||
    !hasEventProof(event) ||
    event.tags.some(([name]) => name === "relayed-from")
  )
    return;
  const channels = event.tags.filter(([name]) => name === "h");
  if (channels.length !== 1 || channels[0]?.[1] !== channelId) return;
  const recipients = event.tags.filter(([name]) => name === "p");
  const key = recipients[0]?.[1];
  if (recipients.length === 1 && key && /^[a-f0-9]{64}$/.test(key)) return key;
}

// A missing parent leaves the session undecided. Only an explicit boundary
// or reaching the root lets the composer safely target the main session.
export function replySessionBranch(
  rows: readonly ChannelMessage[] | undefined,
  channelId: string,
  root: string,
  parent: string,
) {
  let id: string | undefined = parent;
  for (let depth = 0; id && depth < 32; depth++) {
    if (id === root) return undefined;
    const row = rows?.find((item) => item.id === id);
    if (!row || row.channelId !== channelId || row.threadRootId !== root)
      return null;
    if (row.sessionBoundary === "thread") return;
    if (row.sessionBoundary === "agents")
      return row.sessionRecipient
        ? {
            id,
            recipient: row.sessionRecipient,
            ...(row.replyParentId !== root
              ? { nestedSigner: row.signerId ?? row.authorId }
              : {}),
          }
        : id;
    if (row.inheritedSessionBranch !== undefined)
      return row.inheritedSessionBranch ?? undefined;
    id = row.replyParentId;
  }
  return id === root ? undefined : null;
}

export function replySessionPlace(
  rows: readonly ChannelMessage[] | undefined,
  channelId: string,
  threadRootId: string,
  sourceRootId?: string,
  parent?: string,
) {
  const root = sourceRootId ?? threadRootId;
  const anchor = parent ?? threadRootId;
  return {
    channelId,
    root,
    ...(sourceRootId ? { sheetAnchor: threadRootId } : {}),
    ...(anchor !== root
      ? { replyBranch: replySessionBranch(rows, channelId, root, anchor) }
      : {}),
  };
}
