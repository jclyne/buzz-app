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
const MAX_BYTES = 16 * 1024;
/** Room a message event keeps for its id, key, signature, time and other
 * tags, beside its text and chips. */
const EVENT_RESERVE = 4 * 1024;

const tokenKey = (token: ComposerToken | undefined) =>
  JSON.stringify([
    token?.kind,
    token?.id,
    token?.kind === "skill"
      ? token.target
      : token?.kind === "plugin"
        ? token.owner
        : "",
  ]);

function checked(value: unknown): readonly ComposerToken[] {
  if (!Array.isArray(value) || !value.length || value.length > 32)
    throw new Error("Choose between 1 and 32 chips.");
  const tokens = value.filter((item) => !foreignToken(item)).map(composerToken);
  if (tokens.some((token) => !token))
    throw new Error("A chip is invalid. Select it again.");
  const keys = new Set(tokens.map(tokenKey));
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
/** The tag for the chips `signMessageTokens` is publishing, if any. The first
 * caller takes them. */
export function signedMessageTokenTags() {
  const tokens = signing;
  signing = [];
  return messageTokenTags(tokens);
}

/** Unknown versions are inert. Never recover chips from prose. */
export function readMessageTokens(
  tags: readonly (readonly string[])[],
): readonly ComposerToken[] {
  const found = tags.filter(([name]) => name === MESSAGE_TOKENS_TAG);
  if (!found.length) return [];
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

const occurrences = (text: string, part: string) =>
  part ? text.split(part).length - 1 : 0;

/** Whether an edit of a queued or scheduled message's text kept a chip's text. The
 * text holds the chip as Markdown, escaped where its label has punctuation;
 * the chip stays while that form appears as often as before. A chip whose
 * form can't be found in the original stays, as it did before edits checked. */
export function keepsChip(token: ComposerToken, before: string, after: string) {
  const source = composerTokenText(token);
  const doc = composerSchema.node("doc", null, [
    composerSchema.node("paragraph", null, [
      composerSchema.nodes.token.create({ source, semantic: token }),
    ]),
  ]);
  const forms = [
    ...new Set([composerMarkdown(projectComposerDocument(doc).draft), source]),
  ].filter((form) => occurrences(before, form) > 0);
  return (
    !forms.length ||
    forms.some((form) => occurrences(after, form) >= occurrences(before, form))
  );
}

/** A scheduled message's edit restores its chips as text. The chips its
 * draft holds sign as usual, and each chip it was signed with stays while the
 * edit keeps that chip's text; a removed chip's context goes with it. */
export function withKeptTokens(
  draft: readonly ComposerToken[],
  signed: { list: readonly ComposerToken[]; text: string } | undefined,
  text: string,
): readonly ComposerToken[] {
  if (!signed) return draft;
  const held = new Set(draft.map(tokenKey));
  return [
    ...draft,
    ...signed.list.filter(
      (token) =>
        !held.has(tokenKey(token)) && keepsChip(token, signed.text, text),
    ),
  ];
}
