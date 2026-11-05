import { forwardClipboard } from "./forward-clipboard";
import { splitPartition } from "../relay/partition";
import { forwardBody, forwardTag } from "../relay/forwarded-message";
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { composerDOMFixture } from "./composer-testing";

composerDOMFixture();
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { EventTemplate } from "nostr-tools";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import type { LiveCallbacks } from "../relay/live";
import type { ReadFilter, RelayEvent } from "../relay/events";
import { createRelaySession } from "../relay/session";
import { channelTyping } from "../relay/use-channel-typing";
import {
  keypair,
  message,
  metadata,
  roster,
  signed,
  threadWindowQuery,
} from "../relay/testing";
import { MediaReviewViewer } from "./MediaReviewViewer";
import { mediaGroupKey, setMediaCollapsed } from "./collapsed-media";
import { ThreadPanel } from "./ThreadPanel";
import { HeldReplies, ReplyHold } from "./reply-hold";
import { LinkThreadTabContext } from "../conversation/LinkLabelContext";

const owners: ReturnType<typeof createRelaySession>[] = [];

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const owner of owners.splice(0)) owner.dispose();
  localStorage.clear();
});

type MediaKind = "image" | "video";
type ReviewFixtureOptions = {
  kind: MediaKind;
  forwardSource?: boolean;
  typingAgent?: ReturnType<typeof keypair>;
  openComments?: boolean;
  replies?: (
    viewer: ReturnType<typeof keypair>,
    root: RelayEvent,
  ) => readonly RelayEvent[];
  extraRootTags?: readonly string[][];
  fromThread?: boolean | "inline";
  attachmentInReply?: boolean;
  openThreadTab?: () => boolean;
  restoreFocus?: HTMLElement;
  media?: (url: string) => string | undefined;
  /** Opens inside a page workspace that holds replies. */
  held?: boolean;
};

function mime(kind: MediaKind) {
  return kind === "video" ? "video/mp4" : "image/png";
}

async function setupReview({
  kind,
  forwardSource = false,
  typingAgent,
  openComments = true,
  replies: buildReplies = () => [],
  extraRootTags = [],
  fromThread = false,
  attachmentInReply = false,
  openThreadTab,
  restoreFocus,
  media = (url) => url,
  held = false,
}: ReviewFixtureOptions) {
  // The DOM emulator has no playback engine; keep native playback calls observable.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  // jsdom has no layout observer; threads and forwarded cards use one.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const viewer = keypair();
  const relay = keypair();
  const attachment = {
    url: `https://fixture.test/${kind}.${kind === "video" ? "mp4" : "png"}`,
    kind,
  };
  const root = message(viewer, "one", `${kind} root`, 1, [
    ...(attachmentInReply
      ? []
      : [["imeta", `url ${attachment.url}`, `m ${mime(kind)}`]]),
    ...extraRootTags,
  ]);
  const attachmentOwner = attachmentInReply
    ? message(viewer, "one", "Video attached inside a reply", 2, [
        ["e", root.id, "", "reply"],
        ["imeta", `url ${attachment.url}`, `m ${mime(kind)}`],
      ])
    : root;
  const replies = [
    ...(attachmentInReply ? [attachmentOwner] : []),
    ...buildReplies(viewer, root),
  ];
  const sign = vi.fn(async (template: EventTemplate) =>
    signed(viewer, template),
  );
  const publish = vi.fn(async () => {});
  const source = message(viewer, "private-source", "Private forward source", 1);
  const events = [
    ...(forwardSource ? [source] : []),
    root,
    ...replies,
    ...(typingAgent
      ? [
          signed(typingAgent, {
            kind: 0,
            content: JSON.stringify({ name: "Comment agent", is_agent: true }),
            tags: [],
            created_at: 1,
          }),
        ]
      : []),
  ];
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      scope: "https://relay.example",
      media,
      writer: { sign, publish },
      async query(filters) {
        const window = threadWindowQuery(
          { relay, scope: "https://relay.example", viewer: viewer.pubkey },
          filters,
          events,
        );
        if (window) return window;
        return filters.flatMap((filter) => {
          if (filter.kinds?.includes(0))
            return events.filter((event) => event.kind === 0);
          if (filter.kinds?.includes(39002) || filter.kinds?.includes(39000))
            return [
              roster(relay, "one", [viewer.pubkey]),
              metadata(relay, "one", "One"),
              ...(forwardSource
                ? [
                    roster(relay, "private-source", [viewer.pubkey]),
                    metadata(
                      relay,
                      "private-source",
                      "Private source",
                      1_700_000_000,
                      [["private"]],
                    ),
                  ]
                : []),
            ];
          if (filter.ids)
            return events.filter((event) => filter.ids?.includes(event.id));
          return [];
        });
      },
    },
    { outboxStorage: { load: () => [], save: () => {} } },
  );
  owners.push(owner);
  await owner.session.read([
    { kinds: [39002, 39000], "#d": ["one"], limit: 10 },
  ]);
  const user = userEvent.setup();
  const openReview = vi.fn();
  function Harness() {
    const [selectedTime, setSelectedTime] = useState(72);
    const [selectedId, setSelectedId] = useState(
      fromThread ? undefined : attachmentOwner.id,
    );
    return selectedId ? (
      <MediaReviewViewer
        attachment={attachment}
        session={owner.session}
        scope={`review-${kind}`}
        channelId="one"
        channelName="One"
        messageId={selectedId}
        initialTime={selectedTime}
        hasComments={!!fromThread}
        {...(restoreFocus && { restoreFocus: { current: restoreFocus } })}
        close={() => setSelectedId(undefined)}
        onOpenLink={() => false}
      />
    ) : (
      <ThreadPanel
        session={owner.session}
        scope={`review-${kind}`}
        channelId="one"
        channelName="One"
        messageId={root.id}
        close={() => {}}
        onOpenLink={() => false}
        {...(fromThread === "inline"
          ? {}
          : {
              onOpenMediaReview: (id, item, seconds, hasComments) => {
                openReview(id, item, seconds, hasComments);
                setSelectedTime(seconds);
                setSelectedId(id);
              },
            })}
      />
    );
  }
  const tree = (key: number) => (
    <LinkThreadTabContext value={openThreadTab}>
      {held ? (
        <ReplyHold
          id="review-task"
          target="one"
          held
          session={owner.session}
          channelId="one"
        >
          <HeldReplies>
            <Harness key={key} />
          </HeldReplies>
        </ReplyHold>
      ) : (
        <Harness key={key} />
      )}
    </LinkThreadTabContext>
  );
  const view = render(tree(0));
  const reopenThread = () => view.rerender(tree(1));
  if (openComments && !fromThread)
    fireEvent.click(screen.getByRole("button", { name: "Show comments" }));
  return {
    owner,
    root,
    sign,
    user,
    attachmentOwner,
    openReview,
    source,
    reopenThread,
    attachment,
  };
}

function deferredRead() {
  let resolve!: (events: RelayEvent[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<RelayEvent[]>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

it.each([
  { firstKind: "image", outcome: "ready" },
  { firstKind: "video", outcome: "ready" },
  { firstKind: "image", outcome: "missing" },
  { firstKind: "image", outcome: "removed" },
] as const)(
  "preserves six-item $firstKind gallery through thread failure (outcome=$outcome)",
  async ({ firstKind, outcome }) => {
    const viewer = keypair();
    const relay = keypair();
    let traffic!: LiveCallbacks;
    const attachments = Array.from({ length: 6 }, (_, index) => ({
      kind: index === 0 || index === 5 ? firstKind : ("image" as const),
      url: `https://fixture.test/item-${index}.${(index === 0 || index === 5) && firstKind === "video" ? "mp4" : "png"}`,
    }));
    const root = message(
      viewer,
      "one",
      "Six attachments",
      1,
      attachments.map((item) => [
        "imeta",
        `url ${item.url}`,
        `m ${mime(item.kind)}`,
      ]),
    );
    let gate: ReturnType<typeof deferredRead> | undefined;
    let events = [root];
    const query = vi.fn(async (filters: readonly ReadFilter[]) => {
      const held = gate ? await gate.promise : events;
      return (
        threadWindowQuery(
          { relay, scope: "https://relay.example", viewer: viewer.pubkey },
          filters,
          held,
        ) ?? held
      );
    });
    const owner = createRelaySession({
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      scope: "https://relay.example",
      media: (url) => url,
      query,
      subscribe(callbacks) {
        traffic = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
    });
    owners.push(owner);
    traffic.receive([roster(relay, "one", [viewer.pubkey], 10)]);
    gate = deferredRead();
    const opener = attachments[3];
    const last = attachments[5];
    assert.exists(opener);
    assert.exists(last);
    render(
      <MediaReviewViewer
        attachment={opener}
        initialAttachments={attachments}
        session={owner.session}
        scope="failed-gallery"
        channelId="one"
        channelName="One"
        messageId={root.id}
        initialTime={0}
        onOpenLink={() => false}
        close={() => {}}
      />,
    );
    const nextLabel = firstKind === "video" ? "Next media" : "Next image";
    const selectedMedia = () =>
      firstKind === "video"
        ? screen.getByRole("dialog").querySelector("video")
        : screen.getByRole("img", { name: "Attachment preview" });
    // The opener's known attachments remain usable while the exact read is still pending.
    expect(
      await screen.findByRole("button", { name: nextLabel }),
    ).toBeEnabled();
    await waitFor(() => expect(query).toHaveBeenCalled());
    await act(async () => gate?.reject(new Error("thread offline")));
    await screen.findByText("thread offline");
    fireEvent.click(screen.getByRole("button", { name: nextLabel }));
    fireEvent.click(screen.getByRole("button", { name: nextLabel }));
    expect(selectedMedia()).toHaveAttribute("src", last.url);
    gate = deferredRead();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(selectedMedia()).toHaveAttribute("src", last.url);
    const edit = (items: typeof attachments, time: number) =>
      signed(viewer, {
        kind: 40003,
        content: root.content,
        created_at: time,
        tags: [
          ["h", "one"],
          ["e", root.id],
          ...items.map((item) => [
            "imeta",
            `url ${item.url}`,
            `m ${mime(item.kind)}`,
          ]),
        ],
      });
    const removed = edit(
      attachments.filter((item) => item.url !== opener.url),
      2,
    );
    const retryGate = gate;
    events =
      outcome === "ready"
        ? [root]
        : outcome === "removed"
          ? [root, removed]
          : [];
    gate = undefined;
    await act(async () => retryGate.resolve(events));
    if (outcome !== "ready") {
      await screen.findAllByText(
        outcome === "removed"
          ? "Attachment unavailable."
          : "Original message unavailable.",
      );
      expect(
        screen.queryByRole("img", { name: "Attachment preview" }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: nextLabel })).toBeNull();
      gate = deferredRead();
      const readsBeforeRetry = query.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() =>
        expect(query.mock.calls.length).toBeGreaterThan(readsBeforeRetry),
      );
      expect(
        screen.queryByRole("img", { name: "Attachment preview" }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: nextLabel })).toBeNull();
      const readmission = gate;
      events =
        outcome === "removed" ? [root, removed, edit(attachments, 3)] : [root];
      gate = undefined;
      await act(async () => readmission.resolve(events));
      await screen.findByRole("button", { name: nextLabel });
      return;
    }
    await waitFor(() =>
      expect(screen.queryByText("thread offline")).not.toBeInTheDocument(),
    );
    expect(selectedMedia()).toHaveAttribute("src", last.url);
    await act(async () => traffic.receive([roster(relay, "one", [], 11)]));
    await waitFor(() =>
      expect(
        screen.queryByRole("img", { name: "Attachment preview" }),
      ).toBeNull(),
    );
    expect(screen.getByRole("dialog").querySelector("video")).toBeNull();
    expect(screen.queryByRole("button", { name: nextLabel })).toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Reply to thread" }),
    ).toBeNull();
  },
);

it("keeps the image gallery reachable when the opened thumbnail is unavailable", async () => {
  await setupReview({
    kind: "image",
    openComments: false,
    media: (url) => (url.endsWith("image.png") ? undefined : url),
    extraRootTags: [
      ["imeta", "url https://fixture.test/next.png", "m image/png"],
    ],
  });
  const next = await screen.findByRole("button", { name: "Next image" });
  fireEvent.click(next);
  expect(
    screen.getByRole("img", { name: "Attachment preview" }),
  ).toHaveAttribute("src", "https://fixture.test/next.png");
});

it("navigates every mixed attachment even after a video fails", async () => {
  await setupReview({
    kind: "video",
    openComments: false,
    extraRootTags: [
      ["imeta", "url https://fixture.test/one.png", "m image/png"],
      ["imeta", "url https://fixture.test/two.png", "m image/png"],
      ["imeta", "url https://fixture.test/three.png", "m image/png"],
      ["imeta", "url https://fixture.test/last.mp4", "m video/mp4"],
    ],
  });
  await screen.findByText("1 / 5");
  const firstVideo = screen.getByRole("dialog").querySelector("video");
  assert.exists(firstVideo);
  fireEvent.error(firstVideo);
  for (let index = 2; index <= 5; index++) {
    fireEvent.click(screen.getByRole("button", { name: "Next media" }));
    await screen.findByText(`${index} / 5`);
    if (index < 5)
      expect(
        screen.getByRole("img", { name: "Attachment preview" }),
      ).toHaveAttribute(
        "src",
        `https://fixture.test/${["one", "two", "three"][index - 2]}.png`,
      );
  }
  expect(screen.getByRole("dialog").querySelector("video")).toHaveAttribute(
    "src",
    "https://fixture.test/last.mp4",
  );
  expect(screen.getByRole("button", { name: "Next media" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Previous media" }));
  await screen.findByText("4 / 5");
});

it("keeps timed reactions on the exact video while moving through a gallery", async () => {
  const firstUrl = "https://fixture.test/video.mp4";
  const secondUrl = "https://fixture.test/second.mp4";
  const { root, sign, user } = await setupReview({
    kind: "video",
    extraRootTags: [["imeta", `url ${secondUrl}`, "m video/mp4"]],
    replies: (viewer, root) => [
      message(viewer, "one", "⏱ 0:11 — first cut", 2, [
        ["e", root.id, "", "reply"],
        ["buzz:media", firstUrl],
      ]),
      message(viewer, "one", "⏱ 0:21 — 😍", 3, [
        ["e", root.id, "", "reply"],
        ["buzz:media", secondUrl],
      ]),
    ],
  });
  const dialog = await screen.findByRole("dialog", { name: "Video review" });
  const firstVideo = dialog.querySelector("video");
  assert.exists(firstVideo);
  Object.defineProperty(firstVideo, "duration", {
    configurable: true,
    value: 60,
  });
  fireEvent.durationChange(firstVideo);
  expect(
    await within(dialog).findByRole("button", { name: /^Seek to 0:11,/ }),
  ).toBeVisible();
  expect(
    within(dialog).queryByRole("button", { name: /^Seek to 0:21,/ }),
  ).toBeNull();
  expect(within(dialog).getByRole("button", { name: "0:11" })).toBeVisible();
  expect(within(dialog).queryByRole("button", { name: "0:21" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Next media" }));
  const secondVideo = dialog.querySelector("video");
  assert.exists(secondVideo);
  Object.defineProperty(secondVideo, "duration", {
    configurable: true,
    value: 60,
  });
  fireEvent.durationChange(secondVideo);

  expect(
    within(dialog).queryByRole("button", { name: /^Seek to 0:11,/ }),
  ).toBeNull();
  expect(
    within(dialog).getByRole("button", { name: /^Seek to 0:21,/ }),
  ).toBeVisible();
  expect(within(dialog).queryByRole("button", { name: "0:11" })).toBeNull();
  expect(within(dialog).getByRole("button", { name: "0:21" })).toBeVisible();
  secondVideo.currentTime = 21;
  await user.click(
    screen.getByRole("button", { name: "React 😍 at current frame" }),
  );
  const event = await signedTemplate(sign);
  expect(event.content).toBe("⏱ 0:21 — 😍");
  expect(event.tags).toEqual(
    expect.arrayContaining([
      ["e", root.id, "", "reply"],
      ["buzz:media", secondUrl],
    ]),
  );
});

async function signedTemplate(sign: ReturnType<typeof vi.fn>) {
  await waitFor(() => expect(sign).toHaveBeenCalled());
  return sign.mock.calls.at(-1)?.[0] as EventTemplate;
}

async function typeAndSend(
  user: ReturnType<typeof userEvent.setup>,
  text: string,
) {
  await user.type(
    await screen.findByRole("textbox", { name: "Reply to thread" }),
    text,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
}

it("publishes checked video review comments as time-prefixed kind 9 replies to the root", async () => {
  const { root, sign, user } = await setupReview({ kind: "video" });
  await screen.findByRole("dialog", { name: "Video review" });
  expect(
    await screen.findByRole("checkbox", { name: "Comment at current frame" }),
  ).toBeChecked();

  await typeAndSend(user, "adjust the cut");

  const event = await signedTemplate(sign);
  expect(event.kind).toBe(9);
  expect(event.content).toBe("⏱ 1:12 — adjust the cut");
  expect(event.tags).toEqual(
    expect.arrayContaining([
      ["h", "one"],
      ["e", root.id, "", "reply"],
      ["buzz:media", "https://fixture.test/video.mp4"],
    ]),
  );
});

it("publishes unchecked video review comments without a time prefix", async () => {
  const { root, sign, user } = await setupReview({ kind: "video" });
  await user.click(
    await screen.findByRole("checkbox", { name: "Comment at current frame" }),
  );

  await typeAndSend(user, "plain comment");

  const event = await signedTemplate(sign);
  expect(event.content).toBe("plain comment");
  expect(event.tags).toEqual(
    expect.arrayContaining([["e", root.id, "", "reply"]]),
  );
});

it.each(["pointer", "keyboard"] as const)(
  "pauses video only when %s focus enters the comment composer",
  async (input) => {
    const { user } = await setupReview({ kind: "video" });
    const checkbox = await screen.findByRole("checkbox", {
      name: "Comment at current frame",
    });
    const video = document.querySelector("video");
    assert.exists(video);
    const pause = vi.spyOn(video, "pause");
    if (input === "keyboard") {
      // jsdom has no layout; expose tab stops to the viewer's focus trap.
      vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
        new DOMRect(0, 0, 100, 20),
      ] as unknown as DOMRectList);
    }

    await user.click(checkbox);

    expect(checkbox).toHaveFocus();
    expect(checkbox).not.toBeChecked();
    expect(pause).not.toHaveBeenCalled();

    const composer = screen.getByRole("textbox", { name: "Reply to thread" });
    if (input === "keyboard") await user.tab();
    else await user.click(composer);

    expect(composer).toHaveFocus();
    expect(pause).toHaveBeenCalledOnce();
  },
);

it("publishes image review comments as plain replies without a frame checkbox", async () => {
  const { root, sign, user } = await setupReview({ kind: "image" });
  await screen.findByRole("dialog", { name: "Image viewer" });
  expect(
    screen.queryByLabelText("Comment at current frame"),
  ).not.toBeInTheDocument();

  await typeAndSend(user, "image note");

  const event = await signedTemplate(sign);
  expect(event.content).toBe("image note");
  expect(event.tags).toEqual(
    expect.arrayContaining([["e", root.id, "", "reply"]]),
  );
});

it("seeks the review video from a timecode reply when the thread has one video", async () => {
  const { user } = await setupReview({
    kind: "video",
    replies: (viewer, root) => [
      message(viewer, "one", "⏱ 0:42 — jump here", 2, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  await screen.findByText("jump here");
  const dialog = await screen.findByRole("dialog", { name: "Video review" });
  const video = dialog.querySelector("video");
  assert.exists(video);
  const play = vi.fn(async () => {});
  const pause = vi.spyOn(video, "pause");
  // jsdom does not implement media playback, so play() needs a test stub.
  Object.defineProperty(video, "play", { configurable: true, value: play });

  await user.click(screen.getByRole("button", { name: "0:42" }));

  // jsdom media time remains at initialTime until the seek handler sets it.
  expect(video.currentTime).toBe(42);
  expect(play).toHaveBeenCalledTimes(1);
  expect(pause).not.toHaveBeenCalled();
});

it("plays a fresh inline timecode when a thread reopens at its first request number", async () => {
  const { user, root, attachment, reopenThread } = await setupReview({
    kind: "video",
    fromThread: "inline",
    media: (url) => `/api/relay/media?url=${encodeURIComponent(url)}`,
    replies: (viewer, root) => [
      message(viewer, "one", "[00:05] Seek the video", 2, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  const seek = async (count: number) => {
    await user.click(await screen.findByRole("button", { name: "00:05" }));
    const video = document.querySelector("video");
    assert.exists(video);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(5);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(count);
  };
  await seek(1);
  // The same group can also be hidden and shown in a second view.
  const group = mediaGroupKey(root.id, attachment.url);
  act(() => setMediaCollapsed("review-video", group, true));
  act(() => setMediaCollapsed("review-video", group, false));
  const video = document.querySelector("video");
  assert.exists(video);
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(0);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Hide video" }));
  reopenThread();
  expect(await screen.findByRole("button", { name: "Video" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await seek(2);
});

it.each([
  ["00:01", 2, 0],
  ["00:03", 10, 0],
  ["00:42.5", 60, 39.5],
])(
  "opens a thread timestamp %s with three seconds of context (duration %s)",
  async (timestamp, duration, expectedTime) => {
    const { user, attachmentOwner, openReview } = await setupReview({
      kind: "video",
      fromThread: true,
      attachmentInReply: true,
      replies: (viewer, root) => [
        message(viewer, "one", `[${timestamp}] Seek the reply video`, 3, [
          ["e", root.id, "", "reply"],
        ]),
      ],
    });
    expect(await screen.findByText("Seek the reply video")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: timestamp }));
    expect(openReview).toHaveBeenCalledExactlyOnceWith(
      attachmentOwner.id,
      expect.objectContaining({ kind: "video" }),
      expectedTime,
      true,
    );
    const dialog = await screen.findByRole("dialog", { name: "Video review" });
    const video = dialog.querySelector("video");
    assert.exists(video);
    Object.defineProperty(video, "duration", {
      configurable: true,
      value: duration,
    });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(expectedTime);
  },
);

it("keeps thread timestamps noninteractive when a reply video conflicts with a root video", async () => {
  const { openReview } = await setupReview({
    kind: "video",
    fromThread: true,
    attachmentInReply: true,
    extraRootTags: [
      ["imeta", "url https://fixture.test/other.mp4", "m video/mp4"],
    ],
    replies: (viewer, root) => [
      message(viewer, "one", "[00:42.5] Ambiguous target", 3, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  expect(await screen.findByText("Ambiguous target")).toBeVisible();
  expect(screen.getByText("00:42.5").tagName).toBe("SPAN");
  expect(screen.queryByRole("button", { name: "00:42.5" })).toBeNull();
  expect(openReview).not.toHaveBeenCalled();
});

it("keeps root-parented legacy timecodes visible across a reply-video gallery", async () => {
  const { user } = await setupReview({
    kind: "video",
    attachmentInReply: true,
    extraRootTags: [
      ["imeta", "url https://fixture.test/other.mp4", "m video/mp4"],
    ],
    replies: (viewer, root) => [
      message(viewer, "one", "⏱ 0:42 — legacy comment", 3, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  const dialog = await screen.findByRole("dialog", { name: "Video review" });
  const firstVideo = dialog.querySelector("video");
  assert.exists(firstVideo);
  Object.defineProperty(firstVideo, "duration", {
    configurable: true,
    value: 60,
  });
  fireEvent.durationChange(firstVideo);
  expect(
    await within(dialog).findByRole("button", { name: "0:42" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Next media" }));
  const secondVideo = dialog.querySelector("video");
  assert.exists(secondVideo);
  Object.defineProperty(secondVideo, "duration", {
    configurable: true,
    value: 60,
  });
  fireEvent.durationChange(secondVideo);
  expect(
    await within(dialog).findByRole("button", { name: "0:42" }),
  ).toBeVisible();
});

it.each([false, true])(
  "seeks the selected full-viewer video with multiple videos (thread entry: %s)",
  async (fromThread) => {
    const { user } = await setupReview({
      kind: "video",
      fromThread,
      extraRootTags: [
        ["imeta", "url https://fixture.test/other.mp4", "m video/mp4"],
      ],
      replies: (viewer, root) => [
        message(viewer, "one", "⏱ 0:42 — keep text", 2, [
          ["e", root.id, "", "reply"],
        ]),
      ],
    });
    expect(await screen.findByText("keep text")).toBeVisible();
    if (fromThread) {
      expect(screen.getByText("0:42").tagName).toBe("SPAN");
      expect(screen.queryByRole("button", { name: "0:42" })).toBeNull();
      const expand = screen.getAllByRole("button", {
        name: "Open video fullscreen",
      })[0];
      assert.exists(expand);
      await user.click(expand);
    }
    const dialog = await screen.findByRole("dialog", { name: "Video review" });
    const video = dialog.querySelector("video");
    assert.exists(video);
    Object.defineProperty(video, "duration", {
      configurable: true,
      value: 100,
    });
    fireEvent.durationChange(video);
    await user.click(
      await within(dialog).findByRole("button", { name: "0:42" }),
    );
    expect(video.currentTime).toBe(42);
    video.currentTime = 1;
    await user.click(
      within(dialog).getByRole("button", { name: /^Seek to 0:42,/ }),
    );
    expect(video.currentTime).toBe(42);
  },
);

it.each(["[00:42.5]", "[00:42.5]No space", "[00:42.5]\nNew line"])(
  "seeks timestamp-only and compact legacy comments: %s",
  async (content) => {
    const { user } = await setupReview({
      kind: "video",
      replies: (viewer, root) => [
        message(viewer, "one", content, 3, [["e", root.id, "", "reply"]]),
      ],
    });
    const chip = await screen.findByRole("button", { name: "00:42.5" });
    await user.click(chip);
    expect(document.querySelector("video")?.currentTime).toBe(42.5);
  },
);

it.each([
  { fromThread: false, attachmentInReply: false },
  { fromThread: true, attachmentInReply: false },
  { fromThread: false, attachmentInReply: true },
  { fromThread: true, attachmentInReply: true },
])(
  "resolves the same comments and reply root from $fromThread thread entry, reply attachment $attachmentInReply",
  async (entry) => {
    const { user, root, sign, attachmentOwner, openReview } = await setupReview(
      {
        kind: "video",
        ...entry,
        replies: (viewer, root) => [
          message(viewer, "one", "[00:42.5] Shared comment", 3, [
            ["e", root.id, "", "reply"],
          ]),
        ],
      },
    );
    if (entry.fromThread) {
      await user.click(
        await screen.findByRole("button", { name: "Open video fullscreen" }),
      );
      expect(openReview).toHaveBeenCalledWith(
        attachmentOwner.id,
        expect.objectContaining({ kind: "video" }),
        0,
        true,
      );
    }
    const dialog = await screen.findByRole("dialog", { name: "Video review" });
    expect(await screen.findByText("Shared comment")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "00:42.5" }));
    expect(dialog.querySelector("video")?.currentTime).toBe(42.5);
    await typeAndSend(user, "Same conversation");
    const event = await signedTemplate(sign);
    if (entry.attachmentInReply) {
      expect(event.tags).toEqual(
        expect.arrayContaining([
          ["e", root.id, "", "root"],
          ["e", attachmentOwner.id, "", "reply"],
        ]),
      );
    } else {
      expect(event.tags).toContainEqual(["e", root.id, "", "reply"]);
    }
  },
);

it("shares legacy fractional timecodes between timeline markers and sidebar and stamps quick reactions", async () => {
  const { user, sign, root } = await setupReview({
    kind: "video",
    replies: (viewer, root) => [
      message(viewer, "one", "[00:42.5] A fractional timestamp comment", 2, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  await screen.findByText("A fractional timestamp comment");
  const video = document.querySelector("video");
  assert.exists(video);
  vi.spyOn(video, "pause").mockImplementation(() => {});
  Object.defineProperty(video, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(video);
  await user.click(screen.getByRole("button", { name: /^Seek to 00:42.5/ }));
  expect(video.currentTime).toBe(42.5);
  video.currentTime = 1;
  await user.click(screen.getByRole("button", { name: "00:42.5" }));
  expect(video.currentTime).toBe(42.5);
  await user.click(
    screen.getByRole("button", { name: "React 👍 at current frame" }),
  );
  const event = await signedTemplate(sign);
  expect(event.content).toBe("⏱ 0:42 — 👍");
  expect(event.tags).toContainEqual(["e", root.id, "", "reply"]);
  expect(
    await screen.findByRole("button", { name: /^Seek to 0:42,/ }),
  ).toBeInTheDocument();
});

it("a held video review sends no quick reaction and keeps its comment in its own draft", async () => {
  const { user, sign } = await setupReview({ kind: "video", held: true });
  expect(
    await screen.findByRole("button", { name: "React 👍 at current frame" }),
  ).toBeDisabled();
  await user.type(
    await screen.findByRole("textbox", { name: "Reply to thread" }),
    "Comment words",
  );
  const saved = () =>
    Object.keys(localStorage).filter((key) => key.startsWith("buzz-view.v1:"));
  await waitFor(() =>
    expect(saved().some((key) => key.includes('"draft:one:thread:'))).toBe(
      true,
    ),
  );
  expect(saved().some((key) => key.includes("reply-hold:"))).toBe(false);
  expect(sign).not.toHaveBeenCalled();
});

it.each(["image", "video"] as const)(
  "starts an empty %s review with comments closed and keeps their draft",
  async (kind) => {
    const { user } = await setupReview({ kind, openComments: false });
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(
        dialog.querySelector('[aria-label="Reply to thread"]'),
      ).not.toBeNull(),
    );
    expect(dialog).toHaveAttribute("data-comments-hidden");
    expect(
      screen.queryByRole("complementary", { name: "Media comments" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show comments" }));
    const composer = await screen.findByRole("textbox", {
      name: "Reply to thread",
    });
    await user.type(composer, "Keep this draft");
    await user.click(screen.getByRole("button", { name: "Hide comments" }));
    await user.click(screen.getByRole("button", { name: "Show comments" }));
    expect(screen.getByRole("textbox", { name: "Reply to thread" })).toBe(
      composer,
    );
    expect(composer).toHaveTextContent("Keep this draft");
  },
);

it("opens comment message links in a host thread tab, then closes", async () => {
  // Closing the review shows the fixture's thread panel, which observes layout.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const openThreadTab = vi.fn(() => true);
  const opener = document.body.appendChild(document.createElement("button"));
  const id = "a".repeat(64);
  const target = `buzz://message?channel=one&id=${id}`;
  const { user } = await setupReview({
    kind: "image",
    openComments: false,
    openThreadTab,
    restoreFocus: opener,
    replies: (viewer, root) => [
      message(viewer, "one", `See <${target}>`, 2, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  const comments = await screen.findByRole("region", {
    name: "Media comments",
  });
  const link = await within(comments).findByRole("link");
  expect(link).toHaveAttribute("href", target);
  fireEvent.contextMenu(link);
  await user.click(await screen.findByRole("menuitem", { name: "Open link" }));
  // The link leaves with the review; closing the tab returns to its opener.
  expect(openThreadTab).toHaveBeenCalledWith("one", id, id, opener);
  expect(
    screen.queryByRole("dialog", { name: "Image viewer" }),
  ).not.toBeInTheDocument();
  opener.remove();
});

it("opens image comments by default when the thread contains replies", async () => {
  await setupReview({
    kind: "image",
    openComments: false,
    replies: (viewer, root) => [
      message(viewer, "one", "Photo feedback", 2, [
        ["e", root.id, "", "reply"],
      ]),
    ],
  });
  expect(await screen.findByText("Photo feedback")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Hide comments" }),
  ).toBeInTheDocument();
});

it.each(["image", "video"] as const)(
  "shows incoming agent typing in %s comments before any reply arrives",
  async (kind) => {
    const typingAgent = keypair();
    const { owner, root } = await setupReview({ kind, typingAgent });
    const agent = typingAgent.pubkey;
    await owner.session.profiles.ensure([agent], "background");
    const typing = [{ pubkey: agent, channelId: "one", threadRootId: root.id }];
    vi.spyOn(owner.session.typing, "snapshot").mockReturnValue(typing);
    vi.spyOn(owner.session.typing, "channel").mockImplementation((channelId) =>
      channelTyping(
        { snapshot: () => typing, subscribe: () => () => {} },
        channelId,
      ),
    );
    // Closing and reopening the comments mounts the real host with the new signal.
    fireEvent.click(screen.getByRole("button", { name: "Hide comments" }));
    fireEvent.click(screen.getByRole("button", { name: "Show comments" }));
    const comments = await screen.findByRole("region", {
      name: "Media comments",
    });
    expect(
      within(comments).getByRole("button", { name: /Activity:.*working/ }),
    ).toBeVisible();
  },
);

it("uses only the stripped sender note in a timed forward marker", async () => {
  const note = "⏱ 0:21 — Review this cut";
  await setupReview({
    kind: "video",
    replies: (viewer, root) => {
      const snapshot = {
        id: "a".repeat(64),
        channelId: "source",
        authorId: "b".repeat(64),
        authorName: "Original Author",
        createdAt: 1,
        content: "Copied content",
      };
      return [
        message(viewer, "one", forwardBody(snapshot, note), 2, [
          ["e", root.id, "", "reply"],
          forwardTag(snapshot),
        ]),
      ];
    },
  });
  await screen.findByText("Review this cut");
  const video = document.querySelector("video");
  assert.exists(video);
  Object.defineProperty(video, "duration", { configurable: true, value: 60 });
  fireEvent.durationChange(video);
  const marker = await screen.findByRole("button", { name: /^Seek to 0:21,/ });
  fireEvent.focus(marker);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip.textContent).toMatch(/^0:21 · .*: Review this cut$/);
  expect(tooltip.textContent).not.toMatch(
    /Forwarded message|Original Author|Copied content|⏱/,
  );
});

it("keeps the comment composer forward announcer inside the media-review modal", async () => {
  const { owner, source } = await setupReview({
    kind: "image",
    forwardSource: true,
  });
  const input = await screen.findByRole("textbox", { name: "Reply to thread" });
  const dialog = input.closest('[role="dialog"][aria-modal="true"]');
  expect(dialog).not.toBeNull();
  const announcement = document.getElementById(
    `${input.id}-forward-announcement`,
  );
  expect(announcement).not.toBeNull();
  expect(announcement?.parentElement).toBe(dialog);
  expect(announcement).toHaveAttribute("aria-live", "polite");
  const partition = splitPartition(owner.session.scope);
  assert.exists(partition);
  const payload = forwardClipboard(
    {
      version: 1,
      origin: partition.communityOrigin,
      channelId: "private-source",
      id: source.id,
    },
    "Private forward source",
  );
  fireEvent.paste(input, {
    clipboardData: {
      getData: (type: string) =>
        type === "text/html" ? payload.html : payload.text,
      items: [],
    },
  });
  await waitFor(() =>
    expect(announcement).toHaveTextContent(
      /Everyone in #One will be able to read/,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Hide comments" }));
  expect(announcement).toBeEmptyDOMElement();
  expect(document.getElementById(`${input.id}-forward-announcement`)).toBe(
    announcement,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show comments" }));
  await waitFor(() =>
    expect(announcement).toHaveTextContent(
      /Everyone in #One will be able to read/,
    ),
  );
  expect(document.getElementById(`${input.id}-forward-announcement`)).toBe(
    announcement,
  );
});

it("nests subthread replies under their parent branch with top-level day dividers only", async () => {
  const peer = keypair();
  const day1 = 1_700_000_000;
  const day2 = day1 + 86_400;
  const { user } = await setupReview({
    kind: "image",
    replies: (viewer, root) => {
      const parentA = message(peer, "one", "Top-level A", day1, [
        ["e", root.id, "", "reply"],
      ]);
      const siblingB = message(peer, "one", "Top-level B", day1 + 60, [
        ["e", root.id, "", "reply"],
      ]);
      const childA1 = message(viewer, "one", "Nested under A", day2, [
        ["e", root.id, "", "root"],
        ["e", parentA.id, "", "reply"],
      ]);
      const grandchildA2 = message(peer, "one", "Deep reply in A", day2 + 60, [
        ["e", root.id, "", "root"],
        ["e", childA1.id, "", "reply"],
      ]);
      const viewerBranch = message(viewer, "one", "Viewer branch", day1 + 120, [
        ["e", root.id, "", "reply"],
      ]);
      const viewerChild = message(peer, "one", "Reply to viewer", day1 + 180, [
        ["e", root.id, "", "root"],
        ["e", viewerBranch.id, "", "reply"],
      ]);
      return [
        parentA,
        siblingB,
        childA1,
        grandchildA2,
        viewerBranch,
        viewerChild,
      ];
    },
  });
  const comments = await screen.findByRole("region", {
    name: "Media comments",
  });
  expect(await within(comments).findByText("Top-level A")).toBeVisible();
  expect(within(comments).getByText("Top-level B")).toBeVisible();
  expect(within(comments).getByText("Viewer branch")).toBeVisible();
  expect(within(comments).queryByText("Nested under A")).toBeNull();
  expect(within(comments).queryByText("Deep reply in A")).toBeNull();
  expect(within(comments).queryByText("Reply to viewer")).toBeNull();

  // Only one top-level day divider exists (all top-level replies are on day1).
  const initialDividers = comments.querySelectorAll("time").length;
  await user.click(
    within(comments).getByRole("button", { name: "View 2 replies" }),
  );
  expect(within(comments).getByText("Nested under A")).toBeVisible();
  expect(within(comments).getByText("Deep reply in A")).toBeVisible();

  // Nested replies render inside Top-level A's branch, ahead of Top-level B.
  const order = [...comments.querySelectorAll("[data-review-comment]")].map(
    (node) => node.textContent ?? "",
  );
  const indexA = order.findIndex((text) => text.includes("Top-level A"));
  const indexChild1 = order.findIndex((text) =>
    text.includes("Nested under A"),
  );
  const indexChild2 = order.findIndex((text) =>
    text.includes("Deep reply in A"),
  );
  const indexB = order.findIndex((text) => text.includes("Top-level B"));
  expect(indexA).toBeGreaterThanOrEqual(0);
  expect(indexChild1).toBeGreaterThan(indexA);
  expect(indexChild2).toBeGreaterThan(indexChild1);
  expect(indexB).toBeGreaterThan(indexChild2);
  // Day 2 nested replies must not introduce an out-of-order day divider inside the branch.
  const branchA = within(comments)
    .getByText("Top-level A")
    .closest('[data-depth="0"]');
  assert.exists(branchA);
  expect(
    within(branchA as HTMLElement).queryAllByRole("separator"),
  ).toHaveLength(0);
  expect(comments.querySelectorAll("time").length).toBeGreaterThan(
    initialDividers,
  );

  // Collapsing folds the branch back and restores the summary button.
  await user.click(
    within(comments).getByRole("button", { name: "Collapse 2 replies" }),
  );
  expect(within(comments).queryByText("Nested under A")).toBeNull();
  expect(
    within(comments).getByRole("button", { name: "View 2 replies" }),
  ).toHaveFocus();
});

it("auto-expands the owning branch for media posted in a nested reply while leaving other branches collapsed", async () => {
  const peer = keypair();
  const nestedUrl = "https://fixture.test/nested.mp4";
  const viewer = keypair();
  const relay = keypair();
  const root = message(viewer, "one", "Root thread", 1);
  const branchA = message(peer, "one", "Branch A parent", 2, [
    ["e", root.id, "", "reply"],
  ]);
  const mediaReply = message(peer, "one", "Video inside branch A", 3, [
    ["e", root.id, "", "root"],
    ["e", branchA.id, "", "reply"],
    ["imeta", `url ${nestedUrl}`, "m video/mp4"],
  ]);
  const siblingB = message(peer, "one", "Branch B parent", 4, [
    ["e", root.id, "", "reply"],
  ]);
  const unrelatedChild = message(viewer, "one", "Branch B nested reply", 5, [
    ["e", root.id, "", "root"],
    ["e", siblingB.id, "", "reply"],
  ]);
  const events = [root, branchA, mediaReply, siblingB, unrelatedChild];
  let traffic: LiveCallbacks | undefined;
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      scope: "https://relay.example",
      media: (url) => url,
      subscribe(callbacks) {
        traffic = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
      async query(filters) {
        return (
          threadWindowQuery(
            { relay, scope: "https://relay.example", viewer: viewer.pubkey },
            filters,
            events,
          ) ??
          filters.flatMap((filter) => {
            if (filter.kinds?.includes(39002) || filter.kinds?.includes(39000))
              return [
                roster(relay, "one", [viewer.pubkey, peer.pubkey]),
                metadata(relay, "one", "One"),
              ];
            if (filter.ids)
              return events.filter((event) => filter.ids?.includes(event.id));
            return [];
          })
        );
      },
    },
    { outboxStorage: { load: () => [], save: () => {} } },
  );
  owners.push(owner);
  await owner.session.read([
    { kinds: [39002, 39000], "#d": ["one"], limit: 10 },
  ]);
  const user = userEvent.setup();
  render(
    <MediaReviewViewer
      attachment={{ url: nestedUrl, kind: "video" }}
      session={owner.session}
      scope="nested-media-owner"
      channelId="one"
      channelName="One"
      messageId={mediaReply.id}
      initialTime={0}
      onOpenLink={() => false}
      close={() => {}}
    />,
  );
  const comments = await screen.findByRole("region", {
    name: "Media comments",
  });
  // Branch A auto-expands because it owns the opened video; Branch B stays collapsed.
  expect(
    await within(comments).findByText("Video inside branch A"),
  ).toBeVisible();
  expect(within(comments).getByText("Branch B parent")).toBeVisible();
  expect(within(comments).queryByText("Branch B nested reply")).toBeNull();
  expect(
    within(comments).getByRole("button", { name: "View 1 reply" }),
  ).toBeVisible();

  // Manual collapse of the auto-expanded branch holds through later tree updates.
  await user.click(
    within(comments).getByRole("button", { name: "Collapse 1 reply" }),
  );
  expect(within(comments).queryByText("Video inside branch A")).toBeNull();
  const liveReply = message(peer, "one", "Later top-level comment", 6, [
    ["e", root.id, "", "reply"],
  ]);
  await act(async () => {
    traffic?.receive([liveReply]);
  });
  expect(
    await within(comments).findByText("Later top-level comment"),
  ).toBeVisible();
  expect(within(comments).queryByText("Video inside branch A")).toBeNull();
});

it("expands a collapsed branch when clicking a video timeline marker or sending a nested timed comment", async () => {
  const peer = keypair();
  const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  const resizeCallbacks: {
    cb: ResizeObserverCallback;
    target?: Element | undefined;
  }[] = [];
  const { user, attachmentOwner } = await setupReview({
    kind: "video",
    attachmentInReply: true,
    replies: (_viewer, root) => {
      const branch = message(peer, "one", "Feedback topic", 3, [
        ["e", root.id, "", "reply"],
      ]);
      const nestedMarker = message(
        peer,
        "one",
        "⏱ 0:15 — Nested timestamp",
        4,
        [
          ["e", root.id, "", "root"],
          ["e", branch.id, "", "reply"],
          ["buzz:media", "https://fixture.test/video.mp4"],
        ],
      );
      return [branch, nestedMarker];
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      entry: { cb: ResizeObserverCallback; target?: Element | undefined };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb };
        resizeCallbacks.push(this.entry);
      }
      observe(target: Element) {
        this.entry.target = target;
      }
      disconnect() {
        this.entry.target = undefined;
      }
    },
  );
  const dialog = await screen.findByRole("dialog", { name: "Video review" });
  const comments = await within(dialog).findByRole("region", {
    name: "Media comments",
  });
  const video = dialog.querySelector("video");
  assert.exists(video);
  Object.defineProperty(video, "duration", {
    configurable: true,
    value: 60,
  });
  fireEvent.durationChange(video);

  expect(await within(comments).findByText("Feedback topic")).toBeVisible();
  expect(within(comments).queryByText("Nested timestamp")).toBeNull();

  // Clicking the marker expands the collapsed branch, selects and scrolls to the comment.
  const nestedMarkerButton = within(dialog).getByRole("button", {
    name: `Seek to 0:15, ${peer.pubkey.slice(0, 10)}`,
  });
  scrollIntoView.mockClear();
  await user.click(nestedMarkerButton);
  const nested = await within(comments).findByText("Nested timestamp");
  expect(nested).toBeVisible();
  expect(nested.closest("[data-review-comment]")).toHaveAttribute(
    "data-selected",
    "true",
  );
  const initialCalls = scrollIntoView.mock.calls.length;
  expect(initialCalls).toBeGreaterThan(0);

  // Subsequent layout growth in the comment list re-scrolls the selected
  // comment into view until focus or input enters the comments scroller.
  const listObserver = [...resizeCallbacks]
    .reverse()
    .find((entry) => entry.target === comments.firstElementChild);
  assert.exists(listObserver);
  listObserver.cb([], {} as ResizeObserver);
  expect(scrollIntoView.mock.calls.length).toBe(initialCalls + 1);
  fireEvent.focusIn(comments);
  expect(listObserver.target).toBeUndefined();

  // Collapsing holds across a later tree update (sending another comment),
  // while re-clicking the same marker re-expands the branch.
  await user.click(
    within(comments).getByRole("button", { name: "Collapse 1 reply" }),
  );
  expect(within(comments).queryByText("Nested timestamp")).toBeNull();
  await typeAndSend(user, "Initial note");
  expect(await within(comments).findByText("Initial note")).toBeVisible();
  expect(within(comments).queryByText("Nested timestamp")).toBeNull();
  await user.click(nestedMarkerButton);
  expect(await within(comments).findByText("Nested timestamp")).toBeVisible();

  // Manually collapse the owner branch, then verify both a quick reaction and a
  // timed composer send reopen the collapsed branch.
  const ownerBranch = comments
    .querySelector(`[data-review-comment="${attachmentOwner.id}"]`)
    ?.closest('[data-depth="0"]');
  assert.exists(ownerBranch);
  await user.click(
    within(ownerBranch as HTMLElement).getByRole("button", {
      name: "Collapse 1 reply",
    }),
  );
  expect(within(comments).queryByText("Initial note")).toBeNull();
  // Re-select the marker so its scroll observer is active, then quick-react
  // without touching the comments section: the observer must stop immediately
  // instead of pulling the list back to the old marker when the owner expands.
  await user.click(nestedMarkerButton);
  const activeBeforeReact = [...resizeCallbacks]
    .reverse()
    .find((entry) => entry.target === comments.firstElementChild);
  assert.exists(activeBeforeReact);
  await user.click(
    within(dialog).getByRole("button", { name: "React 👍 at current frame" }),
  );
  expect(await within(comments).findByText("👍")).toBeVisible();
  expect(activeBeforeReact.target).toBeUndefined();
  await user.click(
    within(ownerBranch as HTMLElement).getByRole("button", {
      name: "Collapse 2 replies",
    }),
  );
  expect(within(comments).queryByText("👍")).toBeNull();
  await typeAndSend(user, "Frame follow-up");
  expect(await within(comments).findByText("Frame follow-up")).toBeVisible();
});

it("clears marker selection and stops scroll-keeping when switching attachments in a mixed gallery", async () => {
  const peer = keypair();
  const imageUrl = "https://fixture.test/gallery-second.png";
  const resizeCallbacks: {
    cb: ResizeObserverCallback;
    target?: Element | undefined;
  }[] = [];
  const { user } = await setupReview({
    kind: "video",
    replies: (_viewer, root) => {
      const markerBranch = message(peer, "one", "Marker topic", 2, [
        ["e", root.id, "", "reply"],
      ]);
      const nestedMarker = message(
        peer,
        "one",
        "⏱ 0:12 — First video marker",
        3,
        [
          ["e", root.id, "", "root"],
          ["e", markerBranch.id, "", "reply"],
          ["buzz:media", "https://fixture.test/video.mp4"],
        ],
      );
      const imageBranch = message(peer, "one", "Image topic", 4, [
        ["e", root.id, "", "reply"],
      ]);
      const nestedImage = message(peer, "one", "Second gallery image", 5, [
        ["e", root.id, "", "root"],
        ["e", imageBranch.id, "", "reply"],
        ["imeta", `url ${imageUrl}`, "m image/png"],
      ]);
      return [markerBranch, nestedMarker, imageBranch, nestedImage];
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      entry: { cb: ResizeObserverCallback; target?: Element | undefined };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb };
        resizeCallbacks.push(this.entry);
      }
      observe(target: Element) {
        this.entry.target = target;
      }
      disconnect() {
        this.entry.target = undefined;
      }
    },
  );

  const dialog = await screen.findByRole("dialog", { name: "Video review" });
  const comments = await within(dialog).findByRole("region", {
    name: "Media comments",
  });
  const video = dialog.querySelector("video");
  assert.exists(video);
  Object.defineProperty(video, "duration", { configurable: true, value: 60 });
  fireEvent.durationChange(video);

  await user.click(
    within(dialog).getByRole("button", {
      name: `Seek to 0:12, ${peer.pubkey.slice(0, 10)}`,
    }),
  );
  const selectedRow = (
    await within(comments).findByText("First video marker")
  ).closest("[data-review-comment]");
  expect(selectedRow).toHaveAttribute("data-selected", "true");
  const activeObserver = [...resizeCallbacks]
    .reverse()
    .find((entry) => entry.target === comments.firstElementChild);
  assert.exists(activeObserver);

  await user.click(within(dialog).getByRole("button", { name: "Next media" }));
  expect(
    await within(comments).findByText("Second gallery image"),
  ).toBeVisible();
  expect(selectedRow).not.toHaveAttribute("data-selected");
  expect(activeObserver.target).toBeUndefined();
});

it("keeps a reading anchor and marker selection expanded and scrolled when their parents arrive later", async () => {
  const viewer = keypair();
  const peer = keypair();
  const relay = keypair();
  const videoUrl = "https://fixture.test/late-parent.mp4";
  const root = message(viewer, "one", "Root video", 1, [
    ["imeta", `url ${videoUrl}`, "m video/mp4"],
  ]);
  const anchorGrandparent = message(peer, "one", "Late anchor grandparent", 2, [
    ["e", root.id, "", "reply"],
  ]);
  const anchorParent = message(peer, "one", "Late anchor parent", 3, [
    ["e", root.id, "", "root"],
    ["e", anchorGrandparent.id, "", "reply"],
  ]);
  const nestedAnchor = message(peer, "one", "Nested anchor reply", 5, [
    ["e", root.id, "", "root"],
    ["e", anchorParent.id, "", "reply"],
  ]);
  const markerParent = message(peer, "one", "Late marker parent", 4, [
    ["e", root.id, "", "reply"],
  ]);
  const nestedMarker = message(peer, "one", "⏱ 0:20 — Late parent marker", 6, [
    ["e", root.id, "", "root"],
    ["e", markerParent.id, "", "reply"],
    ["buzz:media", videoUrl],
  ]);
  // Initial window omits both parents so both replies render top-level first.
  const events = [root, nestedAnchor, nestedMarker];
  let traffic: LiveCallbacks | undefined;
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      scope: "https://relay.example",
      media: (url) => url,
      subscribe(callbacks) {
        traffic = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
      async query(filters) {
        return (
          threadWindowQuery(
            { relay, scope: "https://relay.example", viewer: viewer.pubkey },
            filters,
            events,
          ) ??
          filters.flatMap((filter) => {
            if (filter.kinds?.includes(39002) || filter.kinds?.includes(39000))
              return [
                roster(relay, "one", [viewer.pubkey, peer.pubkey]),
                metadata(relay, "one", "One"),
              ];
            if (filter.ids)
              return events.filter((event) => filter.ids?.includes(event.id));
            return [];
          })
        );
      },
    },
    { outboxStorage: { load: () => [], save: () => {} } },
  );
  owners.push(owner);
  await owner.session.read([
    { kinds: [39002, 39000], "#d": ["one"], limit: 10 },
  ]);

  const thread = document.createElement("div");
  thread.dataset.messageScroller = "";
  thread.innerHTML = `<div data-message-id="${nestedAnchor.id}"></div>`;
  document.body.append(thread);
  const opener = document.createElement("button");
  thread.append(opener);
  const box = (top: number, bottom = top + 50) =>
    ({
      top,
      bottom,
      left: 0,
      right: 0,
      width: 0,
      height: bottom - top,
    }) as DOMRect;
  let anchorTop = 200;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this === thread) return box(100);
      if ((this as HTMLElement).dataset?.messageId === nestedAnchor.id)
        return box(110, 160);
      if ((this as HTMLElement).dataset?.reviewComment === nestedAnchor.id)
        return box(anchorTop);
      return box(0, 0);
    },
  );
  const scrollTop = vi.spyOn(Element.prototype, "scrollTop", "set");
  const scrolledElements: Element[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(
    function (this: HTMLElement) {
      scrolledElements.push(this);
    },
  );
  const resizeCallbacks: {
    cb: ResizeObserverCallback;
    target?: Element | undefined;
  }[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      entry: { cb: ResizeObserverCallback; target?: Element | undefined };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb };
        resizeCallbacks.push(this.entry);
      }
      observe(target: Element) {
        this.entry.target = target;
      }
      disconnect() {
        this.entry.target = undefined;
      }
    },
  );

  const user = userEvent.setup();
  try {
    render(
      <MediaReviewViewer
        attachment={{ url: videoUrl, kind: "video" }}
        session={owner.session}
        scope="late-parent-reveal"
        channelId="one"
        channelName="One"
        messageId={root.id}
        initialTime={0}
        restoreFocus={{ current: opener }}
        onOpenLink={() => false}
        close={() => {}}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Video review" });
    const comments = await within(dialog).findByRole("region", {
      name: "Media comments",
    });
    const video = dialog.querySelector("video");
    assert.exists(video);
    Object.defineProperty(video, "duration", {
      configurable: true,
      value: 60,
    });
    fireEvent.durationChange(video);

    expect(
      await within(comments).findByText("Nested anchor reply"),
    ).toBeVisible();
    const initialAnchorNode = comments.querySelector(
      `[data-review-comment="${nestedAnchor.id}"]`,
    );
    assert.exists(initialAnchorNode);
    const anchorScrollWrites = () =>
      scrollTop.mock.calls.filter(
        (_, index) => scrollTop.mock.contexts[index] === comments,
      );
    expect(anchorScrollWrites()).toEqual([[200]]);

    // Deliver the reading anchor's older parent before any user scroll:
    // the parent auto-expands and the remounted anchor is placed again.
    anchorTop = 450;
    await act(async () => {
      traffic?.receive([anchorParent]);
    });
    expect(
      await within(comments).findByText("Late anchor parent"),
    ).toBeVisible();
    expect(within(comments).getByText("Nested anchor reply")).toBeVisible();
    const movedAnchorNode = comments.querySelector(
      `[data-review-comment="${nestedAnchor.id}"]`,
    );
    assert.exists(movedAnchorNode);
    expect(movedAnchorNode).not.toBe(initialAnchorNode);
    expect(anchorScrollWrites()).toEqual([[200], [650]]);

    // Once the reader scrolls, a later reparenting still expands the ancestor
    // branch so the anchor stays visible, but does not hijack scrollTop.
    fireEvent.wheel(comments);
    anchorTop = 900;
    await act(async () => {
      traffic?.receive([anchorGrandparent]);
    });
    expect(
      await within(comments).findByText("Late anchor grandparent"),
    ).toBeVisible();
    expect(within(comments).getByText("Nested anchor reply")).toBeVisible();
    expect(anchorScrollWrites()).toEqual([[200], [650]]);

    // Now click the marker for a comment whose parent has not arrived yet.
    const markerButton = within(dialog).getByRole("button", {
      name: `Seek to 0:20, ${peer.pubkey.slice(0, 10)}`,
    });
    await user.click(markerButton);
    const initialTarget = comments.querySelector(
      `[data-review-comment="${nestedMarker.id}"]`,
    );
    assert.exists(initialTarget);
    expect(scrolledElements).toContain(initialTarget);

    // Deliver the marker's parent while the viewer stays mounted.
    scrolledElements.length = 0;
    await act(async () => {
      traffic?.receive([markerParent]);
    });

    // The marker's parent auto-expands, selection re-scrolls to the newly
    // mounted element, and layout settlement keeps observing it.
    expect(
      await within(comments).findByText("Late marker parent"),
    ).toBeVisible();
    const movedTarget = comments.querySelector(
      `[data-review-comment="${nestedMarker.id}"]`,
    );
    assert.exists(movedTarget);
    expect(movedTarget).not.toBe(initialTarget);
    expect(movedTarget).toHaveAttribute("data-selected", "true");
    expect(scrolledElements).toContain(movedTarget);
    const activeObserver = [...resizeCallbacks]
      .reverse()
      .find((entry) => entry.target === comments.firstElementChild);
    assert.exists(activeObserver);
    scrolledElements.length = 0;
    activeObserver.cb([], {} as ResizeObserver);
    expect(scrolledElements).toEqual([movedTarget]);

    // Manual collapse of the newly revealed anchor branch still sticks on later updates.
    const anchorBranch = comments
      .querySelector(`[data-review-comment="${anchorGrandparent.id}"]`)
      ?.closest('[data-depth="0"]');
    assert.exists(anchorBranch);
    await user.click(
      within(anchorBranch as HTMLElement).getByRole("button", {
        name: "Collapse 2 replies",
      }),
    );
    expect(within(comments).queryByText("Nested anchor reply")).toBeNull();
    const later = message(peer, "one", "Unrelated follow-up", 7, [
      ["e", root.id, "", "reply"],
    ]);
    await act(async () => {
      traffic?.receive([later]);
    });
    expect(
      await within(comments).findByText("Unrelated follow-up"),
    ).toBeVisible();
    expect(within(comments).queryByText("Nested anchor reply")).toBeNull();
  } finally {
    vi.restoreAllMocks();
    thread.remove();
  }
});
