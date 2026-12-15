import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  composerChips,
  composerSchema,
  projectComposerDocument,
  readComposerSnapshot,
} from "./composer-document";
import { composerMarkdown } from "./composer-markdown";
import {
  composerToken,
  composerTokenText,
  foreignToken,
  type ComposerToken,
} from "./composer-token";
import type { MentionDraft } from "./mention-draft";
import { byteSize, OUTBOX_INPUT_MAX_BYTES } from "../relay/budget";

/** A message's chips, signed by the author's own composer. Readers trust them
 * only as far as they trust that author. */
export const MESSAGE_TOKENS_TAG = "buzz-tokens-v1";
/** The SHA-256 of the text the chips were signed with. An editor that keeps
 * tags it doesn't know, as Stable's scheduled edit does, changes the text but
 * not this, so readers drop chips that no longer describe the text. */
export const MESSAGE_TOKENS_TEXT_TAG = "buzz-tokens-text";

/** The hex SHA-256 of a message's text, which binds its chips to it. */
export function tokensTextDigest(text: string) {
  return bytesToHex(sha256(utf8ToBytes(text)));
}
const MAX_BYTES = 16 * 1024;
/** Room a message event keeps for its id, key, signature, time and other
 * tags, beside its text and chips. */
const EVENT_RESERVE = 4 * 1024;

function checked(value: unknown): readonly ComposerToken[] {
  if (!Array.isArray(value) || !value.length || value.length > 32)
    throw new Error("Choose between 1 and 32 chips.");
  const tokens = value.filter((item) => !foreignToken(item)).map(composerToken);
  if (tokens.some((token) => !token))
    throw new Error("A chip is invalid. Select it again.");
  const keys = new Set(
    tokens.map((token) =>
      JSON.stringify([
        token?.kind,
        token?.id,
        token?.kind === "skill"
          ? token.target
          : token?.kind === "plugin"
            ? token.owner
            : "",
      ]),
    ),
  );
  if (keys.size !== tokens.length)
    throw new Error("Remove duplicate chips before sending.");
  return tokens as readonly ComposerToken[];
}

/** The chip tag for a message. Its size is measured as the tag sits in the
 * signed event, escaped once more. With `content`, it also checks the text
 * and chips fit one message together. */
export function messageTokenTags(
  tokens: readonly ComposerToken[],
  content?: string,
): string[][] {
  if (!tokens.length) return [];
  const known = checked(tokens);
  if (!known.length) return [];
  const json = JSON.stringify(known);
  const size = byteSize(json);
  if (size > MAX_BYTES)
    throw new Error("These chips are too large. Remove some before sending.");
  if (
    content !== undefined &&
    byteSize(content) + size > OUTBOX_INPUT_MAX_BYTES - EVENT_RESERVE
  )
    throw new Error(
      "This message and its chips are too large to send together. Remove a chip or shorten the message.",
    );
  return [[MESSAGE_TOKENS_TAG, json]];
}

/** Chips a saved draft or queued message holds, checked against the limit
 * every build wrote with, so a row an older build saved stays readable,
 * editable and removable. Sending still checks the tighter limit. */
export function savedTokens(tokens: readonly unknown[]) {
  if (!tokens.length) return [];
  const known = checked(tokens);
  if (new TextEncoder().encode(JSON.stringify(known)).length > MAX_BYTES)
    throw new Error("These chips are too large.");
  return known;
}

/** A scheduled message's tags with its plugin chips' hidden context left
 * out. Older builds keep a scheduled message's chip tag when they replace its
 * text, so context there could outlive the chip; labels and ids stay. */
export function withoutChipContext(
  tags: readonly (readonly string[])[],
): string[][] {
  return tags.flatMap((tag) => {
    if (tag[0] !== MESSAGE_TOKENS_TAG) return [[...tag]];
    let tokens: unknown;
    try {
      tokens = JSON.parse(tag[1] ?? "");
    } catch {
      return [];
    }
    if (!Array.isArray(tokens)) return [];
    return [
      [
        MESSAGE_TOKENS_TAG,
        JSON.stringify(
          tokens.map((token) => {
            if (!token || typeof token !== "object") return token;
            const { context: _hidden, ...rest } = token as Record<
              string,
              unknown
            >;
            return rest;
          }),
        ),
      ],
    ];
  });
}

let signing: readonly ComposerToken[] = [];
/** Host composers and `ctx.conversation.publish` only: the first message
 * `send` or `reply` that `publish` makes synchronously carries these chips. A
 * send made while it is queued, such as by an outbox subscriber, does not.
 * The public message API cannot add them. */
export function signMessageTokens<T>(
  tokens: readonly ComposerToken[],
  publish: () => T,
): T {
  const previous = signing;
  signing = tokens;
  try {
    return publish();
  } finally {
    signing = previous;
  }
}
/** The tags for the chips `signMessageTokens` is publishing, if any, bound to
 * the message's final text. The first caller takes them. */
export function signedMessageTokenTags(content: string) {
  const tokens = signing;
  signing = [];
  const tags = messageTokenTags(tokens);
  return tags.length
    ? [...tags, [MESSAGE_TOKENS_TEXT_TAG, tokensTextDigest(content)]]
    : tags;
}

/** Whether a message's chips still describe its text: no binding, from
 * builds before it, or exactly one that matches. */
export function chipsBound(event: {
  content: string;
  tags: readonly (readonly string[])[];
}) {
  const bound = event.tags.filter(([name]) => name === MESSAGE_TOKENS_TEXT_TAG);
  return (
    !bound.length ||
    (bound.length === 1 && bound[0]?.[1] === tokensTextDigest(event.content))
  );
}

/** Unknown versions are inert. Never recover chips from prose. Chips bound to
 * other text than the message's are dropped: an older build edited the text
 * and kept the tag. Chips with no binding, from builds before it, stay. */
export function readMessageTokens(event: {
  content: string;
  tags: readonly (readonly string[])[];
}): readonly ComposerToken[] {
  const { tags } = event;
  const found = tags.filter(([name]) => name === MESSAGE_TOKENS_TAG);
  if (!found.length || !chipsBound(event)) return [];
  const tag = found[0];
  if (
    found.length !== 1 ||
    tag?.length !== 2 ||
    typeof tag[1] !== "string" ||
    new TextEncoder().encode(tag[1]).length > MAX_BYTES
  )
    throw new Error("This message has invalid chips.");
  try {
    return checked(JSON.parse(tag[1]));
  } catch {
    throw new Error("This message has invalid chips.");
  }
}

/** The chips a draft's message signs. */
export function draftTokens(draft: Pick<MentionDraft, "document">) {
  return composerChips(readComposerSnapshot(draft.document)).map(
    (chip) => chip.token,
  );
}

/** The text a sent chip leaves in its message: its Markdown form at the
 * start of a line and within one, escaped where its label has punctuation,
 * and its plain source. */
export function chipTextForms(token: ComposerToken): readonly string[] {
  const source = composerTokenText(token);
  const markdown = (before: string) => {
    const chip = composerSchema.nodes.token.create({ source, semantic: token });
    const doc = composerSchema.node("doc", null, [
      composerSchema.node(
        "paragraph",
        null,
        before ? [composerSchema.text(before), chip] : [chip],
      ),
    ]);
    const text = composerMarkdown(projectComposerDocument(doc).draft);
    return text.startsWith(before) ? text.slice(before.length) : "";
  };
  return [...new Set([markdown(""), markdown("a "), source])].filter(Boolean);
}
