// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ComponentProps, createRef, useState } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { EditableInput } from "./EditableInput";
import type { ComposerInputElement } from "./composer-dom";
import { composerDOMFixture } from "./composer-testing";
import { composerClipboard } from "./composer-clipboard";
import {
  composerChips,
  readComposerDocument,
  readComposerSnapshot,
} from "./composer-document";
import {
  composerToken,
  composerTokenName,
  type ComposerToken,
} from "./composer-token";
import { mentionDraft, type MentionDraft } from "./mention-draft";
import { composerMarkdown } from "./composer-markdown";
import { messageTokenTags } from "./message-tokens";

composerDOMFixture();
afterEach(cleanup);

const folder: ComposerToken = {
  kind: "folder",
  id: "/Development/notes",
  label: "@notes",
  executionHost: "82e43596-21a8-43c2-afb3-a9d8f2b4bf85",
};

it("bounds token JSON by UTF-8 bytes, including multibyte identities", () => {
  const template = { kind: "folder", id: "", label: "Folder" };
  const overhead = new TextEncoder().encode(JSON.stringify(template)).length;
  const count = Math.floor((8192 - overhead) / 3);
  const fitting = { ...template, id: "界".repeat(count) };
  expect(composerToken(fitting)).toEqual(fitting);
  expect(composerToken({ ...fitting, id: `${fitting.id}界` })).toBeUndefined();
});

it("copies a bounded, frozen token of a known kind and nothing else", () => {
  const nested = { ...folder, extra: { preserve: true } };
  const copied = composerToken(nested);
  expect(copied).toEqual(nested);
  expect(copied).not.toBe(nested);
  expect(Object.isFrozen(copied)).toBe(true);
  expect(Object.isFrozen(copied?.extra)).toBe(true);
  expect(composerTokenName(folder)).toBe("Folder @notes");
  for (const valid of [
    { kind: "skill", id: "s", label: "/s", target: "a".repeat(64) },
  ])
    expect(composerToken(valid)).toEqual(valid);
  for (const invalid of [
    { ...folder, id: "" },
    { ...folder, id: "x".repeat(4097) },
    { ...folder, id: "/path\u0000" },
    { ...folder, label: " " },
    { ...folder, label: "x".repeat(257) },
    { ...folder, label: "@\u202enotes" },
    { ...folder, extra: "界".repeat(3000) },
    { ...folder, kind: "example.unknown" },
    // Kinds name what a chip is, not the product that made it.
    { ...folder, kind: "example.folder" },
    { kind: "skill", id: "s", label: "/s", target: "bad" },
    [folder],
  ])
    expect(composerToken(invalid)).toBeUndefined();
});

const chips = (draft: MentionDraft) =>
  composerChips(readComposerSnapshot(draft.document));

function mount(
  initial: MentionDraft | string,
  maxLength = 16000,
  renderChip?: ComponentProps<typeof EditableInput>["renderChip"],
) {
  const ref = createRef<ComposerInputElement>();
  let draft = mentionDraft(initial);
  function Editor() {
    const [value, setValue] = useState(draft);
    return (
      <EditableInput
        ref={ref}
        draft={value}
        value={value.text}
        disabled={false}
        placeholder="Draft"
        maxLength={maxLength}
        decorationsFor={() => []}
        renderChip={renderChip}
        onFormatsChange={() => {}}
        onDraftChange={(next) => {
          draft = next;
          setValue(next);
        }}
      />
    );
  }
  const view = render(<Editor />, { reactStrictMode: true });
  const input = ref.current;
  if (!input) throw new Error("Editor did not mount");
  act(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  return { input, view, draft: () => draft };
}

it("replaces an open query with one chip: named by its label, written as its text, separate from recipients, one undo step, and restored from a saved draft", () => {
  const f = mount("Use @no");
  const start = f.input.value.indexOf("@no");
  act(() => {
    expect(f.input.insertToken(folder, { start, end: start + 3 })).toBe(true);
  });
  expect(f.input).toHaveValue(`Use ${folder.id} `);
  expect(f.input).toHaveFocus();
  expect(f.input.selectionStart).toBe(`Use ${folder.id} `.length);
  expect(screen.getByRole("img", { name: "Folder @notes" })).toHaveTextContent(
    "@notes",
  );
  expect(chips(f.draft())).toEqual([
    { token: folder, start, end: start + folder.id.length },
  ]);
  expect(f.draft().recipients).toEqual([]);
  // Plugins see MentionDraft; chips stay in the host-owned document.
  expect(Object.keys(f.draft()).sort()).toEqual([
    "document",
    "recipients",
    "text",
  ]);
  act(() => f.input.undo(false));
  expect(f.input).toHaveValue("Use @no");
  expect(chips(f.draft())).toEqual([]);
  act(() => f.input.undo(true));
  expect(f.input).toHaveValue(`Use ${folder.id} `);
  const saved = mentionDraft(JSON.parse(JSON.stringify(f.draft())));
  expect(chips(saved)).toEqual([
    { token: folder, start, end: start + folder.id.length },
  ]);
  f.view.unmount();
  const restored = mount(saved);
  expect(restored.input).toHaveValue(`Use ${folder.id} `);
  expect(
    screen.getByRole("img", { name: "Folder @notes" }),
  ).toBeInTheDocument();
  expect(chips(restored.draft()).map((span) => span.token)).toEqual([folder]);
});

it("keeps typing right after a chip out of the chip's undo step", async () => {
  const user = userEvent.setup();
  const f = mount("Use ");
  const chip = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Ship it",
  };
  // History joins edits less than 500ms apart; hold the clock still.
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    act(() => {
      expect(f.input.insertChip(chip)).toBe(true);
    });
    await user.keyboard("hi");
    expect(f.input).toHaveValue("Use Launch plan hi");
  } finally {
    now.mockRestore();
  }
  act(() => f.input.undo(false));
  expect(f.input).toHaveValue("Use Launch plan ");
  expect(chips(f.draft()).map((c) => c.token)).toEqual([chip]);
  act(() => f.input.undo(false));
  expect(f.input).toHaveValue("Use ");
});

it("keeps typing right after a chip's update or removal out of that undo step", async () => {
  const user = userEvent.setup();
  const chip = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Ship it",
  };
  const removers: (() => boolean)[] = [];
  const f = mount("Use ", 16000, (_token, _returnCaret, remove) => {
    removers.push(remove);
    return null;
  });
  act(() => {
    expect(f.input.insertChip(chip)).toBe(true);
  });
  const cleared = { ...chip, context: "" };
  const typeAfter = async (change: () => boolean) => {
    // History joins edits less than 500ms apart; hold the clock still.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      act(() => {
        expect(change()).toBe(true);
      });
      await user.keyboard("x");
    } finally {
      now.mockRestore();
    }
    act(() => f.input.undo(false));
  };
  // Undo takes back only the typing: the old context stays gone.
  // Typing right before the chip touches the updated node.
  act(() => f.input.setSelectionRange(4, 4));
  await typeAfter(() => f.input.updateChips(() => true, cleared));
  expect(f.input).toHaveValue("Use Launch plan ");
  expect(chips(f.draft()).map((c) => c.token)).toEqual([cleared]);
  act(() =>
    f.input.setSelectionRange(f.input.value.length, f.input.value.length),
  );
  await typeAfter(() => f.input.removeChips(() => true));
  expect(chips(f.draft())).toEqual([]);
  act(() => f.input.undo(false));
  expect(chips(f.draft()).map((c) => c.token)).toEqual([cleared]);
  const remove = removers.at(-1);
  if (!remove) throw new Error("Chip did not render");
  await typeAfter(remove);
  expect(chips(f.draft())).toEqual([]);
});

it("keeps a chip update's undo boundary when the next edit is refused", async () => {
  const user = userEvent.setup();
  const chip = {
    kind: "plugin" as const,
    id: "plan",
    label: "Launch plan",
    owner: "example/plans",
    context: "Ship it",
  };
  // One UTF-16 unit left once the chip is in: a two-unit edit is refused.
  const f = mount("Use ", "Use Launch plan ".length + 1);
  act(() => {
    expect(f.input.insertChip(chip)).toBe(true);
  });
  const cleared = { ...chip, context: "" };
  act(() => f.input.setSelectionRange(4, 4));
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    act(() => {
      expect(f.input.updateChips(() => true, cleared)).toBe(true);
    });
    // Native input the editor reads back from the DOM, as an emoji arrives.
    const text = [...f.input.querySelectorAll("p")]
      .flatMap((p) => [...p.childNodes])
      .find((node) => node.nodeType === Node.TEXT_NODE);
    if (!(text instanceof Text)) throw new Error("No text before the chip");
    await act(async () => {
      text.data = "Use 😀";
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(f.input).toHaveValue("Use Launch plan ");
    await user.keyboard("x");
    expect(f.input).toHaveValue("Use xLaunch plan ");
  } finally {
    now.mockRestore();
  }
  act(() => f.input.undo(false));
  expect(f.input).toHaveValue("Use Launch plan ");
  expect(chips(f.draft()).map((c) => c.token)).toEqual([cleared]);
});

it("restores a reopened message's chips from their text only where it is unambiguous", () => {
  const notes = (id: string, label: string): ComposerToken => ({
    kind: "plugin",
    id,
    label,
    owner: "example/docs",
    context: `notes ${id}`,
  });
  const a = notes("a", "3 comments");
  const bold = notes("b", "**Launch** plan");
  const twice = notes("c", "Plan");
  const f = mount("See 3 comments, \\*\\*Launch\\*\\* plan, Plan and Plan");
  act(() => f.input.restoreChips([a, bold, twice]));
  expect(chips(f.draft()).map((c) => c.token)).toEqual([a, bold]);
  expect(composerMarkdown(f.draft())).toBe(
    "See 3 comments, \\*\\*Launch\\*\\* plan, Plan and Plan",
  );
  // Restoring isn't an edit to undo.
  act(() => f.input.undo(false));
  expect(chips(f.draft()).map((c) => c.token)).toEqual([a, bold]);

  // Punctuation escaped differently at a line's start and within it.
  const issue = notes("i", "#123: Draft");
  const e = mount("See #123&#58; Draft\n\n\\#123&#58; Draft");
  act(() => e.input.restoreChips([issue]));
  expect(chips(e.draft())).toEqual([]);
  const m = mount("See #123&#58; Draft now");
  act(() => m.input.restoreChips([issue]));
  expect(chips(m.draft()).map((c) => c.token)).toEqual([issue]);
  const l = mount("\\#123&#58; Draft now");
  act(() => l.input.restoreChips([issue]));
  expect(chips(l.draft()).map((c) => c.token)).toEqual([issue]);

  // A one-character label repeated through pasted text stays text.
  const x = notes("x", "x");
  const r = mount(Array.from({ length: 2_000 }, () => "x").join(" "));
  act(() => r.input.restoreChips([x]));
  expect(chips(r.draft())).toEqual([]);

  // Text inside a longer word never becomes the chip.
  const g = mount("See 13 comments");
  act(() => g.input.restoreChips([a]));
  expect(chips(g.draft())).toEqual([]);

  // A chip typed over the restored one replaces it, context and all.
  const h = mount("See 3 comments");
  act(() => h.input.restoreChips([a]));
  const b = notes("b2", "3 comments");
  act(() => {
    h.input.setSelectionRange(0, h.input.value.length);
    expect(h.input.insertChip(b)).toBe(true);
  });
  expect(chips(h.draft()).map((c) => c.token)).toEqual([b]);
});

it("writes a skill chip as `$name` and shows the name alone", () => {
  const skill: ComposerToken = {
    kind: "skill",
    id: "/example/skills/review/SKILL.md",
    label: "review",
    target: "a".repeat(64),
  };
  const f = mount("Use /re");
  act(() => {
    expect(f.input.insertToken(skill, { start: 4, end: 7 })).toBe(true);
  });
  expect(f.input).toHaveValue("Use $review ");
  expect(
    screen.getByRole("button", { name: "Skill review" }),
  ).toHaveTextContent(/^review$/);
  expect(chips(f.draft())).toEqual([{ token: skill, start: 4, end: 11 }]);
});

it("keeps a plugin's chips signable: inserts, updates and removes in place, refuses a duplicate or an overfull tag, and restores from a saved draft", () => {
  const plan = (id: string, context = "Ship it"): ComposerToken => ({
    kind: "plugin",
    id,
    label: `Plan ${id}`,
    owner: "example/plans",
    context,
  });
  const isPlan = (id: string) => (token: ComposerToken) =>
    token.kind === "plugin" && token.id === id;
  const f = mount("Review ", 40_000);
  act(() => {
    expect(f.input.insertChip(plan("a"))).toBe(true);
    // Same handler, before React renders: the editor itself sees the first.
    expect(f.input.insertChip(plan("a"))).toBe(false);
  });
  expect(f.input).toHaveValue("Review Plan a ");
  // Also when the selection covers the chip with that id.
  act(() => {
    f.input.setSelectionRange(3, f.input.value.length);
    expect(f.input.insertChip(plan("a"))).toBe(false);
  });
  expect(f.input).toHaveValue("Review Plan a ");
  act(() => {
    f.input.setSelectionRange(f.input.value.length, f.input.value.length);
    expect(
      f.input.updateChips(isPlan("a"), {
        ...plan("a", "Revised"),
        label: "Plan v2",
      }),
    ).toBe(true);
  });
  expect(f.input).toHaveValue("Review Plan v2 ");
  expect(chips(f.draft()).map(({ token }) => token)).toEqual([
    { ...plan("a", "Revised"), label: "Plan v2" },
  ]);
  const saved = mentionDraft(JSON.parse(JSON.stringify(f.draft())));
  f.view.unmount();
  const restored = mount(saved, 40_000);
  expect(restored.input).toHaveValue("Review Plan v2 ");
  // Each fits alone; the message's one chip tag holds 16 KB in all.
  const full = "x".repeat(4096);
  act(() => {
    expect(restored.input.insertChip(plan("b", full))).toBe(true);
    expect(restored.input.insertChip(plan("c", full))).toBe(true);
    expect(restored.input.insertChip(plan("d", full))).toBe(true);
    expect(restored.input.insertChip(plan("e", full))).toBe(false);
    expect(restored.input.updateChips(isPlan("a"), plan("a", full))).toBe(
      false,
    );
  });
  expect(chips(restored.draft())).toHaveLength(4);
  act(() => {
    expect(restored.input.removeChips(isPlan("a"))).toBe(true);
  });
  expect(chips(restored.draft()).map(({ token }) => token.id)).toEqual([
    "b",
    "c",
    "d",
  ]);
});

it("keeps a draft sendable whichever path adds the chip", () => {
  const chip = (id: string, context: string): ComposerToken => ({
    kind: "plugin",
    id,
    label: id,
    owner: "example/plans",
    context,
  });
  const f = mount("Use /no", 40_000);
  // Fill the 16 KB chip tag with plugin chips until no more fit.
  act(() => {
    let n = 0;
    while (f.input.insertChip(chip(`big${n}`, "x".repeat(4000)))) n++;
    while (f.input.insertChip(chip(`small${n}`, "x".repeat(40)))) n++;
  });
  const before = f.draft();
  // A folder completion goes through the same check, so it can't make the
  // draft unsendable.
  act(() => {
    expect(
      f.input.insertToken(
        { kind: "folder", id: `/example/${"n".repeat(400)}`, label: "notes" },
        { start: 4, end: 7 },
      ),
    ).toBe(false);
  });
  expect(f.draft()).toEqual(before);
  expect(() =>
    messageTokenTags(chips(f.draft()).map(({ token }) => token)),
  ).not.toThrow();
});

it("updates a plugin chip without rebuilding it, so its open details stay", () => {
  const chip: ComposerToken = {
    kind: "plugin",
    id: "c",
    label: "Plan",
    owner: "example/plans",
  };
  // Each drawn chip's own remove, as its open details would hold it.
  const removers: (() => boolean)[] = [];
  const f = mount("Review ", 16000, (token, _caret, remove) => {
    removers.push(remove);
    return token.label;
  });
  act(() => {
    expect(f.input.insertChip(chip)).toBe(true);
  });
  const before = f.input.querySelector('[data-source="Plan"]');
  expect(before).not.toBeNull();
  act(() => {
    expect(f.input.updateChips(() => true, { ...chip, label: "Plan v2" })).toBe(
      true,
    );
  });
  expect(f.input.querySelector('[data-source="Plan v2"]')).toBe(before);
  // Details kept open across the update still remove their chip, and a
  // remove kept past its chip never takes a new chip with the same id.
  const held = removers[0];
  act(() => {
    expect(held?.()).toBe(true);
    expect(f.input.insertChip(chip)).toBe(true);
  });
  act(() => {
    expect(held?.()).toBe(false);
  });
  expect(chips(f.draft()).map((item) => item.token)).toEqual([chip]);
});

it("keeps every chip's view when a selection passes over it", () => {
  const folder: ComposerToken = {
    kind: "folder",
    id: "/example/repos/notes",
    label: "notes",
  };
  const f = mount("Open @no now");
  act(() => {
    expect(f.input.insertToken(folder, { start: 5, end: 8 })).toBe(true);
  });
  const before = f.input.querySelector(`[data-source="${folder.id}"]`);
  expect(before).not.toBeNull();
  act(() => {
    f.input.setSelectionRange(0, f.input.value.length);
  });
  expect(f.input.querySelector(`[data-source="${folder.id}"]`)).toBe(before);
});

it("refuses a chip at the caret inside a code block", () => {
  const f = mount("x");
  act(() => {
    f.input.toggleFormat("code_block");
  });
  const before = f.draft();
  act(() => {
    expect(
      f.input.insertChip({
        kind: "plugin",
        id: "c",
        label: "Plan",
        owner: "example/plans",
      }),
    ).toBe(false);
  });
  expect(f.draft()).toEqual(before);
});

it("reports an update only when the editor keeps it", () => {
  const f = mount("", 30);
  const chip: ComposerToken = {
    kind: "plugin",
    id: "c",
    label: "a",
    owner: "example/plans",
  };
  act(() => {
    expect(f.input.insertChip(chip)).toBe(true);
  });
  // 21 characters of text, but more than 30 once its Markdown is escaped.
  act(() => {
    expect(
      f.input.updateChips(() => true, { ...chip, label: "*".repeat(20) }),
    ).toBe(false);
  });
  expect(chips(f.draft()).map(({ token }) => token)).toEqual([chip]);
});

it("refuses an unknown kind, a stale or literal range, and edits beyond the chip or length bounds", () => {
  const f = mount("`@no` @no", 18);
  const before = f.draft();
  const open = f.input.value.lastIndexOf("@no");
  act(() => {
    expect(
      f.input.insertToken(
        { kind: "project", id: "p", label: "Project" } as never,
        { start: open, end: open + 3 },
      ),
    ).toBe(false);
    // Inside inline code, the query is literal text.
    expect(f.input.insertToken(folder, { start: 1, end: 4 })).toBe(false);
    expect(
      f.input.insertToken(
        { ...folder, id: "/a-path-too-long-to-fit" },
        { start: open, end: open + 3 },
      ),
    ).toBe(false);
    expect(
      f.input.insertToken(
        { ...folder, id: "" },
        { start: open, end: open + 3 },
      ),
    ).toBe(false);
  });
  expect(f.draft()).toEqual(before);
  const many = mount(" ".repeat(33));
  act(() => {
    for (let i = 0; i < 32; i++)
      expect(
        many.input.insertToken(
          { ...folder, id: `/${i.toString(36)}` },
          { start: i * 3, end: i * 3 + 1 },
        ),
      ).toBe(true);
    expect(
      many.input.insertToken({ ...folder, id: "/w" }, { start: 96, end: 97 }),
    ).toBe(false);
  });
  expect(chips(many.draft())).toHaveLength(32);
});

it("copies a chip as its text, never as a link its text resembles", () => {
  const link = { ...folder, id: "https://example.com" };
  const f = mount("x");
  act(() => {
    f.input.insertToken(link, { start: 0, end: 1 });
  });
  const clipboard = composerClipboard(
    readComposerDocument(f.draft(), []),
    document,
  );
  expect(clipboard.text).toBe("https://example.com ");
  expect(clipboard.html).not.toContain("<a");
});

it("restores a chip only from chip data its snapshot keeps", () => {
  const token = (
    attrs: Readonly<{ source: string; [key: string]: unknown }>,
    rest: object[] = [],
  ) => ({
    text: attrs.source,
    recipients: [],
    document: {
      version: 1,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "token", attrs }, ...rest],
          },
        ],
      },
    },
  });
  const valid = mentionDraft(token({ source: folder.id, semantic: folder }));
  expect(chips(valid).map((span) => span.token)).toEqual([folder]);
  for (const attrs of [
    { source: folder.id, semantic: { ...folder, kind: "example.unknown" } },
    { source: "@other", semantic: folder },
    // The label is what the chip shows, not the text it stands for.
    { source: folder.label, semantic: folder },
    {
      source: folder.id,
      semantic: folder,
      recipient: { pubkey: "a".repeat(64), name: "notes" },
    },
    {
      source: folder.id,
      semantic: folder,
      resource: { uri: "buzz://channel/c", label: "@notes" },
    },
    {
      source: folder.id,
      semantic: folder,
      pending: { id: "p", name: "notes" },
    },
  ]) {
    expect(chips(mentionDraft(token(attrs)))).toEqual([]);
  }
  // A chip of a kind a newer build writes stays as its text, and the chips
  // this build knows still restore beside it.
  const newer = mentionDraft(
    token({ source: folder.id, semantic: folder }, [
      { type: "text", text: " " },
      {
        type: "token",
        attrs: {
          source: "**Launch**",
          semantic: {
            kind: "poll",
            id: "plan",
            label: "**Launch**",
            owner: "example/plans",
            context: "Ship it",
          },
        },
      },
    ]),
  );
  expect(newer.text).toBe(`${folder.id} **Launch**`);
  expect(chips(newer).map((span) => span.token)).toEqual([folder]);
  // It is still the literal text: the message doesn't make it bold.
  expect(composerMarkdown(newer)).toBe(`${folder.id} \\*\\*Launch\\*\\*`);
  // A supported chip in a snapshot rejected for another reason.
  expect(
    chips(
      mentionDraft(
        token({ source: folder.id, semantic: folder }, [{ type: "text" }]),
      ),
    ),
  ).toEqual([]);
  // Without chip data, the same rejection still restores the saved text alone.
  expect(mentionDraft(token({ source: "@notes" }, [{ type: "text" }]))).toEqual(
    { text: "@notes", recipients: [] },
  );
});
