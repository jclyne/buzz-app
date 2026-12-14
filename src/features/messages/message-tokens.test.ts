import { expect, it } from "vitest";
import { composerTokenText, type ComposerToken } from "./composer-token";
import {
  MESSAGE_TOKENS_TAG,
  messageTokenTags,
  readMessageTokens,
  signMessageTokens,
  signedMessageTokenTags,
  withKeptTokens,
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

it("round-trips exact chips with extra metadata in one tag", () => {
  expect(messageTokenTags([])).toEqual([]);
  const extra = { ...folder, executionHost: "example-host" };
  const tags = messageTokenTags([extra, skill]);
  expect(tags.map(([name]) => name)).toEqual([MESSAGE_TOKENS_TAG]);
  expect(readMessageTokens(tags)).toEqual([extra, skill]);
  expect(readMessageTokens([["buzz-tokens-v2", "future bytes"]])).toEqual([]);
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
  expect(readMessageTokens(tag([folder, newer, skill]))).toEqual([
    folder,
    skill,
  ]);
  expect(readMessageTokens(tag([newer]))).toEqual([]);
  // A misspelt known kind, or a newer chip without a chip's fields, is
  // malformed, not newer.
  for (const broken of [
    { ...folder, kind: "Folder" },
    { ...folder, kind: "" },
    { kind: "poll" },
    { ...newer, label: "" },
  ])
    expect(() => readMessageTokens(tag([folder, broken]))).toThrow();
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
    expect(() => readMessageTokens(tags)).toThrow();
  expect(() => messageTokenTags([folder, folder])).toThrow("duplicate");
  const large = Array.from({ length: 3 }, (_, i) => ({
    ...folder,
    id: String(i),
    extra: "界".repeat(2300),
  }));
  expect(() => messageTokenTags(large)).toThrow("too large");
  expect(() =>
    readMessageTokens([[MESSAGE_TOKENS_TAG, JSON.stringify(large)]]),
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
    seen.push(signedMessageTokenTags());
    // A send an outbox subscriber makes meanwhile carries none.
    seen.push(signedMessageTokenTags());
    return "event";
  });
  expect(id).toBe("event");
  expect(seen).toEqual([messageTokenTags([folder]), []]);
  expect(signedMessageTokenTags()).toEqual([]);
  expect(() =>
    signMessageTokens([skill], () => {
      throw new Error("refused");
    }),
  ).toThrow("refused");
  // A refused send leaves nothing for the next one.
  expect(signedMessageTokenTags()).toEqual([]);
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
  expect(readMessageTokens(messageTokenTags([chip]))).toEqual([chip]);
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

it("signs a scheduled edit's draft chips and the chips it was signed with whose text the edit kept", () => {
  const plan = (id: string, context: string): ComposerToken => ({
    kind: "plugin",
    id,
    label: `Plan ${id}`,
    owner: "example/plans",
    context,
  });
  const a = plan("a", "secret A");
  const b = plan("b", "B");
  const signed = { list: [a], text: "Ship Plan a today" };
  expect(withKeptTokens([b], undefined, "Ship")).toEqual([b]);
  // A typo fix keeps A.
  expect(withKeptTokens([], signed, "Ship Plan a tomorrow")).toEqual([a]);
  // Deleting or replacing A's text drops its context.
  expect(withKeptTokens([], signed, "Ship it today")).toEqual([]);
  expect(withKeptTokens([b], signed, "Ship Plan b today")).toEqual([b]);
  // A chip re-inserted in the draft signs once, as the draft has it.
  const fresh = { ...a, context: "new A" };
  expect(withKeptTokens([fresh], signed, "Ship Plan a today")).toEqual([fresh]);
});
