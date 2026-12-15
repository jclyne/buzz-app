// Buzz messages in a turn's prompt as exact JSON records, the same for every
// runtime. A protection plugin re-encodes them exactly, which is how it finds
// each message to check, and remember, on its own.
import { CONTEXT_TAG } from "../relay/context-size";
import type { EventData } from "../relay/events";
import {
  chipsBound,
  MESSAGE_TOKENS_TAG,
  MESSAGE_TOKENS_TEXT_TAG,
} from "../messages/message-tokens";
import { relayedFromClaim } from "../relay/relayed-from";

/** JSON with `<` and `>` escaped, so no text in it opens or closes a section. */
export const quoted = (value: unknown) =>
  JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");

/** The names a message's record shows for its author. `pubkey` stays the
 * author's identity; these are for reading and tagging them. */
export type AuthorNames = Readonly<{
  /** The author's verified username, when the community verified one: what
   * an agent writes after `@` to tag them. */
  username?: string;
  /** The author's display name, for addressing them in prose. */
  display_name?: string;
}>;

type Revision = Readonly<{
  pubkey: string;
  tags: readonly (readonly string[])[];
}>;

/** The agent whose text the owner's account posted, by a `relayed-from` claim
 * on the revision shown: a winning edit's claim, else the original's. Only
 * the owner's own claim counts, and it names the text's author without
 * checking that the owner owns that agent, because it only takes the owner's
 * authority away from the text. */
export function relayedSource(
  owner: string | undefined,
  ...revisions: readonly (Revision | undefined)[]
) {
  if (!owner) return undefined;
  for (const revision of revisions) {
    if (revision?.pubkey !== owner) continue;
    // An edit's claim reads as its message's would.
    const agent: string | undefined = relayedFromClaim({
      kind: 9,
      tags: revision.tags,
    })?.agent;
    if (agent && agent !== owner) return agent;
  }
  return undefined;
}

/** A record's `relayed_from` field for `relayedSource`'s agent, with the
 * agent's names when known. */
export const relayedField = (
  agent: string | undefined,
  names?: (pubkey: string) => AuthorNames | undefined,
) => (agent ? { relayed_from: { pubkey: agent, ...names?.(agent) } } : {});

/** A message with its author's names beside its pubkey. A protection plugin
 * checks them with the rest of the text; they are not part of the signed
 * event. */
export function withNames<T extends { id: string; pubkey: string }>(
  message: T,
  names: AuthorNames | undefined,
) {
  const { username, display_name } = names ?? {};
  if (!username && !display_name) return message;
  const { id, pubkey, ...rest } = message;
  return {
    id,
    pubkey,
    ...(username ? { username } : {}),
    ...(display_name ? { display_name } : {}),
    ...rest,
  };
}

/** Tags that say what a message means: who it mentions, what it quotes or
 * refers to, the thread it came from, the message it answers, its files,
 * topics and custom emoji, and how big its agent's context was when it
 * posted. Transport and runtime bookkeeping stays out. */
const READABLE = new Set([
  "p",
  "q",
  "e",
  "buzz:request",
  CONTEXT_TAG,
  "buzz:sent-from-thread",
  "imeta",
  "t",
  "emoji",
]);

/** Tags only the relay and clients use: proof of authorship, timing and
 * client bookkeeping. A turn's event carries every other tag. */
export const TRANSPORT_TAGS = new Set(["auth", "ms", "client-id"]);

/** A message's tags for an agent to read. */
export const readableTags = (tags: readonly (readonly string[])[]) =>
  tags.filter(([name]) => READABLE.has(name ?? ""));

/** A message's tags with the files and custom emoji an edit may have
 * replaced, as its timeline shows them. */
export const editedTags = (
  tags: readonly (readonly string[])[],
  files: readonly (readonly string[])[],
  emoji: readonly (readonly string[])[],
) => [
  ...tags.filter(([name]) => name !== "imeta" && name !== "emoji"),
  ...files.filter(([name]) => name === "imeta"),
  ...emoji.filter(([name]) => name === "emoji"),
];

/** The characters a context record's content and tags may take together. */
export const CONTENT_LIMIT = 4000;

/** A context record's content and the tags that fit beside it in
 * CONTENT_LIMIT, saying when some didn't. */
export const contentFields = (
  content: string,
  tags: readonly (readonly string[])[],
  /** The thread's root, in thread context: tags pointing at it say nothing
   * the context does not. */
  root?: string,
) => {
  const text = content.slice(0, CONTENT_LIMIT);
  const readable = readableTags(tags).filter(
    ([name, value, , marker]) =>
      !root ||
      name !== "e" ||
      (marker !== "root" && marker !== "reply") ||
      value?.toLowerCase() !== root.toLowerCase(),
  );
  const fit: (readonly string[])[] = [];
  let room = CONTENT_LIMIT - text.length;
  for (const tag of readable) {
    const size = JSON.stringify(tag).length;
    if (size > room) continue;
    room -= size;
    fit.push(tag);
  }
  return {
    content: text,
    ...(fit.length ? { tags: fit } : {}),
    ...(fit.length < readable.length ? { tags_omitted: true } : {}),
  };
};

/** The event a turn is for; its content is what it asks of the agent. Its
 * signature and transport tags stay out, and so does its channel, which
 * `<context>` names. */
export const eventBody = (
  event: EventData & { sig?: string },
  names?: AuthorNames,
  /** The agent's owner and names, to show who wrote text the owner relayed. */
  relay?: Readonly<{
    owner?: string | undefined;
    names?: ((pubkey: string) => AuthorNames | undefined) | undefined;
  }>,
) => {
  // Chips an older build's edit left behind no longer describe the text, so
  // the agent never sees them.
  const stale = !!event.tags && !chipsBound(event);
  const shown = Object.fromEntries(
    Object.entries(event)
      .filter(([key]) => key !== "sig")
      .map(([key, value]) => [
        key,
        key === "tags"
          ? (value as EventData["tags"]).filter(
              ([name]) =>
                name !== "h" &&
                !TRANSPORT_TAGS.has(name ?? "") &&
                !(
                  stale &&
                  (name === MESSAGE_TOKENS_TAG ||
                    name === MESSAGE_TOKENS_TEXT_TAG)
                ),
            )
          : value,
      ]),
  ) as EventData;
  return quoted({
    ...withNames(shown, names),
    ...relayedField(relayedSource(relay?.owner, event), relay?.names),
  });
};

/** Who sent the event in an `eventBody`, and its request; undefined for any
 * other text. Older sessions follow the event with a `Request:` line, and
 * older still escape a record that names its `author` and `npub`. */
export function readEventBody(body: string) {
  const match = /^(\{[^\n]*\})(?:\nRequest: ("[^\n]*"))?$/.exec(body);
  if (!match?.[1]) return undefined;
  try {
    const event = JSON.parse(match[1]) as {
      pubkey?: unknown;
      kind?: unknown;
      content?: unknown;
      author?: unknown;
      npub?: unknown;
    } | null;
    // An `author` or `npub` marks an escaped record from before exact records.
    const request: unknown =
      match[2] === undefined
        ? typeof event?.kind === "number" &&
          event.author === undefined &&
          event.npub === undefined &&
          event.content
        : JSON.parse(match[2]);
    const pubkey = event?.pubkey;
    return typeof pubkey === "string" && typeof request === "string"
      ? { pubkey, request }
      : undefined;
  } catch {
    return undefined;
  }
}
