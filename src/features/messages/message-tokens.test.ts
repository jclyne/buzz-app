import { expect, it } from "vitest";
import { composerTokenText, type ComposerToken } from "./composer-token";
import {
  MESSAGE_TOKENS_TAG,
  MESSAGE_TOKENS_TEXT_TAG,
  messageTokenTags,
  readMessageTokens,
  signMessageTokens,
  signedMessageTokenTags,
  tokensTextDigest,
} from "./message-tokens";
import { scanMarkdown } from "../relay/message-content";
import {
  composerChips,
  composerSchema,
  projectComposerDocument,
  readComposerSnapshot,
} from "./composer-document";
import { composerMarkdown } from "./composer-markdown";

const folder: ComposerToken = {
  kind: "folder",
  id: "/example/repos/buzz-app",
  label: "buzz-app",
};
const skill: ComposerToken = {
  kind: "skill",
  id: "/example/skills/review/SKILL.md",
  label: "review",
  target: "a".repeat(64),
};

it("sends a skill as `$name` and a folder as its path, literally and in authored order", () => {
  const atom = (semantic: ComposerToken) =>
    composerSchema.nodes.token.create({
      source: composerTokenText(semantic),
      semantic,
    });
  const draft = projectComposerDocument(
    composerSchema.nodes.doc.create(
      null,
      composerSchema.nodes.paragraph.create(null, [
        composerSchema.text("Use "),
        atom(skill),
        composerSchema.text(" in "),
        atom(folder),
      ]),
    ),
  ).draft;
  expect(composerMarkdown(draft)).toBe(
    "Use $review in /example/repos/buzz-app",
  );
  expect(
    composerChips(readComposerSnapshot(draft.document)).map(
      ({ token }) => token,
    ),
  ).toEqual([skill, folder]);
});

it("serializes syntax-like chip text literally, including under rich formatting", () => {
  const id = "/example/@Other /run [link](https://example.com) `code` **bold**";
  const selected = { ...folder, id };
  const atom = composerSchema.nodes.token.create(
    { source: id, semantic: selected },
    null,
    [composerSchema.marks.bold.create()],
  );
  const output = composerMarkdown(
    projectComposerDocument(
      composerSchema.nodes.doc.create(
        null,
        composerSchema.nodes.paragraph.create(null, [
          composerSchema.text("Before "),
          atom,
          composerSchema.text(" after"),
        ]),
      ),
    ).draft,
  );
  expect(scanMarkdown(output).links).toEqual([]);
  expect(output).not.toContain("@Other");
  expect(output).toMatch(/^Before \*\*/);
  expect(output).toMatch(/\*\* after$/);
});

/** Read chips from tags no text binds, as messages from older builds carry. */
const readTags = (tags: string[][]) => readMessageTokens({ content: "", tags });

it("reads chips only while the text they were signed with is unchanged", () => {
  const content = "Use /notes";
  const signed = signMessageTokens([folder], () =>
    signedMessageTokenTags(content),
  );
  expect(signed).toEqual([
    ...messageTokenTags([folder]),
    [MESSAGE_TOKENS_TEXT_TAG, tokensTextDigest(content)],
  ]);
  expect(readMessageTokens({ content, tags: signed })).toEqual([folder]);
  // A build that edits the text but copies the tags, as a scheduled or queued
  // edit on an older build does, leaves the chips unbound.
  expect(readMessageTokens({ content: "Use it", tags: signed })).toEqual([]);
  // A second binding cannot vouch for different text.
  const extra = [MESSAGE_TOKENS_TEXT_TAG, tokensTextDigest("Use it")];
  expect(
    readMessageTokens({ content: "Use it", tags: [...signed, extra] }),
  ).toEqual([]);
  expect(readMessageTokens({ content, tags: [...signed, extra] })).toEqual([]);
  // Chips an older build signed without a binding still read.
  expect(readTags(messageTokenTags([folder]))).toEqual([folder]);
  expect(tokensTextDigest("é")).toBe(
    "4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c",
  );
});

it("round-trips exact chips with extra metadata in one tag", () => {
  expect(messageTokenTags([])).toEqual([]);
  const extra = { ...folder, executionHost: "example-host" };
  const tags = messageTokenTags([extra, skill]);
  expect(tags.map(([name]) => name)).toEqual([MESSAGE_TOKENS_TAG]);
  expect(readTags(tags)).toEqual([extra, skill]);
  expect(readTags([["buzz-tokens-v2", "future bytes"]])).toEqual([]);
});

it("skips chips of kinds a newer build writes and keeps the rest", () => {
  const newer = {
    kind: "poll",
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Ship it",
  };
  const tag = (tokens: unknown[]) => [
    [MESSAGE_TOKENS_TAG, JSON.stringify(tokens)],
  ];
  expect(readTags(tag([folder, newer, skill]))).toEqual([folder, skill]);
  expect(readTags(tag([newer]))).toEqual([]);
  // A misspelt known kind, or a newer chip without a chip's fields, is
  // malformed, not newer.
  for (const broken of [
    { ...folder, kind: "Folder" },
    { ...folder, kind: "" },
    { kind: "poll" },
    { ...newer, label: "" },
  ])
    expect(() => readTags(tag([folder, broken]))).toThrow();
  const saved = [folder, newer] as unknown as ComposerToken[];
  expect(messageTokenTags(saved)).toEqual(messageTokenTags([folder]));
  expect(messageTokenTags([newer] as unknown as ComposerToken[])).toEqual([]);
});

it("rejects duplicate tags or chips, malformed shapes and oversized payloads", () => {
  const tag = messageTokenTags([folder])[0];
  if (!tag) throw new Error("Missing tag");
  for (const tags of [
    [tag, tag],
    [[MESSAGE_TOKENS_TAG, "{bad"]],
    [[MESSAGE_TOKENS_TAG, "[]"]],
    [[MESSAGE_TOKENS_TAG, JSON.stringify([{ ...skill, target: "agent" }])]],
  ])
    expect(() => readTags(tags)).toThrow();
  expect(() => messageTokenTags([folder, folder])).toThrow("duplicate");
  const large = Array.from({ length: 3 }, (_, i) => ({
    ...folder,
    id: String(i),
    extra: "界".repeat(2300),
  }));
  expect(() => messageTokenTags(large)).toThrow("too large");
  expect(() =>
    readTags([[MESSAGE_TOKENS_TAG, JSON.stringify(large)]]),
  ).toThrow();
  expect(() =>
    messageTokenTags(
      Array.from({ length: 33 }, (_, i) => ({ ...folder, id: String(i) })),
    ),
  ).toThrow();
});

it("gives the chips being signed only to the first send inside it", () => {
  const seen: string[][][] = [];
  const id = signMessageTokens([folder], () => {
    seen.push(signedMessageTokenTags("Use /notes"));
    // A send an outbox subscriber makes meanwhile carries none.
    seen.push(signedMessageTokenTags("Other"));
    return "event";
  });
  expect(id).toBe("event");
  expect(seen).toEqual([
    [
      ...messageTokenTags([folder]),
      [MESSAGE_TOKENS_TEXT_TAG, tokensTextDigest("Use /notes")],
    ],
    [],
  ]);
  expect(signedMessageTokenTags("Use /notes")).toEqual([]);
  expect(() =>
    signMessageTokens([skill], () => {
      throw new Error("refused");
    }),
  ).toThrow("refused");
  // A refused send leaves nothing for the next one.
  expect(signedMessageTokenTags("Use /notes")).toEqual([]);
});

it("carries a plugin chip's label in the text and its owner and context in the tag", () => {
  const chip: ComposerToken = {
    kind: "plugin",
    id: "c1",
    label: "“to their passage”",
    owner: "genui:plan-review",
    context: "> to their passage\n\nTighten this.",
  };
  expect(composerTokenText(chip)).toBe(chip.label);
  expect(readTags(messageTokenTags([chip]))).toEqual([chip]);
  // Two owners may use the same id; one owner may not.
  expect(() =>
    messageTokenTags([chip, { ...chip, owner: "other:accessory" }]),
  ).not.toThrow();
  expect(() => messageTokenTags([chip, { ...chip }])).toThrow();
  for (const bad of [
    { ...chip, owner: "" },
    { ...chip, owner: 1 },
    { ...chip, context: 2 },
    { ...chip, context: "x".repeat(4097) },
  ])
    expect(() => messageTokenTags([bad as ComposerToken])).toThrow();
});

it("measures chips as the signed event holds them, and the text and chips together", () => {
  const quoted = (id: string, size: number): ComposerToken => ({
    kind: "plugin",
    id,
    label: id,
    owner: "example/plans",
    context: '"'.repeat(size),
  });
  // 2,100 quotes take 4,200 bytes in the tag and 8,400 in the event.
  expect(() => messageTokenTags([quoted("a", 2100)])).not.toThrow();
  expect(() =>
    messageTokenTags([quoted("a", 2100), quoted("b", 2100)]),
  ).toThrow("too large");
  const chip = quoted("a", 1000);
  expect(() => messageTokenTags([chip], "x".repeat(20_000))).not.toThrow();
  expect(() => messageTokenTags([chip], "x".repeat(26_000))).toThrow(
    "This message and its chips are too large to send together",
  );
});
