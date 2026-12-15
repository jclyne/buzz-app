// @vitest-environment jsdom
import {
  createLocalAgentActivity,
  REPLY_CORRELATION_MS,
} from "../agents/local-activity";
import {
  Activity,
  Profiler,
  StrictMode,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ExpandedActivityGroupContext } from "./ActivityDisclosure";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex } from "nostr-tools/utils";
import "@testing-library/jest-dom/vitest";
import { stubAvatarBrowserApis } from "../agents/avatar-testing";
stubAvatarBrowserApis();
import { expect, it, onTestFinished, vi } from "vitest";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render as renderDom,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PREVIEW_REST_MS } from "../../shared/design-system/ui/hoverIntent";
import { MessageAttachments } from "./MessageAttachments";
import { messageCopyText } from "./message-copy";
import {
  SPRING_LOAD_DELAY_MS,
  SPRING_LOAD_GRACE_MS,
} from "./spring-loaded-drag";
import { serializeSelection } from "./selection-copy";
import { useShowingDraft } from "./draft-places";
import { markThreadRoot } from "./missing-thread-roots";
import { clearView, writeView } from "../../shared/view-state";
import {
  profileTarget,
  profileActivityViewTarget,
  profileTranscriptRequest,
  claimProfileTranscript,
  claimTranscriptFocus,
} from "../profiles/target";
import { renderToStaticMarkup } from "react-dom/server";
import { forwardBody, forwardTag } from "../relay/forwarded-message";
import { foldMessages } from "../relay/fold";
import { eventDto } from "../relay/events";
import { createProfileDirectory } from "../relay/profile-directory";
import {
  keypair,
  message,
  profile as profileEvent,
  signed,
  summary,
} from "../relay/testing";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import { ConversationPresentation } from "../conversation/ConversationPresentation";
import { createMediaSeek } from "./collapsed-media";
import { MessageRow } from "./MessageRow";
import { AgentResponsePreview } from "./AgentResponsePreview";
import { OpenPinnedMessagesContext } from "./use-pins";
import { ReportMessageProvider } from "./ReportMessageDialog";
import { MessageContextMenus } from "./MessageActionBar";
import {
  openSelectedMessageThread,
  registerMessageList,
  selectMessage,
} from "./message-selection";
import { ReplySummary } from "./ReplySummary";
import { setClockPreference } from "../../shared/clock-preference";
import {
  formatFullTimestamp,
  formatItemTimestamp,
} from "../../shared/datetime";
import { MessageManagement } from "./MessageManagement";
import type { Attachment, ChannelMessage, Profile } from "../relay/contracts";
import type {
  AttachmentRendererProps,
  CardSizes,
} from "../conversation/contracts";
import type { UnreadCapability, UnreadSnapshot } from "../relay/unread";
import { createRelaySession, type RelaySession } from "../relay/session";
import type { TypingEntry } from "../relay/typing";
import { LinkLabel } from "../../bundled/links/InlineLink";
import { attestedOwner } from "../agents/owner-attestation";

// Real verification, observed so tests can wait for its verdict.
vi.mock("../agents/owner-attestation", async (original) => {
  const actual = await original<typeof import("../agents/owner-attestation")>();
  return { ...actual, attestedOwner: vi.fn(actual.attestedOwner) };
});

/** Gives a masonry's box a real size: one jsdom measures as 0×0 lays nothing
 * out. Everything else measures 0×0, ranges too, which jsdom can't measure and
 * the media disclosure does once the box has a size. */
const measureMasonry = () => {
  const measure = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return this.matches("[data-photo-masonry]")
        ? new DOMRect(0, 0, 600, 240)
        : new DOMRect();
    });
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  onTestFinished(() => {
    measure.mockRestore();
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  });
};

const row: ChannelMessage = {
  id: "root",
  channelId: "channel",
  authorId: "author",
  content: "Root",
  createdAt: 1,
  mentions: [],
  participants: [],
  attachments: [],
  reactions: [],
  replyCount: 23,
};

it("discloses an automatic failure reply while keeping its original text available", () => {
  const content =
    "Sorry, I couldn’t complete this request. Please try again in a new thread, or try a different model.";
  const props = {
    row: {
      ...row,
      authorId: "d".repeat(64),
      content,
      notice: "execution-failure" as const,
    },
    profile: { name: "Spongebob", isAgent: true as const },
    media: () => undefined,
    onOpenLink: () => false,
    canOpenLink: () => true,
    day: false,
    retry: undefined,
  };
  try {
    const view = renderDom(<MessageRow {...props} />);
    const details = screen.getByRole("button", {
      name: "Show activity history: Spongebob: Couldn’t finish",
    });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(content)).not.toBeInTheDocument();
    fireEvent.click(details);
    expect(screen.getByText(content)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "View transcript" }),
    ).toBeVisible();
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(details).toHaveAccessibleName(
      "Collapse activity history: Spongebob: Couldn’t finish",
    );
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "false");
    view.rerender(
      <MessageRow
        {...props}
        row={{
          ...props.row,
          edited: true,
          content: "Here is the useful result.",
        }}
      />,
    );
    expect(screen.getByText("Here is the useful result.")).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: /activity history: Spongebob: Couldn’t finish/,
      }),
    ).not.toBeInTheDocument();
    view.rerender(<MessageRow {...props} row={{ ...row, content }} />);
    expect(screen.getByText(content)).toBeVisible();
  } finally {
    cleanup();
  }
});

it("keeps automatic failure explanations in the incoming agent frame for every request author", () => {
  const request = { ...row, id: "request", authorId: "viewer" };
  const props = {
    row: { ...row, notice: "execution-failure" as const },
    stoppedRequest: request,
    viewer: "viewer",
    profile: { name: "Spongebob", isAgent: true as const },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  try {
    const view = renderDom(<MessageRow {...props} />);
    const caption = () =>
      screen
        .getByRole("button", {
          name: "Show activity history: Spongebob: Couldn’t finish",
        })
        .closest("[data-message-notice]");
    expect(caption()).not.toHaveAttribute("data-viewer-message");
    expect(
      caption()?.closest("[data-agent-response-preview]"),
    ).toBeInTheDocument();
    view.rerender(
      <MessageRow
        {...props}
        stoppedRequest={{ ...request, authorId: "another-human" }}
      />,
    );
    expect(caption()).not.toHaveAttribute("data-viewer-message");
    view.rerender(<MessageRow {...props} stoppedRequest={undefined} />);
    expect(caption()).not.toHaveAttribute("data-viewer-message");
  } finally {
    cleanup();
  }
});

it.each([false, true])(
  "previews human and agent identities and preserves avatar navigation: %s",
  async (agentEnvelope) => {
    vi.useFakeTimers();
    const showPopover = HTMLElement.prototype.showPopover;
    HTMLElement.prototype.showPopover = function () {
      this.style.display = "block";
    };
    const authorId = "ab".repeat(32);
    const open = vi.fn(() => true);
    try {
      renderDom(
        <MessageRow
          row={{
            ...row,
            authorId,
            ...(agentEnvelope ? { agentEnvelope: true as const } : {}),
          }}
          profile={undefined}
          media={() => undefined}
          onOpenLink={open}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />,
      );
      const avatar = screen.getByRole("button", {
        name: `View ${authorId.slice(0, 10)} profile`,
      });
      expect(
        screen.queryByRole("dialog", { name: /profile preview/ }),
      ).toBeNull();
      fireEvent.mouseEnter(avatar);
      fireEvent.mouseMove(avatar, { movementX: 4 });
      await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS));
      const preview = screen.getByRole("dialog", {
        name: `${authorId.slice(0, 10)} profile preview`,
      });
      expect(preview).toHaveTextContent(authorId.slice(0, 10));
      expect(!!within(preview).queryByLabelText("Agent")).toBe(agentEnvelope);
      fireEvent.click(
        within(preview).getByRole("button", { name: "View profile" }),
      );
      expect(open).toHaveBeenCalledWith(
        profileTarget(authorId, { agent: agentEnvelope }),
        { rootId: "root" },
      );
      open.mockClear();
      fireEvent.click(avatar);
      expect(open).toHaveBeenCalledWith(
        profileTarget(authorId, { agent: agentEnvelope }),
        { rootId: "root" },
      );
    } finally {
      cleanup();
      if (showPopover) HTMLElement.prototype.showPopover = showPopover;
      else Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
      vi.useRealTimers();
    }
  },
);

it.each([
  { recognized: undefined, handled: true },
  { recognized: true, handled: false },
  { recognized: true, handled: true },
])(
  "opens images through an explicitly accepting host or the local viewer: %j",
  ({ recognized, handled }) => {
    const url = "https://relay.test/media/image.png";
    const open = vi.fn(() => handled);
    try {
      renderDom(
        <MessageRow
          row={{ ...row, attachments: [{ url, kind: "image" }] }}
          profile={undefined}
          media={() => url}
          onOpenLink={open}
          canOpenLink={recognized === undefined ? undefined : () => recognized}
          day={false}
          retry={undefined}
        />,
      );
      fireEvent.click(
        screen.getByRole("link", { name: "Open image attachment" }),
      );
      if (recognized)
        expect(open).toHaveBeenCalledWith(url, { rootId: row.id });
      else expect(open).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog") !== null).toBe(
        !recognized || !handled,
      );
    } finally {
      cleanup();
    }
  },
);

it("tells link handlers the thread a reply was opened from", () => {
  const open = vi.fn(() => true);
  const authorId = "ab".repeat(32);
  try {
    renderDom(
      <MessageRow
        row={{
          ...row,
          authorId,
          id: "reply",
          threadRootId: "thread",
          replyCount: 0,
        }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={open}
        canOpenLink={() => true}
        day={false}
        retry={undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: `View ${authorId.slice(0, 10)} profile`,
      }),
    );
    expect(open).toHaveBeenCalledWith(profileTarget(authorId), {
      rootId: "thread",
    });
  } finally {
    cleanup();
  }
});

it.each([
  { agentEnvelope: false, scheme: "nostr:npub1" },
  { agentEnvelope: true, scheme: "buzz:agent-profile:" },
])(
  "opens the author's profile from the byline name: %j",
  ({ agentEnvelope, scheme }) => {
    const authorId = "ab".repeat(32);
    const open = vi.fn(() => true);
    try {
      renderMessage({
        row: {
          ...row,
          authorId,
          ...(agentEnvelope ? { agentEnvelope: true as const } : {}),
        },
        profile: { name: "Mic" },
        onOpenLink: open,
        canOpenLink: () => true,
      });
      const name = screen.getByRole("button", { name: "Mic" });
      // Text with a role, so a selection can start on it; the avatar stays
      // the group's only tab stop.
      expect(name.tagName).toBe("SPAN");
      expect(name).toHaveAttribute("tabindex", "-1");
      expect(name).not.toHaveAttribute("data-profile-target");
      fireEvent.click(name);
      // Focused first, so closing the profile can return here.
      expect(name).toHaveFocus();
      const target = profileTarget(authorId, { agent: agentEnvelope });
      expect(target?.startsWith(scheme)).toBe(true);
      expect(open).toHaveBeenCalledExactlyOnceWith(target, { rootId: "root" });
    } finally {
      cleanup();
    }
  },
);

it("treats a click that selected the name as a selection, and opens from Enter or Space", () => {
  const open = vi.fn(() => true);
  try {
    renderMessage({
      row: { ...row, authorId: "ab".repeat(32) },
      profile: { name: "Mic" },
      onOpenLink: open,
      canOpenLink: () => true,
    });
    const name = screen.getByRole("button", { name: "Mic" });
    const selection = document.getSelection();
    if (!selection) throw new Error("jsdom selection missing");
    // A double-click or drag leaves the name selected when the click lands.
    selection.selectAllChildren(name);
    fireEvent.click(name);
    expect(open).not.toHaveBeenCalled();
    selection.removeAllRanges();
    fireEvent.click(name);
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(name, { key: "a" });
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(name, { key: "Enter" });
    // Space must not also scroll the timeline: the default is cancelled.
    expect(fireEvent.keyDown(name, { key: " " })).toBe(false);
    expect(open).toHaveBeenCalledTimes(3);
  } finally {
    cleanup();
  }
});

it("keeps the byline name plain where profiles cannot open or the byline is screen-reader only", () => {
  const props = {
    row: { ...row, authorId: "ab".repeat(32) },
    profile: { name: "Mic" },
    canOpenLink: () => true,
  };
  try {
    const { rerender } = renderMessage({
      ...props,
      canOpenLink: () => false,
    });
    expect(screen.getByText("Mic").closest('[role="button"]')).toBeNull();
    rerender(
      <MessageRow
        {...props}
        media={() => undefined}
        onOpenLink={() => true}
        day={false}
        retry={undefined}
        stackPrevious
      />,
    );
    // A continuation omits the group avatar and keeps its byline as text only.
    expect(
      screen.queryByRole("button", { name: "View Mic profile" }),
    ).toBeNull();
    const name = screen.getByText("Mic");
    expect(name.closest(".sr-only")).toBeInTheDocument();
    expect(name.closest('[role="button"]')).toBeNull();
  } finally {
    cleanup();
  }
});

it("keeps plain agent presence without avatar activity, and omits human presence from messages", () => {
  const agentRow = { ...row, authorId: "a".repeat(64) };
  const subscribe = vi.fn(() => () => {});
  const status = vi.fn<() => "online" | "unknown">(() => "online");
  const channels = { channels: [], status: "ready" };
  let working = false;
  const activityListeners = new Set<() => void>();
  const session = {
    agentActivity: {
      snapshot: () => ({
        turns: working
          ? [
              {
                agent: agentRow.authorId,
                channelId: row.channelId,
                state: "working",
              },
            ]
          : [],
        typing: [],
      }),
      subscribe: (listener: () => void) => {
        activityListeners.add(listener);
        return () => {
          activityListeners.delete(listener);
        };
      },
    },
    presence: { subscribe, status, limited: () => false },
    messages: { report: undefined },
    channels: {
      subscribeList: () => () => {},
      list: () => channels,
    },
  } as unknown as RelaySession;
  const show = (agent: boolean) =>
    renderToStaticMarkup(
      <MessageRow
        row={agentRow}
        agentPubkeys={agent ? new Set([agentRow.authorId]) : undefined}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
  const agent = show(true);
  expect(agent).not.toContain("agent-motion-avatar");
  expect(agent).toContain('data-status="online"');
  expect(agent).toContain('data-avatar-shape="squircle"');
  expect(agent).toContain('aria-label="Agent, online"');
  const human = show(false);
  expect(human).not.toContain('data-status="online"');
  expect(human).not.toContain("data-compact");
  const props = {
    row: agentRow,
    session,
    profile: undefined,
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const mounted = renderDom(
    <MessageRow {...props} agentPubkeys={new Set([agentRow.authorId])} />,
  );
  expect(subscribe).toHaveBeenCalledWith(
    agentRow.authorId,
    expect.any(Function),
    false,
  );
  mounted.rerender(
    <MessageRow
      {...props}
      agentPubkeys={new Set([agentRow.authorId])}
      canOpenLink={() => true}
    />,
  );
  expect(
    screen.getByRole("button", { name: "View aaaaaaaaaa profile" }),
  ).toHaveAccessibleDescription(/^Presence: online\s*$/);
  act(() => {
    working = true;
    for (const listener of activityListeners) listener();
  });
  expect(
    screen.getByRole("button", { name: "View aaaaaaaaaa profile" }),
  ).toHaveAccessibleDescription("Presence: online");
  expect(document.querySelector(".agent-motion-avatar")).toBeNull();
  expect(document.querySelector('[data-status="online"]')).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^View activity$/ }),
  ).not.toBeInTheDocument();
  act(() => {
    working = false;
    for (const listener of activityListeners) listener();
  });
  expect(
    screen.getByRole("button", { name: "View aaaaaaaaaa profile" }),
  ).toHaveAccessibleDescription(/^Presence: online\s*$/);
  mounted.unmount();
  status.mockReturnValue("unknown");
  const unknown = renderDom(<MessageRow {...props} canOpenLink={() => true} />);
  expect(
    screen.getByRole("button", { name: "View aaaaaaaaaa profile" }),
  ).not.toHaveAccessibleDescription();
  unknown.unmount();
  subscribe.mockClear();
  renderDom(<MessageRow {...props} />);
  expect(subscribe).not.toHaveBeenCalled();
  cleanup();
});
it.each(["bare", "angle", "markdown", "escaped"] as const)(
  "renders link contributions inside message prose, preserving punctuation and plain-link fallback (%s)",
  (format) => {
    const url = "https://github.com/block/buzz/issues/1234";
    const label =
      format === "markdown" || format === "escaped" ? "Repository" : url;
    const content = {
      bare: url,
      angle: `<${url}>`,
      markdown: `[Repository](${url})`,
      escaped: `[Repository]\\([${url}](${url}))`,
    }[format];
    const entry = {
      id: "link",
      title: "Link",
      key: "buzz.links/link",
      pluginId: "buzz.links",
      revision: "one",
      matches: () => true,
      component: ({ url }: { url: string }) => <LinkLabel href={url} />,
    };
    const render = (enabled: boolean) =>
      renderToStaticMarkup(
        <MessageRow
          row={{
            ...row,
            content: `Before ${content}. After`,
            replyCount: 0,
          }}
          profile={undefined}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
          extensions={{
            tools: { snapshot: () => [], subscribe: () => () => {} },
            inline: { snapshot: () => [], subscribe: () => () => {} },
            links: {
              snapshot: () => (enabled ? [entry] : []),
              subscribe: () => () => {},
            },
          }}
        />,
      );
    const enabled = render(true);
    expect(enabled).toContain(`href="${url}"`);
    expect(enabled).toContain('data-link-kind="github"');
    const container = document.createElement("div");
    container.innerHTML = enabled;
    expect(container.textContent).toContain(`Before ${label}. After`);
    expect(enabled).not.toContain("&lt;");
    expect(enabled).not.toContain("&gt;");
    expect(render(false)).not.toContain("data-link-kind");
    expect(render(false)).toContain(`>${label}</a>`);
  },
);

it.each([
  ["😀 🙏 👏", [], true],
  ["😀".repeat(40), [], true],
  [
    ":party: ".repeat(24),
    [{ shortcode: "party", url: "https://emoji.test/party.png" }],
    true,
  ],
  ["😀 🙏 👏 😄 hello", [], false],
  [":unknown: 😀", [], false],
  ["  \n  ", [], false],
] as const)(
  "keeps emoji-only message size independent of count: %s",
  (content, emoji, large) => {
    const html = renderToStaticMarkup(
      <MessageRow
        row={{ ...row, content, emoji }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    expect(html.includes('data-single-emoji="true"')).toBe(large);
    expect(html.includes('data-emoji-only="true"')).toBe(large);
  },
);
function render(
  patch: Partial<UnreadSnapshot>,
  replies = 23,
  clickable = true,
  threadRootId?: string,
) {
  const snapshot = vi.fn(() => ({
    observedCount: null,
    manual: "none",
    ...patch,
  }));
  const unread = { snapshot } as unknown as UnreadCapability;
  const html = renderToStaticMarkup(
    <MessageRow
      row={{ ...row, replyCount: replies, threadRootId }}
      unread={unread}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      onOpenThread={clickable ? () => {} : undefined}
    />,
  );
  return { html, snapshot };
}
it("renders the signed whole-thread total rather than only direct replies", () => {
  const author = keypair(),
    relay = keypair();
  const root = message(author, "channel", "Root", 1);
  const [folded] = foldMessages("channel", relay.pubkey, [
    root,
    summary(relay, "channel", root.id, {
      reply_count: 1,
      descendant_count: 3,
      participants: [author.pubkey],
    }),
  ]);
  if (!folded) throw new Error("Missing root");
  const html = renderToStaticMarkup(
    <MessageRow
      row={folded}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      onOpenThread={() => {}}
    />,
  );
  expect(html).toContain('aria-label="View thread: 3 replies"');
  expect(html).toContain("3 replies</span>");
});
it("draws the matching gutter mark's badge on a thread-title line", () => {
  const title = {
    ...row,
    content: "Fix the login test",
    threadTitle: true as const,
  };
  const none = [] as const;
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const TaskBadge = () => <svg data-testid="task-badge" />;
  const marks = [
    {
      id: "task",
      key: "example/task",
      pluginId: "example",
      revision: "one",
      title: "Task",
      matches: (message: { content: string }) =>
        message.content === "Fix the login test",
      badge: TaskBadge,
    },
  ];
  const extensions = {
    inline: empty,
    tools: empty,
    gutterMarks: { snapshot: () => marks, subscribe: () => () => {} },
  };
  const props = {
    profile: { name: "Alex" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    onOpenThread: () => {},
    extensions,
  };
  try {
    const { rerender } = renderDom(<MessageRow row={title} {...props} />);
    expect(screen.getByTestId("task-badge")).toBeInTheDocument();
    // The line is named for the mark's kind.
    expect(
      screen.getByRole("button", {
        name: /^Task by Alex: Fix the login test, /,
      }),
    ).toBeInTheDocument();
    // A title no mark claims keeps the thread badge and name.
    rerender(
      <MessageRow row={{ ...title, content: "Another title" }} {...props} />,
    );
    expect(screen.queryByTestId("task-badge")).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Thread by Alex: Another title, / }),
    ).toBeInTheDocument();
  } finally {
    cleanup();
  }
});
it("draws a thread-title root as one line that opens its thread, and in full in the thread", async () => {
  const open = vi.fn();
  const title = {
    ...row,
    content: "Fix the login test",
    threadTitle: true as const,
  };
  const props = {
    profile: { name: "Alex" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    onOpenThread: open,
  };
  try {
    const { rerender } = renderDom(<MessageRow row={title} {...props} />);
    await userEvent.click(
      screen.getByRole("button", {
        name: /^Thread by Alex: Fix the login test, /,
      }),
    );
    expect(open).toHaveBeenCalledWith("root", "root");
    // The thread's own summary stays its control, with its reply count.
    expect(
      screen.getByRole("button", { name: "View thread: 23 replies" }),
    ).toBeInTheDocument();
    // A title tap the owner routes elsewhere leaves the summary on the thread.
    open.mockClear();
    const openTitle = vi.fn();
    rerender(<MessageRow row={title} {...props} onOpenTitle={openTitle} />);
    await userEvent.click(
      screen.getByRole("button", {
        name: /^Thread by Alex: Fix the login test, /,
      }),
    );
    expect(openTitle).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "View thread: 23 replies" }),
    );
    expect(open).toHaveBeenCalledWith("root", "root");
    expect(openTitle).toHaveBeenCalledOnce();
    rerender(<MessageRow row={title} {...props} layout="thread" />);
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    expect(screen.getByText("Fix the login test")).toBeInTheDocument();
    // A failed send keeps its full row, so its Retry stays in the timeline.
    rerender(<MessageRow row={{ ...title, delivery: "failed" }} {...props} />);
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    // An agents-only title keeps its line; a details post keeps its brief.
    rerender(<MessageRow row={{ ...title, audience: "agents" }} {...props} />);
    expect(
      screen.getByRole("button", { name: /^Thread by Alex: / }),
    ).toBeInTheDocument();
    rerender(<MessageRow row={{ ...title, audience: "details" }} {...props} />);
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    // A Send to channel copy keeps its full row, which opens its source thread.
    rerender(
      <MessageRow
        row={{ ...title, sentFromThread: { rootId: "source" } }}
        {...props}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
  } finally {
    cleanup();
  }
});
it("lets a plugin action placed open claim a thread title's tap, and shows it at its fallback elsewhere", async () => {
  const openThread = vi.fn();
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const owner = createRelaySession(null);
  const session = owner.session;
  const id = "ab".repeat(32);
  const opener = (id: string, matches: boolean) => ({
    id,
    title: "Go to task",
    key: `test.plugin/${id}`,
    pluginId: "test.plugin",
    revision: "one",
    placement: "open" as const,
    openFallback: "toolbar" as "toolbar" | "menuItem",
    matches: () => matches,
    component: ({ close }: { close(): void }) => (
      <button type="button" onClick={close}>
        task opened
      </button>
    ),
  });
  const title = {
    ...row,
    id,
    content: "Fix the login test",
    threadTitle: true as const,
  };
  const draw = (
    actions: (ReturnType<typeof opener> & { order?: number })[],
    shown: ChannelMessage = title,
    layout: "timeline" | "thread" = "timeline",
  ) => (
    <MessageRow
      row={shown}
      layout={layout}
      session={session}
      profile={{ name: "Alex" }}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      onOpenThread={openThread}
      extensions={{
        tools: empty,
        inline: empty,
        actions: { snapshot: () => actions, subscribe: () => () => {} },
      }}
    />
  );
  try {
    const { rerender } = renderDom(draw([opener("open-task", true)]));
    const line = screen.getByRole("button", {
      name: /^Go to task: Thread by Alex: Fix the login test, /,
    });
    line.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("task opened")).toBeInTheDocument();
    expect(openThread).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("task opened"));
    // The line's tap is the open action's only place there: its toolbar
    // fallback and the menu leave it out.
    expect(screen.queryByRole("button", { name: "Go to task" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Go to task" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await userEvent.click(
      screen.getByRole("button", { name: "View thread: 23 replies" }),
    );
    expect(openThread).toHaveBeenLastCalledWith(id, id);
    // A second open action loses the claim by order, so it shows at its
    // menu fallback while the first keeps the tap.
    const second = {
      ...opener("unarchive", true),
      title: "Unarchive task",
      order: 1,
      openFallback: "menuItem" as const,
    };
    rerender(draw([second, opener("open-task", true)]));
    expect(
      screen.getByRole("button", { name: /^Go to task: Thread by Alex/ }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Unarchive task" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Go to task" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    // A title in full in its thread, and a reply, claim no tap, so the
    // action shows at its fallback.
    rerender(draw([opener("open-task", true)], title, "thread"));
    await userEvent.click(screen.getByRole("button", { name: "Go to task" }));
    await userEvent.click(await screen.findByText("task opened"));
    const reply = { ...row, id: "cd".repeat(32), threadRootId: id };
    rerender(draw([opener("open-task", true)], reply, "thread"));
    expect(screen.getByRole("button", { name: "Go to task" })).toBeVisible();
    // A claim that stopped matching since the row drew opens the thread.
    openThread.mockClear();
    let current = true;
    const stale = { ...opener("open-task", true), matches: () => current };
    rerender(draw([stale]));
    current = false;
    await userEvent.click(
      screen.getByRole("button", { name: /^Go to task: Thread by Alex/ }),
    );
    expect(openThread).toHaveBeenCalledWith(id, id);
    expect(screen.queryByText("task opened")).toBeNull();
    // Without a matching claim, the line opens the thread as before.
    openThread.mockClear();
    rerender(draw([opener("open-task", false)]));
    await userEvent.click(
      screen.getByRole("button", {
        name: /^Thread by Alex: Fix the login test, /,
      }),
    );
    expect(openThread).toHaveBeenCalledWith(id, id);
    expect(screen.queryByText("task opened")).toBeNull();
  } finally {
    cleanup();
    owner.dispose();
  }
});
it("leaves the title's author out of its line's repliers, but not a message's", () => {
  const props = {
    profile: { name: "Alex" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    onOpenThread: () => {},
  };
  const repliers = (container: HTMLElement) =>
    [...container.querySelectorAll("[data-thread-summary] [title]")].map((e) =>
      e.getAttribute("title"),
    );
  const replied = { ...row, participants: ["author", "agent"] };
  try {
    const { container, rerender } = renderDom(
      <MessageRow
        row={{ ...replied, content: "Fix the login test", threadTitle: true }}
        {...props}
      />,
    );
    expect(repliers(container)).toEqual(["agent"]);
    rerender(<MessageRow row={replied} {...props} />);
    expect(repliers(container)).toEqual(["agent", "author"]);
  } finally {
    cleanup();
  }
});
it("draws a thread title's inline content, such as custom emoji, on its line", () => {
  const empty: never[] = [];
  const emoji = [
    {
      key: "emoji:custom",
      pluginId: "emoji",
      revision: "1",
      id: "custom",
      title: "Custom emoji",
      matches: ({ text }: { text: string }) =>
        [...text.matchAll(/:ship:/g)].map((match) => ({
          start: match.index,
          end: match.index + match[0].length,
        })),
      component: ({ text }: { text: string }) => (
        <img alt={text} src="https://relay.test/ship.png" />
      ),
    },
  ];
  try {
    renderDom(
      <MessageRow
        row={{ ...row, content: ":ship: the fix", threadTitle: true }}
        profile={{ name: "Alex" }}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        onOpenThread={() => {}}
        extensions={{
          tools: { snapshot: () => empty, subscribe: () => () => {} },
          inline: { snapshot: () => emoji, subscribe: () => () => {} },
        }}
      />,
    );
    const line = screen.getByRole("button", {
      name: /^Thread by Alex: :ship: the fix, /,
    }).parentElement;
    expect(line?.querySelector('img[alt=":ship:"]')).not.toBeNull();
    expect(line?.textContent).toContain(" the fix");
  } finally {
    cleanup();
  }
});
it("keeps a thread title's spoilers hidden, and the full row when it holds more than a title", () => {
  const subscribe = () => () => {};
  const empty: never[] = [];
  const title = { ...row, threadTitle: true as const };
  const props = {
    profile: { name: "Alex" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    onOpenThread: () => {},
  };
  try {
    const { rerender } = renderDom(
      <MessageRow
        row={{ ...title, content: "Release details ||surprise||" }}
        {...props}
      />,
    );
    const line = screen.getByRole("button", {
      name: /^Thread by Alex: Release details \[Spoiler\], /,
    }).parentElement;
    expect(line?.textContent).toContain("Release details [Spoiler]");
    expect(line?.textContent).not.toContain("surprise");
    // An edit that adds a body shows the whole message.
    rerender(
      <MessageRow
        row={{ ...title, content: "Release\n\nThe details", edited: true }}
        {...props}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    expect(screen.getByText("The details")).toBeInTheDocument();
    // A claim made in an edit covers the whole body, flattened onto the line.
    rerender(
      <MessageRow
        row={{
          ...title,
          threadTitleFromEdit: true,
          content: "Release\n\nThe details",
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: Release The details, /,
      }),
    ).toBeInTheDocument();
    // A message renderer that claims the root keeps its card.
    const cards = [
      {
        key: "card:release",
        pluginId: "card",
        revision: "1",
        id: "release",
        title: "Release card",
        matches: () => true,
        component: () => <p>Release card body</p>,
      },
    ];
    rerender(
      <MessageRow
        row={{ ...title, content: "Release" }}
        {...props}
        extensions={{
          tools: { snapshot: () => empty, subscribe },
          inline: { snapshot: () => empty, subscribe },
          messages: { snapshot: () => cards, subscribe },
        }}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    expect(screen.getByText("Release card body")).toBeInTheDocument();
  } finally {
    cleanup();
  }
});
it("shows attachment-bearing and file-only thread titles safely, and opens their full thread with files intact", async () => {
  const empty: never[] = [];
  const emoji = [
    {
      key: "emoji:custom",
      pluginId: "emoji",
      revision: "1",
      id: "custom",
      title: "Custom emoji",
      matches: ({ text }: { text: string }) =>
        [...text.matchAll(/:ship:/g)].map((match) => ({
          start: match.index,
          end: match.index + match[0].length,
        })),
      component: ({ text }: { text: string }) => (
        <img alt={text} src="https://relay.test/ship.png" />
      ),
    },
  ];
  const extensions = {
    tools: { snapshot: () => empty, subscribe: () => () => {} },
    inline: { snapshot: () => emoji, subscribe: () => () => {} },
  };
  const open = vi.fn();
  const shot = {
    url: "https://relay.test/media/shot.png",
    kind: "image" as const,
    mime: "image/png",
    name: "shot.png",
    dimensions: { width: 320, height: 180 },
  };
  const pdf = {
    url: "https://relay.test/media/report.pdf",
    kind: "file" as const,
    mime: "application/pdf",
    name: "report.pdf",
    size: 2048,
  };
  const props = {
    profile: { name: "Alex" },
    media: (url: string) => url,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    onOpenThread: open,
    extensions,
  };
  const base = {
    ...row,
    threadTitle: true as const,
    threadTitleFromEdit: true as const,
  };
  try {
    // Text + single screenshot keeps inline emoji, announces attachment count,
    // and opens the full thread with the screenshot intact.
    const { rerender } = renderDom(
      <MessageRow
        row={{
          ...base,
          content: ":ship: Release screenshot",
          sourceContent:
            ":ship: Release screenshot\n\n![shot.png](<https://relay.test/media/shot.png>)",
          attachments: [shot],
        }}
        {...props}
      />,
    );
    const single = screen.getByRole("button", {
      name: /^Thread by Alex: :ship: Release screenshot, 1 attachment, /,
    });
    expect(
      single.parentElement?.querySelector('img[alt=":ship:"]'),
    ).not.toBeNull();
    await userEvent.click(single);
    expect(open).toHaveBeenCalledWith("root", "root");
    // Full thread view shows the root message and its screenshot.
    rerender(
      <MessageRow
        row={{
          ...base,
          content: ":ship: Release screenshot",
          sourceContent:
            ":ship: Release screenshot\n\n![shot.png](<https://relay.test/media/shot.png>)",
          attachments: [shot],
        }}
        {...props}
        layout="thread"
      />,
    );
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open image attachment" }),
    ).toBeInTheDocument();

    // Multiple files with text announce count.
    rerender(
      <MessageRow
        row={{
          ...base,
          content: "Release bundle",
          sourceContent:
            "Release bundle\n\n![shot.png](<https://relay.test/media/shot.png>)\n\n[report.pdf](<https://relay.test/media/report.pdf>)",
          attachments: [shot, pdf],
        }}
        {...props}
      />,
    );
    const multi = screen.getByRole("button", {
      name: /^Thread by Alex: Release bundle, 2 attachments, /,
    });
    expect(multi.parentElement?.textContent).toContain("2");

    // File-only single named attachment uses its sanitized name as plain text,
    // announces one attachment, and never runs inline renderers on the filename.
    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent: "[file](<https://relay.test/media/report.pdf>)",
          attachments: [{ ...pdf, name: ":ship:\u202e\nreport.pdf" }],
        }}
        {...props}
      />,
    );
    const namedFile = screen.getByRole("button", {
      name: /^Thread by Alex: :ship: report\.pdf, 1 attachment, /,
    });
    expect(
      namedFile.parentElement?.querySelector('img[alt=":ship:"]'),
    ).toBeNull();

    // An extensionless filename still announces one attachment so it does not
    // sound like an ordinary text title.
    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent: "[Release notes](<https://relay.test/media/notes>)",
          attachments: [{ ...pdf, name: "Release notes" }],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: Release notes, 1 attachment, /,
      }),
    ).toBeInTheDocument();

    // File-only unnamed image, voice note, multiple images, and mixed files
    // do not repeat an attachment notice in their button name.
    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent: "![image](<https://relay.test/media/a.png>)",
          attachments: [
            { url: "https://relay.test/media/a.png", kind: "image" },
          ],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: Image, (?!.*attachment)/,
      }),
    ).toBeInTheDocument();

    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent: "[Voice note](<https://relay.test/media/voice.m4a>)",
          attachments: [
            {
              url: "https://relay.test/media/voice.m4a",
              kind: "audio",
              voiceNote: true,
              name: "voice-note-123.m4a",
            },
          ],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: Voice note, (?!.*attachment)/,
      }),
    ).toBeInTheDocument();

    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent:
            "![a](<https://relay.test/media/a.png>)\n![b](<https://relay.test/media/b.png>)",
          attachments: [
            shot,
            { ...shot, url: "https://relay.test/media/b.png", name: "b.png" },
          ],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: 2 images, (?!.*attachment)/,
      }),
    ).toBeInTheDocument();

    rerender(
      <MessageRow
        row={{
          ...base,
          content: "",
          sourceContent:
            "![a](<https://relay.test/media/a.png>)\n[r](<https://relay.test/media/report.pdf>)",
          attachments: [shot, pdf],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: 2 attachments, (?!.*attachment)/,
      }),
    ).toBeInTheDocument();

    // Original claim with single-line text + attachment collapses; multi-line
    // text + attachment on an original claim stays expanded.
    rerender(
      <MessageRow
        row={{
          ...row,
          threadTitle: true,
          content: "One line",
          sourceContent:
            "One line\n\n![shot.png](<https://relay.test/media/shot.png>)",
          attachments: [shot],
        }}
        {...props}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Alex: One line, 1 attachment, /,
      }),
    ).toBeInTheDocument();

    rerender(
      <MessageRow
        row={{
          ...row,
          threadTitle: true,
          content: "First line\nSecond line",
          sourceContent:
            "First line\nSecond line\n\n![shot.png](<https://relay.test/media/shot.png>)",
          attachments: [shot],
        }}
        {...props}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Thread by/ })).toBeNull();
  } finally {
    cleanup();
  }
});
it("keeps a thread title's Reply, reactions and accessories on its line, and summary accessories after a full row's summary", async () => {
  const subscribe = () => () => {};
  const channels = { channels: [], status: "ready" };
  const noTyping: never[] = [];
  const catalog = { entries: [] };
  const profiles = new Map();
  const library = { identities: [] };
  const session = {
    channels: { list: () => channels, subscribeList: subscribe },
    messages: {},
    emoji: { snapshot: () => catalog, subscribe },
    profiles: { snapshot: () => profiles, subscribe },
    agentChoices: { snapshot: () => library, subscribe },
    typing: { snapshot: () => noTyping, subscribe },
  } as unknown as RelaySession;
  const noEntries: never[] = [];
  const empty = { snapshot: () => noEntries, subscribe };
  const entries = [
    {
      id: "summary",
      key: "test:summary",
      pluginId: "test",
      revision: "1",
      title: "Activity summary",
      placement: "message" as const,
      decoratesMessageSummary: true,
      component: (
        props: import("../conversation/contracts").ComposerAccessoryProps,
      ) => <span data-decorated="">{props.renderMessageSummary?.()}</span>,
    },
    {
      id: "activity",
      key: "test:activity",
      pluginId: "test",
      revision: "1",
      title: "Agent activity",
      placement: "response" as const,
      component: () => <button type="button">Stop</button>,
    },
    // Two unrelated owners share the summary line; neither excludes the other.
    ...[
      ["reminder", "Remind me", 2],
      ["minimize", "Minimize", 1],
    ].map(([id, label, order]) => ({
      id: id as string,
      key: `test:${id}`,
      pluginId: "test",
      revision: "1",
      title: label as string,
      order: order as number,
      placement: "summary" as const,
      component: (
        props: import("../conversation/contracts").ComposerAccessoryProps,
      ) =>
        props.message ? (
          <button type="button" onClick={() => props.openThread?.()}>
            {label}
          </button>
        ) : null,
    })),
  ];
  const open = vi.fn();
  const full = {
    ...row,
    content: "Fix the login test",
    reactions: [{ content: "👍", events: [{ id: "r1", authorId: "juno" }] }],
  };
  const titled = { ...full, threadTitle: true as const };
  const props = {
    session,
    scope: "test",
    onOpenThread: open,
    extensions: {
      inline: empty,
      links: empty,
      messages: empty,
      tools: empty,
      accessories: { snapshot: () => entries, subscribe },
    },
  };
  const view = renderMessage({
    row: titled,
    profile: { name: "Alex" },
    ...props,
  });
  try {
    const line = screen.getByRole("button", {
      name: /^Thread by Alex: Fix the login test, /,
    });
    const entry = line.closest<HTMLElement>("[data-message-id]");
    // Keyboard reply (t, Right Arrow) uses the row's own Reply control.
    const reply = screen.getByRole("button", { name: "Reply" });
    expect(reply.closest('[role="group"]')).not.toBeNull();
    fireEvent.click(reply);
    expect(open).toHaveBeenCalledWith("root", "root", "reply");
    // The decorated summary and the message's work stay on the line.
    expect(
      entry?.querySelector("[data-decorated] [data-thread-summary]"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(entry?.querySelector("[data-message-reactions]")).not.toBeNull();
    // A one-line title has no summary line for summary accessories.
    expect(screen.queryByRole("button", { name: "Remind me" })).toBeNull();

    view.rerender(
      <MessageRow
        row={full}
        profile={{ name: "Alex" }}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        {...props}
      />,
    );
    const summary = screen.getByRole("button", { name: /^View thread: 23/ });
    const summaryLine = summary.closest<HTMLElement>("[data-summary-line]");
    // The decorator still wraps the line; accessories follow the summary.
    expect(summaryLine?.closest("[data-decorated]")).not.toBeNull();
    expect(
      [...(summaryLine?.querySelectorAll("button") ?? [])].map(
        (button) => button.textContent,
      ),
    ).toEqual([summary.textContent, "Minimize", "Remind me"]);
    open.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
    expect(open).toHaveBeenCalledWith("root", "root");
    // When the summary leaves, a focused accessory hands focus to the menu.
    screen.getByRole("button", { name: "Remind me" }).focus();
    view.rerender(
      <MessageRow
        row={{ ...full, replyCount: 0 }}
        profile={{ name: "Alex" }}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        {...props}
      />,
    );
    expect(screen.queryByRole("button", { name: "Remind me" })).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "More message actions" }),
      ).toHaveFocus(),
    );
  } finally {
    view.unmount();
  }
});
it("selects this thread, adds an accessible unread cue and preserves the total reply count", () => {
  const { html, snapshot } = render({ observedCount: 2 });
  expect(snapshot).toHaveBeenCalledExactlyOnceWith({
    kind: "thread",
    channelId: "channel",
    rootId: "root",
  });
  expect(html).toContain(
    'aria-label="View thread: 23 replies. Observed unread replies. Not an exact total."',
  );
  expect(html).toContain(
    'aria-hidden="true" title="Observed unread replies. Not an exact total."',
  );
  expect(html).toContain("23 replies</span>");
});
it.each([null, 0])(
  "omits the dot for %s observed replies, not a fabricated unread total",
  (observedCount) => {
    const { html } = render({ observedCount });
    expect(html).toContain('aria-label="View thread: 23 replies"');
    expect(html).not.toContain("title=");
  },
);
it("describes local manual intent and stale evidence honestly", () => {
  expect(render({ manual: "local-only", observedCount: 0 }).html).toContain(
    "Thread marked unread on this device only",
  );
  expect(render({ manual: "remote", observedCount: 0 }).html).toContain(
    "Thread marked unread",
  );
  expect(render({ observedCount: 1, freshness: "stale" }).html).toContain(
    "Observed unread replies; may be out of date",
  );
});
it("does not select unread for rows without a thread button", () => {
  expect(render({}, 0).snapshot).not.toHaveBeenCalled();
  expect(render({}, 23, false).snapshot).not.toHaveBeenCalled();
});

it("selects the opening root for a broadcast reply instead of its own row ID", () => {
  const { snapshot } = render({ observedCount: 1 }, 23, true, "original-root");
  expect(snapshot).toHaveBeenCalledExactlyOnceWith({
    kind: "thread",
    channelId: "channel",
    rootId: "original-root",
  });
});

it("updates visible identity, mention, forward, and activity state for referenced people across list profile updates", async () => {
  const validAuthor = "a".repeat(64);
  const recipient = "b".repeat(64);
  const stranger = "c".repeat(64);
  const linked = "d".repeat(64);
  const quoted = "e".repeat(64);
  const linkedTarget = profileTarget(linked) as string;
  const media = () => undefined;
  const openLink = () => false;
  const canOpenLink = () => true;
  const mic: Profile = {
    name: "Mic Canonical",
    verified: {
      displayName: "Mic Canonical",
      username: "mic",
      issuerLabel: "Relay",
      verifiedAt: 1,
      status: "checked",
      multipleIssuers: false,
    },
  };
  const avery: Profile = { name: "Avery" };

  // 1. Mentioned person, explicit profile link, signed handle ambiguity, and
  // isolated agentPubkeys change (reusing the exact same profiles Map).
  const richRow: ChannelMessage = {
    ...row,
    authorId: validAuthor,
    content: `Hello @mic and [Linked](${linkedTarget})`,
    mentions: [recipient],
  };
  const authorProfile: Profile = { name: "Author" };
  const richReferences = {
    names: {
      resolve: (pubkey: string, fallback: string) =>
        pubkey === recipient ? "Mic Canonical" : fallback,
      subscribe: () => () => {},
      snapshot: () => 0,
    },
  } as unknown as RelaySession;
  const drawRich = (
    profiles: ReadonlyMap<string, Profile>,
    agents: ReadonlySet<string>,
  ) => (
    <MessageRow
      row={richRow}
      profile={authorProfile}
      participantProfiles={profiles}
      agentPubkeys={agents}
      references={richReferences}
      media={media}
      onOpenLink={openLink}
      canOpenLink={canOpenLink}
      day={false}
      retry={undefined}
    />
  );
  const stableAgents = new Set<string>([stranger]);
  const initialProfiles = new Map<string, Profile>([[recipient, mic]]);
  const view = renderDom(drawRich(initialProfiles, stableAgents));
  // Unique verified handle renders as written ("mic").
  expect(
    view.container.querySelector('[data-mention-name="mic"]'),
  ).not.toBeNull();
  // Loading an unrelated person leaves the unique handle intact.
  view.rerender(
    drawRich(
      new Map([
        [recipient, mic],
        [stranger, avery],
      ]),
      stableAgents,
    ),
  );
  expect(
    view.container.querySelector('[data-mention-name="mic"]'),
  ).not.toBeNull();
  // Loading a second holder of the same verified username (same agent set,
  // same mic profile object) makes the handle ambiguous and switches to the
  // resolved name.
  const sameHandle: Profile = {
    name: "Other Mic",
    verified: {
      displayName: "Other Mic",
      username: "mic",
      issuerLabel: "Relay",
      verifiedAt: 1,
      status: "checked",
      multipleIssuers: false,
    },
  };
  view.rerender(
    drawRich(
      new Map([
        [recipient, mic],
        [stranger, sameHandle],
      ]),
      stableAgents,
    ),
  );
  expect(
    view.container.querySelector('[data-mention-name="Mic Canonical"]'),
  ).not.toBeNull();
  // Separate step: explicit nostr:npub profile link picks up its late agent
  // styling while the agent set stays identical.
  const withLinked = new Map<string, Profile>([
    [recipient, mic],
    [stranger, sameHandle],
    [linked, { name: "Linked Bot", isAgent: true }],
  ]);
  view.rerender(drawRich(withLinked, stableAgents));
  expect(
    view.container.querySelector(
      `[data-profile-target="${linkedTarget}"][data-mention-kind="agent"]`,
    ),
  ).not.toBeNull();
  // Isolated agentPubkeys-only change (exact same profiles Map and author
  // profile references): the row's author becomes a known agent and gains
  // "View activity".
  view.rerender(drawRich(withLinked, new Set([stranger, validAuthor])));
  fireEvent.click(screen.getByRole("button", { name: "More message actions" }));
  expect(
    await screen.findByRole("menuitem", { name: "View activity" }),
  ).toBeVisible();
  view.unmount();

  // 2. Forwarded snapshot mentionLabels pick up late agent profile styling
  // with all other props held referentially stable.
  const forwardRow: ChannelMessage = {
    ...row,
    authorId: validAuthor,
    content: "",
    mentions: [],
    forward: {
      note: "",
      snapshot: {
        id: "src-msg",
        channelId: "src",
        authorId: validAuthor,
        authorName: "Source",
        createdAt: 1,
        content: "Ping @Quoted",
        mentionLabels: [{ id: quoted, names: ["Quoted"] }],
      },
    },
  };
  const emptyAgents = new Set<string>();
  const drawForward = (profiles: ReadonlyMap<string, Profile>) => (
    <MessageRow
      row={forwardRow}
      profile={authorProfile}
      participantProfiles={profiles}
      agentPubkeys={emptyAgents}
      media={media}
      onOpenLink={openLink}
      canOpenLink={canOpenLink}
      day={false}
      retry={undefined}
    />
  );
  const forwardView = renderDom(drawForward(new Map()));
  expect(
    forwardView.container.querySelector('[data-mention-kind="person"]'),
  ).not.toBeNull();
  forwardView.rerender(
    drawForward(new Map([[quoted, { name: "Quoted", isAgent: true }]])),
  );
  expect(
    forwardView.container.querySelector('[data-mention-kind="agent"]'),
  ).not.toBeNull();
  forwardView.unmount();
});

it("renders exact identity controls only while a target can be opened", () => {
  const author = "a".repeat(64),
    recipient = "b".repeat(64);
  const renderProfile = (enabled: boolean) =>
    renderToStaticMarkup(
      <MessageRow
        row={{
          ...row,
          authorId: author,
          content: "Hello @Mic",
          mentions: [recipient],
        }}
        profile={{ name: "Author" }}
        participantProfiles={new Map([[recipient, { name: "Mic" }]])}
        media={() => undefined}
        onOpenLink={() => true}
        canOpenLink={() => enabled}
        day={false}
        retry={undefined}
      />,
    );
  const enabled = renderProfile(true);
  expect(enabled).toContain('aria-label="View Author profile"');
  expect(enabled).toContain('aria-label="View Mic profile"');
  expect(renderProfile(false)).not.toContain('aria-label="View Mic profile"');
  expect(renderProfile(false)).not.toContain(
    'aria-label="View Author profile"',
  );
  expect(renderProfile(false)).toContain('data-mention-name="Mic"');
});

it.each(["~~~js\nconst delimiter = '~~~';\n@Mic\n~~~\nOutside @Mic"])(
  "only exposes the prose mention through MessageRow: %s",
  (content) => {
    const recipient = "b".repeat(64);
    const html = renderToStaticMarkup(
      <MessageRow
        row={{ ...row, content, mentions: [recipient] }}
        profile={undefined}
        participantProfiles={new Map([[recipient, { name: "Mic" }]])}
        media={() => undefined}
        onOpenLink={() => true}
        canOpenLink={() => true}
        day={false}
        retry={undefined}
      />,
    );
    expect(html.match(/aria-label="View Mic profile"/g)).toHaveLength(1);
    expect(html.indexOf('aria-label="View Mic profile"')).toBeGreaterThan(
      html.indexOf("Outside "),
    );
  },
);

it("links the forward note, preserves mention boundaries and shows the copied preview", () => {
  const recipient = keypair();
  const url = "https://team-chat.example.org/a-b";
  const page = "https://example.org/report";
  const file = "https://example.org/report.pdf";
  const note = `${url} ${file}\n\n@M![x](https://example.org/x.png)ic\n\n~~~`;
  const snapshot = {
    id: "a".repeat(64),
    channelId: "source",
    authorId: "b".repeat(64),
    authorName: "Author",
    createdAt: 1,
    content: `${page} [Report.pdf](${file})`,
    attachmentUrls: [file],
  };
  const [folded] = foldMessages("channel", recipient.pubkey, [
    message(keypair(), "channel", forwardBody(snapshot, note), 2, [
      forwardTag(snapshot),
      ["imeta", `url ${file}`, "m application/pdf"],
      ["p", recipient.pubkey],
    ]),
  ]);
  if (!folded) throw new Error("missing forward");
  const previews = [
    {
      id: "report",
      key: "report",
      pluginId: "report",
      revision: "1",
      title: "Report",
      matches: (link: string) => link === page || link === file,
      component: ({ url }: { url: string }) => <span>Preview {url}</span>,
    },
  ];
  const view = renderMessage({
    row: folded,
    participantProfiles: new Map([[recipient.pubkey, { name: "Mic" }]]),
    extensions: {
      linkPreviews: { snapshot: () => previews, subscribe: () => () => {} },
    } as never,
  });
  try {
    expect(screen.getByRole("link", { name: url })).toHaveAttribute(
      "href",
      url,
    );
    expect(view.container).toHaveTextContent("@Mic");
    expect(
      view.container.querySelector('[data-mention-name="Mic"]'),
    ).toBeNull();
    // A note link to the copied file previews nothing, as in any message.
    expect(
      screen.getAllByText(/^Preview /).map((card) => card.textContent),
    ).toEqual([`Preview ${page}`]);
  } finally {
    view.unmount();
  }
});

it.each([9, 40002])(
  "does not manufacture profile bindings when kind %s images are removed",
  (kind) => {
    const author = keypair(),
      recipient = keypair(),
      relay = keypair();
    for (const content of [
      "@M![x][image]ic\n\n[image]: https://example.test/a.png",
      "@M![x](https://example.test/a.png)ic",
      "@M![x](http://example.test/a.png)ic",
      "@![x](https://example.test/a.png)Mic",
      "Hello @M![x](https://example.test/a.png)ic ![y](https://example.test/b.png)",
    ]) {
      const event = signed(author, {
        kind,
        content: kind === 40002 ? JSON.stringify({ content }) : content,
        tags: [
          ["h", "channel"],
          ["p", recipient.pubkey],
        ],
      });
      const [folded] = foldMessages("channel", relay.pubkey, [event]);
      if (!folded) throw new Error("missing message");
      expect(folded.content).toContain("@Mic");
      expect(folded.attachmentSeams?.length).toBeGreaterThan(0);
      expect(folded.mentions).toEqual([recipient.pubkey]);
      const html = renderToStaticMarkup(
        <MessageRow
          row={folded}
          profile={undefined}
          participantProfiles={new Map([[recipient.pubkey, { name: "Mic" }]])}
          media={() => undefined}
          onOpenLink={() => true}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />,
      );
      expect(html).not.toContain('aria-label="View Mic profile"');
      expect(html).toContain("@Mic");
    }
    const [unchanged] = foldMessages("channel", relay.pubkey, [
      message(author, "channel", "@Mic  \n", 1),
    ]);
    expect(unchanged?.attachmentSeams).toBeUndefined();
  },
);

it("binds signed names beside removed attachments that cannot join them", () => {
  const author = keypair(),
    person = keypair(),
    agent = keypair(),
    namesake = keypair(),
    relay = keypair();
  const media = "https://relay.test/media/shot.png";
  const profiles = new Map([
    [person.pubkey, { name: "kalvin" }],
    [agent.pubkey, { name: "am", isAgent: true as const }],
    [namesake.pubkey, { name: "kalvin chau" }],
  ]);
  const render = (
    content: string,
    mentions: string[],
    tags: string[][] = [],
  ) => {
    const [folded] = foldMessages("channel", relay.pubkey, [
      message(author, "channel", content, 1, [
        ...mentions.map((pubkey) => ["p", pubkey]),
        ...tags,
      ]),
    ]);
    if (!folded) throw new Error("missing message");
    return renderToStaticMarkup(
      <MessageRow
        row={folded}
        profile={undefined}
        participantProfiles={profiles}
        media={() => undefined}
        onOpenLink={() => true}
        canOpenLink={() => true}
        day={false}
        retry={undefined}
      />,
    );
  };
  const chip = (kind: string, name: string) =>
    new RegExp(
      `data-mention-kind="${kind}"[^>]*aria-label="View ${name} profile"`,
    );
  expect(
    render(
      "@kalvin <https://github.com/block/buzz/pull/7904> :pray-for-stamp:\n![image](https://static.example/stamp.gif)",
      [person.pubkey],
    ),
  ).toMatch(chip("person", "kalvin"));
  expect(
    render(
      `@am i like the \`:ls\` feature\n\n![image.png](<${media}>)`,
      [agent.pubkey],
      [["imeta", `url ${media}`, "m image/png"]],
    ),
  ).toMatch(chip("agent", "am"));
  // Removal may end a name, but a longer name must not cross the seam.
  const joined = render("@kalvin![x](https://example.test/a.png) chau", [
    person.pubkey,
    namesake.pubkey,
  ]);
  expect(joined).toMatch(chip("person", "kalvin"));
  expect(joined).not.toContain("View kalvin chau profile");
});

it.each([9, 40002])(
  "preserves signed kind %s code indentation through fold and render",
  (kind) => {
    const author = keypair(),
      recipient = keypair(),
      relay = keypair();
    for (const content of ["    @Mic", "\t@Mic"]) {
      const event = signed(author, {
        kind,
        content: kind === 40002 ? JSON.stringify({ content }) : content,
        tags: [
          ["h", "channel"],
          ["p", recipient.pubkey],
        ],
      });
      const [folded] = foldMessages("channel", relay.pubkey, [event]);
      if (!folded) throw new Error("missing message");
      const html = renderToStaticMarkup(
        <MessageRow
          row={folded}
          profile={undefined}
          participantProfiles={new Map([[recipient.pubkey, { name: "Mic" }]])}
          media={() => undefined}
          onOpenLink={() => true}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />,
      );
      expect(html).not.toContain('aria-label="View Mic profile"');
      expect(folded.content).toBe(content);
    }
  },
);

it.each([
  { dimensions: { width: 1600, height: 900 }, width: "360px" },
  { dimensions: { width: 200, height: 800 }, width: "80px" },
  { dimensions: { width: 40, height: 20 }, width: "40px" },
  { dimensions: { width: 999999, height: 1 }, width: "" },
  { dimensions: { width: 1, height: 999999 }, width: "" },
])(
  "reserves a bounded preview from image dimensions: %j",
  ({ dimensions, width }) => {
    const html = renderToStaticMarkup(
      <MessageRow
        row={{
          ...row,
          attachments: [
            { url: "https://image.test/shot.png", kind: "image", dimensions },
          ],
        }}
        profile={undefined}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    const preview = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector<HTMLAnchorElement>("a[data-media-preview]");
    expect(preview?.style.width).toBe(width);
    expect(preview?.style.aspectRatio).toBe(
      width ? `${dimensions.width} / ${dimensions.height}` : "",
    );
    expect(html).toContain('aria-label="Open image attachment"');
    expect(html).toContain('loading="lazy"');
  },
);

it("uses loaded image proportions without metadata and resets them when the source changes", async () => {
  const show = (url: string) => (
    <MessageRow
      row={{ ...row, attachments: [{ url, kind: "image" }] }}
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />
  );
  const view = renderDom(show("https://image.test/landscape.png"));
  try {
    const link = () =>
      view.getByRole("link", { name: "Open image attachment" });
    const loaded = (width: number, height: number) => {
      const image = link().querySelector("img");
      if (!image) throw new Error("Expected attachment image");
      Object.defineProperties(image, {
        naturalWidth: { value: width },
        naturalHeight: { value: height },
        decode: { value: () => Promise.resolve() },
      });
      fireEvent.load(image);
    };
    loaded(900, 600);
    await waitFor(() => expect(link().style.aspectRatio).toBe("360 / 240"));
    view.rerender(show("https://image.test/portrait.png"));
    expect(link().style.aspectRatio).toBe("");
    loaded(300, 600);
    await waitFor(() => expect(link().style.aspectRatio).toBe("160 / 320"));
  } finally {
    view.unmount();
  }
});

it.each([undefined, { width: 640, height: 400 }])(
  "keeps cached images silent and unfetched, but explains a live unavailable source (%j)",
  (dimensions) => {
    const media = vi.fn(() => undefined);
    const imageRow: ChannelMessage = {
      ...row,
      attachments: [
        {
          url: "https://image.test/unavailable.png",
          kind: "image",
          ...(dimensions ? { dimensions } : {}),
        },
      ],
    };
    const show = (cached: boolean) => {
      const list = {
        status: "ready",
        channels: [{ id: row.channelId, cached }],
      };
      const session = {
        messages: {},
        channels: { list: () => list, subscribeList: () => () => {} },
      } as unknown as RelaySession;
      return (
        <MessageRow
          row={imageRow}
          session={session}
          profile={undefined}
          media={media}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />
      );
    };
    const view = renderDom(show(true));
    try {
      const placeholder = view.container.querySelector(
        '[class*="attachmentImage"][aria-hidden="true"]',
      );
      expect(placeholder).not.toBeNull();
      expect(placeholder).toBeEmptyDOMElement();
      if (dimensions)
        expect(placeholder).toHaveStyle({
          width: "360px",
          aspectRatio: "640 / 400",
        });
      else expect(placeholder).not.toHaveAttribute("style");
      expect(view.container.querySelector("img, canvas, a[href]")).toBeNull();
      expect(screen.queryByText("Image unavailable")).not.toBeInTheDocument();
      view.rerender(show(false));
      // The row's toolbar keeps an empty status of its own.
      const unavailable = screen
        .getAllByRole("status")
        .find((status) => status.textContent === "Image unavailable");
      expect(unavailable).toBeDefined();
      if (dimensions)
        expect(unavailable).toHaveStyle({
          width: "360px",
          aspectRatio: "640 / 400",
        });
      else expect(unavailable).not.toHaveAttribute("style");
      expect(view.container.querySelector("img, canvas, a[href]")).toBeNull();
      expect(media).toHaveBeenCalledWith(
        "https://image.test/unavailable.png",
        undefined,
        "channel",
      );
    } finally {
      view.unmount();
    }
  },
);

it("does not bypass the session media resolver to paint an inaccessible attachment", () => {
  const media = vi.fn(() => undefined);
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          {
            url: "https://image.test/original.png",
            kind: "image",
            blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
          },
        ],
      }}
      profile={undefined}
      media={media}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(media).toHaveBeenCalledWith(
    "https://image.test/original.png",
    undefined,
    "channel",
  );
  expect(html).toContain("Image unavailable");
  expect(html).not.toContain("<canvas");
  expect(html).not.toContain("<img");
});

it("requests a small profile image without downsizing message attachments", () => {
  const media = vi.fn((url: string) => url);
  renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          { url: "https://image.test/attachment.png", kind: "image" },
        ],
      }}
      profile={{ name: "Author", picture: "https://image.test/avatar.png" }}
      media={media}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );

  expect(media).toHaveBeenCalledWith("https://image.test/avatar.png", "small");
  // A message's image is saved with its channel; the avatar with none.
  expect(media).toHaveBeenCalledWith(
    "https://image.test/attachment.png",
    undefined,
    "channel",
  );
});

it("renders proxy audio attachments with an inline player", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          {
            url: "https://files.test/audio.mp3",
            kind: "audio",
            duration: 12,
          },
        ],
      }}
      profile={undefined}
      media={(url) => `/api/relay/media?url=${encodeURIComponent(url)}`}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html).toContain('aria-label="Play audio"');
  expect(html).toContain('aria-label="Seek audio"');
  const container = document.createElement("div");
  container.innerHTML = html;
  expect(container.querySelector("fieldset")?.textContent).toBe("0:00 / 0:12");
  expect(html).not.toContain("Download file");
});

it("lets a plugin draw an image it claims, apart from the gallery", () => {
  const card = {
    id: "card",
    title: "Card",
    key: "test.plugin/card",
    pluginId: "test.plugin",
    revision: "one",
    matches: (attachment: { name?: string }) =>
      attachment.name === "Ada.agent.png",
    component: ({ source }: { source: string }) => (
      <span>card from {source}</span>
    ),
  };
  const cards = [card];
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          { url: "https://image.test/one.png", kind: "image" },
          {
            url: "https://image.test/ada.png",
            kind: "image",
            name: "Ada.agent.png",
          },
          { url: "https://image.test/two.png", kind: "image" },
        ],
      }}
      profile={undefined}
      media={(url) => `/api/relay/media?url=${encodeURIComponent(url)}`}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      extensions={{
        tools: { snapshot: () => [], subscribe: () => () => {} },
        inline: { snapshot: () => [], subscribe: () => () => {} },
        attachments: { snapshot: () => cards, subscribe: () => () => {} },
      }}
    />,
  );
  expect(html).toContain(
    "card from /api/relay/media?url=https%3A%2F%2Fimage.test%2Fada.png",
  );
  // The images around it stay pictures, each in its own group.
  const container = document.createElement("div");
  container.innerHTML = html;
  expect(
    [...container.querySelectorAll("[data-message-attachments] > *")].map(
      (group) =>
        group.querySelector('[role="group"]')?.getAttribute("aria-label") ??
        group.textContent,
    ),
  ).toEqual([
    "1 image",
    "card from /api/relay/media?url=https%3A%2F%2Fimage.test%2Fada.png",
    "1 image",
  ]);
});

it("copies each file card in a message on its own line", () => {
  const external = "https://example.org/two.pdf";
  try {
    renderMessage({
      row: {
        ...row,
        attachments: [
          {
            url: "https://relay.test/one",
            kind: "file",
            name: "one.zip",
            size: 2516582,
          },
          { url: external, kind: "file", name: "two.pdf", size: 1024 },
        ],
      },
      // Community media is proxied; other hosts map to themselves.
      media: (url) =>
        url === external
          ? url
          : `/api/relay/media?url=${encodeURIComponent(url)}`,
    });
    const selection = document.getSelection();
    if (!selection) throw new Error("jsdom selection missing");
    // A drag from the caption's start to the end of the last card.
    const range = document.createRange();
    range.setStart(screen.getByText("Root"), 0);
    range.setEndAfter(screen.getByText("1 KB"));
    selection.removeAllRanges();
    selection.addRange(range);
    expect(
      (["text", "markdown", "html"] as const).map((format) =>
        serializeSelection(selection, format),
      ),
    ).toEqual([
      `Root\none.zip\ntwo.pdf (${external})`,
      `Root\none.zip\n[two.pdf](${external})`,
      `<p>Root</p><p>one.zip</p><p><a href="${external}">two.pdf</a></p>`,
    ]);
  } finally {
    cleanup();
  }
});

it("copies a selection across media without its disclosure label", () => {
  const gif = "https://example.org/preview.gif";
  const view = renderMessage({
    row: {
      ...row,
      attachments: [
        { kind: "image", url: gif },
        {
          kind: "file",
          url: "https://relay.test/notes.txt",
          name: "notes.txt",
          size: 1024,
        },
      ],
    },
    media: (url) =>
      url === gif ? url : `/api/relay/media?url=${encodeURIComponent(url)}`,
  });
  // The file's rail follows the media, so the selection ends after it.
  const rail = document.querySelector('[aria-label="Attachments"]');
  if (!rail) throw new Error("attachment rail missing");
  const copy = (format: Parameters<typeof serializeSelection>[1] = "text") => {
    const selection = document.getSelection();
    if (!selection) throw new Error("jsdom selection missing");
    const range = document.createRange();
    range.setStart(screen.getByText("Root"), 0);
    range.setEndAfter(rail);
    selection.removeAllRanges();
    selection.addRange(range);
    return serializeSelection(selection, format);
  };
  try {
    expect(copy()).toBe(`Root\n${gif}\nnotes.txt`);
    expect(copy("markdown")).not.toContain("Hide image");
    expect(copy("html")).not.toContain("Hide image");
    fireEvent.click(screen.getByRole("button", { name: "Hide image" }));
    expect(copy()).toBe("Root\nnotes.txt");
    expect(copy("markdown")).not.toContain("Image");
    expect(copy("html")).not.toContain("Image");
  } finally {
    view.unmount();
  }
});

it("lets a plugin open a file from the host file card, keeping Download", () => {
  const placements: unknown[] = [];
  const messages: unknown[] = [];
  const viewer = {
    id: "pdf",
    title: "PDF",
    key: "test.plugin/pdf",
    pluginId: "test.plugin",
    revision: "one",
    matches: (attachment: { name?: string }) =>
      !!attachment.name?.endsWith(".pdf"),
    component: ({
      attachment,
      source,
      placement,
      message,
      FileCard,
      open,
    }: AttachmentRendererProps) => {
      placements.push(placement);
      messages.push(message?.id);
      return FileCard ? (
        <FileCard
          attachment={attachment}
          source={source}
          onOpenLink={open}
          typeLabel="PDF"
          onPreview={() => open(`panel:${attachment.name}`)}
        />
      ) : null;
    },
  };
  const viewers = [viewer];
  const none: never[] = [];
  const open = vi.fn(() => true);
  const media = (url: string) =>
    `/api/relay/media?url=${encodeURIComponent(url)}`;
  renderDom(
    <MessageRow
      row={{
        ...row,
        attachments: [
          {
            url: "https://relay.test/report",
            kind: "file",
            name: "report.pdf",
            size: 2048,
          },
          { url: "https://relay.test/notes", kind: "file", name: "notes.zip" },
        ],
      }}
      profile={undefined}
      media={media}
      onOpenLink={open}
      canOpenLink={(target) => target.startsWith("panel:")}
      day={false}
      retry={undefined}
      extensions={{
        tools: { snapshot: () => none, subscribe: () => () => {} },
        inline: { snapshot: () => none, subscribe: () => () => {} },
        attachments: { snapshot: () => viewers, subscribe: () => () => {} },
      }}
    />,
  );
  expect(placements).toContain("message");
  expect(messages).toContain(row.id);
  expect(screen.getByText("PDF · 2 KB")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Preview report.pdf" }));
  expect(open).toHaveBeenCalledWith("panel:report.pdf", { rootId: "root" });
  expect(
    screen.getByRole("link", { name: "Download report.pdf" }),
  ).toHaveAttribute("href", media("https://relay.test/report"));
  expect(
    screen.getByRole("link", { name: "Download notes.zip" }),
  ).toHaveAttribute("href", media("https://relay.test/notes"));
  expect(
    screen.queryByRole("button", { name: "Preview notes.zip" }),
  ).toBeNull();
});

it("renders external audio sources as open file cards", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          {
            url: "https://files.test/audio.mp3",
            kind: "audio",
            name: "audio.mp3",
          },
        ],
      }}
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html).toContain('aria-label="Open audio.mp3"');
  expect(html).toContain("Open file");
  expect(html).not.toContain('aria-label="Play audio"');
});

it("renders missing audio sources as unavailable file cards", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          {
            url: "https://files.test/audio.mp3",
            kind: "audio",
            mime: "audio/mpeg",
          },
        ],
      }}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html).toContain("MPEG file");
  expect(html).toContain("File unavailable");
  expect(html).toContain('role="status"');
  expect(html).not.toContain('aria-label="Play audio"');
});

it.each([9, 40002])(
  "preserves copied kind %s identities through resend, fold, and profile opening without adding recipients",
  (kind) => {
    const author = keypair(),
      relay = keypair();
    const people = [keypair(), keypair()];
    const profiles = new Map(
      people.map(({ pubkey }) => [pubkey, { name: "Morgan" }]),
    );
    const copies = people.map(({ pubkey }) => {
      const [original] = foldMessages("channel", relay.pubkey, [
        signed(author, {
          kind,
          content:
            kind === 40002
              ? JSON.stringify({ content: "Hello @Morgan" })
              : "Hello @Morgan",
          tags: [
            ["h", "channel"],
            ["p", pubkey],
          ],
        }),
      ]);
      if (!original) throw new Error("missing original");
      return messageCopyText(original, profiles, []);
    });
    const content = copies.join(" and ");
    const [resent] = foldMessages("channel", relay.pubkey, [
      signed(author, {
        kind,
        content: kind === 40002 ? JSON.stringify({ content }) : content,
        tags: [["h", "channel"]],
      }),
    ]);
    if (!resent) throw new Error("missing resent message");
    expect(resent.mentions).toEqual([]);
    expect(messageCopyText(resent, profiles, [])).toBe(content);
    const open = vi.fn((_target: string, _origin?: unknown) => true);
    try {
      renderDom(
        <MessageRow
          row={resent}
          profile={undefined}
          participantProfiles={profiles}
          media={() => undefined}
          onOpenLink={open}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />,
      );
      const references = screen.getAllByRole("button", {
        name: "View Morgan profile",
      });
      expect(references).toHaveLength(2);
      references.forEach((reference) => {
        fireEvent.click(reference);
        expect(document.activeElement).toBe(reference);
      });
      expect(open.mock.calls).toEqual(
        people.map(({ pubkey }) => [
          profileTarget(pubkey),
          { rootId: resent.id },
        ]),
      );
      expect(resent.mentions).toEqual([]);
    } finally {
      cleanup();
    }
  },
);

it.each([
  { replyCount: 0, threadRootId: undefined, expected: false, count: 1 },
  { replyCount: 2, threadRootId: undefined, expected: true, count: 1 },
  { replyCount: 0, threadRootId: "parent", expected: true, count: 1 },
  { replyCount: 2, threadRootId: undefined, expected: true, count: 2 },
])(
  "passes known comment state from the chat photo to its viewer: $expected",
  ({ replyCount, threadRootId, expected, count }) => {
    measureMasonry();
    const attachment = {
      kind: "image" as const,
      url: "https://fixture.test/photo.png",
    };
    const open = vi.fn();
    renderDom(
      <MessageRow
        row={{
          ...row,
          attachments:
            count === 1
              ? [attachment]
              : [
                  attachment,
                  { ...attachment, url: "https://fixture.test/second.png" },
                ],
          replyCount,
          ...(threadRootId ? { threadRootId } : {}),
        }}
        profile={undefined}
        media={(url) => url}
        onOpenLink={() => false}
        onOpenMediaReview={open}
        day={false}
        retry={undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole("link", {
        name: count === 1 ? "Open image attachment" : "Open image 1 of 2",
      }),
      { detail: 1 },
    );
    expect(open).toHaveBeenCalledWith(
      row.id,
      attachment,
      0,
      expected,
      count === 1
        ? [attachment]
        : [
            attachment,
            { ...attachment, url: "https://fixture.test/second.png" },
          ],
    );
    cleanup();
  },
);

// The desktop opener's injected listener (tauri-plugin-opener 2.5.5) launches
// the system browser for any unprevented left click on an HTTP(S) anchor that
// targets `_blank` or carries Ctrl/Shift, skipping only Meta/Alt; a browser tab
// has none of the app's credentials for the raw attachment URL. Without a review
// host every activation must still open in-app, from the same media source that
// loaded the thumbnail.
it.each([
  ["plain", {}],
  ["Shift", { shiftKey: true }],
  ["Ctrl", { ctrlKey: true }],
  ["Cmd", { metaKey: true }],
])(
  "opens a photo in-app from its media source on a %s click when no review host is present",
  async (_, modifiers) => {
    const external: string[] = [];
    const opener = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.altKey
      )
        return;
      const anchor = event
        .composedPath()
        .find(
          (node): node is HTMLAnchorElement =>
            node instanceof HTMLAnchorElement,
        );
      if (
        !anchor?.href ||
        (anchor.target !== "_blank" && !event.ctrlKey && !event.shiftKey)
      )
        return;
      if (/^https?:$/.test(anchor.protocol)) external.push(anchor.href);
    };
    window.addEventListener("click", opener);
    const view = renderMessage({
      row: {
        ...row,
        attachments: [{ kind: "image", url: "https://relay.test/media/a.png" }],
      },
      media: (url) => `http://buzz-media.localhost/${encodeURIComponent(url)}`,
    });
    try {
      const source =
        "http://buzz-media.localhost/https%3A%2F%2Frelay.test%2Fmedia%2Fa.png";
      const thumbnail = screen.getByRole("link", {
        name: "Open image attachment",
      });
      // Middle click, drag and copy on the web yield the authenticated source.
      expect(thumbnail).toHaveAttribute("href", source);
      // The browser's own new-tab default, which the opener leaves to Cmd, is
      // also cancelled.
      expect(fireEvent.click(thumbnail, { detail: 1, ...modifiers })).toBe(
        false,
      );
      const dialog = screen.getByRole("dialog", { name: "Image attachment" });
      expect(
        within(dialog).getByRole("img", { name: "Attachment preview" }),
      ).toHaveAttribute("src", source);
      expect(external).toEqual([]);
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close fullscreen viewer" }),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      // The modal boundary hands focus back on the next frame.
      await waitFor(() => expect(thumbnail).toHaveFocus());
    } finally {
      window.removeEventListener("click", opener);
      view.unmount();
    }
  },
);

it("retires the fullscreen image viewer when its retained row is suspended", () => {
  const tree = (active: boolean) => (
    <ConversationPresentation value={active}>
      <div hidden={!active} inert={!active}>
        <MessageRow
          row={{
            ...row,
            attachments: [{ kind: "image", url: "https://image.test/a.png" }],
          }}
          profile={undefined}
          media={(url) => url}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />
      </div>
    </ConversationPresentation>
  );
  try {
    const view = renderDom(tree(true));
    fireEvent.click(
      screen.getByRole("link", { name: "Open image attachment" }),
      { detail: 1 },
    );
    expect(
      screen.getByRole("dialog", { name: "Image attachment" }),
    ).toBeInTheDocument();
    view.rerender(tree(false));
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.rerender(tree(true));
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    cleanup();
  }
});

// The open message menu's items by group. A divider is drawn between groups
// that are not `:empty`, so a group without items must leave nothing behind.
const menuGroups = async () =>
  [...(await screen.findByRole("menu")).querySelectorAll('[role="group"]')]
    .filter((group) => !group.matches(":empty"))
    .map((group) =>
      [...group.querySelectorAll('[role="menuitem"]')].map(
        (item) => item.textContent,
      ),
    );

it.each(["peer", "own"] as const)(
  "groups the menu of a managed %s message",
  async (author) => {
    const snapshot = { channels: [{ id: row.channelId }], status: "ready" };
    const operations: never[] = [];
    const session = {
      viewer: author === "own" ? row.authorId : "viewer",
      channels: {
        list: () => snapshot,
        subscribeList: () => () => {},
        window: () => ({ rows: [row] }),
      },
      messages: { report: vi.fn(async () => {}) },
      profiles: { subscribe: () => () => {}, event: () => undefined },
      read: async () => [],
      subscribeLive: () => () => {},
      live: {
        snapshot: () => ({ status: "connected", heads: [] }),
        subscribe: () => () => {},
      },
      outbox: {
        supports: () => true,
        subscribe: () => () => {},
        observeSend: () => () => {},
        snapshot: () => operations,
      },
      unread: {
        revision: () => 0,
        sync: () => ({ capability: "unsupported" }),
        subscribe: () => () => {},
        subscribeSync: () => () => {},
        snapshot: () => undefined,
        attention: () => ({ unread: false, viewing: true }),
        following: () => false,
      },
    } as unknown as RelaySession;
    renderDom(
      <ReportMessageProvider>
        <MessageManagement session={session} channelId={row.channelId}>
          <MessageRow
            row={{ ...row, threadRootId: "a".repeat(64) }}
            session={session}
            profile={undefined}
            media={() => undefined}
            onOpenLink={() => false}
            day={false}
            retry={undefined}
          />
        </MessageManagement>
      </ReportMessageProvider>,
    );
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "More message actions" }),
      );
      expect(await menuGroups()).toEqual(
        author === "own"
          ? [
              ["Send to channel", "Copy message", "Copy link"],
              ["Delete message"],
              ["Follow thread", "Pin to channel"],
            ]
          : [
              ["Mark as unread"],
              ["Copy message", "Copy link"],
              ["Follow thread", "Pin to channel"],
              ["Report"],
            ],
      );
    } finally {
      cleanup();
    }
  },
);

it.each(["sending", "failed"] as const)(
  "does not leave an orphan menu divider on a %s own message",
  async (delivery) => {
    const snapshot = { channels: [], status: "ready" };
    const session = {
      viewer: row.authorId,
      channels: { list: () => snapshot, subscribeList: () => () => {} },
      messages: {},
      unread: {
        subscribe: () => () => {},
        subscribeSync: () => () => {},
        snapshot: () => undefined,
        following: () => false,
      },
    } as unknown as RelaySession;
    renderDom(
      <MessageRow
        row={{ ...row, delivery }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "More message actions" }),
      );
      expect(await menuGroups()).toEqual([["Copy message", "Copy link"]]);
    } finally {
      cleanup();
    }
  },
);

// These contracts belong to the rendered row, rather than a shallow ThreadPanel fixture.
it("opens a selected message's thread before its action bar renders", () => {
  const onOpenThread = vi.fn();
  // A hover pointer defers the action bar until the row is touched.
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // No replies, so no thread summary: only the action bar's Reply starts one.
  const fresh = { ...row, replyCount: 0 };
  const { container } = renderMessage({
    row: fresh,
    onOpenThread,
    startsThreads: true,
  });
  const unregister = registerMessageList(container, {
    row: (id) => (id === fresh.id ? fresh : undefined),
    newest: () => row.id,
    canEdit: () => false,
    edit: () => {},
    canDelete: () => false,
    remove: () => {},
    canMarkUnread: () => false,
    markUnread: () => {},
    composer: () => null,
    canQuote: () => false,
    quote: () => false,
  });
  try {
    const rowElement = container.querySelector<HTMLElement>(
      `[data-message-id="${row.id}"]`,
    );
    if (!rowElement) throw new Error("expected message row");
    // Straight after selection, as message.focusLast then openThread runs.
    selectMessage(rowElement);
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(openSelectedMessageThread()).toBe(true);
    expect(onOpenThread).toHaveBeenCalledWith(row.id, row.id, "reply");
  } finally {
    unregister();
    cleanup();
    vi.unstubAllGlobals();
  }
});
// The row's host takes more than a plugin's `MessageRowProps`.
function messageRow(patch: Partial<ComponentProps<typeof MessageRow>> = {}) {
  return (
    <MessageRow
      row={row}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      {...patch}
    />
  );
}
function renderMessage(
  patch: Partial<import("./MessageRow").MessageRowProps> = {},
) {
  return renderDom(messageRow(patch));
}

it("keeps a pin informational outside the channel that can open its Pinned tab", async () => {
  const owner = createRelaySession(null);
  const relay = keypair();
  const pinned = { ...row, id: "cd".repeat(32) };
  const pins = signed(relay, {
    kind: 30623,
    tags: [
      ["d", row.channelId],
      ["h", row.channelId],
      ["e", pinned.id],
    ],
    content: "",
  });
  const session = {
    ...owner.session,
    relayAuthor: relay.pubkey,
    workflowAuthority: relay.pubkey,
    read: async () => [eventDto(pins)],
  };
  const view = renderDom(
    <OpenPinnedMessagesContext value={{ channelId: "other", open: () => {} }}>
      <MessageRow
        row={pinned}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />
    </OpenPinnedMessagesContext>,
  );
  try {
    expect(await screen.findByRole("img", { name: "Pinned" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "View pinned messages" }),
    ).toBeNull();
  } finally {
    view.unmount();
    owner.dispose();
  }
});

it.each([
  { channelType: "solo", visible: false },
  { channelType: "stream", visible: true },
] as const)(
  "Hide in Solo chats keeps only the accessible date in Solo (%o)",
  ({ channelType, visible }) => {
    setClockPreference({ messageTimestamps: "hide-solo" });
    const list = {
      channels: [{ id: row.channelId, channelType }],
      status: "ready",
    };
    const references = {
      channels: { list: () => list, subscribeList: () => () => {} },
    } as unknown as RelaySession;
    const view = renderMessage({ references });
    try {
      const time = view.container.querySelector("time");
      expect(time?.querySelector(".sr-only")).toHaveTextContent(/19(69|70)/);
      expect(!!time?.querySelector('[aria-hidden="true"]')).toBe(visible);
    } finally {
      view.unmount();
      setClockPreference({ messageTimestamps: "show" });
    }
  },
);

it.each([
  {
    name: "a copy with no replies replies in its source thread",
    patch: { sentFromThread: { rootId: "source" }, replyCount: 0 },
    reply: "source",
  },
  {
    name: "a copy with replies keeps its own thread",
    patch: { sentFromThread: { rootId: "source" } },
    reply: "root",
    view: "root",
  },
  {
    name: "a top-level message starts its own thread",
    patch: { replyCount: 0 },
    reply: "root",
  },
  {
    name: "a reply replies in its thread",
    patch: { threadRootId: "parent", replyCount: 0 },
    reply: "parent",
  },
])("$name", ({ patch, reply, view: viewRoot }) => {
  const thread = vi.fn();
  const view = renderMessage({
    row: { ...row, ...patch },
    viewer: row.authorId,
    onOpenThread: thread,
  });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith(reply, reply, "reply");
    const summary = screen.queryByRole("button", { name: /^View thread/ });
    expect(!!summary).toBe(!!viewRoot);
    if (summary) {
      fireEvent.click(summary);
      expect(thread).toHaveBeenLastCalledWith(viewRoot, viewRoot);
    }
  } finally {
    view.unmount();
  }
});

it("a copy with no replies shows no thread activity of its own", () => {
  const agent = "a".repeat(64);
  const typing: readonly TypingEntry[] = [
    { channelId: row.channelId, threadRootId: "root", pubkey: agent },
  ];
  const channels = { channels: [], status: "ready" };
  const library = { identities: [{ pubkey: agent, name: "Brain" }] };
  const session = {
    channels: { list: () => channels, subscribeList: () => () => {} },
    messages: {},
    agentChoices: { snapshot: () => library, subscribe: () => () => {} },
    typing: { snapshot: () => typing, subscribe: () => () => {} },
  } as unknown as RelaySession;
  const props = {
    viewer: row.authorId,
    session,
    onOpenThread: vi.fn(),
  };
  const view = renderMessage({ ...props, row: { ...row, replyCount: 0 } });
  try {
    expect(
      screen.getByRole("button", { name: /^View thread.*working$/ }),
    ).toBeInTheDocument();
    view.rerender(
      <MessageRow
        row={{ ...row, replyCount: 0, sentFromThread: { rootId: "source" } }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        {...props}
      />,
    );
    expect(screen.queryByRole("button", { name: /^View thread/ })).toBeNull();
  } finally {
    view.unmount();
  }
});

it("a copy with its own saved draft keeps that draft's thread", () => {
  const scope = `https://demo.invalid:${"a".repeat(64)}`;
  // Drafts are keyed by a real event id.
  const copy = {
    ...row,
    id: "c".repeat(64),
    replyCount: 0,
    sentFromThread: { rootId: "source" },
  };
  const key = `draft:${copy.channelId}:thread:${copy.id}`;
  const channels = { channels: [], status: "ready" };
  const library = { identities: [] };
  const typing: readonly never[] = [];
  const session = {
    scope,
    channels: { list: () => channels, subscribeList: () => () => {} },
    messages: {},
    agentChoices: { snapshot: () => library, subscribe: () => () => {} },
    typing: { snapshot: () => typing, subscribe: () => () => {} },
  } as unknown as RelaySession;
  const thread = vi.fn();
  const view = renderMessage({
    session,
    row: copy,
    viewer: copy.authorId,
    onOpenThread: thread,
  });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("source", "source", "reply");
    // A draft saved under the copy before copies replied in their source.
    act(() => {
      writeView(scope, key, { text: "Half a reply", recipients: [] });
    });
    fireEvent.click(
      screen.getByRole("button", { name: "View thread: Draft reply" }),
    );
    expect(thread).toHaveBeenLastCalledWith(copy.id, copy.id);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith(copy.id, copy.id, "reply");
    act(() => clearView(scope, key));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("source", "source", "reply");
  } finally {
    view.unmount();
    clearView(scope, key);
  }
});

it("a copy whose original root is confirmed missing replies under itself", () => {
  const scope = `https://demo.invalid:${"b".repeat(64)}`;
  const channels = { channels: [], status: "ready" };
  const library = { identities: [] };
  const typing: readonly never[] = [];
  const session = {
    scope,
    channels: { list: () => channels, subscribeList: () => () => {} },
    messages: {},
    agentChoices: { snapshot: () => library, subscribe: () => () => {} },
    typing: { snapshot: () => typing, subscribe: () => () => {} },
  } as unknown as RelaySession;
  const thread = vi.fn();
  const view = renderMessage({
    session,
    row: { ...row, replyCount: 0, sentFromThread: { rootId: "gone" } },
    viewer: row.authorId,
    onOpenThread: thread,
  });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("gone", "gone", "reply");
    // Another channel's or community's missing root changes nothing here.
    act(() => markThreadRoot(scope, "elsewhere", "gone", false));
    act(() => markThreadRoot(`${scope}x`, row.channelId, "gone", false));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("gone", "gone", "reply");
    act(() => markThreadRoot(scope, row.channelId, "gone", false));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("root", "root", "reply");
    // A later read that finds the root sends replies back to it.
    act(() => markThreadRoot(scope, row.channelId, "gone", true));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(thread).toHaveBeenLastCalledWith("gone", "gone", "reply");
  } finally {
    view.unmount();
    markThreadRoot(scope, "elsewhere", "gone", true);
    markThreadRoot(`${scope}x`, row.channelId, "gone", true);
  }
});

it.each([true, false])(
  "offers thread starts only where the conversation starts threads (startsThreads=%s)",
  (startsThreads) => {
    const agent = "a".repeat(64);
    const prompt = { ...row, id: "prompt", replyCount: 0 };
    const channels = { channels: [], status: "ready" };
    const library = { identities: [{ pubkey: agent, name: "Brain" }] };
    // Local work records a top-level prompt as its thread root.
    const typing: readonly TypingEntry[] = [
      { channelId: row.channelId, threadRootId: "prompt", pubkey: agent },
    ];
    const session = {
      channels: { list: () => channels, subscribeList: () => () => {} },
      messages: {},
      agentChoices: { snapshot: () => library, subscribe: () => () => {} },
      typing: { snapshot: () => typing, subscribe: () => () => {} },
    } as unknown as RelaySession;
    const thread = vi.fn();
    const view = renderMessage({
      row: prompt,
      viewer: row.authorId,
      session,
      onOpenThread: thread,
      startsThreads,
    });
    try {
      expect(!!screen.queryByRole("button", { name: "Reply" })).toBe(
        startsThreads,
      );
      expect(
        !!screen.queryByRole("button", { name: /^View thread.*working$/ }),
      ).toBe(startsThreads);
      // An existing thread still opens.
      view.rerender(
        <MessageRow
          row={row}
          viewer={row.authorId}
          profile={undefined}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
          onOpenThread={thread}
          startsThreads={startsThreads}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: /^View thread: 23 replies/ }),
      );
      expect(thread).toHaveBeenCalledWith("root", "root");
      expect(!!screen.queryByRole("button", { name: "Reply" })).toBe(
        startsThreads,
      );
    } finally {
      view.unmount();
    }
  },
);

it.each(
  [
    { startsThreads: true, replyCount: 0, thread: true },
    { startsThreads: false, replyCount: 0, thread: false },
    { startsThreads: false, replyCount: 23, thread: true },
  ].flatMap((scenario) =>
    (["message", "response"] as const).map((placement) => ({
      ...scenario,
      placement,
    })),
  ),
)(
  "gives message accessories a thread only where the row has one to open (%o)",
  ({ startsThreads, replyCount, thread, placement }) => {
    const subscribe = () => () => {};
    const channels = { channels: [], status: "ready" };
    const noTyping: never[] = [];
    const catalog = { entries: [] };
    const profiles = new Map();
    const library = { identities: [] };
    const session = {
      channels: { list: () => channels, subscribeList: subscribe },
      messages: {},
      emoji: { snapshot: () => catalog, subscribe },
      profiles: { snapshot: () => profiles, subscribe },
      agentChoices: { snapshot: () => library, subscribe },
      typing: { snapshot: () => noTyping, subscribe },
    } as unknown as RelaySession;
    const seen = vi.fn();
    const noEntries: never[] = [];
    const empty = { snapshot: () => noEntries, subscribe };
    const entries = [
      {
        id: "activity",
        key: "test:activity",
        pluginId: "test",
        revision: "1",
        title: "Agent activity",
        placement,
        decoratesMessageSummary: true,
        component: ({
          renderMessageSummary,
          openThread,
        }: import("../conversation/contracts").ComposerAccessoryProps) => {
          seen(!!renderMessageSummary, !!openThread);
          return (
            renderMessageSummary?.({
              participants: ["a".repeat(64)],
              content: <span>Brain working</span>,
              label: "Brain, working",
              ref: null,
            }) ?? <span>Brain working</span>
          );
        },
      },
    ];
    const view = renderMessage({
      row: { ...row, replyCount },
      session,
      scope: "test",
      viewer: row.authorId,
      onOpenThread: () => {},
      startsThreads,
      extensions: {
        inline: empty,
        links: empty,
        messages: empty,
        tools: empty,
        accessories: { snapshot: () => entries, subscribe },
      },
    });
    try {
      expect(seen).toHaveBeenLastCalledWith(
        placement === "message" && thread,
        thread,
      );
      expect(
        !!screen.getByText("Brain working").closest("[data-viewer-message]"),
      ).toBe(placement === "message");
      expect(screen.getByText("Brain working")).toBeInTheDocument();
      expect(!!screen.queryByRole("button", { name: /^View thread/ })).toBe(
        placement === "message" ? thread : replyCount > 0,
      );
    } finally {
      view.unmount();
    }
  },
);

it("forwards replied agents and the stopped request to response accessories", () => {
  const subscribe = () => () => {};
  const channels = { channels: [], status: "ready" };
  const noTyping: never[] = [];
  const catalog = { entries: [] };
  const profiles = new Map();
  const library = { identities: [] };
  const session = {
    channels: { list: () => channels, subscribeList: subscribe },
    messages: {},
    emoji: { snapshot: () => catalog, subscribe },
    profiles: { snapshot: () => profiles, subscribe },
    agentChoices: { snapshot: () => library, subscribe },
    typing: { snapshot: () => noTyping, subscribe },
  } as unknown as RelaySession;
  const seen = vi.fn();
  const noEntries: never[] = [];
  const empty = { snapshot: () => noEntries, subscribe };
  const entries = [
    {
      id: "activity",
      key: "test:activity",
      pluginId: "test",
      revision: "1",
      title: "Agent activity",
      placement: "response" as const,
      component: (
        props: import("../conversation/contracts").ComposerAccessoryProps,
      ) => {
        seen(props.repliedAgents, props.stoppedRequest);
        return null;
      },
    },
  ];
  const agent = "a".repeat(64);
  const repliedAgents = [agent];
  const request = { ...row, id: "request" };
  const view = renderMessage({
    session,
    scope: "test",
    repliedAgents,
    stoppedRequest: request,
    extensions: {
      inline: empty,
      links: empty,
      messages: empty,
      tools: empty,
      accessories: { snapshot: () => entries, subscribe },
    },
  });
  try {
    expect(seen).toHaveBeenLastCalledWith(repliedAgents, request);
  } finally {
    view.unmount();
  }
});

it("stacks onto its author's work shown under it, and is whole again when that work leaves or moves", async () => {
  const subscribe = () => () => {};
  const channels = { channels: [], status: "ready" };
  const noTyping: never[] = [];
  const catalog = { entries: [] };
  const profiles = new Map();
  const library = { identities: [] };
  const session = {
    channels: { list: () => channels, subscribeList: subscribe },
    messages: {},
    emoji: { snapshot: () => catalog, subscribe },
    profiles: { snapshot: () => profiles, subscribe },
    agentChoices: { snapshot: () => library, subscribe },
    typing: { snapshot: () => noTyping, subscribe },
    // A focused avatar opens its profile preview, which reads this.
    directMessages: { available: false },
    // An agent's avatar names its presence, by an id the row has once.
    presence: { subscribe, status: () => "online", limited: () => false },
  } as unknown as RelaySession;
  // What an accessory draws under the row for work the row's author still
  // runs: `live` while it shows, `leaving` while it animates out, and
  // nothing once the work has moved to another row. `earlier` is the same
  // for an earlier request's work, drawn above it.
  type Shown = "live" | "leaving" | undefined;
  let show = (_work: Shown, _earlier?: Shown) => {};
  function Work() {
    const [[work, earlier], setWork] = useState<[Shown, Shown?]>([undefined]);
    useEffect(() => {
      show = (...shown) => setWork(shown);
    }, []);
    // As a row of its own, the work's portrait and name open its agent.
    const agent = {
      name: "Mic",
      pubkey: authorId,
      canOpenProfile: () => true,
      openProfile: open,
    };
    return (
      <>
        {earlier && (
          <AgentResponsePreview
            {...agent}
            continues={earlier}
            // The group ends with the last work that still shows.
            stackNext={work === "live"}
          >
            Working
          </AgentResponsePreview>
        )}
        {work && (
          <AgentResponsePreview {...agent} continues={work}>
            Working
          </AgentResponsePreview>
        )}
      </>
    );
  }
  const noEntries: never[] = [];
  const empty = { snapshot: () => noEntries, subscribe };
  const entries = [
    {
      id: "activity",
      key: "test:activity",
      pluginId: "test",
      revision: "1",
      title: "Agent activity",
      placement: "response" as const,
      component: Work,
    },
  ];
  const authorId = "ab".repeat(32);
  const open = vi.fn(() => true);
  const props = {
    row: { ...row, authorId },
    profile: { name: "Mic" },
    onOpenLink: open,
    canOpenLink: () => true,
    session,
    scope: "test",
    layout: "thread" as const,
    anchorsWork: true,
    agentPubkeys: new Set([authorId]),
    extensions: {
      inline: empty,
      links: empty,
      messages: empty,
      tools: empty,
      accessories: { snapshot: () => entries, subscribe },
    },
  };
  // jsdom has no top layer: show an open preview, so focus can enter it.
  const showPopover = HTMLElement.prototype.showPopover;
  HTMLElement.prototype.showPopover = function () {
    this.style.display = "block";
  };
  const view = renderMessage(props);
  try {
    const part = (selector: string) => {
      const node = view.container.querySelector<HTMLElement>(selector);
      if (!node) throw new Error(`Missing ${selector}`);
      return node;
    };
    const message = () => part("[data-highlight-surface]");
    const work = () => part("[data-agent-response-preview]");
    const avatar = (inside: HTMLElement) =>
      within(inside).queryByRole("button", { name: "View Mic profile" });
    // Every avatar the group draws, on the message and on its work.
    const avatars = () =>
      within(view.container).queryAllByRole("button", {
        name: "View Mic profile",
      });
    // The first control of the one profile preview that is open.
    const inPreview = () =>
      screen.getByRole("button", { name: "View profile" });
    // Alone, the message starts its own group, with its avatar.
    expect(avatar(message())).toBeInTheDocument();
    expect(message()).not.toHaveAttribute("data-stack-next");
    // The work is the group's next row, as a second message from the same
    // sender would be: the two stack, the work has no name line, and the
    // group's one avatar stays on its first row (the message).
    act(() => show("live"));
    expect(message()).toHaveAttribute("data-stack-next");
    expect(work()).toHaveAttribute("data-stack-previous");
    expect(within(work()).queryByText("Mic")).toBeNull();
    expect(avatar(message())).toBeInTheDocument();
    expect(avatar(work())).toBeNull();
    expect(avatars()).toEqual([avatar(message())]);
    // Work that moves to another row is gone at once, and the message is
    // whole in the same commit.
    act(() => show(undefined));
    expect(
      view.container.querySelector("[data-agent-response-preview]"),
    ).toBeNull();
    expect(message()).not.toHaveAttribute("data-stack-next");
    expect(avatar(message())).toBeInTheDocument();
    // Focus on the avatar and inside its profile preview stays intact while
    // work joins, leaves, or moves.
    act(() => show("live"));
    const groupAvatar = avatar(message());
    if (!groupAvatar) throw new Error("Missing the group's avatar");
    act(() => groupAvatar.focus());
    expect(avatar(message())).toHaveFocus();
    const presence = avatar(message())?.getAttribute("aria-describedby");
    expect(presence).toBeTruthy();
    expect(document.querySelectorAll(`[id="${presence}"]`)).toHaveLength(1);
    const held = inPreview();
    act(() => held.focus());
    expect(held).toHaveFocus();
    act(() => show("leaving"));
    expect(message()).not.toHaveAttribute("data-stack-next");
    expect(held).toHaveFocus();
    expect(avatar(work())).toBeNull();
    expect(work()).toHaveAttribute("data-stack-previous");
    expect(within(work()).queryByText("Mic")).toBeNull();
    act(() => show("live"));
    expect(avatars()).toEqual([avatar(message())]);
    expect(held).toHaveFocus();
    // Clicking the group's avatar opens the sender's profile while work is
    // joined below it.
    act(() => groupAvatar.focus());
    fireEvent.click(groupAvatar);
    expect(open).toHaveBeenCalledExactlyOnceWith(
      profileTarget(authorId, { agent: true }),
      expect.anything(),
    );
    // Two requests' work under the message still stack below it with no
    // duplicate avatars on either row.
    act(() => avatar(message())?.blur());
    view.rerender(messageRow(props));
    act(() => show("live", "live"));
    const [stays, leaves] = view.container.querySelectorAll<HTMLElement>(
      "[data-agent-response-preview]",
    );
    if (!stays || !leaves) throw new Error("Missing the work of two requests");
    expect(avatar(stays)).toBeNull();
    expect(avatar(leaves)).toBeNull();
    expect(avatars()).toEqual([avatar(message())]);
    act(() => show("leaving", "live"));
    expect(avatar(stays)).toBeNull();
    expect(avatar(leaves)).toBeNull();
    expect(avatars()).toEqual([avatar(message())]);
    act(() => show(undefined));
    expect(avatar(message())).toBeInTheDocument();
    expect(avatar(message())).not.toHaveFocus();
    // A branch summary under the message ends its group: the work is a row
    // of its own, with its name, and the message no longer stacks onto it.
    act(() => show("live"));
    const summarised = messageRow({
      ...props,
      branchSummary: <button type="button">View 1 reply</button>,
    });
    view.rerender(summarised);
    expect(message()).not.toHaveAttribute("data-stack-next");
    expect(work()).not.toHaveAttribute("data-stack-previous");
    expect(within(work()).getByText("Mic")).toBeVisible();
    // Without the summary the work joins the message again, and gives up
    // what named it. Focus on either moves to the group's avatar.
    for (const named of [
      () => avatar(work()),
      () => within(work()).getByRole("button", { name: "Mic" }),
    ]) {
      view.rerender(summarised);
      act(() => named()?.focus());
      expect(named()).toHaveFocus();
      view.rerender(messageRow(props));
      expect(message()).toHaveAttribute("data-stack-next");
      expect(avatars()).toEqual([avatar(message())]);
      expect(avatar(message())).toHaveFocus();
    }
    // A row that continues its sender's previous one draws no avatar: the
    // focus goes to its menu.
    for (const named of [
      () => avatar(work()),
      () => within(work()).getByRole("button", { name: "Mic" }),
    ]) {
      view.rerender(
        messageRow({
          ...props,
          stackPrevious: true,
          branchSummary: <button type="button">View 1 reply</button>,
        }),
      );
      act(() => named()?.focus());
      expect(named()).toHaveFocus();
      view.rerender(messageRow({ ...props, stackPrevious: true }));
      expect(avatars()).toEqual([]);
      expect(
        within(message()).getByRole("button", {
          name: "More message actions",
          hidden: true,
        }),
      ).toHaveFocus();
    }
    // A hidden page keeps its rows, and work that joins there joins when the
    // page shows. The focus that was on its name as the page hid went with
    // the page, so the avatar takes none.
    const page = (mode: "visible" | "hidden", shown: ReactNode) => (
      <Activity mode={mode}>{shown}</Activity>
    );
    view.rerender(page("visible", summarised));
    act(() => show("live"));
    const name = within(work()).getByRole("button", { name: "Mic" });
    act(() => name.focus());
    view.rerender(page("hidden", summarised));
    // A browser takes the focus from a control that is no longer displayed.
    await act(async () => name.blur());
    view.rerender(page("hidden", messageRow(props)));
    view.rerender(page("visible", messageRow(props)));
    expect(message()).toHaveAttribute("data-stack-next");
    expect(avatars()).toEqual([avatar(message())]);
    expect(document.body).toHaveFocus();
  } finally {
    view.unmount();
    if (showPopover) HTMLElement.prototype.showPopover = showPopover;
    else Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  }
});

it.each(
  (["message", "response"] as const).flatMap((placement) => [
    { placement, threadRootId: undefined, rootId: "root" },
    { placement, threadRootId: "parent", rootId: "parent" },
  ]),
)(
  "opens message accessory targets in the row's own thread (%o)",
  ({ placement, threadRootId, rootId }) => {
    const subscribe = () => () => {};
    const channels = { channels: [], status: "ready" };
    const noTyping: never[] = [];
    const catalog = { entries: [] };
    const profiles = new Map();
    const library = { identities: [] };
    const session = {
      channels: { list: () => channels, subscribeList: subscribe },
      messages: {},
      emoji: { snapshot: () => catalog, subscribe },
      profiles: { snapshot: () => profiles, subscribe },
      agentChoices: { snapshot: () => library, subscribe },
      typing: { snapshot: () => noTyping, subscribe },
    } as unknown as RelaySession;
    const noEntries: never[] = [];
    const empty = { snapshot: () => noEntries, subscribe };
    const target = `buzz:profile?agent=${"a".repeat(64)}&tab=activity`;
    const entries = [
      {
        id: "activity",
        key: "test:activity",
        pluginId: "test",
        revision: "1",
        title: "Agent activity",
        placement,
        component: ({
          open,
        }: import("../conversation/contracts").ComposerAccessoryProps) => (
          <button type="button" onClick={() => open(target)}>
            View activity
          </button>
        ),
      },
    ];
    const onOpenLink = vi.fn(() => true);
    const view = renderMessage({
      row: { ...row, threadRootId },
      session,
      scope: "test",
      onOpenLink,
      extensions: {
        inline: empty,
        links: empty,
        messages: empty,
        tools: empty,
        accessories: { snapshot: () => entries, subscribe },
      },
    });
    try {
      fireEvent.click(screen.getByRole("button", { name: "View activity" }));
      // The transcript belongs to this message's conversation, not the view's.
      expect(onOpenLink).toHaveBeenCalledExactlyOnceWith(target, { rootId });
    } finally {
      view.unmount();
    }
  },
);

it("rejects attachment URLs outside the shared safe-link policy", () => {
  const media = vi.fn((url: string) => url);
  const view = renderMessage({
    row: {
      ...row,
      attachments: [
        { url: "https://safe.test/a.png", kind: "image" },
        { url: "https://user:secret@unsafe.test/a.png", kind: "image" },
        { url: "http://unsafe.test/a.png", kind: "image" },
      ],
    },
    media,
  });
  try {
    const links = screen.getAllByRole("link", {
      name: "Open image attachment",
    });
    expect(media.mock.calls).toEqual([
      ["https://safe.test/a.png", undefined, "channel"],
      ["https://safe.test/a.png", "small", "channel"],
      ["https://safe.test/a.png", "medium", "channel"],
    ]);
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://safe.test/a.png");
    expect(view.container.innerHTML).not.toContain("unsafe.test");
  } finally {
    view.unmount();
  }
});

it.each([
  ["jpg", "small:.jpg"],
  ["png", ".thumb.webp"],
])("passes a %s image attachment its relay thumbnail", (extension, suffix) => {
  const hash = "a".repeat(64);
  const url = `https://relay.test/media/${hash}.${extension}`;
  const view = renderMessage({
    row: { ...row, attachments: [{ url, kind: "image" }] },
    media: (value, size) => (size ? `small:${value}` : value),
  });
  try {
    expect(view.container.querySelector("img[data-thumbnail]")).toHaveAttribute(
      "src",
      suffix.startsWith("small:")
        ? `small:${url}`
        : `https://relay.test/media/${hash}${suffix}`,
    );
  } finally {
    view.unmount();
  }
});

it.each([true, false])(
  "renders a stripped timecode body with seeking available=%s",
  (canSeek) => {
    const seek = vi.fn();
    const view = renderMessage({
      row: { ...row, content: "⏱ 0:42 — **Change** the title" },
      ...(canSeek ? { onMediaTime: seek } : {}),
    });
    try {
      expect(screen.getByText("Change").tagName).toBe("STRONG");
      expect(view.container).toHaveTextContent("Change the title");
      expect(view.container.textContent?.match(/0:42/g)).toHaveLength(1);
      expect(view.container).not.toHaveTextContent("⏱");
      if (canSeek) {
        fireEvent.click(screen.getByRole("button", { name: "0:42" }));
        expect(seek).toHaveBeenCalledExactlyOnceWith(42);
      } else {
        expect(screen.queryByRole("button", { name: "0:42" })).toBeNull();
        expect(screen.getByText("0:42").tagName).toBe("SPAN");
      }
    } finally {
      view.unmount();
    }
  },
);

it.each([undefined, "canonical-root"])(
  "opens the selected row with canonical root %s and retains trigger focus",
  (threadRootId) => {
    const open = vi.fn();
    const view = renderMessage({
      row: { ...row, threadRootId },
      onOpenThread: open,
    });
    try {
      const trigger = screen.getByRole("button", {
        name: "View thread: 23 replies",
      });
      fireEvent.click(trigger);
      expect(trigger).toHaveFocus();
      expect(open).toHaveBeenCalledExactlyOnceWith(
        row.id,
        threadRootId ?? row.id,
      );
    } finally {
      view.unmount();
    }
  },
);

it("shows unbadged working-agent avatars and shared dots only while a known agent types in this thread", () => {
  // The viewer's own agents come from the library. Another person's agent only
  // declares itself in its profile.
  const agent = "a".repeat(64);
  const other = "b".repeat(64);
  const foreign = "c".repeat(64);
  const cached = new Map([[foreign, { name: "Stranger", isAgent: true }]]);
  // Brain already replied in this thread, so the row profiles carry its
  // picture; the working cue shows it although the library lists none.
  const participantProfiles = new Map([
    [agent, { name: "Brain", picture: "https://safe/brain" }],
  ]);
  const library = {
    identities: [
      { pubkey: agent, name: "Brain" },
      { pubkey: other, name: "Pinky" },
    ],
  };
  const listeners = new Set<() => void>();
  let entries: readonly TypingEntry[] = [
    { channelId: row.channelId, threadRootId: row.id, pubkey: agent },
    { channelId: row.channelId, threadRootId: row.id, pubkey: "human" },
    { channelId: row.channelId, threadRootId: row.id, pubkey: foreign },
    { channelId: row.channelId, threadRootId: "elsewhere", pubkey: other },
    { channelId: row.channelId, pubkey: other },
  ];
  const channels = { channels: [], status: "ready" };
  const session = {
    channels: { list: () => channels, subscribeList: () => () => {} },
    messages: {},
    profiles: { snapshot: () => cached, subscribe: () => () => {} },
    agentChoices: { snapshot: () => library, subscribe: () => () => {} },
    typing: {
      snapshot: () => entries,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  } as unknown as RelaySession;
  const media = vi.fn(() => "https://proxy/brain");
  const emptyEntries: readonly never[] = [];
  const empty = { snapshot: () => emptyEntries, subscribe: () => () => {} };
  const accessories = [
    {
      key: "activity",
      pluginId: "activity",
      revision: "1",
      id: "activity",
      title: "Activity",
      placement: "response" as const,
      component: () => null,
    },
  ];
  let view = renderMessage({
    session,
    media,
    row: { ...row, participants: [agent] },
    participantProfiles,
    onOpenThread: () => {},
    extensions: {
      inline: empty,
      links: empty,
      messages: empty,
      tools: empty,
      accessories: { snapshot: () => accessories, subscribe: () => () => {} },
    },
  });
  try {
    const working = screen.getByRole("button", {
      name: "View thread: 23 replies. Brain working",
    });
    const indicator = working.querySelector("[data-thread-working]");
    expect(indicator).not.toBeNull();
    expect(
      indicator?.querySelectorAll('[data-avatar-shape="squircle"]'),
    ).toHaveLength(1);
    expect(indicator?.querySelector("img")).toHaveAttribute(
      "src",
      "https://proxy/brain",
    );
    expect(media).toHaveBeenCalledWith("https://safe/brain", "small");
    expect(indicator?.querySelector(".buzz-avatar-status-dot")).toBeNull();
    expect(indicator?.querySelector("i")).toBeNull();
    act(() => {
      entries = [
        { channelId: row.channelId, threadRootId: row.id, pubkey: agent },
        { channelId: row.channelId, threadRootId: row.id, pubkey: other },
      ];
      for (const listener of listeners) listener();
    });
    expect(
      indicator?.querySelectorAll('[data-avatar-shape="squircle"]'),
    ).toHaveLength(2);
    expect(working).toHaveAccessibleName(
      "View thread: 23 replies. Brain, Pinky working",
    );
    act(() => {
      entries = [
        { channelId: row.channelId, threadRootId: row.id, pubkey: agent },
      ];
      for (const listener of listeners) listener();
    });
    expect(working.querySelector("[data-thread-working]")).not.toBeNull();
    expect(working).not.toHaveTextContent(/is working|agents are working/);
    view.unmount();
    const open = vi.fn();
    view = renderMessage({
      session,
      row: { ...row, replyCount: 0, participants: [] },
      onOpenThread: open,
    });
    const first = screen.getByRole("button", {
      name: "View thread: Brain is working",
    });
    expect(first).toHaveTextContent("View thread");
    expect(first).not.toHaveTextContent("is working");
    fireEvent.click(first);
    expect(open).toHaveBeenCalledExactlyOnceWith(row.id, row.id);
    act(() => {
      entries = [];
      for (const listener of listeners) listener();
    });
    expect(screen.queryByRole("button", { name: /^View thread:/ })).toBeNull();
    view.unmount();
    view = renderMessage({ session, onOpenThread: () => {} });
    const idle = screen.getByRole("button", {
      name: "View thread: 23 replies",
    });
    expect(idle.querySelector("[data-thread-working]")).toBeNull();
  } finally {
    view.unmount();
  }
});

it("bounds reply participants and projects artwork with fallback initials", () => {
  const media = vi.fn((url: string) =>
    url === "https://safe/avatar" ? "https://proxy/avatar" : undefined,
  );
  const view = renderMessage({
    row: { ...row, participants: ["p1", "p2", "p3", "p4", "p5"] },
    participantProfiles: new Map([
      ["p1", { name: "Alice", picture: "https://safe/avatar" }],
      ["p2", { name: "Brain", picture: "http://unsafe" }],
    ]),
    media,
    onOpenThread: () => {},
  });
  try {
    const trigger = screen.getByRole("button", {
      name: "View thread: 23 replies",
    });
    // The newest replier (first) renders last, on top of the stack.
    expect(
      [...trigger.querySelectorAll("[title]")].map((e) =>
        e.getAttribute("title"),
      ),
    ).toEqual(["p3", "Brain", "Alice"]);
    expect(trigger.querySelector("img")).toHaveAttribute(
      "src",
      "https://proxy/avatar",
    );
    expect(trigger.querySelectorAll("img")).toHaveLength(1);
    expect(trigger.querySelector('[title="Brain"]')).toHaveTextContent("B");
    expect(trigger.querySelector('[title="p3"]')).toHaveTextContent("P");
    expect(trigger).toHaveTextContent("+2");
    expect(media).toHaveBeenCalledWith("https://safe/avatar", "small");
    expect(media).not.toHaveBeenCalledWith("http://unsafe", "small");
  } finally {
    view.unmount();
  }
});

it("shows a fourth replier instead of a +1 count", () => {
  const view = renderMessage({
    row: { ...row, participants: ["p1", "p2", "p3", "p4"] },
    onOpenThread: () => {},
  });
  try {
    const trigger = screen.getByRole("button", {
      name: "View thread: 23 replies",
    });
    expect(
      [...trigger.querySelectorAll("[title]")].map((e) =>
        e.getAttribute("title"),
      ),
    ).toEqual(["p4", "p3", "p2", "p1"]);
    expect(trigger).not.toHaveTextContent("+");
  } finally {
    view.unmount();
  }
});

it.each([1, 3, 4, 5])(
  "caps %i images outside a masonry at four tiles while keeping the full gallery count",
  (count) => {
    const attachments = Array.from({ length: count }, (_, i) => ({
      kind: "image" as const,
      url: `https://image.test/${i}.png`,
    }));
    const html = renderToStaticMarkup(
      <MessageAttachments
        row={{ ...row, attachments }}
        groups={[attachments]}
        drawn={() => false}
        media={(url) => url}
        onOpenLink={() => false}
        onOpenMediaReview={() => {}}
      />,
    );
    expect(html).toContain(
      `role="group" aria-label="${count} ${count === 1 ? "image" : "images"}"`,
    );
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(document.querySelectorAll("[data-image-grid]")).toHaveLength(
      count >= 4 ? 1 : 0,
    );
    expect(
      document.querySelectorAll(
        `[aria-label="${count} ${count === 1 ? "image" : "images"}"] a[href]`,
      ),
    ).toHaveLength(Math.min(count, 4));
    expect(html).toContain(
      `href="https://image.test/${Math.min(count, 4) - 1}.png"`,
    );
    if (count > 4) {
      expect(
        document.querySelector('[aria-label^="View all"]')?.textContent,
      ).toBe(`+${count - 3}`);
      expect(html).not.toContain('href="https://image.test/4.png"');
    } else {
      expect(document.querySelector('[aria-label^="View all"]')).toBeNull();
    }
    const label = count === 1 ? "Hide image" : `Hide ${count} images`;
    const disclosures = [...document.querySelectorAll("button")].filter(
      (button) => button.textContent === label,
    );
    expect(disclosures).toHaveLength(1);
    disclosures[0]?.remove();
    expect(document.body.textContent).not.toContain(
      `${count} ${count === 1 ? "image" : "images"}`,
    );
  },
);

it.each([true, false])(
  "keeps every image reachable in a masonry, gallery support: %s",
  (gallery) => {
    measureMasonry();
    const attachments = Array.from({ length: 6 }, (_, i) => ({
      kind: "image" as const,
      url: `https://image.test/${i}.png`,
    }));
    const open = vi.fn();
    try {
      renderDom(
        <MessageRow
          row={{ ...row, attachments }}
          profile={undefined}
          media={(url) => (url.endsWith("3.png") && gallery ? undefined : url)}
          onOpenLink={() => false}
          {...(gallery ? { onOpenMediaReview: open } : {})}
          day={false}
          retry={undefined}
        />,
      );
      const group = screen.getByRole("group", { name: "6 images" });
      expect(group.querySelectorAll("a")).toHaveLength(gallery ? 5 : 6);
      expect(screen.queryByText("+3")).toBeNull();
      if (gallery) {
        fireEvent.click(
          screen.getByRole("link", { name: "Open image 5 of 6" }),
        );
        expect(open).toHaveBeenCalledWith(
          row.id,
          attachments[4],
          0,
          true,
          attachments,
        );
      }
      expect(attachments).toHaveLength(6);
    } finally {
      cleanup();
    }
  },
);

const mixedMedia = (kinds: readonly string[]) => {
  const attachments = kinds.map((kind, index) => ({
    kind: kind as "image" | "video",
    url: `https://media.test/${index}.${kind === "video" ? "mp4" : "png"}`,
  }));
  const html = renderToStaticMarkup(
    <MessageRow
      row={{ ...row, attachments }}
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      onOpenMediaReview={() => {}}
      day={false}
      retry={undefined}
    />,
  );
  const document = new DOMParser().parseFromString(html, "text/html");
  return {
    attachments,
    group: document.querySelector(
      `[role="group"][aria-label="${attachments.length} photos and videos"]`,
    ),
  };
};

it("keeps six videos without a photo in a grid of four", () => {
  const { attachments, group } = mixedMedia(Array(6).fill("video"));
  const links = [...(group?.querySelectorAll("a") ?? [])];
  expect(links.map((link) => link.getAttribute("href"))).toEqual(
    attachments.slice(0, 4).map((item) => item.url),
  );
  expect(links.at(-1)?.textContent).toBe("+3");
});

it("puts photos first, then files, and link cards last", () => {
  const frames = {
    id: "frames",
    title: "Frames",
    key: "frames",
    pluginId: "frames",
    revision: "1",
    matches: (url: string) => url.startsWith("https://frames.example/"),
    rail: true,
    component: () => <span>Frame card</span>,
  };
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        content: "Latest frame https://frames.example/1",
        attachments: [
          { kind: "image", url: "https://image.test/still.png" },
          { kind: "file", url: "https://files.test/notes.md" },
        ],
      }}
      extensions={
        {
          linkPreviews: { snapshot: () => [frames], subscribe: () => () => {} },
          inline: { snapshot: () => [], subscribe: () => () => {} },
          links: { snapshot: () => [], subscribe: () => () => {} },
        } as never
      }
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      onOpenMediaReview={() => {}}
      day={false}
      retry={undefined}
    />,
  );
  const document = new DOMParser().parseFromString(html, "text/html");
  const rail = document.querySelector(
    '[aria-label="Link previews and attachments"]',
  );
  expect(rail?.textContent).toContain("Frame card");
  expect(
    document
      .querySelector('[aria-label="1 image"]')
      ?.compareDocumentPosition(rail as Node),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(html.indexOf('href="https://files.test/notes.md"')).toBeLessThan(
    html.indexOf("Frame card"),
  );
});

it("draws a plugin's large file card in the large rail, ahead of large link cards, and one that prefers small in the small rail", () => {
  const plugin = (
    id: string,
    matches: (subject: never) => boolean,
    sizes: () => CardSizes = () => ({ large: { aspect: 1 } }),
  ) => ({
    id,
    title: id,
    key: id,
    pluginId: id,
    revision: "1",
    matches,
    rail: true,
    sizes,
    component: ({ size }: { size?: string }) => (
      <span>
        {id} {size}
      </span>
    ),
  });
  const registry = (...entries: unknown[]) => ({
    snapshot: () => entries,
    subscribe: () => () => {},
  });
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        content: "Latest frame https://frames.example/1",
        attachments: [
          { kind: "file", url: "https://files.test/notes.md" },
          { kind: "file", url: "https://files.test/log.txt" },
        ],
      }}
      extensions={
        {
          linkPreviews: registry(
            plugin("frames", (url: string) =>
              url.startsWith("https://frames.example/"),
            ),
          ),
          attachments: registry(
            plugin("reader", ({ url }: Attachment) => url.endsWith(".md")),
            plugin(
              "skim",
              ({ url }: Attachment) => url.endsWith(".txt"),
              () => ({ small: true, large: { aspect: 1 }, prefer: "small" }),
            ),
          ),
          inline: { snapshot: () => [], subscribe: () => () => {} },
          links: { snapshot: () => [], subscribe: () => () => {} },
        } as never
      }
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      onOpenMediaReview={() => {}}
      day={false}
      retry={undefined}
    />,
  );
  const document = new DOMParser().parseFromString(html, "text/html");
  expect(
    document.querySelector('[aria-label="Large link previews and attachments"]')
      ?.textContent,
  ).toBe("reader largeframes large");
  expect(
    document.querySelector('[aria-label="Attachments"]')?.textContent,
  ).toBe("skim small");
});

it("reveals message actions over a captionless message's only card when it draws large, and names the empty small rail for it", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  // Stable snapshots: useSyncExternalStore re-renders on every new array.
  const nothing: never[] = [];
  const none = { snapshot: () => nothing, subscribe: () => () => {} };
  const reader = {
    id: "reader",
    title: "reader",
    key: "reader",
    pluginId: "reader",
    revision: "1",
    matches: () => true,
    rail: true,
    sizes: () => ({ large: { aspect: 1 } }),
    component: ({ size }: { size?: string }) => <span>reader {size}</span>,
  };
  const readers = [reader];
  const { container } = renderDom(
    <MessageRow
      row={{
        ...row,
        content: "",
        attachments: [{ kind: "file", url: "https://files.test/notes.md" }],
      }}
      extensions={
        {
          linkPreviews: none,
          attachments: { snapshot: () => readers, subscribe: () => () => {} },
          inline: none,
          links: none,
        } as never
      }
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      onOpenMediaReview={() => {}}
      day={false}
      retry={undefined}
    />,
  );
  expect(
    screen.getByRole("group", { name: "Attachments" }),
  ).toBeEmptyDOMElement();
  const card = screen.getByText("reader large");
  const message = container.firstElementChild as HTMLElement;
  fireEvent.pointerEnter(message);
  fireEvent.pointerOver(card, { relatedTarget: message });
  await waitFor(() =>
    expect(container.querySelector("[data-actions-revealed]")).not.toBeNull(),
  );
  expect(
    screen.getByRole("button", { name: "More message actions", hidden: true }),
  ).toBeInTheDocument();
});

it("keeps the image runs a file splits, moves the file to the rail, and counts unavailable images but not unsafe URLs", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          { kind: "image", url: "https://image.test/first.png" },
          { kind: "image", url: "javascript:alert(1)" },
          { kind: "image", url: "https://image.test/unavailable.png" },
          {
            kind: "file",
            url: "https://files.test/notes.md",
            name: "notes.md",
          },
          { kind: "image", url: "https://image.test/last.png" },
        ],
      }}
      profile={undefined}
      media={(url) => (url.includes("unavailable") ? undefined : url)}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html).toContain('role="group" aria-label="2 images"');
  expect(html).toContain('role="group" aria-label="1 image"');
  const document = new DOMParser().parseFromString(html, "text/html");
  const disclosures = [...document.querySelectorAll("button")].filter(
    (button) =>
      button.textContent === "Hide 2 images" ||
      button.textContent === "Hide image",
  );
  expect(disclosures.map((button) => button.textContent)).toEqual([
    "Hide 2 images",
    "Hide image",
  ]);
  for (const button of disclosures) button.remove();
  expect(document.body.textContent).not.toContain("2 images");
  expect(document.body.textContent).not.toContain("1 image");
  expect(html).toContain("Image unavailable");
  expect(html).not.toContain("javascript:");
  const rail = html.indexOf('aria-label="Attachments"');
  expect(rail).toBeGreaterThan(
    html.indexOf('href="https://image.test/last.png"'),
  );
  expect(rail).toBeLessThan(html.indexOf('href="https://files.test/notes.md"'));
});

it("keeps video between its image runs and moves audio to the rail", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [
          { kind: "image", url: "https://image.test/first.png" },
          {
            kind: "audio",
            url: "https://files.test/voice.mp3",
            name: "voice.mp3",
          },
          {
            kind: "video",
            url: "https://files.test/demo.mp4",
            name: "demo.mp4",
          },
          { kind: "image", url: "https://image.test/last.png" },
        ],
      }}
      profile={undefined}
      media={(url) => `/api/relay/media?url=${encodeURIComponent(url)}`}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html.match(/role="group" aria-label="1 image"/g)).toHaveLength(2);
  expect(html).toContain("<audio");
  expect(html).toContain("<video");
  const first = html.indexOf(
    'href="/api/relay/media?url=https%3A%2F%2Fimage.test%2Ffirst.png"',
  );
  const last = html.indexOf(
    'href="/api/relay/media?url=https%3A%2F%2Fimage.test%2Flast.png"',
  );
  expect(first).toBeGreaterThan(-1);
  expect(first).toBeLessThan(html.indexOf("<video"));
  expect(html.indexOf("<video")).toBeLessThan(last);
  expect(last).toBeLessThan(html.indexOf('aria-label="Attachments"'));
  expect(html.indexOf('aria-label="Attachments"')).toBeLessThan(
    html.indexOf("<audio"),
  );
});

it.each([true, false])(
  "keeps timeline-sized thread avatars and one step smaller nested ones (clickable=%s)",
  (clickable) => {
    const props = {
      row: { ...row, authorId: "a".repeat(64) },
      profile: undefined,
      media: () => undefined,
      onOpenLink: () => false,
      canOpenLink: () => clickable,
      day: false,
      retry: undefined,
      layout: "thread" as const,
    };
    const view = renderDom(<MessageRow {...props} compactAvatar />);
    expect(view.container.querySelector(".buzz-avatar")).toHaveAttribute(
      "data-size",
      "small",
    );
    if (clickable) {
      expect(
        view.getByRole("button", { name: "View aaaaaaaaaa profile" }),
      ).toHaveAttribute("data-size", "sm");
    }
    view.rerender(<MessageRow {...props} />);
    expect(view.container.querySelector(".buzz-avatar")).toHaveAttribute(
      "data-size",
      "default",
    );
    view.unmount();
  },
);

it("plays native audio and voice notes through the authenticated scheme", () => {
  for (const name of [undefined, "voice note.m4a"]) {
    const html = renderToStaticMarkup(
      <MessageRow
        row={{
          ...row,
          attachments: [
            {
              url: "https://relay.test/media/audio",
              kind: "audio",
              ...(name ? { name } : {}),
            },
          ],
        }}
        profile={undefined}
        media={() =>
          `buzz-media://localhost/${encodeURIComponent(`https://relay.test/media/${"a".repeat(64)}.m4a`)}`
        }
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    expect(html).toContain(`aria-label="Play ${name ?? "audio"}"`);
    expect(html).toContain("<audio");
    expect(html).not.toContain("Open file");
  }
});

it("never mounts an audio player for a native lookalike", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      row={{
        ...row,
        attachments: [{ url: "https://relay.test/audio", kind: "audio" }],
      }}
      profile={undefined}
      media={() =>
        `buzz-media://evil.test/${encodeURIComponent(`https://relay.test/media/${"a".repeat(64)}.m4a`)}`
      }
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  expect(html).not.toContain("<audio");
  expect(html).toContain("File unavailable");
});

it("opens the exact source thread from a shared message", () => {
  const open = vi.fn(() => true);
  const rootId = "a".repeat(64);
  try {
    renderDom(
      <MessageRow
        row={{ ...row, sentFromThread: { rootId } }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={open}
        day={false}
        retry={undefined}
      />,
    );
    fireEvent.click(screen.getByRole("link", { name: "Thread" }));
    expect(open).toHaveBeenCalledWith(
      `buzz://message?channel=channel&id=${rootId}&thread=${rootId}`,
      { rootId: "root" },
    );
  } finally {
    cleanup();
  }
});

it.each(["own", "other", "root", "pending", "archived", "read-only"])(
  "offers Send to channel only for a writable authored reply: %s",
  async (scenario) => {
    const snapshot = {
      channels: [
        {
          id: row.channelId,
          archived: scenario === "archived",
          readOnly: scenario === "read-only",
        },
      ],
      status: "ready",
    };
    const send = vi.fn();
    const getThreadRoot = vi.fn(() => row);
    const session = {
      viewer: row.authorId,
      channels: { list: () => snapshot, subscribeList: () => () => {} },
      messages: { sendToChannel: send },
      outbox: { supports: () => true },
      read: async () => [],
      subscribeLive: () => () => {},
      live: {
        snapshot: () => ({ status: "connected", heads: [] }),
        subscribe: () => () => {},
      },
      unread: {
        subscribe: () => () => {},
        subscribeSync: () => () => {},
        snapshot: () => undefined,
        following: () => false,
      },
    } as unknown as RelaySession;
    const reply: ChannelMessage = {
      ...row,
      threadRootId: scenario === "root" ? undefined : "a".repeat(64),
      authorId: scenario === "other" ? "other" : row.authorId,
      ...(scenario === "pending" ? { delivery: "sending" as const } : {}),
    };
    try {
      renderDom(
        <MessageRow
          row={reply}
          getThreadRoot={getThreadRoot}
          session={session}
          profile={undefined}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />,
        { wrapper: ToastProvider },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "More message actions" }),
      );
      await screen.findByRole("menu");
      const item = screen.queryByRole("menuitem", { name: "Send to channel" });
      expect(!!item).toBe(scenario === "own");
      expect(getThreadRoot).not.toHaveBeenCalled();
      if (item) {
        fireEvent.click(item);
        expect(getThreadRoot).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledWith(reply, row);
      }
    } finally {
      cleanup();
    }
  },
);

function renderWorkflowMessage(open = vi.fn(() => true)) {
  const ownerId = "ab".repeat(32);
  renderMessage({
    row: {
      ...row,
      authorId: ownerId,
      signerId: "cd".repeat(32),
      workflowOwnerId: ownerId,
    },
    viewer: ownerId,
    profile: { name: "Wes" },
    participantProfiles: new Map([[ownerId, { name: "Wes" }]]),
    onOpenLink: open,
    canOpenLink: () => true,
  });
  return {
    ownerId,
    trigger: screen.getByRole("button", { name: "Workflow message details" }),
  };
}

it("presents automation, links the owner and explains the message without keys", async () => {
  const open = vi.fn(() => true);
  const user = userEvent.setup();
  try {
    const { ownerId, trigger } = renderWorkflowMessage(open);
    // The automation label stays plain; only the owner opens a profile.
    expect(
      screen.getByText("Workflow").closest('button, [role="button"]'),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Wes" })).toBeNull();
    expect(document.querySelector("[data-viewer-message]")).toBeNull();
    expect(document.querySelector("[data-own]")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "View workflow owner Wes profile" }),
    );
    expect(open).toHaveBeenCalledWith(profileTarget(ownerId), {
      rootId: "root",
    });
    trigger.focus();
    await user.keyboard("{Enter}");
    const card = await screen.findByRole("dialog", {
      name: "Workflow message",
    });
    // The byline beside the trigger already names the owner; the card only
    // says what a workflow message is, without keys or relay identity.
    expect(card).toHaveAccessibleDescription(
      "Sent automatically by a workflow. Its owner set it up but didn’t send this message personally.",
    );
    expect(card).not.toHaveTextContent(/npub1|Wes/);
    expect(
      screen.queryByRole("button", { name: "View Relay profile" }),
    ).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
    // fireEvent moves no pointer, so no hover rest timer can open the card.
    fireEvent.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "Workflow message" }),
    ).toBeInTheDocument();
  } finally {
    cleanup();
  }
});

it("opens workflow message details once the pointer rests, without a competing hint", async () => {
  // Base UI's PATIENT_CLICK_THRESHOLD: a click this soon after a hover open
  // keeps the popover open.
  const BASE_UI_PATIENT_CLICK_MS = 500;
  vi.useFakeTimers();
  try {
    const { trigger } = renderWorkflowMessage();
    const focused = document.activeElement;
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseMove(trigger);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS - 1));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    screen.getByRole("dialog", { name: "Workflow message" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    // A hover heads-up leaves focus where the reader had it.
    expect(document.activeElement).toBe(focused);
    // Clicking the trigger that just opened it keeps it open.
    fireEvent.click(trigger);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS));
    expect(
      screen.getByRole("dialog", { name: "Workflow message" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Past Base UI's patient-click window, a click toggles a hover-opened
    // card closed, as with every openOnHover="preview" popover.
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseMove(trigger);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS));
    screen.getByRole("dialog", { name: "Workflow message" });
    await act(() => vi.advanceTimersByTimeAsync(BASE_UI_PATIENT_CLICK_MS));
    fireEvent.click(trigger);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_REST_MS));
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("contains a broken plugin message action to its own contribution", () => {
  const listeners = new Set<() => void>();
  const entry = (
    id: string,
    marker: () => React.ReactNode,
    matches = () => true,
  ) => ({
    id,
    title: id,
    key: `test.plugin/${id}`,
    pluginId: "test.plugin",
    revision: "one",
    matches,
    icon: marker,
    component: () => null,
    marker,
  });
  const broken = () => {
    throw new Error("broken contribution");
  };
  const healthy = entry("healthy", () => <span>healthy marker</span>);
  let actions = [
    entry(
      "throwing-matcher",
      () => <span>never</span>,
      () => broken(),
    ),
    entry("throwing-marker", broken),
    healthy,
  ];
  const store = {
    snapshot: () => actions,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const swap = (next: typeof actions) => {
    actions = next;
    act(() => {
      for (const listener of listeners) listener();
    });
  };
  const none: never[] = [];
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    renderDom(
      <MessageRow
        row={{ ...row, replyCount: 0 }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: { snapshot: () => none, subscribe: () => () => {} },
          inline: { snapshot: () => none, subscribe: () => () => {} },
          actions: store,
        }}
      />,
    );
    expect(screen.getByText("Root")).toBeInTheDocument();
    expect(screen.getByText("healthy marker")).toBeInTheDocument();
    expect(screen.queryByText("never")).toBeNull();
    // Disabling and re-enabling is a fresh installation with a fresh boundary.
    swap([healthy]);
    swap([entry("throwing-marker", () => <span>fixed marker</span>), healthy]);
    expect(screen.getByText("fixed marker")).toBeInTheDocument();
    expect(screen.getByText("healthy marker")).toBeInTheDocument();
  } finally {
    error.mockRestore();
    cleanup();
  }
});

it("refreshes a rendered row when a subscribed plugin message action begins matching", async () => {
  let ready = false;
  const matchListeners = new Set<() => void>();
  const action = {
    id: "async-routing",
    title: "Async routing",
    key: "test.plugin/async-routing",
    pluginId: "test.plugin",
    revision: "one",
    matches: (message: { id: string }) => ready && message.id === row.id,
    subscribe(listener: () => void) {
      matchListeners.add(listener);
      return () => void matchListeners.delete(listener);
    },
    component: () => <div>routing details</div>,
    marker: () => <span>routed mark</span>,
  };
  const none: never[] = [];
  const registered = [action];
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  try {
    renderDom(
      <MessageRow
        row={{ ...row, replyCount: 0 }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: { snapshot: () => none, subscribe: () => () => {} },
          inline: { snapshot: () => none, subscribe: () => () => {} },
          actions: { snapshot: () => registered, subscribe: () => () => {} },
        }}
      />,
    );
    expect(screen.queryByText("routed mark")).toBeNull();

    ready = true;
    act(() => {
      for (const listener of matchListeners) listener();
    });
    expect(screen.getByText("routed mark")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    await screen.findByRole("menu");
    expect(
      screen.getByRole("menuitem", { name: "Async routing" }),
    ).toBeInTheDocument();
  } finally {
    cleanup();
  }
});

it("keeps a mounted row unrendered while a plugin re-registers an action it does not show", async () => {
  const listeners = new Set<() => void>();
  const checks = { remind: 0, mark: 0 };
  // A plugin refreshing its matcher drops the action and registers a copy.
  const remind = () => ({
    id: "remind",
    title: "Remind",
    key: "test.plugin/remind",
    pluginId: "test.plugin",
    revision: "one",
    matches: () => {
      checks.remind++;
      return true;
    },
    component: () => null,
  });
  const marked = {
    id: "mark",
    title: "Mark",
    key: "test.plugin/mark",
    pluginId: "test.plugin",
    revision: "one",
    matches: () => {
      checks.mark++;
      return true;
    },
    component: () => null,
    marker: () => <span>kept marker</span>,
  };
  let actions: ReturnType<typeof remind>[] = [remind(), marked];
  const swap = (next: typeof actions) => {
    actions = next;
    act(() => {
      for (const listener of listeners) listener();
    });
  };
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  const commits = vi.fn();
  const draw = (content: string) => (
    <Profiler id="row" onRender={commits}>
      <MessageRow
        row={{ ...row, content, replyCount: 0 }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: empty,
          inline: empty,
          actions: {
            snapshot: () => actions,
            subscribe(listener: () => void) {
              listeners.add(listener);
              return () => void listeners.delete(listener);
            },
          },
        }}
      />
    </Profiler>
  );
  try {
    const view = renderDom(draw("Root"));
    commits.mockClear();
    checks.remind = 0;
    for (let refresh = 0; refresh < 4; refresh++) {
      swap([marked]);
      swap([remind(), marked]);
    }
    expect({
      commits: commits.mock.calls.length,
      remind: checks.remind,
    }).toEqual({ commits: 0, remind: 0 });
    // A row render matches the shown marker once.
    checks.mark = 0;
    view.rerender(draw("Edited root"));
    expect(checks.mark).toBe(1);
    expect(screen.getByText("kept marker")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Remind" }),
    ).toBeInTheDocument();
    swap([marked]);
    await waitFor(() =>
      expect(screen.queryByRole("menuitem", { name: "Remind" })).toBeNull(),
    );
  } finally {
    cleanup();
  }
});

it("contains a throwing plugin action icon and opened component", async () => {
  const broken = () => {
    throw new Error("broken contribution");
  };
  const entry = (
    id: string,
    icon: () => React.ReactNode,
    component: () => React.ReactNode,
  ) => ({
    id,
    title: id,
    key: `test.plugin/${id}`,
    pluginId: "test.plugin",
    revision: "one",
    matches: () => true,
    icon,
    component,
  });
  const actions = [
    entry("Broken icon", broken, () => null),
    entry("Broken component", () => <span>ok icon</span>, broken),
  ];
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    renderDom(
      <MessageRow
        row={{ ...row, replyCount: 0 }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: empty,
          inline: empty,
          actions: { snapshot: () => actions, subscribe: () => () => {} },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Broken icon" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: /Broken component/ }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByText("Root")).toBeInTheDocument();
  } finally {
    error.mockRestore();
    cleanup();
  }
});

it("places plugin actions by group, then order, then key", async () => {
  const entry = (
    key: string,
    options?: { group?: "primary" | "share"; order?: number },
  ) => ({
    id: key,
    title: key,
    key,
    pluginId: "test.plugin",
    revision: "one",
    matches: () => true,
    component: () => null,
    ...options,
  });
  // Registration order follows plugin activation, so it must not show.
  const actions = [
    entry("c/plain"),
    entry("d/primary", { group: "primary" }),
    // A group from a newer host joins the default group.
    { ...entry("b/future"), group: "future" as "primary" },
    entry("e/early", { order: -1 }),
    entry("a/share", { group: "share" }),
  ];
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  renderDom(
    <MessageRow
      row={row}
      session={session}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      extensions={{
        tools: empty,
        inline: empty,
        actions: { snapshot: () => actions, subscribe: () => () => {} },
      }}
    />,
  );
  try {
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    expect(await menuGroups()).toEqual([
      ["d/primary"],
      ["a/share", "Copy message", "Copy link"],
      ["e/early", "b/future", "c/plain"],
    ]);
  } finally {
    cleanup();
  }
});

it.each(["menu", "toolbar", "coordination"] as const)(
  "retires a %s action when its contribution or session ends",
  async (variant) => {
    const placement = variant === "menu" ? undefined : "toolbar";
    const listeners = new Set<() => void>();
    const entry = () => ({
      id: "remind",
      title: "Remind",
      key: "test.plugin/remind",
      pluginId: "test.plugin",
      revision: "one",
      ...(placement ? { placement: "toolbar" as const } : {}),
      matches: () => true,
      component: () => <span>action dialog</span>,
    });
    let actions = [entry()];
    const swap = (next: typeof actions) => {
      actions = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    };
    const none: never[] = [];
    const empty = { snapshot: () => none, subscribe: () => () => {} };
    const channelList = { channels: [], status: "ready" };
    const session = {
      viewer: "viewer",
      presence: {
        subscribe: () => () => {},
        status: () => "unknown",
        limited: () => false,
      },
      unread: {
        subscribe: () => () => {},
        subscribeSync: () => () => {},
        snapshot: () => undefined,
        following: () => false,
      },
      messages: { report: undefined },
      channels: { subscribeList: () => () => {}, list: () => channelList },
    } as unknown as RelaySession;
    const draw = (currentSession = session) => (
      <MessageRow
        row={{
          ...row,
          replyCount: 0,
          ...(variant === "coordination"
            ? { audience: "agents" as const }
            : {}),
        }}
        session={currentSession}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: empty,
          inline: empty,
          actions: {
            snapshot: () => actions,
            subscribe(listener: () => void) {
              listeners.add(listener);
              return () => void listeners.delete(listener);
            },
          },
        }}
      />
    );
    const activate = async () => {
      if (variant === "coordination") {
        fireEvent.contextMenu(screen.getByRole("button", { name: /Root/ }));
        fireEvent.click(
          await screen.findByRole("menuitem", { name: "Remind" }),
        );
      } else if (placement === "toolbar") {
        const button = screen.getByRole("button", { name: "Remind" });
        button.focus();
        await userEvent.setup().keyboard("{Enter}");
      } else {
        fireEvent.click(
          screen.getByRole("button", { name: "More message actions" }),
        );
        fireEvent.click(
          await screen.findByRole("menuitem", { name: "Remind" }),
        );
      }
    };
    try {
      const view = renderDom(draw());
      await activate();
      expect(await screen.findByText("action dialog")).toBeInTheDocument();
      swap([]);
      expect(screen.queryByText("action dialog")).toBeNull();
      swap([entry()]);
      expect(screen.queryByText("action dialog")).toBeNull();
      await activate();
      expect(await screen.findByText("action dialog")).toBeInTheDocument();
      view.rerender(draw({ ...session }));
      expect(screen.queryByText("action dialog")).toBeNull();
    } finally {
      cleanup();
    }
  },
);

it("keeps a toggle action's one button pressed as its state flips, and checks it in the context menu", async () => {
  let saved = false;
  const listeners = new Set<() => void>();
  const actions = [
    {
      id: "save",
      title: "Save",
      key: "test.plugin/save",
      pluginId: "test.plugin",
      revision: "one",
      placement: "toolbar" as const,
      matches: () => true,
      pressed: () => saved,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      component: ({ close }: { close(): void }) => {
        useEffect(() => {
          saved = !saved;
          for (const listener of listeners) listener();
          close();
        }, [close]);
        return null;
      },
    },
  ];
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  renderDom(
    <MessageRow
      row={row}
      session={session}
      profile={undefined}
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      extensions={{
        tools: empty,
        inline: empty,
        actions: { snapshot: () => actions, subscribe: () => () => {} },
      }}
    />,
  );
  try {
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    button.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    expect(button).toHaveFocus();
    fireEvent.contextMenu(screen.getByText("Root"));
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Save" }),
    ).toBeChecked();
  } finally {
    cleanup();
  }
});

it("lets a menu action in a list's shared menu open targets as its row", async () => {
  const actions = [
    {
      id: "open",
      title: "Open",
      key: "test.plugin/open",
      pluginId: "test.plugin",
      revision: "one",
      placement: "menu" as const,
      matches: () => true,
      component: ({
        canOpen,
        open,
      }: {
        canOpen(target: string): boolean;
        open(target: string): boolean;
      }) => (
        <button type="button" onClick={() => open("buzz://target")}>
          {canOpen("buzz://target") ? "Open target" : "Target unavailable"}
        </button>
      ),
    },
  ];
  const none: never[] = [];
  const empty = { snapshot: () => none, subscribe: () => () => {} };
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  const onOpenLink = vi.fn(() => true);
  try {
    renderDom(
      <MessageContextMenus>
        <div>
          <MessageRow
            row={{ ...row, replyCount: 0, threadRootId: "thread" }}
            session={session}
            profile={undefined}
            media={() => undefined}
            onOpenLink={onOpenLink}
            canOpenLink={(target) => target === "buzz://target"}
            day={false}
            retry={undefined}
            extensions={{
              tools: empty,
              inline: empty,
              actions: { snapshot: () => actions, subscribe: () => () => {} },
            }}
          />
        </div>
      </MessageContextMenus>,
    );
    fireEvent.contextMenu(screen.getByText("Root"));
    fireEvent.click(await screen.findByRole("button", { name: "Open target" }));
    expect(onOpenLink).toHaveBeenCalledWith("buzz://target", {
      rootId: "thread",
    });
  } finally {
    cleanup();
  }
});

it.each(["timeline", "thread", "continuation"] as const)(
  "right-aligns own %s rows and keeps only the first grouped avatar",
  (layout) => {
    const props = {
      layout,
      row: { ...row, authorId: "ab".repeat(32) },
      viewer: "ab".repeat(32),
      profile: { name: "author" },
      media: () => undefined,
      onOpenLink: () => true,
      canOpenLink: () => true,
      day: false,
      retry: undefined,
    };
    try {
      const { container, rerender } = renderDom(
        <MessageRow {...props} stackPrevious={false} stackNext />,
      );
      expect(container.querySelector("[data-own]")).toHaveTextContent("Root");
      expect(
        container.querySelector("[data-viewer-message]"),
      ).toHaveTextContent("Root");
      expect(
        screen.getByRole("button", { name: "View author profile" }),
      ).toBeInTheDocument();
      rerender(<MessageRow {...props} stackPrevious />);
      expect(
        screen.queryByRole("button", { name: "View author profile" }),
      ).toBeNull();
      expect(
        container.querySelector("[data-viewer-message]"),
      ).toHaveTextContent("Root");
      rerender(<MessageRow {...props} viewer="someone-else" />);
      expect(container.querySelector("[data-own]")).toBeNull();
      expect(container.querySelector("[data-viewer-message]")).toBeNull();
      rerender(<MessageRow {...props} viewer={undefined} />);
      expect(container.querySelector("[data-viewer-message]")).toBeNull();
    } finally {
      cleanup();
    }
  },
);

it.each(["timeline", "thread", "continuation"] as const)(
  "lists own %s rows unaligned in compact density, with the first grouped avatar",
  async (layout) => {
    const props = {
      layout,
      compactAvatar: true,
      row: { ...row, authorId: "ab".repeat(32) },
      viewer: "ab".repeat(32),
      profile: { name: "author" },
      media: () => undefined,
      onOpenLink: () => true,
      canOpenLink: () => true,
      day: false,
      retry: undefined,
    };
    const root = document.documentElement;
    root.dataset.messageDensity = "compact";
    try {
      // The first row of a group, which is the one a flat list gives an avatar.
      const { container, rerender } = renderDom(
        <MessageRow {...props} stackPrevious={false} stackNext />,
      );
      expect(container.querySelector("[data-own]")).toBeNull();
      expect(container.querySelector("[data-viewer-message]")).toBeNull();
      expect(container.querySelector(".buzz-avatar")).toHaveAttribute(
        "data-size",
        "default",
      );
      expect(
        screen.getByRole("button", { name: "View author profile" }),
      ).toBeInTheDocument();
      rerender(<MessageRow {...props} stackPrevious />);
      expect(
        screen.queryByRole("button", { name: "View author profile" }),
      ).toBeNull();
      expect(container.querySelectorAll("time")).toHaveLength(1);
      expect(
        container.querySelector('time > [aria-hidden="true"]'),
      ).toHaveTextContent(/\d+:\d+/);
      // Choosing Default while mounted restores bubbles without a remount.
      rerender(<MessageRow {...props} stackPrevious={false} />);
      act(() => {
        root.dataset.messageDensity = "default";
      });
      await waitFor(() =>
        expect(
          container.querySelector("[data-viewer-message]"),
        ).toHaveTextContent("Root"),
      );
      expect(container.querySelector("[data-own]")).toHaveTextContent("Root");
      expect(container.querySelector(".buzz-avatar")).toHaveAttribute(
        "data-size",
        "small",
      );
      expect(
        screen.getByRole("button", { name: "View author profile" }),
      ).toBeInTheDocument();
    } finally {
      delete root.dataset.messageDensity;
      cleanup();
    }
  },
);

it.each(["timeline", "thread", "continuation"] as const)(
  "retains a focused grouped avatar until focus leaves in %s rows",
  (layout) => {
    const render = (stackPrevious: boolean) => (
      <>
        <button type="button">Elsewhere</button>
        <MessageRow
          row={{ ...row, authorId: "ab".repeat(32) }}
          profile={{ name: "author" }}
          media={() => undefined}
          onOpenLink={() => true}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
          layout={layout}
          stackPrevious={stackPrevious}
        />
      </>
    );
    try {
      const view = renderDom(render(false));
      const avatar = screen.getByRole("button", {
        name: "View author profile",
      });
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
      act(() => avatar.focus());
      // Window blur retains activeElement even though the control gets blur.
      fireEvent.blur(avatar, { relatedTarget: null });
      expect(avatar).toHaveFocus();
      view.rerender(render(true));
      expect(avatar).toHaveFocus();
      act(() => elsewhere.focus());
      expect(avatar).not.toBeInTheDocument();
      expect(elsewhere).toHaveFocus();
      view.rerender(render(false));
      view.rerender(render(true));
      expect(
        screen.queryByRole("button", { name: "View author profile" }),
      ).toBeNull();
      expect(elsewhere).toHaveFocus();
    } finally {
      cleanup();
    }
  },
);

it.each(["image", "file"] as const)(
  "places %s attachments outside the text bubble and omits empty bubbles",
  (kind) => {
    const props = {
      row: {
        ...row,
        content: "",
        attachments: [{ kind, url: "https://example.com/photo.png" }],
      },
      profile: undefined,
      media: () => undefined,
      onOpenLink: () => true,
      day: false,
      retry: undefined,
    };
    try {
      const { container, rerender } = renderDom(<MessageRow {...props} />);
      expect(container.querySelector("[class*=messageBubble]")).toBeNull();
      rerender(
        <MessageRow
          {...props}
          row={{ ...props.row, content: "Photo caption" }}
        />,
      );
      const bubble = container.querySelector("[class*=messageBubble]");
      const attachments = container.querySelector("[data-message-attachments]");
      expect(bubble).toHaveTextContent("Photo caption");
      expect(attachments).not.toBeNull();
      expect(bubble?.contains(attachments)).toBe(false);
      expect(bubble?.nextElementSibling).toBe(attachments);
      expect(screen.getByText("Photo caption")).toBeInTheDocument();
    } finally {
      cleanup();
    }
  },
);

it.each([true, false])(
  "aligns only own agent-audience entries and preserves expanded prose (own=%s)",
  (own) => {
    try {
      const { container } = renderDom(
        <MessageRow
          row={{
            ...row,
            audience: "agents",
            content: "A short preview\n\nMore details.",
          }}
          viewer={own ? row.authorId : "someone-else"}
          profile={{ name: "author" }}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />,
      );
      const audience = container.querySelector('[data-audience="agents"]');
      expect(audience?.hasAttribute("data-viewer-message")).toBe(own);
      fireEvent.click(
        screen.getByRole("button", { name: "author: A short preview…" }),
      );
      expect(screen.getByText("More details.")).toBeInTheDocument();
      expect(audience?.querySelector("[data-layout]")).not.toHaveAttribute(
        "data-viewer-message",
      );
    } finally {
      cleanup();
    }
  },
);

it.each(["", "Please review "])(
  "keeps chat links in their authored bubble with normal message interactions (caption=%s)",
  async (caption) => {
    const suffix = caption ? " before merge." : "";
    const content = `${caption}[Session: PR 45 fixes](buzz://channel/session-id)${suffix}`;
    const reply = vi.fn(),
      thread = vi.fn(),
      open = vi.fn(() => true),
      react = vi.fn();
    try {
      const { container } = renderDom(
        <MessageRow
          row={{ ...row, content }}
          viewer={row.authorId}
          profile={undefined}
          media={() => undefined}
          onOpenLink={open}
          day={false}
          retry={undefined}
          onReply={reply}
          onOpenThread={thread}
          quickControls={
            <button type="button" onClick={react}>
              React
            </button>
          }
        />,
      );
      const card = screen.getByRole("link", {
        name: "Session: PR 45 fixes",
      });
      const bubble = container.querySelector("[class*=messageBubble]");
      expect(card.closest("[data-solo-cards]")).toBeNull();
      expect(card.closest("[class*=messageBubble]")).toBe(bubble);
      expect(bubble).toHaveTextContent(
        `${caption}Session: PR 45 fixes${suffix}`,
      );
      expect(container.querySelector("[data-bubble]")).not.toBeNull();
      expect(container.querySelector("[data-own]")).not.toBeNull();
      expect(container.querySelectorAll("[data-message-id=root]")).toHaveLength(
        1,
      );
      fireEvent.click(card);
      expect(open).toHaveBeenCalledWith("buzz://channel/session-id", {
        rootId: "root",
      });
      fireEvent.click(screen.getByRole("button", { name: "Reply" }));
      expect(reply).toHaveBeenCalledWith("root");
      fireEvent.click(screen.getByRole("button", { name: "React" }));
      expect(react).toHaveBeenCalledOnce();
      expect(
        screen.getByRole("button", { name: "More message actions" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /23 replies/ }),
      ).toBeInTheDocument();
    } finally {
      cleanup();
    }
  },
);

it("keeps the timestamp seek action beside an inline chat link", () => {
  const seek = vi.fn();
  try {
    renderDom(
      <MessageRow
        row={{
          ...row,
          content: "⏱ 0:42 — [Session: Fix](buzz://channel/session-id)",
        }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => true}
        day={false}
        retry={undefined}
        onMediaTime={seek}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "0:42" }));
    expect(seek).toHaveBeenCalledWith(42);
    expect(
      screen
        .getByRole("link", { name: "Session: Fix" })
        .closest("[class*=messageBubble]"),
    ).not.toBeNull();
  } finally {
    cleanup();
  }
});

it("marks remote activity steps and animates only while active", () => {
  const subscribe = () => () => {};
  const profiles = new Map();
  const choices = {
    identities: [{ pubkey: row.authorId, execution: "remote" }],
  };
  const session = {
    viewer: "owner",
    channels: { list: () => listed, subscribeList: subscribe },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
    agentChoices: { snapshot: () => choices, subscribe },
  } as unknown as RelaySession;
  const props = {
    row: { ...row, audience: "agents" as const, replyCount: 0 },
    profile: { name: "Agent" },
    session,
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
    recordedActivity: {
      requestId: row.id,
      active: true,
      ownsLive: false,
      container: "standalone" as const,
    },
  };
  const view = renderDom(<MessageRow {...props} />);
  try {
    const trigger = screen.getByRole("button", { name: "Agent: Root" });
    const cloud = () => trigger.querySelector(".tabler-icon-cloud");
    expect(cloud()).toHaveAttribute("data-active", "true");
    expect(cloud()).toHaveAttribute("aria-hidden", "true");
    expect(trigger).not.toHaveTextContent("Remote");
    view.rerender(
      <MessageRow
        {...props}
        recordedActivity={{ ...props.recordedActivity, active: false }}
      />,
    );
    expect(cloud()).not.toBeNull();
    expect(cloud()).not.toHaveAttribute("data-active");
    fireEvent.click(trigger);
    expect(cloud()).toBeNull();
    fireEvent.click(trigger);
    expect(cloud()).not.toBeNull();
    view.rerender(<MessageRow {...props} viewer="someone-else" />);
    expect(cloud()).toBeNull();
  } finally {
    cleanup();
  }
});

it("identifies the author on each activity summary in a message group", () => {
  const props = {
    row: { ...row, audience: "agents" as const },
    profile: { name: "Activity author" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  try {
    const { rerender } = renderDom(<MessageRow {...props} stackNext />);
    expect(screen.getByTitle("Activity author")).toBeVisible();
    rerender(<MessageRow {...props} stackPrevious />);
    expect(screen.getByTitle("Activity author")).toBeVisible();
  } finally {
    cleanup();
  }
});

it("shows a branch summary with a quiet line", () => {
  try {
    renderDom(
      <MessageRow
        row={{ ...row, audience: "agents" }}
        profile={{ name: "Activity author" }}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        branchSummary={<button type="button">View 1 reply</button>}
      />,
    );
    expect(screen.getByRole("button", { name: "View 1 reply" })).toBeVisible();
  } finally {
    cleanup();
  }
});

it.each([280, 281])(
  "caps activity previews at 280 characters (%s input)",
  (length) => {
    const content = "🙂".repeat(length);
    try {
      renderDom(
        <MessageRow
          row={{ ...row, audience: "agents", content }}
          profile={{ name: "author" }}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />,
      );
      const preview = length === 280 ? content : `${"🙂".repeat(279)}…`;
      const trigger = screen.getByRole("button", {
        name: `author: ${preview}`,
      });
      expect(trigger).toHaveTextContent(preview);
      fireEvent.click(trigger);
      expect(screen.getByText(content)).toBeVisible();
      expect(trigger).not.toHaveTextContent(preview);
      fireEvent.click(trigger);
      expect(trigger).toHaveTextContent(preview);
    } finally {
      cleanup();
    }
  },
);

it("shows a message for agents as one line from its author to whom it addresses", () => {
  const agent = keypair();
  const rivet = "b".repeat(64);
  const tagged = (audience: string, content: string) =>
    foldMessages("channel", keypair().pubkey, [
      signed(agent, {
        kind: 9,
        content,
        created_at: 5,
        tags: [
          ["h", "channel"],
          ["p", rivet],
          ["audience", audience],
        ],
      }),
    ])[0] as ChannelMessage;
  expect(tagged("everyone", "hi").audience).toBeUndefined();
  expect(tagged("unknown", "hi").audience).toBeUndefined();
  const quiet = tagged(
    "agents",
    "@Rivet, **run** the suite\n\nThen report back to @Rivet.",
  );
  expect(quiet.audience).toBe("agents");
  try {
    renderDom(
      <MessageRow
        row={quiet}
        viewer={quiet.authorId}
        stackPrevious={false}
        stackNext={false}
        canOpenLink={() => true}
        profile={{ name: "Morgarita" }}
        participantProfiles={new Map([[rivet, { name: "Rivet" }]])}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    const line = screen.getByRole("button", {
      name: "Morgarita to Rivet: **run** the suite…",
    });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(line.parentElement?.querySelector("time")).toBeNull();
    // Reveal focuses the scroll anchor with tabIndex -1; on the button, that
    // would take the only toggle out of the Tab order.
    expect(line).not.toHaveAttribute("data-message-id");
    expect(line.parentElement).toHaveAttribute("data-message-id");
    expect(screen.queryByText(/Then report back/)).toBeNull();
    expect(line.parentElement?.querySelector("time:not(.sr-only)")).toBeNull();
    fireEvent.pointerEnter(line);
    expect(line.parentElement?.querySelector("time:not(.sr-only)")).toBeNull();
    fireEvent.click(line);
    expect(line).toHaveAttribute("aria-expanded", "true");
    // Opened, the line shows when it was sent.
    expect(line.parentElement?.querySelector("time")).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "View Morgarita profile" }),
    ).toBeNull();
    const expanded = screen.getByText("run").closest("[data-message-id]");
    expect(expanded?.querySelector("[data-viewer-message]")).toBeNull();
    expect(expanded?.querySelector('[class*="messageBubble"]')).toBeNull();
    expect(expanded?.querySelector("[data-own]")).toBeNull();

    // Base UI binds the trigger to its panel. One stable message anchor stays
    // outside the animated content, including while that content is retiring.
    const panelId = line.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId ?? "")).toContainElement(
      screen.getByText(/Then report back/),
    );
    expect(
      document.querySelectorAll(`[data-message-id="${quiet.id}"]`),
    ).toHaveLength(1);
    expect(line.parentElement).toHaveAttribute("data-message-id", quiet.id);
    // The body keeps later mentions but drops the one the line shows.
    expect(screen.getByText(/Then report back/)).toBeInTheDocument();
    expect(screen.queryByText("@Rivet,")).toBeNull();
    expect(screen.getByText("run").tagName).toBe("STRONG");
    // Anywhere in the open box folds it back.
    fireEvent.click(screen.getByText(/Then report back/));
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(line.parentElement?.querySelector("time:not(.sr-only)")).toBeNull();
  } finally {
    cleanup();
  }
});

it.each([false, true])(
  "coordination opens its actions only from context interaction (expanded=%s)",
  async (expanded) => {
    const onReply = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: write },
    });
    const content = "@Rivet, **run** the suite\n\nThen report back.";
    try {
      renderDom(
        <ToastProvider>
          <MessageRow
            row={{
              ...row,
              content,
              mentions: ["b".repeat(64)],
              audience: "agents",
            }}
            profile={{ name: "Morgarita" }}
            participantProfiles={new Map([["b".repeat(64), { name: "Rivet" }]])}
            media={() => undefined}
            onOpenLink={() => false}
            onReply={onReply}
            day={false}
            retry={undefined}
          />
        </ToastProvider>,
      );
      const toggle = screen.getByRole("button", { name: /Morgarita to Rivet/ });
      if (expanded) fireEvent.click(toggle);
      fireEvent.pointerEnter(toggle);
      expect(
        screen.queryByRole("button", { name: "More message actions" }),
      ).toBeNull();
      expect(
        screen.queryByRole("group", { name: "Message actions" }),
      ).toBeNull();
      fireEvent.contextMenu(
        expanded ? screen.getByText(/Then report back/) : toggle,
        {
          clientX: 20,
          clientY: 20,
          button: 2,
        },
      );
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Copy message" }),
      );
      expect(write).toHaveBeenCalledExactlyOnceWith(
        "[@Rivet](nostr:npub1hwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwasxw04hu), **run** the suite\n\nThen report back.",
      );
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
      toggle.focus();
      fireEvent.keyDown(toggle, { key: "F10", shiftKey: true });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Reply" }));
      await waitFor(() =>
        expect(onReply).toHaveBeenCalledExactlyOnceWith(row.id),
      );
      expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  },
);

it("keeps an agents message that opens with prose, or is only a mention, as written", () => {
  const rivet = "b".repeat(64);
  const line = (content: string) => {
    try {
      renderDom(
        <MessageRow
          row={{ ...row, content, mentions: [rivet], audience: "agents" }}
          profile={{ name: "Morgarita" }}
          participantProfiles={new Map([[rivet, { name: "Rivet" }]])}
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
        />,
      );
      return screen.getByRole("button").getAttribute("aria-label");
    } finally {
      cleanup();
    }
  };
  expect(line("thanks @Rivet")).toBe("Morgarita: thanks @Rivet");
  expect(line("@Rivet")).toBe("Morgarita: @Rivet");
});

it.each(["available", "human", "profiles disabled", "retired"])(
  "message activity action respects exact agent and active destinations: %s",
  async (mode) => {
    const author = "ab".repeat(32);
    let retired = false;
    const target = profileActivityViewTarget(author);
    const open = vi.fn();
    const canOpen = (value: string) =>
      !retired && !(mode === "profiles disabled" && value === target);
    try {
      renderDom(
        <MessageRow
          row={{
            ...row,
            authorId: author,
            ...(mode !== "human" ? { agentEnvelope: true as const } : {}),
          }}
          profile={undefined}
          media={() => undefined}
          onOpenLink={open}
          canOpenLink={canOpen}
          day={false}
          retry={undefined}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "More message actions" }),
      );
      await screen.findByRole("menu");
      if (mode === "available" || mode === "retired") {
        const item = screen.getByRole("menuitem", { name: "View activity" });
        expect(item.querySelector(".buzz-menu-icon svg")).toBeInTheDocument();
        retired = mode === "retired";
        fireEvent.click(item);
        if (retired) expect(open).not.toHaveBeenCalled();
        else expect(open).toHaveBeenCalledWith(target, { rootId: row.id });
      } else
        expect(
          screen.queryByRole("menuitem", { name: "View activity" }),
        ).not.toBeInTheDocument();
    } finally {
      cleanup();
    }
  },
);

it("opens an agent reply's activity at the turn of the message it answers", async () => {
  const author = "ab".repeat(32);
  const target = profileActivityViewTarget(author) as string;
  const open = vi.fn(() => true);
  try {
    renderDom(
      <MessageRow
        row={{
          ...row,
          id: "reply",
          authorId: author,
          agentEnvelope: true,
          threadRootId: "thread",
          request: "prompt",
        }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={open}
        canOpenLink={() => true}
        day={false}
        retry={undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "View activity" }),
    );
    expect(open).toHaveBeenCalledExactlyOnceWith(target, { rootId: "thread" });
    const opening = claimProfileTranscript(target) as number;
    expect(claimTranscriptFocus(opening)).toEqual(["reply", "prompt"]);
  } finally {
    cleanup();
  }
});

it("offers the viewer's own message the activity of each agent it names", async () => {
  const viewer = "cd".repeat(32);
  const first = "ab".repeat(32);
  const second = "ef".repeat(32);
  const person = "12".repeat(32);
  const open = vi.fn(() => true);
  const render = (
    mentions: string[],
    authorId = viewer,
    channel?: { channelType: "dm"; members: string[] },
  ) => {
    const list = {
      channels: channel ? [{ id: row.channelId, ...channel }] : [],
      status: "ready",
    };
    return renderDom(
      <MessageRow
        row={{ ...row, id: "prompt", authorId, mentions }}
        profile={undefined}
        viewer={viewer}
        agentPubkeys={new Set([first, second])}
        participantProfiles={
          new Map([[first, { name: "Carl", isAgent: true }]])
        }
        references={
          {
            channels: { list: () => list, subscribeList: () => () => {} },
          } as unknown as RelaySession
        }
        media={() => undefined}
        onOpenLink={open}
        canOpenLink={() => true}
        day={false}
        retry={undefined}
      />,
    );
  };
  const menu = async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    await screen.findByRole("menu");
  };
  const activityItems = () =>
    screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent)
      .filter((text) => text?.includes("activity"));
  try {
    // One agent: the item says whose activity it opens.
    render([first, person]);
    await menu();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "View Carl’s activity" }),
    );
    const target = profileActivityViewTarget(first) as string;
    expect(open).toHaveBeenCalledExactlyOnceWith(target, { rootId: "prompt" });
    expect(
      claimTranscriptFocus(claimProfileTranscript(target) as number),
    ).toEqual(["prompt"]);
    cleanup();

    // An agent without a name is called Agent, not a key fragment.
    render([second]);
    await menu();
    expect(activityItems()).toEqual(["View Agent’s activity"]);
    cleanup();

    // Several agents share one item, listing them by name in its submenu.
    open.mockClear();
    render([first, second]);
    await menu();
    expect(activityItems()).toEqual(["View activity"]);
    const trigger = screen.getByRole("menuitem", { name: "View activity" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    const agents = await screen.findByRole("menu", { name: "View activity" });
    expect(
      within(agents)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Carl", "Agent"]);
    fireEvent.click(within(agents).getByRole("menuitem", { name: "Agent" }));
    expect(open).toHaveBeenCalledExactlyOnceWith(
      profileActivityViewTarget(second),
      { rootId: "prompt" },
    );
    cleanup();

    // A one-to-one DM wakes its agent without a mention, including when the
    // peer's agent profile arrives after the viewer's message rendered and
    // the host supplies session without explicit references.
    const dmList = {
      channels: [
        { id: row.channelId, channelType: "dm", members: [viewer, first] },
      ],
      status: "ready",
    };
    const dmSession = {
      channels: { list: () => dmList, subscribeList: () => () => {} },
      unread: {
        subscribe: () => () => {},
        snapshot: () => undefined,
        subscribeSync: () => () => {},
        following: () => false,
      },
    } as unknown as RelaySession;
    const dmRow = { ...row, id: "prompt", authorId: viewer, mentions: [] };
    const dmMedia = () => undefined;
    const dmCanOpen = () => true;
    const dmAgents = new Set<string>();
    const dmView = renderDom(
      <MessageRow
        row={dmRow}
        profile={undefined}
        viewer={viewer}
        agentPubkeys={dmAgents}
        participantProfiles={new Map()}
        session={dmSession}
        media={dmMedia}
        onOpenLink={open}
        canOpenLink={dmCanOpen}
        day={false}
        retry={undefined}
      />,
    );
    dmView.rerender(
      <MessageRow
        row={dmRow}
        profile={undefined}
        viewer={viewer}
        agentPubkeys={dmAgents}
        participantProfiles={
          new Map([[first, { name: "Carl", isAgent: true }]])
        }
        session={dmSession}
        media={dmMedia}
        onOpenLink={open}
        canOpenLink={dmCanOpen}
        day={false}
        retry={undefined}
      />,
    );
    await menu();
    expect(activityItems()).toEqual(["View Carl’s activity"]);
    cleanup();

    // Someone else's message, or one naming no agent, has no activity; nor
    // does a group DM's unnamed agent.
    for (const [mentions, author, channel] of [
      [[first], person, undefined],
      [[person], viewer, undefined],
      [[], viewer, { channelType: "dm", members: [viewer, first, person] }],
    ] as const) {
      render(
        [...mentions],
        author,
        channel && { ...channel, members: [...channel.members] },
      );
      await menu();
      expect(
        screen.queryByRole("menuitem", { name: /activity/ }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  } finally {
    cleanup();
  }
});

it("keeps agent and human emoji reactions ordinary, without treating them as activity", () => {
  const agent = { id: "agent-reaction", authorId: "agent" };
  const repeatedAgent = { id: "agent-reaction-repeat", authorId: "agent" };
  const human = { id: "human-reaction", authorId: "human" };
  const firstCustomUrl = "https://emoji.example/party-one.png";
  const secondCustomUrl = "https://emoji.example/party-two.png";
  const reactions = [
    { content: "👀", events: [agent, human, repeatedAgent] },
    { content: "💬", events: [agent] },
    { content: "✅", events: [agent] },
    {
      content: ":party:",
      emoji: { shortcode: "party", url: firstCustomUrl },
      events: [agent, human],
    },
    {
      content: ":party:",
      emoji: { shortcode: "party", url: secondCustomUrl },
      events: [agent],
    },
    {
      content: ":empty:",
      emoji: { shortcode: "empty", url: "https://emoji.example/empty.png" },
      events: [],
    },
  ];
  const writes = { react: vi.fn(), remove: vi.fn() };
  const references = {
    channels: {
      list: () => ({ status: "ready", channels: [] }),
      subscribeList: () => () => {},
    },
    messages: writes,
  } as unknown as RelaySession;
  try {
    const view = renderDom(
      <MessageRow
        row={{ ...row, reactions }}
        references={references}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        agentPubkeys={new Set(["agent"])}
        participantProfiles={
          new Map([["agent", { name: "Other agent", isAgent: true }]])
        }
      />,
    );
    const reactionGroup = view.getByRole("group", { name: "Reactions" });
    expect(reactionGroup).toHaveAttribute("role", "group");
    expect(reactionGroup).toHaveAccessibleName("Reactions");
    expect(reactionGroup).toHaveAttribute(
      "data-copy-text",
      "👀 2, 💬 1, ✅ 1, :party: 2, :party: 1",
    );
    const badges = reactionGroup.querySelectorAll<HTMLElement>(
      ":scope > [data-reaction]",
    );
    expect(badges).toHaveLength(5);
    const firstBadge = badges.item(0);
    if (!firstBadge) throw new Error("Missing first reaction badge");
    expect(
      [...badges].map((badge) => badge.getAttribute("data-reaction")),
    ).toEqual(["👀", "💬", "✅", ":party:", ":party:"]);
    expect(
      [...reactionGroup.querySelectorAll('[data-reaction=":party:"]')].map(
        (badge) => badge.getAttribute("data-reaction-url"),
      ),
    ).toEqual([firstCustomUrl, secondCustomUrl]);
    expect(
      within(reactionGroup).getByRole("img", { name: "👀: 2 people" }),
    ).toBeVisible();
    expect(firstBadge).toHaveTextContent("2");
    expect(
      within(reactionGroup).getByRole("img", { name: "💬: 1 person" }),
    ).toBeVisible();
    expect(
      within(reactionGroup).getAllByRole("img", {
        name: ":party:: 2 people",
      }),
    ).toHaveLength(1);
    expect(
      within(reactionGroup).getAllByRole("img", {
        name: ":party:: 1 person",
      }),
    ).toHaveLength(1);
    expect(
      reactionGroup.querySelector(':scope > [data-reaction=":empty:"]'),
    ).toBeNull();
    expect(
      reactionGroup.querySelector(
        "button, a[href], input, select, textarea, [tabindex]",
      ),
    ).toBeNull();
    fireEvent.click(firstBadge);
    expect(writes.react).not.toHaveBeenCalled();
    expect(writes.remove).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("img", { name: "Other agent working" }),
    ).toBeNull();
  } finally {
    cleanup();
  }
});

it("lets message plugins open targets through the row's link handler", async () => {
  const contribution = <T extends object>(id: string, value: T) => ({
    id,
    title: id,
    key: `test.plugin/${id}`,
    pluginId: "test.plugin",
    revision: "one",
    ...value,
  });
  const listeners = new Set<() => void>();
  const reader = <T,>(get: () => readonly T[]) => ({
    snapshot: get,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  let retainedOpen: ((target: string) => boolean) | undefined;
  const renderer = contribution("body", {
    matches: () => true,
    component: ({
      message,
      open,
    }: {
      message: ChannelMessage;
      open(target: string): boolean;
    }) => {
      retainedOpen = open;
      return (
        <button type="button" onClick={() => open("panel:body")}>
          Body {message.content}
        </button>
      );
    },
  });
  let messages = [renderer];
  const inline = contribution("inline", {
    matches: () => [{ start: 0, end: 4 }],
    component: ({
      text,
      open,
    }: {
      text: string;
      open(target: string): boolean;
    }) => (
      <button type="button" onClick={() => open("panel:inline")}>
        Inline {text}
      </button>
    ),
  });
  const action = contribution("Open work", {
    matches: () => true,
    component: ({
      open,
      canOpen,
      close,
    }: {
      open(target: string): boolean;
      canOpen(target: string): boolean;
      close(): void;
    }) => (
      <button
        type="button"
        disabled={!canOpen("panel:action")}
        onClick={() => {
          open("panel:action");
          close();
        }}
      >
        Action open
      </button>
    ),
  });
  const none: never[] = [];
  const channelList = { channels: [], status: "ready" };
  const session = {
    viewer: "viewer",
    presence: {
      subscribe: () => () => {},
      status: () => "unknown",
      limited: () => false,
    },
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
    messages: { report: undefined },
    channels: { subscribeList: () => () => {}, list: () => channelList },
  } as unknown as RelaySession;
  const inlines = [inline];
  const actions = [action];
  const extensions = {
    tools: reader(() => none),
    inline: reader(() => inlines),
    actions: reader(() => actions),
    messages: reader(() => messages),
  };
  const open = vi.fn(() => true);
  const rowProps = {
    session,
    profile: undefined,
    media: () => undefined,
    onOpenLink: open,
    canOpenLink: (target: string) => target.startsWith("panel:"),
    day: false,
    retry: undefined,
  };
  try {
    renderDom(
      <MessageRow
        {...rowProps}
        row={{ ...row, id: "reply", threadRootId: "root", replyCount: 0 }}
        extensions={extensions}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Body Root" }));
    expect(open).toHaveBeenLastCalledWith("panel:body", { rootId: "root" });
    // The whole-body renderer hides inline text; remove it to reach inline.
    messages = [];
    act(() => {
      for (const listener of listeners) listener();
    });
    open.mockClear();
    expect(retainedOpen?.("panel:body")).toBe(false);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Inline Root" }));
    expect(open).toHaveBeenLastCalledWith("panel:inline", { rootId: "root" });
    fireEvent.click(
      screen.getByRole("button", { name: "More message actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open work" }));
    const button = await screen.findByRole("button", { name: "Action open" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(open).toHaveBeenLastCalledWith("panel:action", { rootId: "root" });
  } finally {
    cleanup();
  }
});

it("keeps coordination author artwork visible across grouping and disclosure changes", () => {
  const props = {
    row: {
      ...row,
      audience: "agents" as const,
      content: "Still working on this",
    },
    profile: { name: "Working agent" },
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const view = renderDom(<MessageRow {...props} stackPrevious={false} />);
  const authorArtwork = () =>
    view.container.querySelector(
      '[data-audience="agents"] [title="Working agent"]',
    );
  expect(authorArtwork()).not.toBeNull();
  view.rerender(<MessageRow {...props} stackPrevious />);
  expect(authorArtwork()).not.toBeNull();
  const disclosure = screen.getByRole("button", {
    name: "Working agent: Still working on this",
  });
  fireEvent.click(disclosure);
  expect(authorArtwork()).not.toBeNull();
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(authorArtwork()).not.toBeNull();
  view.rerender(<MessageRow {...props} stackPrevious day />);
  expect(authorArtwork()).not.toBeNull();
  cleanup();
});

it.each([0, 23])(
  "keeps working agents in the accessible summary alongside failures (%s replies)",
  (replyCount) => {
    const workingAgent = "a".repeat(64);
    const failedAgent = "b".repeat(64);
    const subscribe = () => () => {};
    const channels = { channels: [], status: "ready" };
    const profiles = new Map();
    const library = { identities: [{ pubkey: workingAgent, name: "Brain" }] };
    const typing = [
      { channelId: row.channelId, threadRootId: row.id, pubkey: workingAgent },
    ];
    const catalog = { entries: [] };
    const session = {
      channels: { list: () => channels, subscribeList: subscribe },
      messages: {},
      emoji: { snapshot: () => catalog, subscribe },
      profiles: { snapshot: () => profiles, subscribe },
      agentChoices: { snapshot: () => library, subscribe },
      typing: { snapshot: () => typing, subscribe },
    } as unknown as RelaySession;
    const noEntries: never[] = [];
    const empty = { snapshot: () => noEntries, subscribe };
    const entries = [
      {
        id: "failed-summary",
        key: "test:failed-summary",
        pluginId: "test",
        revision: "1",
        title: "Failed activity",
        placement: "message" as const,
        decoratesMessageSummary: true,
        component: ({
          renderMessageSummary,
        }: import("../conversation/contracts").ComposerAccessoryProps) =>
          renderMessageSummary?.({
            participants: [failedAgent],
            content: <span>1 failed</span>,
            label: "Pinky failed",
            ref: null,
          }) ?? null,
      },
    ];
    const view = renderMessage({
      row: { ...row, replyCount },
      session,
      scope: "test",
      onOpenThread: () => {},
      extensions: {
        inline: empty,
        links: empty,
        messages: empty,
        tools: empty,
        accessories: { snapshot: () => entries, subscribe },
      },
    });
    try {
      const summary = screen.getByRole("button", {
        name: replyCount
          ? "View thread: 23 replies. Brain working. Pinky failed"
          : "View thread: Brain working. Pinky failed",
      });
      expect(summary).toHaveTextContent("1 failed");
      expect(summary).not.toHaveTextContent("View thread");
      if (replyCount) expect(summary).not.toHaveTextContent("23 replies");
      expect(
        summary.querySelector('[data-thread-working] [data-state="working"]'),
      ).not.toBeNull();
    } finally {
      view.unmount();
    }
  },
);

function styleSession(viewer: string) {
  return {
    viewer,
    channels: {
      list: () => ({ channels: [], status: "ready" }),
      subscribeList: () => () => {},
    },
    messages: {},
    unread: {
      subscribe: () => () => {},
      subscribeSync: () => () => {},
      snapshot: () => undefined,
      following: () => false,
    },
  } as unknown as RelaySession;
}
const styleTargets = (container: HTMLElement) => {
  const payload =
    container.querySelector("[data-message-action-anchor]")?.parentElement ??
    container.querySelector("[data-message-attachments]")?.parentElement;
  if (!payload?.parentElement) throw new Error("Expected a message payload");
  return {
    message: container.querySelector("[data-layout]"),
    content: payload.parentElement,
    payload,
  };
};
it.each([
  { kind: "own text", viewer: row.authorId, attachments: [], own: true },
  {
    kind: "another author's text",
    viewer: "viewer",
    attachments: [],
    own: false,
  },
  {
    kind: "own attachment-only",
    viewer: row.authorId,
    attachments: [{ kind: "image" as const, url: "https://image.test/a.png" }],
    own: false,
  },
])(
  "marks $kind rows for own-message, bubble and attachment styling",
  ({ viewer, attachments, own }) => {
    const { container } = renderDom(
      <MessageRow
        row={{
          ...row,
          content: attachments.length ? "" : row.content,
          attachments,
        }}
        session={styleSession(viewer)}
        profile={undefined}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    try {
      const { message, content, payload } = styleTargets(container);
      const bubble = attachments.length === 0;
      expect(message?.hasAttribute("data-own")).toBe(own);
      expect(content.hasAttribute("data-bubble")).toBe(bubble);
      expect(payload.hasAttribute("data-attachments")).toBe(!bubble);
    } finally {
      cleanup();
    }
  },
);
it("keeps own-message and bubble styling off a shown thread root", () => {
  const { container } = renderDom(
    <MessageRow
      row={{ ...row, audience: "agents" }}
      session={styleSession(row.authorId)}
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  try {
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    const { message, content } = styleTargets(container);
    expect(message).not.toHaveAttribute("data-own");
    expect(content).not.toHaveAttribute("data-bubble");
  } finally {
    cleanup();
  }
});

it.each([
  {
    claim: undefined,
    fails: false,
    card: true,
    listed: ["notes.txt", "shot.png"],
  },
  { claim: "shot", fails: false, card: true, listed: ["notes.txt"] },
  {
    claim: "throws",
    fails: false,
    card: true,
    listed: ["notes.txt", "shot.png"],
  },
  {
    claim: "shot",
    fails: true,
    card: false,
    listed: ["notes.txt", "shot.png"],
  },
  // The host skips the message body here, so the card never mounts.
  {
    claim: "shot",
    fails: false,
    card: false,
    listed: ["notes.txt", "shot.png"],
    content: "",
  },
  {
    claim: "shot",
    fails: false,
    card: true,
    listed: ["notes.txt"],
    content: "[Session: PR 45 fixes](buzz://channel/session-id)",
  },
])(
  "lists only the attachments a message renderer does not claim: %o",
  ({ claim, fails, card, listed, content }) => {
    const entry = {
      id: "card",
      title: "Card",
      key: "fixture.card:card",
      pluginId: "fixture.card",
      revision: "one",
      matches: () => true,
      ...(claim
        ? {
            ownsAttachment: (
              _message: unknown,
              attachment: { url: string },
            ) => {
              if (claim === "throws") throw new Error("broken claim");
              return attachment.url.endsWith("shot.png");
            },
          }
        : {}),
      component: () => {
        if (fails) throw new Error("broken renderer");
        return <p>Plugin card</p>;
      },
    };
    // Stable snapshots: useSyncExternalStore rereads on every render.
    const none: never[] = [];
    const entries = [entry];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = renderDom(
      <MessageRow
        row={{
          ...row,
          ...(content === undefined ? {} : { content }),
          replyCount: 0,
          attachments: [
            {
              kind: "file",
              url: "https://media.test/notes.txt",
              name: "notes.txt",
            },
            {
              kind: "file",
              url: "https://media.test/shot.png",
              name: "shot.png",
            },
          ],
        }}
        profile={undefined}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: { snapshot: () => none, subscribe: () => () => {} },
          inline: { snapshot: () => none, subscribe: () => () => {} },
          messages: { snapshot: () => entries, subscribe: () => () => {} },
        }}
      />,
    );
    try {
      expect(!!screen.queryByText("Plugin card")).toBe(card);
      expect(!!screen.queryByText("Root")).toBe(!card && content === undefined);
      for (const name of ["notes.txt", "shot.png"])
        expect(screen.queryAllByText(name)).toHaveLength(
          listed.includes(name) ? 1 : 0,
        );
    } finally {
      view.unmount();
      error.mockRestore();
    }
  },
);

it("returns claimed attachments when a card fails late and claims again after reinstall", () => {
  let fail = false;
  const install = (revision: string) => ({
    id: "card",
    title: "Card",
    key: `fixture.card:card:${revision}`,
    pluginId: "fixture.card",
    revision,
    matches: () => true,
    ownsAttachment: (_message: unknown, attachment: { url: string }) =>
      attachment.url.endsWith("shot.png"),
    component: () => {
      if (fail) throw new Error("broken renderer");
      return <p>Plugin card</p>;
    },
  });
  // Stable snapshots: useSyncExternalStore rereads on every render.
  const none: never[] = [];
  let entries = [install("one")];
  const listeners = new Set<() => void>();
  const messages = {
    snapshot: () => entries,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const update = (next: typeof entries) =>
    act(() => {
      entries = next;
      for (const listener of listeners) listener();
    });
  const message = {
    ...row,
    replyCount: 0,
    attachments: [
      {
        kind: "file" as const,
        url: "https://media.test/notes.txt",
        name: "notes.txt",
      },
      {
        kind: "file" as const,
        url: "https://media.test/shot.png",
        name: "shot.png",
      },
    ],
  };
  const extensions = {
    tools: { snapshot: () => none, subscribe: () => () => {} },
    inline: { snapshot: () => none, subscribe: () => () => {} },
    messages,
  };
  const render = (next: typeof message) => (
    <MessageRow
      row={next}
      profile={undefined}
      media={(url) => url}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
      extensions={extensions}
    />
  );
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const view = renderDom(render(message));
  const listed = (name: string) => screen.queryAllByText(name).length;
  try {
    expect(screen.getByText("Plugin card")).toBeInTheDocument();
    expect(listed("shot.png")).toBe(0);

    // The same registration fails on a later render.
    fail = true;
    view.rerender(render({ ...message }));
    expect(screen.queryByText("Plugin card")).toBeNull();
    expect(screen.getByText("Root")).toBeInTheDocument();
    expect(listed("shot.png")).toBe(1);
    expect(listed("notes.txt")).toBe(1);

    // A reinstalled plugin is a new registration and gets a fresh start.
    fail = false;
    update([install("two")]);
    expect(screen.getByText("Plugin card")).toBeInTheDocument();
    expect(listed("shot.png")).toBe(0);
    expect(listed("notes.txt")).toBe(1);

    // Removing the plugin lists every attachment again.
    update([]);
    expect(screen.queryByText("Plugin card")).toBeNull();
    expect(listed("shot.png")).toBe(1);
  } finally {
    view.unmount();
    error.mockRestore();
  }
});

it.each(["unmatched", "collapsed"] as const)(
  "claims attachments again when a failed card remounts healthy (%s)",
  async (unmount) => {
    let fail = true;
    const entry = {
      id: "card",
      title: "Card",
      key: "fixture.card:card",
      pluginId: "fixture.card",
      revision: "one",
      matches: (message: { content: string }) =>
        message.content.includes("card"),
      ownsAttachment: (_message: unknown, attachment: { url: string }) =>
        attachment.url.endsWith("shot.png"),
      component: () => {
        if (fail) throw new Error("broken renderer");
        return <p>Plugin card</p>;
      },
    };
    // Stable snapshots: useSyncExternalStore rereads on every render.
    const none: never[] = [];
    const entries = [entry];
    const extensions = {
      tools: { snapshot: () => none, subscribe: () => () => {} },
      inline: { snapshot: () => none, subscribe: () => () => {} },
      messages: { snapshot: () => entries, subscribe: () => () => {} },
    };
    const message = {
      ...row,
      content: "A card",
      replyCount: 0,
      ...(unmount === "collapsed" ? { audience: "agents" as const } : {}),
      attachments: [
        {
          kind: "file" as const,
          url: "https://media.test/shot.png",
          name: "shot.png",
        },
      ],
    };
    const render = (next: typeof message) => (
      <MessageRow
        row={next}
        profile={{ name: "author" }}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={extensions}
      />
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = renderDom(render(message));
    const toggle = () =>
      fireEvent.click(screen.getByRole("button", { name: /^author: A card/ }));
    const listed = () => screen.queryAllByText("shot.png").length;
    try {
      if (unmount === "collapsed") toggle();
      expect(screen.queryByText("Plugin card")).toBeNull();
      expect(listed()).toBe(1);

      fail = false;
      if (unmount === "unmatched") {
        // An edit stops the match, then a later edit matches again.
        view.rerender(render({ ...message, content: "A note" }));
        expect(listed()).toBe(1);
        view.rerender(render({ ...message }));
      } else {
        // Closing to completion unmounts the panel; reopening remounts it.
        toggle();
        await waitFor(() => expect(listed()).toBe(0));
        expect(screen.getAllByText("A card")).toHaveLength(1);
        toggle();
      }
      expect(screen.getByText("Plugin card")).toBeInTheDocument();
      expect(listed()).toBe(0);
    } finally {
      view.unmount();
      error.mockRestore();
    }
  },
);

it("keeps a failed card's attachments listed under StrictMode", () => {
  const entry = {
    id: "card",
    title: "Card",
    key: "fixture.card:card",
    pluginId: "fixture.card",
    revision: "one",
    matches: (message: { content: string }) => message.content.includes("card"),
    ownsAttachment: (_message: unknown, attachment: { url: string }) =>
      attachment.url.endsWith("shot.png"),
    component: () => {
      throw new Error("broken renderer");
    },
  };
  const none: never[] = [];
  const entries = [entry];
  const extensions = {
    tools: { snapshot: () => none, subscribe: () => () => {} },
    inline: { snapshot: () => none, subscribe: () => () => {} },
    messages: { snapshot: () => entries, subscribe: () => () => {} },
  };
  const message = {
    ...row,
    content: "A card",
    replyCount: 0,
    attachments: [
      {
        kind: "file" as const,
        url: "https://media.test/shot.png",
        name: "shot.png",
      },
    ],
  };
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  // StrictMode replays mount effects: unmount, then mount the same failed boundary.
  const view = renderDom(
    <StrictMode>
      <MessageRow
        row={message}
        profile={{ name: "author" }}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={extensions}
      />
    </StrictMode>,
  );
  try {
    expect(screen.queryByText("Plugin card")).toBeNull();
    expect(screen.queryAllByText("shot.png")).toHaveLength(1);
  } finally {
    view.unmount();
    error.mockRestore();
  }
});

const listed = { channels: [], status: "ready" };

it.each([
  {
    case: "signed owner",
    forged: false,
    viewer: undefined,
    label: "Logan’s agent",
  },
  // The viewer's own agent omits the owner attribution.
  { case: "viewer's agent", forged: false, viewer: "owner", label: undefined },
  { case: "forged owner", forged: true, viewer: undefined, label: undefined },
])(
  "names an agent's owner from its signed profile ($case)",
  async ({ forged, viewer, label }) => {
    const agent = keypair();
    const owner = keypair();
    const signer = forged ? keypair() : owner;
    const conditions = "";
    const sig = bytesToHex(
      schnorr.sign(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              `nostr:agent-auth:${agent.pubkey}:${conditions}`,
            ),
          ),
        ),
        signer.secret,
      ),
    );
    // Relay-read events carry signature proof; only those get an owner check.
    const head = eventDto(
      signed(agent, {
        kind: 0,
        content: JSON.stringify({ name: "Quinn" }),
        tags: [["auth", owner.pubkey, conditions, sig]],
      }),
    );
    const quinn: Profile = { name: "Quinn", isAgent: true };
    const verifications = vi.mocked(attestedOwner);
    verifications.mockClear();
    // The owner's name arrives after verification, as a background load.
    const read = vi.fn(async () => {
      // Later than the render that requested it, so only a subscription shows it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return [profileEvent(owner, { name: "Logan" })];
    });
    const directory = createProfileDirectory({ read });
    directory.accept([head]);
    const subscribe = () => () => {};
    const session = {
      channels: { list: () => listed, subscribeList: subscribe },
      messages: {},
      profiles: directory.queries,
    } as unknown as RelaySession;
    const view = renderMessage({
      row: { ...row, authorId: agent.pubkey },
      profile: quinn,
      // Timelines pass row-selected profiles, which never include the owner.
      participantProfiles: new Map([[agent.pubkey, quinn]]),
      session,
      viewer: viewer === "owner" ? owner.pubkey : row.authorId,
    });
    try {
      const byline = view.container.querySelector("strong")?.parentElement;
      // The mention-chip agent mark sits beside the name either way.
      expect(byline?.querySelector("svg")).not.toBeNull();
      expect(verifications).toHaveBeenCalledWith(head);
      // Barrier: the real signature check has returned its verdict.
      await act(async () => {
        await verifications.mock.results[0]?.value;
      });
      const ownerRead = [
        [{ kinds: [0], authors: [owner.pubkey], limit: 500 }],
        expect.objectContaining({ priority: "background" }),
      ];
      if (label) {
        await waitFor(() =>
          expect(view.container).toHaveTextContent(`Quinn· ${label}`),
        );
        expect(read).toHaveBeenCalledWith(...ownerRead);
      } else if (viewer === "owner") {
        await expect(verifications.mock.results[0]?.value).resolves.toBe(
          owner.pubkey,
        );
        // Barrier: the owner's name has loaded, so a label would show now.
        await waitFor(() =>
          expect(directory.queries.snapshot().has(owner.pubkey)).toBe(true),
        );
        expect(view.container).not.toHaveTextContent("agent");
      } else {
        await expect(verifications.mock.results[0]?.value).resolves.toBe(
          undefined,
        );
        expect(view.container).not.toHaveTextContent("agent");
        expect(read).not.toHaveBeenCalled();
      }
    } finally {
      view.unmount();
      directory.dispose();
    }
  },
);

it.each(["timeline", "thread", "continuation"] as const)(
  "shows a reactive remote byline hint only to the agent's owner in %s",
  async (layout) => {
    const authorId = "a".repeat(64);
    const ownerId = "b".repeat(64);
    const user = userEvent.setup();
    const subscribe = () => () => {};
    const listeners = new Set<() => void>();
    const profiles = new Map();
    let choices: {
      identities: {
        pubkey: string;
        execution: "remote" | "local" | undefined;
        runtime?: string;
      }[];
    } = { identities: [] };
    const session = {
      viewer: ownerId,
      channels: { list: () => listed, subscribeList: subscribe },
      messages: {},
      profiles: { snapshot: () => profiles, subscribe },
      agentChoices: {
        snapshot: () => choices,
        subscribe(listener: () => void) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    } as unknown as RelaySession;
    const props = {
      layout,
      row: { ...row, authorId, agentEnvelope: true as const, replyCount: 0 },
      profile: { name: "Quinn" },
      session,
      stackPrevious: false,
    };
    const view = renderMessage(props);
    const execution = (value?: "remote" | "local", runtime?: string) => {
      act(() => {
        choices = {
          identities: [
            {
              pubkey: authorId,
              execution: value,
              ...(runtime ? { runtime } : {}),
            },
          ],
        };
        for (const listener of listeners) listener();
      });
    };
    const rerender = (
      patch: Partial<import("./MessageRow").MessageRowProps> = {},
    ) =>
      view.rerender(
        <MessageRow
          media={() => undefined}
          onOpenLink={() => false}
          day={false}
          retry={undefined}
          {...props}
          {...patch}
        />,
      );
    try {
      expect(screen.queryByText("Remote")).toBeNull();
      execution("remote", "block.builderlab/builderlab");
      const hint = screen.getByText("Remote");
      expect(hint).toBeVisible();
      expect(hint.closest("strong")).toBeNull();
      expect(hint).toHaveAttribute("tabindex", "0");
      await user.hover(hint);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "Runs remotely on Builderlab",
      );
      await user.unhover(hint);
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
      act(() => hint.focus());
      await waitFor(() =>
        expect(hint).toHaveAccessibleDescription(/Runs remotely on Builderlab/),
      );
      execution("remote", "another/provider");
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Runs on a remote machine",
      );
      execution("local");
      expect(screen.queryByText("Remote")).toBeNull();
      execution();
      expect(screen.queryByText("Remote")).toBeNull();
      execution("remote");
      rerender({ viewer: "c".repeat(64) });
      expect(screen.queryByText("Remote")).toBeNull();
      rerender({ stackPrevious: true });
      expect(screen.queryByText("Remote")).toBeNull();
      rerender({ row: { ...props.row, workflowOwnerId: ownerId } });
      expect(screen.queryByText("Remote")).toBeNull();
      rerender({ row: { ...row, authorId, replyCount: 0 } });
      expect(screen.queryByText("Remote")).toBeNull();
      rerender();
      expect(screen.getByText("Remote")).toBeVisible();
    } finally {
      view.unmount();
    }
  },
);

it("shows no agent mark or owner for a person", () => {
  const event = vi.fn();
  const subscribe = () => () => {};
  const none = new Map();
  const session = {
    channels: { list: () => listed, subscribeList: subscribe },
    messages: {},
    profiles: { snapshot: () => none, subscribe, event, ensure: vi.fn() },
  } as unknown as RelaySession;
  const view = renderMessage({ session, profile: { name: "Ana" } });
  try {
    expect(
      view.container
        .querySelector("strong")
        ?.parentElement?.querySelector("svg"),
    ).toBeNull();
    expect(event).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});

it("marks an edited body after its last line, and leaves an unedited one unmarked", () => {
  const render = (content: string, edited: boolean) =>
    renderDom(
      <MessageRow
        row={{ ...row, content, ...(edited ? { edited: true as const } : {}) }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
  try {
    render("First\n\nHi how are ya.", true);
    const inline = screen.getByText("(edited)");
    expect(inline.parentElement?.tagName).toBe("P");
    expect(inline.parentElement).toHaveTextContent("Hi how are ya. (edited)");
    expect(inline.parentElement?.nextElementSibling).toBeNull();
    cleanup();

    render("Intro\n\n```\ncode\n```", true);
    const block = screen.getByText("(edited)");
    expect(block.previousElementSibling?.tagName).toBe("PRE");
    expect(block.closest("pre, p")).toBeNull();
    cleanup();

    render("See the note.[^1]\n\n[^1]: Footnote text.", true);
    expect(screen.getByText("(edited)").previousElementSibling?.tagName).toBe(
      "SECTION",
    );
    cleanup();

    render("Read [the doc][d].\n\n[d]: https://example.com", true);
    expect(screen.getByText("(edited)").parentElement?.tagName).toBe("P");
    cleanup();

    render("- one\n- two", true);
    const item = screen.getByText("(edited)").parentElement;
    expect(item?.tagName).toBe("LI");
    expect(item).toHaveTextContent("two (edited)");
    cleanup();

    render("> quoted line", true);
    const quoted = screen.getByText("(edited)").parentElement;
    expect(quoted?.tagName).toBe("P");
    expect(quoted?.parentElement?.tagName).toBe("BLOCKQUOTE");
    cleanup();

    // The unboxed table styling selects `table:first-child + .edited:last-child`.
    render("| Day | Room |\n| --- | --- |\n| Thu | 4B |", true);
    const afterTable = screen.getByText("(edited)");
    expect(afterTable.previousElementSibling?.tagName).toBe("TABLE");
    expect(afterTable.parentElement?.firstElementChild?.tagName).toBe("TABLE");
    expect(afterTable.nextElementSibling).toBeNull();
    cleanup();

    render("🎉", true);
    expect(screen.getByText("(edited)").parentElement).toHaveAttribute(
      "data-single-emoji",
    );
    cleanup();

    renderDom(
      <MessageRow
        row={{
          ...row,
          content: "",
          edited: true,
          attachments: [
            { url: "https://example.com/notes.txt", kind: "file" as const },
          ],
        }}
        profile={undefined}
        media={(url) => url}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    expect(screen.getByText("(edited)").previousElementSibling).toHaveAttribute(
      "data-message-attachments",
    );
    cleanup();

    renderDom(
      <MessageRow
        row={{
          ...row,
          content: "+changed",
          edited: true,
          diff: { filePath: "a.ts", truncated: false },
        }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    expect(screen.getByText("(edited)").closest("pre")).toBeNull();
    cleanup();

    renderDom(
      <MessageRow
        row={{ ...row, content: "Done", edited: true, audience: "agents" }}
        profile={{ name: "Morgarita" }}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    const line = screen.getByRole("button", {
      name: "Morgarita: Done (edited)",
    });
    expect(within(line).getByText("(edited)")).toBeInTheDocument();
    fireEvent.click(line);
    expect(screen.getAllByText("(edited)")).toHaveLength(1);
    expect(line).not.toContainElement(screen.getByText("(edited)"));
    cleanup();

    const none: never[] = [];
    const cards = [
      {
        id: "card",
        title: "Card",
        key: "fixture.card:card",
        pluginId: "fixture.card",
        revision: "one",
        matches: () => true,
        component: () => <p>Plugin card</p>,
      },
    ];
    renderDom(
      <MessageRow
        row={{ ...row, content: "Card body", edited: true }}
        profile={undefined}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        extensions={{
          tools: { snapshot: () => none, subscribe: () => () => {} },
          inline: { snapshot: () => none, subscribe: () => () => {} },
          messages: { snapshot: () => cards, subscribe: () => () => {} },
        }}
      />,
    );
    // Inside the card's bubble, so above any reactions it holds.
    expect(screen.getByText("(edited)").parentElement).toBe(
      screen.getByText("Plugin card").closest("[data-message-action-anchor]"),
    );
    cleanup();

    render("Hi how are ya.", false);
    expect(screen.queryByText("(edited)")).toBeNull();
  } finally {
    cleanup();
  }
});

it.each([
  "agent",
  "failed",
  "stopped",
  "superseded",
  "human",
  "disabled",
  "retired",
  "coordination",
  "working",
  "helper working",
  "publishing",
  "unlinked",
])("opens the message conversation transcript from its byline: %s", (mode) => {
  const author = "ab".repeat(32);
  const target = profileActivityViewTarget(author);
  if (!target) throw new Error("Invalid fixture author");
  const rootId = "cd".repeat(32);
  const open = vi.fn(() => true);
  let available = mode !== "disabled";
  const owner = createRelaySession(null);
  const listeners = new Set<() => void>();
  const request = "request";
  const local = {
    scope: "test",
    agent: author,
    channelId: row.channelId,
    messageId: request,
    threadRootId: rootId,
    startedAt: 1,
    state: "working" as const,
    publishedMessageIds: mode === "unlinked" ? [] : [row.id],
  };
  let snapshot = {
    status: "listening",
    records: [],
    turns: [],
    trimmed: 0,
    typing: [],
    local: [local],
  } as ReturnType<RelaySession["agentActivity"]["snapshot"]>;
  const session = {
    ...owner.session,
    agentActivity: {
      ...owner.session.agentActivity,
      snapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
  try {
    renderDom(
      <MessageRow
        row={{
          ...row,
          authorId: author,
          threadRootId: rootId,
          ...(mode !== "human" ? { agentEnvelope: true as const } : {}),
          ...(mode === "coordination" ? { audience: "agents" as const } : {}),
        }}
        session={session}
        profile={undefined}
        media={() => undefined}
        onOpenLink={open}
        canOpenLink={() => available}
        day={false}
        retry={undefined}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /^View activity$/ }),
    ).not.toBeInTheDocument();
    act(() => {
      if (mode !== "working")
        snapshot = {
          ...snapshot,
          local: [
            {
              ...local,
              state:
                mode === "failed"
                  ? "error"
                  : mode === "stopped" || mode === "superseded"
                    ? mode
                    : "done",
              ...(mode === "publishing" ? { publishing: 1 } : {}),
            },
            ...(mode === "helper working"
              ? [{ ...local, agent: "ef".repeat(32) }]
              : []),
          ],
        };
      for (const listener of listeners) listener();
    });
    const link = screen.queryByRole("button", {
      name: /^View activity$/,
    });
    if (
      [
        "human",
        "disabled",
        "coordination",
        "working",
        "helper working",
        "publishing",
        "unlinked",
      ].includes(mode)
    ) {
      expect(link).not.toBeInTheDocument();
      return;
    }
    if (!link) throw new Error("Missing byline activity link");
    expect(link).toBeVisible();
    expect(
      link.parentElement?.parentElement?.querySelector("time"),
    ).not.toBeNull();
    available = mode !== "retired";
    fireEvent.click(link);
    if (mode === "retired") expect(open).not.toHaveBeenCalled();
    else {
      expect(open).toHaveBeenCalledExactlyOnceWith(target, { rootId });
      expect(profileTranscriptRequest(target)).toBeDefined();
    }
  } finally {
    cleanup();
    claimProfileTranscript(target);
    owner.dispose();
  }
});

it.each([false, true])(
  "keeps completion evidence after notification expiry (nested=%s)",
  (nested) => {
    vi.useFakeTimers();
    const local = createLocalAgentActivity();
    const owner = createRelaySession(null);
    const author = "ab".repeat(32);
    const rootId = "cd".repeat(32);
    const input = {
      scope: "test",
      agent: author,
      channelId: row.channelId,
      threadRootId: rootId,
    };
    local.begin({ ...input, messageId: rootId }).finish({ ok: true });
    const work = local.begin({ ...input, messageId: "actual-request" });
    work.started();
    work.reply(row.id);
    let snapshot = {
      ...owner.session.agentActivity.snapshot(),
      local: local.reader.work(),
    };
    const unsubscribe = local.reader.subscribeWork(() => {
      snapshot = { ...snapshot, local: local.reader.work() };
    });
    const session = {
      ...owner.session,
      agentActivity: {
        ...owner.session.agentActivity,
        snapshot: () => snapshot,
        subscribe: local.reader.subscribeWork,
      },
    };
    try {
      const show = () => (
        <MessageRow
          row={{
            ...row,
            authorId: author,
            agentEnvelope: true,
            threadRootId: rootId,
            ...(nested ? { replyParentId: rootId } : {}),
          }}
          session={session}
          profile={undefined}
          media={() => undefined}
          onOpenLink={() => true}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />
      );
      renderDom(show());
      act(() => vi.advanceTimersByTime(REPLY_CORRELATION_MS + 1));
      expect(
        screen.queryByRole("button", { name: /^View activity$/ }),
      ).not.toBeInTheDocument();
      act(() => work.finish({ ok: true }));
      expect(
        screen.getByRole("button", { name: /^View activity$/ }),
      ).toBeVisible();
      cleanup();
      renderDom(show());
      expect(
        screen.getByRole("button", { name: /^View activity$/ }),
      ).toBeVisible();
      let retry: ReturnType<typeof local.begin>;
      act(() => {
        retry = local.begin({ ...input, messageId: "actual-request" });
      });
      expect(
        screen.queryByRole("button", { name: /^View activity$/ }),
      ).not.toBeInTheDocument();
      act(() => retry.finish({ ok: true }));
      expect(
        screen.getByRole("button", { name: /^View activity$/ }),
      ).toBeVisible();
    } finally {
      cleanup();
      unsubscribe();
      owner.dispose();
      vi.useRealTimers();
    }
  },
);

it("notes a thread's unsent reply on its summary until the thread's composer shows it", () => {
  const scope = `https://demo.invalid:${"a".repeat(64)}`;
  // Drafts are keyed by a real event id.
  const root = { ...row, id: "d".repeat(64) };
  const key = `draft:${root.channelId}:thread:${root.id}`;
  const channels = { channels: [], status: "ready" };
  const profiles = new Map();
  const library = { identities: [] };
  const typing: readonly never[] = [];
  const session = {
    scope,
    channels: { list: () => channels, subscribeList: () => () => {} },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe: () => () => {} },
    agentChoices: { snapshot: () => library, subscribe: () => () => {} },
    typing: { snapshot: () => typing, subscribe: () => () => {} },
  } as unknown as RelaySession;
  function Composer({ shown }: { shown: boolean }) {
    useShowingDraft(scope, key, shown);
    return null;
  }
  let view = renderMessage({
    session,
    row: { ...root, replyCount: 0 },
    onOpenThread: () => {},
  });
  try {
    // A message nobody replied to has no line until a reply is drafted.
    expect(screen.queryByRole("button", { name: /^View thread/ })).toBeNull();
    act(() => {
      writeView(scope, key, { text: "Half a reply", recipients: [] });
    });
    const first = screen.getByRole("button", {
      name: "View thread: Draft reply",
    });
    expect(first).toHaveTextContent("Draft reply");
    expect(first).not.toHaveTextContent("View thread");
    view.unmount();
    view = renderMessage({ session, row: root, onOpenThread: () => {} });
    const summary = screen.getByRole("button", {
      name: "View thread: 23 replies. Draft reply",
    });
    expect(summary.querySelector("[data-thread-draft]")).toHaveTextContent(
      "·Draft",
    );
    // A retained tab's composer is mounted but out of sight.
    const open = renderDom(<Composer shown={false} />);
    expect(summary.querySelector("[data-thread-draft]")).not.toBeNull();
    open.rerender(<Composer shown />);
    expect(
      screen.getByRole("button", { name: "View thread: 23 replies" }),
    ).toBe(summary);
    expect(summary.querySelector("[data-thread-draft]")).toBeNull();
    open.unmount();
    expect(summary.querySelector("[data-thread-draft]")).not.toBeNull();
    act(() => clearView(scope, key));
    expect(summary.querySelector("[data-thread-draft]")).toBeNull();
  } finally {
    view.unmount();
    localStorage.clear();
  }
});

it("words a thread's draft by its replies even while an activity line hides their count", () => {
  const summary = (replied: boolean) =>
    renderDom(
      <ReplySummary
        count={0}
        hideEmptyLabel
        draft
        replied={replied}
        participants={[]}
        resolveName={(id) => id}
        media={() => undefined}
      />,
    );
  const busy = summary(true);
  expect(busy.container.querySelector("[data-thread-draft]")).toHaveTextContent(
    /^·Draft$/,
  );
  busy.unmount();
  const fresh = summary(false);
  expect(
    fresh.container.querySelector("[data-thread-draft]"),
  ).toHaveTextContent(/^Draft reply$/);
  fresh.unmount();
});

it.each(["public", "agents"] as const)(
  "marks the active thread's %s root as current and clears it on deselection",
  (audience) => {
    const props = {
      row:
        audience === "agents" ? { ...row, audience: "agents" as const } : row,
      profile: { name: "Author" },
      media: () => undefined,
      onOpenLink: () => false,
      day: false,
      retry: undefined,
    };
    try {
      const view = renderDom(<MessageRow {...props} threadOpen />);
      const root = view.container.querySelector('[data-message-id="root"]');
      expect(root).toHaveAttribute("aria-current", "true");
      expect(
        view.container.querySelectorAll('[aria-current="true"]'),
      ).toHaveLength(1);
      const surface = root?.matches("[data-highlight-surface]")
        ? root
        : root?.querySelector("[data-highlight-surface]");
      expect(surface).toHaveAttribute("data-thread-open");
      if (audience === "agents") {
        const toggle = screen.getByRole("button", { name: "Author: Root" });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-expanded", "true");
        expect(root).toHaveAttribute("aria-current", "true");
        expect(surface).toHaveAttribute("data-thread-open");
        expect(
          view.container.querySelectorAll('[aria-current="true"]'),
        ).toHaveLength(1);
      }
      view.rerender(<MessageRow {...props} threadOpen={false} />);
      expect(root).not.toHaveAttribute("aria-current");
      expect(surface).not.toHaveAttribute("data-thread-open");
    } finally {
      cleanup();
    }
  },
);

it.each([true, false])(
  "renders one timestamp for a timed forward with seeking=%s",
  (canSeek) => {
    const seek = vi.fn();
    const note = "⏱ 0:21 — **Review** this cut";
    const snapshot = {
      id: "a".repeat(64),
      channelId: "source",
      authorId: "b".repeat(64),
      authorName: "Original Author",
      createdAt: 1,
      content: "Copied content",
    };
    const view = renderMessage({
      row: {
        ...row,
        content:
          note +
          "\n\nForwarded message from Original Author\n\n> Copied content",
        forward: { note, snapshot },
      },
      ...(canSeek ? { onMediaTime: seek } : {}),
    });
    try {
      expect(screen.getByText("Review").tagName).toBe("STRONG");
      expect(view.container).toHaveTextContent("Review this cut");
      expect(view.container).toHaveTextContent("Copied content");
      expect(view.container.textContent?.match(/0:21/g)).toHaveLength(1);
      expect(view.container).not.toHaveTextContent("⏱");
      if (canSeek) {
        fireEvent.click(screen.getByRole("button", { name: "0:21" }));
        expect(seek).toHaveBeenCalledExactlyOnceWith(21);
      } else {
        expect(screen.queryByRole("button", { name: "0:21" })).toBeNull();
        expect(screen.getByText("0:21").tagName).toBe("SPAN");
      }
    } finally {
      view.unmount();
    }
  },
);

it.each([true, false])(
  "keeps an emoji forward note in a normal bubble with timestamp=%s",
  (timed) => {
    const note = timed ? "⏱ 0:21 — 👍" : "👍";
    const snapshot = {
      id: "a".repeat(64),
      channelId: "source",
      authorId: "b".repeat(64),
      authorName: "Original Author",
      createdAt: 1,
      content: "Copied content",
    };
    const view = renderMessage({
      row: {
        ...row,
        content:
          note +
          "\n\nForwarded message from Original Author\n\n> Copied content",
        forward: { note, snapshot },
      },
    });
    try {
      expect(
        view.container.querySelector('[data-emoji-only="true"]'),
      ).toBeNull();
      expect(screen.getAllByText("Copied content")).toHaveLength(1);
      expect(view.container).toHaveTextContent("👍");
      expect(view.container).not.toHaveTextContent("⏱");
      if (timed)
        expect(view.container.textContent?.match(/0:21/g)).toHaveLength(1);
    } finally {
      view.unmount();
    }
  },
);

it("opens the thread when a file drag rests on its summary, unless already open", () => {
  vi.useFakeTimers();
  try {
    const onOpenThread = vi.fn();
    // jsdom drag events carry no pointer position, and each drag here comes
    // in at its own point.
    let clientX = 1;
    const drag = (
      kind: "dragEnter" | "dragOver" | "dragLeave",
      target: HTMLElement,
    ) => {
      const event = createEvent[kind](target, {
        dataTransfer: { types: ["Files"] },
      });
      Object.defineProperty(event, "clientX", { value: clientX });
      fireEvent(target, event);
    };
    // The delay ends, and the target opens on the drag's next dragover.
    const rest = (summary: HTMLElement) => {
      vi.advanceTimersByTime(SPRING_LOAD_DELAY_MS);
      drag("dragOver", summary);
    };
    const props = {
      row,
      profile: undefined,
      media: () => undefined,
      onOpenLink: () => false,
      day: false,
      retry: undefined,
      onOpenThread,
    };
    const view = renderDom(<MessageRow {...props} />);
    const summary = screen.getByRole("button", {
      name: "View thread: 23 replies",
    });
    drag("dragEnter", summary);
    vi.advanceTimersByTime(SPRING_LOAD_GRACE_MS);
    expect(summary).toHaveAttribute("data-spring-loaded", "on");
    rest(summary);
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith("root", "root");
    drag("dragLeave", summary);
    clientX = 2;
    view.rerender(<MessageRow {...props} threadOpen />);
    const opened = screen.getByRole("button", {
      name: "View thread: 23 replies",
    });
    drag("dragEnter", opened);
    expect(opened).not.toHaveAttribute("data-spring-loaded");
    rest(opened);
    expect(onOpenThread).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("renames a mounted relayed line's date when the time zone changes", async () => {
  const NativeFormat = Intl.DateTimeFormat;
  let timeZone = "Europe/London";
  function dateTimeFormat(
    locale?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ) {
    return new NativeFormat(locale ?? "en-US", { timeZone, ...options });
  }
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(dateTimeFormat);
  const subscribe = () => () => {};
  const profiles = new Map([["zerk", { name: "Zerk", isAgent: true }]]);
  const session = {
    viewer: "owner",
    channels: {
      list: () => ({ status: "ready", channels: [] }),
      subscribeList: subscribe,
    },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
  } as unknown as RelaySession;
  try {
    renderDom(
      <MessageRow
        row={{
          ...row,
          authorId: "owner",
          replyCount: 0,
          content: "Rebase on main",
          relayedFrom: { agent: "zerk", verified: true },
        }}
        profile={{ name: "Gil" }}
        session={session}
        viewer="owner"
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
      />,
    );
    const name = () =>
      screen
        .getByRole("button", { name: /^Zerk: Rebase on main/ })
        .getAttribute("aria-label");
    expect(name()).toMatch(/GMT|BST/);
    await Promise.resolve();
    timeZone = "America/Los_Angeles";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(name()).toMatch(/PDT|PST/);
  } finally {
    cleanup();
    vi.restoreAllMocks();
  }
});

it("draws a verified relayed message as its agent's quiet line, never the signer's", () => {
  const subscribe = () => () => {};
  const profiles = new Map([
    ["zerk", { name: "Zerk", isAgent: true }],
    ["juno", { name: "Juno", isAgent: true }],
  ]);
  const session = {
    viewer: "owner",
    channels: {
      list: () => ({
        status: "ready",
        channels: [{ id: "source", name: "rebase", channelType: "stream" }],
      }),
      subscribeList: subscribe,
    },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
  } as unknown as RelaySession;
  const relayed = (verified: boolean, channelId?: string) => ({
    ...row,
    authorId: "owner",
    replyCount: 0,
    reactions: [{ content: "👍", events: [{ id: "r1", authorId: "juno" }] }],
    mentions: ["juno"],
    content: "@Juno Relayed for Zerk\n\nRebase on main",
    relayedFrom: {
      agent: "zerk",
      notice: "@Juno Relayed for Zerk",
      verified,
      ...(channelId ? { channelId } : {}),
    },
  });
  const props = {
    profile: { name: "Gil" },
    session,
    viewer: "owner",
    media: () => undefined,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const when = formatFullTimestamp(row.createdAt);
  try {
    const view = renderDom(
      <MessageRow {...props} row={relayed(true, "source")} />,
    );
    const trigger = screen.getByRole("button", {
      name: `Zerk from #rebase: Rebase on main, ${when}`,
    });
    expect(screen.queryByText(/Relayed for/)).toBeNull();
    // The source chat stays a link on the line, above its button.
    expect(screen.getByRole("link", { name: /rebase/ })).toBeVisible();
    expect(view.container.querySelector("[data-viewer-message]")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByText("Sent as you · to Juno")).toBeVisible();
    expect(screen.getByText("Rebase on main")).toBeVisible();
    expect(screen.queryByText(/Relayed for/)).toBeNull();
    // The line carries no reactions row.
    expect(view.container.querySelector("[data-message-reactions]")).toBeNull();
    // A thread on the line stays in view while it is collapsed.
    fireEvent.click(trigger);
    view.rerender(
      <MessageRow
        {...props}
        row={{ ...relayed(true, "source"), replyCount: 2 }}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: `Zerk from #rebase: Rebase on main, 2 replies, ${when}`,
      }),
    ).toBeVisible();
    expect(screen.getByText("2 replies")).toBeVisible();
    // A chat the reader is not in stays unnamed.
    view.rerender(<MessageRow {...props} row={relayed(true, "elsewhere")} />);
    expect(
      screen.getByRole("button", { name: `Zerk: Rebase on main, ${when}` }),
    ).toBeVisible();
    // Unverified, it is the signer's ordinary message with its notice.
    view.rerender(<MessageRow {...props} row={relayed(false, "source")} />);
    expect(screen.getByText(/Relayed for Zerk/)).toBeVisible();
    expect(
      view.container.querySelector("[data-message-reactions]"),
    ).not.toBeNull();
  } finally {
    cleanup();
  }
});

it("reads a relayed line's date when Message timestamps hides its clock", () => {
  setClockPreference({ messageTimestamps: "hide" });
  const subscribe = () => () => {};
  const profiles = new Map([["zerk", { name: "Zerk", isAgent: true }]]);
  const list = { status: "ready", channels: [] };
  const session = {
    viewer: "owner",
    channels: { list: () => list, subscribeList: subscribe },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
  } as unknown as RelaySession;
  const view = renderDom(
    <MessageRow
      row={{
        ...row,
        authorId: "owner",
        replyCount: 0,
        content: "Rebase on main",
        relayedFrom: { agent: "zerk", verified: true },
      }}
      profile={{ name: "Gil" }}
      session={session}
      viewer="owner"
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  try {
    expect(
      screen.getByRole("button", {
        name: `Zerk: Rebase on main, ${formatFullTimestamp(row.createdAt)}`,
      }),
    ).toBeVisible();
    // No clock shows on the line.
    expect(view.container.querySelector("time [aria-hidden]")).toBeNull();
  } finally {
    cleanup();
    setClockPreference({ messageTimestamps: "show" });
  }
});

it("preserves verified agent identity in quiet activity for notice-free relays and supports openRequest on RelayedMessageRow", async () => {
  const subscribe = () => () => {};
  const profiles = new Map<string, Profile>([
    ["nova", { name: "Nova", isAgent: true }],
    ["owner", { name: "Avery" }],
  ]);
  const list = { status: "ready", channels: [] };
  const session = {
    viewer: "owner",
    channels: { list: () => list, subscribeList: subscribe },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
  } as unknown as RelaySession;
  const baseRow: ChannelMessage = {
    ...row,
    authorId: "owner",
    replyCount: 0,
    content: "Relayed for Nova\n\nDetailed report body",
    relayedFrom: {
      agent: "nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  };
  // Notice-free verified relay with audience="agents": stays in quiet activity
  // attributed to Nova (never Avery) without RelayedMessageRow attribution footer.
  const quietRelayRow: ChannelMessage = {
    ...row,
    authorId: "owner",
    audience: "agents",
    replyCount: 0,
    content: "Quiet progress update",
    relayedFrom: {
      agent: "nova",
      verified: true,
    },
  };
  const view = renderDom(
    <MessageRow
      row={quietRelayRow}
      profile={{ name: "Avery" }}
      session={session}
      viewer="owner"
      media={() => undefined}
      onOpenLink={() => false}
      day={false}
      retry={undefined}
    />,
  );
  try {
    const quietTrigger = screen.getByRole("button", {
      name: "Nova: Quiet progress update",
    });
    expect(quietTrigger).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Avery:/ })).toBeNull();
    const user = userEvent.setup();
    await user.click(quietTrigger);
    expect(quietTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText(/Sent as you/)).toBeNull();

    // Controlled openRequest opens RelayedMessageRow inline and still permits manual collapse.
    const token1 = { id: 1 };
    view.rerender(
      <MessageRow
        row={baseRow}
        profile={{ name: "Avery" }}
        session={session}
        viewer="owner"
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        openRequest={token1}
      />,
    );
    const trigger = screen.getByRole("button", {
      name: /^Nova: Detailed report body/,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Detailed report body")).toBeVisible();
    expect(screen.getByText(/Sent as you/)).toBeVisible();

    // User can manually collapse it; remounting with the same token keeps it collapsed.
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    view.unmount();
    const remounted = renderDom(
      <MessageRow
        row={baseRow}
        profile={{ name: "Avery" }}
        session={session}
        viewer="owner"
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        openRequest={token1}
      />,
    );
    const remountedTrigger = screen.getByRole("button", {
      name: /^Nova: Detailed report body/,
    });
    expect(remountedTrigger).toHaveAttribute("aria-expanded", "false");

    // A new openRequest token opens it inline again.
    remounted.rerender(
      <MessageRow
        row={baseRow}
        profile={{ name: "Avery" }}
        session={session}
        viewer="owner"
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        openRequest={{ id: 2 }}
      />,
    );
    expect(remountedTrigger).toHaveAttribute("aria-expanded", "true");

    // A quiet verified-relay thread title (audience="agents" + threadTitle)
    // attributes the title row to the verified agent with its notice stripped.
    remounted.rerender(
      <MessageRow
        row={{
          ...row,
          authorId: "owner",
          audience: "agents",
          threadTitle: true,
          threadTitleFromEdit: true,
          replyCount: 0,
          content: "Relayed for Nova\n\nQuiet title update",
          relayedFrom: {
            agent: "nova",
            verified: true,
            notice: "Relayed for Nova",
          },
        }}
        profile={{ name: "Avery" }}
        session={session}
        viewer="owner"
        media={() => undefined}
        onOpenLink={() => false}
        onOpenThread={() => {}}
        day={false}
        retry={undefined}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /^Thread by Nova: Quiet title update/,
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Thread by Avery:/ }),
    ).toBeNull();
  } finally {
    cleanup();
  }
});
it("keeps a media disclosure focused and restores its state when the row returns", async () => {
  const props = {
    row: {
      ...row,
      attachments: [
        { kind: "image" as const, url: "https://relay.test/media/one.gif" },
      ],
    },
    scope: "media-disclosure-test",
    profile: undefined,
    media: (url: string) => url,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const toggle = (name: string) => screen.getByRole("button", { name });
  const image = () =>
    screen.queryByRole("link", { name: "Open image attachment" });
  try {
    const view = renderDom(<MessageRow {...props} />);
    const user = userEvent.setup();
    toggle("Hide image").focus();
    await user.keyboard("{Enter}");
    expect(toggle("Image")).toHaveFocus();
    expect(toggle("Image")).toHaveTextContent("Image");
    expect(toggle("Image")).toHaveAttribute("aria-expanded", "false");
    expect(
      document.getElementById(
        toggle("Image").getAttribute("aria-controls") ?? "",
      ),
    ).toBeEmptyDOMElement();
    expect(image()).toBeNull();
    view.unmount();
    renderDom(<MessageRow {...props} />);
    expect(toggle("Image")).toHaveAttribute("aria-expanded", "false");
    toggle("Image").focus();
    await user.keyboard(" ");
    expect(toggle("Hide image")).toHaveAttribute("aria-expanded", "true");
    expect(toggle("Hide image")).toHaveFocus();
    expect(image()).toBeVisible();
  } finally {
    cleanup();
  }
});

it("a timecode opens only its video group and saves that choice", () => {
  const props = {
    row: {
      ...row,
      attachments: [
        { kind: "image" as const, url: "https://relay.test/media/still.png" },
        { kind: "video" as const, url: "https://relay.test/media/clip.mp4" },
      ],
    },
    scope: "timecode-test",
    profile: undefined,
    media: (url: string) => `/api/relay/media?url=${encodeURIComponent(url)}`,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const toggle = (name: string) => screen.getByRole("button", { name });
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  try {
    const view = renderDom(<MessageRow {...props} />);
    fireEvent.click(toggle("Hide image"));
    fireEvent.click(toggle("Hide video"));
    view.rerender(
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, 1)}
      />,
    );
    expect(toggle("Hide video")).toHaveAttribute("aria-expanded", "true");
    expect(toggle("Image")).toHaveAttribute("aria-expanded", "false");
    const video = () => {
      const element = view.container.querySelector("video");
      if (!element) throw new Error("Expected the inline video to be visible");
      return element;
    };
    fireEvent.loadedMetadata(video());
    expect(video().currentTime).toBe(5);
    expect(play).toHaveBeenCalledTimes(1);

    fireEvent.click(toggle("Hide video"));
    fireEvent.click(toggle("Video"));
    fireEvent.loadedMetadata(video());
    expect(video().paused).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);

    view.rerender(
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, 2)}
      />,
    );
    fireEvent.loadedMetadata(video());
    expect(video().currentTime).toBe(5);
    expect(play).toHaveBeenCalledTimes(2);
    view.unmount();
    renderDom(<MessageRow {...props} />);
    expect(toggle("Hide video")).toHaveAttribute("aria-expanded", "true");
  } finally {
    play.mockRestore();
    cleanup();
  }
});

it("hides and shows a masonry as one group, and a timecode opens it to seek its video", () => {
  measureMasonry();
  const props = {
    row: {
      ...row,
      attachments: [
        { kind: "image" as const, url: "https://relay.test/media/still.png" },
        { kind: "video" as const, url: "https://relay.test/media/clip.mp4" },
      ],
    },
    scope: "masonry-seek-test",
    profile: undefined,
    media: (url: string) => `/api/relay/media?url=${encodeURIComponent(url)}`,
    onOpenLink: () => false,
    onOpenMediaReview: () => {},
    day: false,
    retry: undefined,
  };
  const toggle = (name: string) => screen.getByRole("button", { name });
  const masonry = () => document.querySelector("[data-photo-masonry]");
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  try {
    const view = renderDom(<MessageRow {...props} />);
    expect(masonry()).not.toBeNull();
    fireEvent.click(toggle("Hide 2 photos and videos"));
    expect(masonry()).toBeNull();
    view.rerender(
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, 1)}
      />,
    );
    expect(masonry()?.querySelectorAll("[data-masonry-tile]")).toHaveLength(2);
    const video = masonry()?.querySelector("video");
    if (!video) throw new Error("Expected the video to play in its tile");
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(5);
    expect(play).toHaveBeenCalledTimes(1);
  } finally {
    play.mockRestore();
    cleanup();
  }
});

it.each(["enclosing message", "row"] as const)(
  "keeps a retired seek from reopening the video when the %s remounts",
  async (remount) => {
    const props = {
      row: {
        ...row,
        ...(remount === "enclosing message"
          ? { audience: "agents" as const }
          : {}),
        attachments: [
          { kind: "video" as const, url: "https://relay.test/media/clip.mp4" },
        ],
      },
      profile: { name: "Agent" },
      scope: `seek-remount-${remount}`,
      media: (url: string) => `/api/relay/media?url=${encodeURIComponent(url)}`,
      onOpenLink: () => false,
      day: false,
      retry: undefined,
    };
    const seek = (request: number) => (
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, request)}
      />
    );
    const first = seek(1);
    const toggle = (name: string) => screen.getByRole("button", { name });
    const fold = () =>
      fireEvent.click(screen.getByRole("button", { name: "Agent: Root" }));
    const foldAndUnmount = async () => {
      fold();
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: /^(Hide video|Video)$/ }),
        ).toBeNull(),
      );
    };
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue();
    const view = renderDom(first);
    const playAtTimecode = (count: number) => {
      const video = view.container.querySelector("video");
      if (!video) throw new Error("Expected a visible video");
      fireEvent.loadedMetadata(video);
      expect(video.currentTime).toBe(5);
      expect(play).toHaveBeenCalledTimes(count);
    };
    try {
      if (remount === "enclosing message") fold();
      playAtTimecode(1);
      fireEvent.click(toggle("Hide video"));
      if (remount === "enclosing message") {
        await foldAndUnmount();
        fold();
      } else {
        view.rerender(null);
        view.rerender(first);
      }
      expect(toggle("Video")).toHaveAttribute("aria-expanded", "false");
      expect(view.container.querySelector("video")).toBeNull();
      expect(play).toHaveBeenCalledTimes(1);
      view.rerender(seek(2));
      playAtTimecode(2);
      if (remount === "enclosing message") {
        fireEvent.click(toggle("Hide video"));
        await foldAndUnmount();
        view.rerender(seek(3));
        fold();
        playAtTimecode(3);
      }
    } finally {
      cleanup();
      play.mockRestore();
    }
  },
);

it.each(["unsupported URL", "renderer claim"] as const)(
  "opens and seeks the first listed video after an attachment skipped for %s",
  (reason) => {
    const claimed = reason === "renderer claim";
    const skippedUrl = claimed
      ? "https://relay.test/media/claimed.mp4"
      : "unsupported://clip";
    const items = [
      {
        id: "video",
        title: "Video card",
        key: "fixture:video",
        pluginId: "fixture",
        revision: "one",
        matches: () => true,
        ownsAttachment: (
          _message: ChannelMessage,
          attachment: ChannelMessage["attachments"][number],
        ) => attachment.url === skippedUrl,
        component: () => <p>Plugin video card</p>,
      },
    ];
    const none: never[] = [];
    const empty = { snapshot: () => none, subscribe: () => () => {} };
    const props = {
      row: {
        ...row,
        attachments: [
          { kind: "video" as const, url: skippedUrl },
          {
            kind: "video" as const,
            url: "https://relay.test/media/listed.mp4",
          },
        ],
      },
      scope: `listed-video-${reason}`,
      profile: undefined,
      media: (url: string) => `/api/relay/media?url=${encodeURIComponent(url)}`,
      onOpenLink: () => false,
      day: false,
      retry: undefined,
      ...(claimed && {
        extensions: {
          tools: empty,
          inline: empty,
          messages: { ...empty, snapshot: () => items },
        },
      }),
    };
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue();
    const view = renderDom(<MessageRow {...props} />);
    try {
      if (claimed) expect(screen.getByText("Plugin video card")).toBeVisible();
      const toggle = screen.getByRole("button", {
        name: "Hide video",
      });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(view.container.querySelector("video")).toBeNull();

      view.rerender(
        <MessageRow {...props} mediaSeekTo={7} mediaSeekRequest={1} />,
      );
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const video = view.container.querySelector("video");
      if (!video) throw new Error("Missing listed video");
      fireEvent.loadedMetadata(video);
      fireEvent.loadedMetadata(video);
      expect(video.currentTime).toBe(7);
      expect(play).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      play.mockRestore();
    }
  },
);

it("seeks each shown video once and ignores old seeks when a group reopens", () => {
  const props = {
    row: {
      ...row,
      attachments: ["one", "two", "three"].map((name) => ({
        kind: "video" as const,
        url: `https://relay.test/media/${name}.mp4`,
      })),
    },
    scope: "multi-video-seek",
    profile: undefined,
    media: (url: string) => `/api/relay/media?url=${encodeURIComponent(url)}`,
    onOpenLink: () => false,
    day: false,
    retry: undefined,
  };
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const view = renderDom(<MessageRow {...props} />);
  const players = () => [...view.container.querySelectorAll("video")];
  try {
    const [first, , third] = screen.getAllByRole("button", {
      name: "Hide video",
    });
    if (!first || !third) throw new Error("Expected three video disclosures");
    view.rerender(
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, 1)}
      />,
    );
    for (const video of players().reverse()) fireEvent.loadedMetadata(video);
    expect(players().map((video) => video.currentTime)).toEqual([5, 5, 5]);
    expect(play).toHaveBeenCalledTimes(3);

    fireEvent.click(first);
    fireEvent.click(third);
    view.rerender(
      <MessageRow
        {...props}
        mediaSeek={createMediaSeek(props.scope, props.row, 5, 2)}
      />,
    );
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(third).toHaveAttribute("aria-expanded", "false");
    for (const video of players()) fireEvent.loadedMetadata(video);
    expect(play).toHaveBeenCalledTimes(5);
    fireEvent.click(third);
    const reopened = players()[2];
    if (!reopened) throw new Error("Expected the third video to be shown");
    fireEvent.loadedMetadata(reopened);
    expect(reopened.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(5);
  } finally {
    view.unmount();
    play.mockRestore();
  }
});

it("shows an expanded agents line's send time, under Message timestamps", () => {
  const subscribe = () => () => {};
  const profiles = new Map();
  const session = {
    viewer: "owner",
    channels: { list: () => listed, subscribeList: subscribe },
    messages: {},
    profiles: { snapshot: () => profiles, subscribe },
  } as unknown as RelaySession;
  const shown = (
    container: "history" | "standalone",
    inGroup: false | "time" | "repeat" = false,
  ) => (
    <ExpandedActivityGroupContext.Provider value={inGroup}>
      <MessageRow
        row={{ ...row, audience: "agents", replyCount: 0 }}
        profile={{ name: "Agent" }}
        session={session}
        media={() => undefined}
        onOpenLink={() => false}
        day={false}
        retry={undefined}
        recordedActivity={{
          requestId: row.id,
          active: false,
          ownsLive: false,
          container,
        }}
      />
    </ExpandedActivityGroupContext.Provider>
  );
  const clock = formatItemTimestamp(row.createdAt, { withTime: true });
  const view = renderDom(shown("history", "time"));
  try {
    expect(view.container.querySelector("time")).toHaveTextContent(clock);
    // A row repeating the minute above keeps its time only for screen
    // readers, until it is opened.
    view.rerender(shown("history", "repeat"));
    expect(view.container.querySelector("time")).toBeInTheDocument();
    expect(view.container.querySelector("time [aria-hidden]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Agent: Root" }));
    expect(view.container.querySelector("time")).toHaveTextContent(clock);
    setClockPreference({ messageTimestamps: "hide" });
    view.rerender(shown("history", "time"));
    expect(view.container.querySelector("time [aria-hidden]")).toBeNull();
    setClockPreference({ messageTimestamps: "show" });
    cleanup();
    // A closed thread root, or a standalone line, shows its time once opened.
    for (const container of ["history", "standalone"] as const) {
      const closed = renderDom(shown(container));
      expect(closed.container.querySelector("time")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Agent: Root" }));
      expect(closed.container.querySelector("time")).toHaveTextContent(clock);
      cleanup();
    }
  } finally {
    cleanup();
    setClockPreference({ messageTimestamps: "show" });
  }
});

it("keeps focus on a selected message row when its menu closes with Escape", async () => {
  const { container } = renderDom(
    <MessageContextMenus>
      <div>
        <MessageRow
          row={{ ...row, authorId: "ab".repeat(32) }}
          profile={{ name: "author" }}
          media={() => undefined}
          onOpenLink={() => true}
          canOpenLink={() => true}
          day={false}
          retry={undefined}
        />
      </div>
    </MessageContextMenus>,
  );
  try {
    const avatar = screen.getByRole("button", { name: "View author profile" });
    const rowElement = container.querySelector<HTMLElement>(
      `[data-message-id="${row.id}"]`,
    );
    if (!rowElement) throw new Error("expected message row");
    selectMessage(rowElement);
    const selected = document.activeElement as HTMLElement;
    expect(selected).not.toBe(avatar);
    expect(selected.contains(avatar)).toBe(true);

    fireEvent.keyDown(selected, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu");
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    );

    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(selected));
  } finally {
    cleanup();
  }
});
