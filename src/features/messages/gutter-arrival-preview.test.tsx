// @vitest-environment jsdom
import "../../../tests/sonner-dom";
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  Activity,
  Children,
  forwardRef,
  useImperativeHandle,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Contribution } from "../../plugins/contributions";
import { SubtaskIcon } from "../../shared/design-system/icons";
import { stubAvatarBrowserApis } from "../agents/avatar-testing";
import type {
  ConversationExtensions,
  GutterMark,
} from "../conversation/contracts";
import type { ChannelMessage, ChannelWindow } from "../relay/contracts";
import { createRelaySession } from "../relay/session";
import { ChannelTimeline } from "./ChannelTimeline";
import {
  ARRIVAL_HOLD_BOUNDED_MS,
  ARRIVAL_HOLD_FULL_MS,
  describeArrivalPreview,
} from "./gutter-arrival-preview";
import { setThreadTitlePresentation } from "./thread-title-preference";

vi.mock("virtua", () => ({
  Virtualizer: forwardRef(function Virtualizer(
    {
      children,
      data = [],
    }: {
      children: ReactNode | ((row: unknown, index: number) => ReactNode);
      data?: readonly unknown[];
    },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      cache: undefined,
      findItemIndex: () => 0,
      getItemOffset: () => 0,
      scrollOffset: 0,
      scrollSize: 0,
      viewportSize: 600,
      scrollTo() {},
      scrollToIndex() {},
    }));
    return (
      <ol>
        {Children.toArray(
          typeof children === "function" ? data.map(children) : children,
        ).map((child) => (
          <li key={(child as ReactElement).key}>{child}</li>
        ))}
      </ol>
    );
  }),
}));

stubAvatarBrowserApis();

const owners: { dispose(): void }[] = [];
let reducedMotion = false;
let originalShowPopover: typeof HTMLElement.prototype.showPopover;
let originalHidePopover: typeof HTMLElement.prototype.hidePopover;

beforeEach(() => {
  reducedMotion = false;
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  originalShowPopover = HTMLElement.prototype.showPopover;
  originalHidePopover = HTMLElement.prototype.hidePopover;
  const popoverFocusReturn = new WeakMap<HTMLElement, HTMLElement | null>();
  HTMLElement.prototype.showPopover = function () {
    popoverFocusReturn.set(
      this,
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
    );
    this.style.display = "block";
  };
  HTMLElement.prototype.hidePopover = function () {
    const active = document.activeElement;
    this.style.display = "none";
    if (active instanceof HTMLElement && this.contains(active)) {
      const previous = popoverFocusReturn.get(this);
      if (previous?.isConnected && !this.contains(previous)) {
        previous.focus();
      } else {
        active.blur();
      }
    }
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  cleanup();
  for (const owner of owners.splice(0)) owner.dispose();
  HTMLElement.prototype.showPopover = originalShowPopover;
  HTMLElement.prototype.hidePopover = originalHidePopover;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const CHANNEL = "example-channel";
const SCOPE = "example-scope";
const VIEWER = "viewer-pubkey";
const PEER = "peer-pubkey";
const PEER_TWO = "peer-two-pubkey";

function makeMessage(
  id: string,
  overrides: Partial<ChannelMessage> = {},
): ChannelMessage {
  return {
    id,
    channelId: CHANNEL,
    authorId: PEER,
    createdAt: 1792152000,
    content: "Ordinary message",
    mentions: [],
    participants: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    ...overrides,
  };
}

function makeWindow(
  rows: readonly ChannelMessage[],
  overrides: Partial<ChannelWindow> = {},
): ChannelWindow {
  return {
    channelId: CHANNEL,
    rows,
    status: "ready",
    hasMore: false,
    loadingOlder: false,
    freshness: "verified",
    error: undefined,
    ...overrides,
  };
}

function HarnessView({
  session,
  rows,
  winOverrides,
  withTaskMark,
  onMarkActivated,
}: {
  session: ReturnType<typeof createRelaySession>["session"];
  rows: readonly ChannelMessage[];
  winOverrides?: Partial<ChannelWindow> | undefined;
  withTaskMark?: boolean | undefined;
  onMarkActivated?: ((message: ChannelMessage) => void) | undefined;
}) {
  const [opened, setOpened] = useState<string>();
  const [openThreadRootId, setOpenThreadRootId] = useState<string>();
  const extensions = useMemo<ConversationExtensions>(() => {
    const entries: readonly Contribution<GutterMark>[] = withTaskMark
      ? [
          {
            id: "task",
            key: "example/task",
            pluginId: "example",
            revision: "one",
            title: "Task",
            matches: (row) => row.content.startsWith("Task:"),
            badge: SubtaskIcon,
            open: (message) => {
              onMarkActivated?.(message);
              if (!message.content.startsWith("Task:")) return false;
              setOpenThreadRootId(undefined);
              setOpened(`Opened task ${message.id}`);
              return true;
            },
          },
        ]
      : [];
    const none = [] as const;
    const empty = { snapshot: () => none, subscribe: () => () => {} };
    return {
      inline: empty,
      tools: empty,
      gutterMarks: { snapshot: () => entries, subscribe: () => () => {} },
    };
  }, [withTaskMark, onMarkActivated]);

  return (
    <>
      {opened && <output aria-label="Opened destination">{opened}</output>}
      <ChannelTimeline
        transient
        channelId={CHANNEL}
        scope={SCOPE}
        viewer={VIEWER}
        queries={session}
        window={makeWindow(rows, winOverrides)}
        extensions={extensions}
        openThreadRootId={openThreadRootId}
        onOpenLink={() => false}
        onOpenThread={(_id, rootId) => {
          setOpenThreadRootId(rootId);
          setOpened(`Opened thread ${rootId}`);
        }}
      />
    </>
  );
}

function createHarness(options?: {
  initialRows?: ChannelMessage[];
  gutterMode?: boolean;
  withTaskMark?: boolean;
  onMarkActivated?: (message: ChannelMessage) => void;
}) {
  const owner = createRelaySession({
    viewer: VIEWER,
    relayAuthor: "relay-pubkey",
    query: async () => [],
    media: (url) =>
      `https://media.example.org/thumb?src=${encodeURIComponent(url)}`,
  });
  owners.push(owner);
  if (options?.gutterMode !== false) {
    setThreadTitlePresentation(SCOPE, CHANNEL, "gutter");
  }
  const initialRows = options?.initialRows ?? [
    makeMessage("seed-1", { createdAt: 1792152000, content: "Earlier chat" }),
    makeMessage("seed-title", {
      createdAt: 1792152010,
      content: "Settled thread title",
      threadTitle: true,
    }),
  ];
  const renderTimeline = (
    rows: readonly ChannelMessage[],
    winOverrides?: Partial<ChannelWindow>,
  ) => (
    <HarnessView
      session={owner.session}
      rows={rows}
      winOverrides={winOverrides}
      withTaskMark={options?.withTaskMark}
      onMarkActivated={options?.onMarkActivated}
    />
  );
  const view = render(renderTimeline(initialRows));
  return {
    view,
    update(
      rows: readonly ChannelMessage[],
      winOverrides?: Partial<ChannelWindow>,
    ) {
      view.rerender(renderTimeline(rows, winOverrides));
    },
    initialRows,
  };
}

it("classifies short single-line titles as full and longer, multi-line, or attachment titles as bounded previews", () => {
  const short = describeArrivalPreview(
    makeMessage("m1", {
      threadTitle: true,
      content: "Review release checklist for 1.4",
    }),
  );
  expect(short.full).toBe(true);
  expect(short.holdMs).toBe(ARRIVAL_HOLD_FULL_MS);
  expect(short.title).toBe("Review release checklist for 1.4");

  const boundary96 = describeArrivalPreview(
    makeMessage("m2", { threadTitle: true, content: "a".repeat(96) }),
  );
  expect(boundary96.full).toBe(true);

  const over96 = describeArrivalPreview(
    makeMessage("m3", { threadTitle: true, content: "a".repeat(97) }),
  );
  expect(over96.full).toBe(false);
  expect(over96.holdMs).toBe(ARRIVAL_HOLD_BOUNDED_MS);

  const multiline = describeArrivalPreview(
    makeMessage("m4", {
      threadTitle: true,
      threadTitleFromEdit: true,
      content: "Design review summary\nSecond line carries supporting details.",
    }),
  );
  expect(multiline.full).toBe(false);
  expect(multiline.title).toBe("Design review summary");
  expect(multiline.excerpt).toBe("Second line carries supporting details.");
  expect(multiline.holdMs).toBe(ARRIVAL_HOLD_BOUNDED_MS);

  const withAttachment = describeArrivalPreview(
    makeMessage("m5", {
      threadTitle: true,
      content: "Short caption",
      attachments: [
        {
          url: "https://example.org/frame.png",
          kind: "image",
          name: "frame.png",
        },
      ],
    }),
  );
  expect(withAttachment.full).toBe(false);
  expect(withAttachment.attachmentLabel).toBe("frame.png");
  expect(withAttachment.holdMs).toBe(ARRIVAL_HOLD_BOUNDED_MS);

  // Spoilers spanning a soft line break stay redacted intact without leaking hidden text.
  const multilineSpoiler = describeArrivalPreview(
    makeMessage("m6", {
      threadTitle: true,
      threadTitleFromEdit: true,
      content: "Result ||Team A\nwins||",
    }),
  );
  expect(multilineSpoiler.full).toBe(false);
  expect(multilineSpoiler.title).toContain("[Spoiler]");
  expect(multilineSpoiler.title).not.toContain("Team A");
  expect(multilineSpoiler.title).not.toContain("wins");
  expect(multilineSpoiler.excerpt).toBe("");
});

function requireElement<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

it("suppresses initial load and older pagination, reveals live full and bounded arrivals without timestamps, and auto-settles", () => {
  const h = createHarness();
  // Initial hydration never shows an arrival preview.
  expect(document.querySelector("[data-gutter-arrival]")).toBeNull();

  // Older history pagination never triggers an arrival preview.
  const older = makeMessage("older-title", {
    createdAt: 1792151000,
    content: "Old paginated title",
    threadTitle: true,
  });
  h.update(h.initialRows, { loadingOlder: true });
  h.update([older, ...h.initialRows], { loadingOlder: false });
  expect(document.querySelector("[data-gutter-arrival]")).toBeNull();

  // Live short single-line arrival shows in full with no "now" timestamp.
  const liveShort = makeMessage("live-1", {
    createdAt: 1792152020,
    content: "Short live thread update",
    threadTitle: true,
  });
  h.update([older, ...h.initialRows, liveShort]);
  const callout = requireElement<HTMLElement>('[data-gutter-arrival="active"]');
  expect(within(callout).getByText("Short live thread update")).toBeVisible();
  expect(within(callout).queryByText(/^now$/i)).toBeNull();
  expect(callout.querySelector("[data-arrival-mode='full']")).not.toBeNull();

  // Holds for 3400ms, then retracts over 400ms and settles.
  act(() => {
    vi.advanceTimersByTime(3000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(900);
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Live multi-line + image attachment arrival renders bounded 2-line preview and holds 4800ms.
  const liveBounded = makeMessage("live-2", {
    createdAt: 1792152030,
    content:
      "Release notes draft\nIncludes benchmark numbers and rollout steps.",
    threadTitle: true,
    threadTitleFromEdit: true,
    attachments: [
      {
        url: "https://example.org/chart.png",
        kind: "image",
        name: "chart.png",
      },
    ],
  });
  h.update([older, ...h.initialRows, liveShort, liveBounded]);
  const boundedCallout = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  expect(
    boundedCallout.querySelector("[data-arrival-mode='bounded']"),
  ).not.toBeNull();
  expect(within(boundedCallout).getByText("Release notes draft")).toBeVisible();
  expect(
    within(boundedCallout).getByText(
      "Includes benchmark numbers and rollout steps.",
    ),
  ).toBeVisible();
  expect(within(boundedCallout).getByText("chart.png")).toBeVisible();
  expect(boundedCallout.querySelector("img")).toHaveAttribute(
    "src",
    expect.stringContaining("chart.png"),
  );

  // Still visible past the 3400ms full duration because bounded previews hold 4800ms.
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(1400);
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();
});

it("silently pauses on hover or mid-exit with zero extra UI, resumes with floor, and handles clicks and Escape", () => {
  let focusedDuringOpen: Element | null = null;
  const h = createHarness({
    withTaskMark: true,
    onMarkActivated: () => {
      focusedDuringOpen = document.activeElement;
    },
  });
  const liveTask = makeMessage("live-task", {
    createdAt: 1792152020,
    content: "Task: Verify arrival click destination",
    threadTitle: true,
  });
  h.update([...h.initialRows, liveTask]);

  const callout = requireElement<HTMLElement>('[data-gutter-arrival="active"]');

  // Hover pauses silently with zero extra pause text.
  fireEvent.pointerEnter(callout);
  act(() => {
    vi.advanceTimersByTime(6000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  expect(screen.queryByText(/paused/i)).toBeNull();

  // Advance until near expiry after leaving, then enter mid-exit to cancel exit and restore hold.
  fireEvent.pointerLeave(callout);
  act(() => {
    vi.advanceTimersByTime(3450);
  });
  const exiting = requireElement<HTMLElement>('[data-gutter-arrival="active"]');
  expect(exiting).toHaveAttribute("data-phase", "exit");
  fireEvent.pointerEnter(exiting);
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).toHaveAttribute("data-phase", "hold");
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();

  // Leaving after mid-exit recovery applies the 600ms minimum resume floor.
  fireEvent.pointerLeave(
    requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
  );
  act(() => {
    vi.advanceTimersByTime(400);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();

  // Clicking the arrival item focuses the persistent gutter mark before opening
  // the destination, opens the matching plugin destination first, and dismisses.
  const persistentMark =
    requireElement<HTMLButtonElement>("[data-gutter-side]");
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Task: Task: Verify arrival click destination by /,
    }),
  );
  expect(focusedDuringOpen).toBe(persistentMark);
  expect(document.activeElement).toBe(persistentMark);
  expect(
    screen.getByRole("status", { name: "Opened destination" }),
  ).toHaveTextContent("Opened task live-task");
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Keyboard focus on an arrival item also pauses silently and falls back to opening the thread on click.
  const liveThread = makeMessage("live-thread", {
    createdAt: 1792152030,
    content: "Fallback thread arrival",
    threadTitle: true,
  });
  h.update([...h.initialRows, liveTask, liveThread]);
  const fallbackBtn = screen.getByRole("button", {
    name: /^Open thread: Fallback thread arrival by /,
  });
  fireEvent.focus(fallbackBtn);
  act(() => {
    vi.advanceTimersByTime(5000);
  });
  expect(fallbackBtn).toBeVisible();
  fireEvent.click(fallbackBtn);
  expect(
    screen.getByRole("status", { name: "Opened destination" }),
  ).toHaveTextContent("Opened thread live-thread");
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Unmodified Escape dismisses only when the card or mark owns focus,
  // preserving Shift+Escape, IME Escape, and composer Escape, and restores focus to the mark.
  const liveEsc = makeMessage("live-esc", {
    createdAt: 1792152040,
    content: "Dismiss with Escape",
    threadTitle: true,
  });
  h.update([...h.initialRows, liveTask, liveThread, liveEsc]);
  const escCallout = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  const escButton = within(escCallout).getByRole("button", {
    name: /^Open thread: Dismiss with Escape by /,
  });
  // Focus outside the callout and mark does not consume Escape.
  const outsideInput = document.createElement("input");
  document.body.appendChild(outsideInput);
  outsideInput.focus();
  const outsideEsc = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  outsideInput.dispatchEvent(outsideEsc);
  expect(outsideEsc.defaultPrevented).toBe(false);
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  outsideInput.remove();

  // Modified or composing Escape inside the callout does not dismiss it.
  escButton.focus();
  fireEvent.keyDown(escButton, { key: "Escape", shiftKey: true });
  fireEvent.keyDown(escButton, { key: "Escape", metaKey: true });
  fireEvent.keyDown(escButton, { key: "Escape", isComposing: true });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();

  // Plain Escape while focused inside the callout dismisses and restores focus to the mark.
  const markBeforeEsc = requireElement<HTMLButtonElement>("[data-gutter-side]");
  fireEvent.keyDown(escButton, { key: "Escape" });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();
  expect(document.activeElement).toBe(markBeforeEsc);

  // Tab from a focused gutter mark moves into its portaled arrival item;
  // Shift+Tab from the first item returns to the mark; Tab from the last item
  // hands off to the mark so native Tab continues in document order.
  const settledMark = requireElement<HTMLButtonElement>("[data-gutter-side]");
  settledMark.focus();
  const liveWhileMarkFocused = makeMessage("live-mark-prefocused", {
    createdAt: 1792152045,
    content: "Arrived while mark already focused",
    threadTitle: true,
  });
  h.update([
    ...h.initialRows,
    liveTask,
    liveThread,
    liveEsc,
    liveWhileMarkFocused,
  ]);
  const prefocusedCallout = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  const prefocusedItem = within(prefocusedCallout).getByRole("button", {
    name: /^Open thread: Arrived while mark already focused by /,
  });
  // Staying on the already-focused mark pauses the arrival countdown.
  act(() => {
    vi.advanceTimersByTime(5000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();

  // Tab from the mark enters the portaled arrival item (kept out of native
  // document.body Tab order via tabIndex=-1).
  expect(prefocusedItem).toHaveAttribute("tabindex", "-1");
  const tabIntoCallout = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  settledMark.dispatchEvent(tabIntoCallout);
  expect(tabIntoCallout.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(prefocusedItem);

  // Shift+Tab from the first item returns focus to the mark.
  const shiftTabToMark = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  prefocusedItem.dispatchEvent(shiftTabToMark);
  expect(shiftTabToMark.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(settledMark);

  // With two items in a burst, Tab / Shift+Tab steps explicitly between them
  // before handing off to the mark at the last item.
  const secondItemInBurst = makeMessage("live-mark-prefocused-2", {
    createdAt: 1792152046,
    content: "Second item for Tab traversal",
    threadTitle: true,
  });
  h.update([
    ...h.initialRows,
    liveTask,
    liveThread,
    liveEsc,
    liveWhileMarkFocused,
    secondItemInBurst,
  ]);
  const burstItem1 = within(prefocusedCallout).getByRole("button", {
    name: /^Open thread: Arrived while mark already focused by /,
  });
  const burstItem2 = within(prefocusedCallout).getByRole("button", {
    name: /^Open thread: Second item for Tab traversal by /,
  });
  expect(burstItem1).toHaveAttribute("tabindex", "-1");
  expect(burstItem2).toHaveAttribute("tabindex", "-1");
  fireEvent.keyDown(settledMark, { key: "Tab" });
  expect(document.activeElement).toBe(burstItem1);
  const tabToSecond = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  burstItem1.dispatchEvent(tabToSecond);
  expect(tabToSecond.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(burstItem2);
  const shiftTabToFirst = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  burstItem2.dispatchEvent(shiftTabToFirst);
  expect(shiftTabToFirst.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(burstItem1);
  fireEvent.keyDown(burstItem1, { key: "Tab" });
  expect(document.activeElement).toBe(burstItem2);
  const tabOutOfCallout = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  burstItem2.dispatchEvent(tabOutOfCallout);
  expect(tabOutOfCallout.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(settledMark);

  fireEvent.blur(settledMark);
  act(() => {
    vi.advanceTimersByTime(6000);
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Clicking the gutter mark pill dismisses the callout and expands the inline tray.
  const liveTray = makeMessage("live-tray", {
    createdAt: 1792152050,
    content: "Expand inline tray on mark click",
    threadTitle: true,
  });
  h.update([
    ...h.initialRows,
    liveTask,
    liveThread,
    liveEsc,
    liveWhileMarkFocused,
    secondItemInBurst,
    liveTray,
  ]);
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  const mark = requireElement<HTMLButtonElement>("[data-gutter-side]");
  fireEvent.click(mark);
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();
  expect(mark).toHaveAttribute("aria-expanded", "true");
});

it("coalesces bursts to newest 2 items + earlier footer, supersedes older seams, and respects unfocused windows and reduced motion", () => {
  const h = createHarness();

  // 3 consecutive arrivals on the same seam coalesce into one callout with newest 2 + "+1 earlier".
  const b1 = makeMessage("b1", {
    createdAt: 1792152020,
    content: "Burst item one",
    threadTitle: true,
  });
  const b2 = makeMessage("b2", {
    createdAt: 1792152021,
    authorId: PEER_TWO,
    content: "Burst item two",
    threadTitle: true,
  });
  const b3 = makeMessage("b3", {
    createdAt: 1792152022,
    content: "Burst item three",
    threadTitle: true,
  });
  const b3Cap = makeMessage("b3-cap", {
    createdAt: 1792152023,
    content: "Burst item four",
    threadTitle: true,
  });
  h.update([...h.initialRows, b1]);
  // Focus the first item before subsequent burst arrivals trim it out: focus
  // must transfer to the first remaining item and stay pausable/resumable.
  const firstBurstBtn = within(
    requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
  ).getByRole("button", { name: /^Open thread: Burst item one by / });
  firstBurstBtn.focus();
  expect(document.activeElement).toBe(firstBurstBtn);
  act(() => {
    vi.advanceTimersByTime(300);
  });
  h.update([...h.initialRows, b1, b2]);
  act(() => {
    vi.advanceTimersByTime(300);
  });
  h.update([...h.initialRows, b1, b2, b3]);

  const callouts = document.querySelectorAll('[data-gutter-arrival="active"]');
  expect(callouts).toHaveLength(1);
  const active = callouts[0] as HTMLElement;
  expect(within(active).queryByText("Burst item one")).toBeNull();
  const secondBurstBtn = within(active).getByRole("button", {
    name: /^Open thread: Burst item two by /,
  });
  expect(secondBurstBtn).toBeVisible();
  expect(within(active).getByText("Burst item three")).toBeVisible();
  expect(within(active).getByText("+1 earlier")).toBeVisible();
  // Focus moved cleanly from trimmed item one to the first remaining item,
  // and blurring it resumes the countdown cleanly.
  expect(document.activeElement).toBe(secondBurstBtn);
  secondBurstBtn.blur();

  // A 4th arrival pushes extended hold past 7000ms, where it is capped at 7000ms max.
  act(() => {
    vi.advanceTimersByTime(300);
  });
  h.update([...h.initialRows, b1, b2, b3, b3Cap]);
  expect(within(active).getByText("+2 earlier")).toBeVisible();
  act(() => {
    vi.advanceTimersByTime(6500);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(1100);
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // A newer seam below supersedes an older active seam so at most one active callout exists,
  // and transfers keyboard focus from the superseded callout item to its persistent gutter mark.
  const b4 = makeMessage("b4", {
    createdAt: 1792152025,
    content: "Older seam active item",
    threadTitle: true,
  });
  h.update([...h.initialRows, b1, b2, b3, b3Cap, b4]);
  expect(
    document.querySelectorAll('[data-gutter-arrival="active"]'),
  ).toHaveLength(1);
  const seamAMark = requireElement<HTMLButtonElement>("[data-gutter-side]");
  const seamAItem = within(
    requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
  ).getByRole("button", { name: /^Open thread: Older seam active item by / });
  seamAItem.focus();
  expect(document.activeElement).toBe(seamAItem);
  const dividerChat = makeMessage("chat-mid", {
    createdAt: 1792152030,
    content: "Regular chat message splitting runs",
  });
  const newerSeam = makeMessage("newer-seam", {
    createdAt: 1792152035,
    content: "Fresh seam below",
    threadTitle: true,
  });
  h.update([...h.initialRows, b1, b2, b3, b3Cap, b4, dividerChat, newerSeam]);
  expect(document.activeElement).toBe(seamAMark);
  const activeAfterNewSeam = document.querySelectorAll(
    '[data-gutter-arrival="active"]',
  );
  expect(activeAfterNewSeam).toHaveLength(1);
  expect(
    within(activeAfterNewSeam[0] as HTMLElement).getByText("Fresh seam below"),
  ).toBeVisible();

  // Dismiss via focused Escape, then verify unfocused window settles silently without replaying on focus return.
  const activeItem = within(
    requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
  ).getByRole("button");
  activeItem.focus();
  fireEvent.keyDown(activeItem, { key: "Escape" });
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  fireEvent(window, new Event("blur"));
  const whileBlurred = makeMessage("blurred-arrival", {
    createdAt: 1792152040,
    content: "Arrived while unfocused",
    threadTitle: true,
  });
  h.update([
    ...h.initialRows,
    b1,
    b2,
    b3,
    b3Cap,
    b4,
    dividerChat,
    newerSeam,
    whileBlurred,
  ]);
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  fireEvent(window, new Event("focus"));
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Reduced motion omits the SVG rim sweep while still showing and auto-fading the callout.
  reducedMotion = true;
  const reducedHarness = createHarness();
  const rmRow = makeMessage("rm-1", {
    createdAt: 1792152060,
    content: "Reduced motion arrival",
    threadTitle: true,
  });
  reducedHarness.update([...reducedHarness.initialRows, rmRow]);
  const rmCallout = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  expect(rmCallout.querySelector("[data-gutter-arrival-rim]")).toBeNull();
});

it("baselines after refresh and presentation enablement and dismisses when pane is concealed", async () => {
  // 1. Retained channel refresh: ready A -> refreshing A -> settled A+B -> live C.
  const h = createHarness();
  const refreshed = makeMessage("refreshed-b", {
    createdAt: 1792152020,
    content: "Title adopted during refresh",
    threadTitle: true,
  });
  h.update(h.initialRows, { refreshing: true });
  h.update([...h.initialRows, refreshed], { refreshing: false });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  const liveAfterRefresh = makeMessage("live-c", {
    createdAt: 1792152030,
    content: "Live title after refresh",
    threadTitle: true,
  });
  h.update([...h.initialRows, refreshed, liveAfterRefresh], {
    refreshing: false,
  });
  expect(
    within(
      requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
    ).getByText("Live title after refresh"),
  ).toBeVisible();

  // 2. Concealing an ancestor (inactive tab under inert/aria-hidden) dismisses
  //    immediately and suppresses arrivals until revealed again.
  const host = h.view.container;
  host.setAttribute("inert", "");
  host.setAttribute("aria-hidden", "true");
  await act(async () => {
    await Promise.resolve();
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  const whileConcealed = makeMessage("while-concealed", {
    createdAt: 1792152040,
    content: "Arrived while tab concealed",
    threadTitle: true,
  });
  h.update([...h.initialRows, refreshed, liveAfterRefresh, whileConcealed]);
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Revealing the pane does not replay the concealed arrival, while the next live arrival shows.
  host.removeAttribute("inert");
  host.removeAttribute("aria-hidden");
  await act(async () => {
    await Promise.resolve();
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  const afterReveal = makeMessage("after-reveal", {
    createdAt: 1792152050,
    content: "Live title after returning to tab",
    threadTitle: true,
  });
  h.update([
    ...h.initialRows,
    refreshed,
    liveAfterRefresh,
    whileConcealed,
    afterReveal,
  ]);
  const callout = requireElement<HTMLElement>('[data-gutter-arrival="active"]');
  expect(
    within(callout).getByText("Live title after returning to tab"),
  ).toBeVisible();

  // 3. Disabled presentation skips tracking and establishes a clean baseline when enabled.
  cleanup();
  localStorage.clear();
  const compactHarness = createHarness({ gutterMode: false });
  const whileRowsMode = makeMessage("rows-mode-title", {
    createdAt: 1792152020,
    content: "Arrived while in Compact rows mode",
    threadTitle: true,
  });
  compactHarness.update([...compactHarness.initialRows, whileRowsMode]);
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  act(() => {
    setThreadTitlePresentation(SCOPE, CHANNEL, "gutter");
  });
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  const liveAfterEnable = makeMessage("after-enable", {
    createdAt: 1792152030,
    content: "Arrived after enabling Gutter marks",
    threadTitle: true,
  });
  compactHarness.update([
    ...compactHarness.initialRows,
    whileRowsMode,
    liveAfterEnable,
  ]);
  expect(
    within(
      requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
    ).getByText("Arrived after enabling Gutter marks"),
  ).toBeVisible();
});

it("clears active previews and re-baselines across React Activity hide/reveal without replaying hidden arrivals", () => {
  const owner = createRelaySession({
    viewer: VIEWER,
    relayAuthor: "relay-pubkey",
    query: async () => [],
    media: () => undefined,
  });
  owners.push(owner);
  setThreadTitlePresentation(SCOPE, CHANNEL, "gutter");
  const initialRows = [
    makeMessage("act-seed-1", {
      createdAt: 1792152000,
      content: "Earlier chat",
    }),
    makeMessage("act-seed-2", {
      createdAt: 1792152010,
      content: "Settled title",
      threadTitle: true,
    }),
  ];
  const renderWithActivity = (
    mode: "visible" | "hidden",
    rows: readonly ChannelMessage[],
  ) => (
    <Activity mode={mode}>
      <ChannelTimeline
        transient
        channelId={CHANNEL}
        scope={SCOPE}
        viewer={VIEWER}
        queries={owner.session}
        window={makeWindow(rows)}
        onOpenLink={() => false}
        onOpenThread={() => {}}
      />
    </Activity>
  );

  const view = render(renderWithActivity("visible", initialRows));
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Trigger a live arrival mid-hold.
  const midHoldRow = makeMessage("act-live-1", {
    createdAt: 1792152020,
    content: "Mid-hold arrival before Activity hide",
    threadTitle: true,
  });
  view.rerender(renderWithActivity("visible", [...initialRows, midHoldRow]));
  expect(
    within(
      requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
    ).getByText("Mid-hold arrival before Activity hide"),
  ).toBeVisible();

  // Hide the timeline via React Activity mid-hold, then append a row while hidden.
  view.rerender(renderWithActivity("hidden", [...initialRows, midHoldRow]));
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  const hiddenRow = makeMessage("act-hidden-2", {
    createdAt: 1792152030,
    content: "Arrived while Activity hidden",
    threadTitle: true,
  });
  view.rerender(
    renderWithActivity("hidden", [...initialRows, midHoldRow, hiddenRow]),
  );
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // Reveal the timeline: neither the pre-hide preview nor the while-hidden row appears.
  view.rerender(
    renderWithActivity("visible", [...initialRows, midHoldRow, hiddenRow]),
  );
  expect(document.querySelector('[data-gutter-arrival="active"]')).toBeNull();

  // A subsequent live row after reveal does open an arrival preview.
  const afterRevealRow = makeMessage("act-live-3", {
    createdAt: 1792152040,
    content: "Live arrival after Activity reveal",
    threadTitle: true,
  });
  view.rerender(
    renderWithActivity("visible", [
      ...initialRows,
      midHoldRow,
      hiddenRow,
      afterRevealRow,
    ]),
  );
  expect(
    within(
      requireElement<HTMLElement>('[data-gutter-arrival="active"]'),
    ).getByText("Live arrival after Activity reveal"),
  ).toBeVisible();
});

it("scopes Tab handoff to each timeline's own callout and preserves focused cards across mixed batches", () => {
  // 1. Mixed same-run batch while a peer arrival is already active and focused:
  //    delivering [viewer1 (right), peer1 (left)] in one update coalesces peer1
  //    into the existing left card, retains focus on peer0, and flashes no viewer card.
  const mixed = createHarness();
  const peer0 = makeMessage("mix-peer-0", {
    createdAt: 1792152020,
    authorId: PEER,
    content: "Focused peer title before mixed batch",
    threadTitle: true,
  });
  mixed.update([...mixed.initialRows, peer0]);
  const initialActive = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  const peer0Button = within(initialActive).getByRole("button", {
    name: /^Open thread: Focused peer title before mixed batch by /,
  });
  peer0Button.focus();
  expect(document.activeElement).toBe(peer0Button);

  const viewer1 = makeMessage("mix-viewer-1", {
    createdAt: 1792152021,
    authorId: VIEWER,
    content: "Viewer title in middle of batch",
    threadTitle: true,
  });
  const peer1 = makeMessage("mix-peer-1", {
    createdAt: 1792152022,
    authorId: PEER_TWO,
    content: "Newest peer title in batch",
    threadTitle: true,
  });
  mixed.update([...mixed.initialRows, peer0, viewer1, peer1]);
  const activeMixed = requireElement<HTMLElement>(
    '[data-gutter-arrival="active"]',
  );
  expect(activeMixed).toHaveAttribute("data-side", "left");
  expect(document.querySelector('[data-gutter-arrival="settling"]')).toBeNull();
  expect(document.activeElement).toBe(peer0Button);
  expect(
    within(activeMixed).getByText("Focused peer title before mixed batch"),
  ).toBeVisible();
  expect(
    within(activeMixed).getByText("Newest peer title in batch"),
  ).toBeVisible();
  expect(
    within(activeMixed).queryByText("Viewer title in middle of batch"),
  ).toBeNull();
  // Focus pause stayed intact across the mixed update.
  act(() => {
    vi.advanceTimersByTime(5000);
  });
  expect(
    document.querySelector('[data-gutter-arrival="active"]'),
  ).not.toBeNull();

  // 2. Two mounted timelines each showing an active left-side callout:
  //    Tab from mark B focuses callout B's item, never callout A's.
  cleanup();
  const ownerA = createRelaySession({
    viewer: VIEWER,
    relayAuthor: "relay-pubkey",
    query: async () => [],
    media: () => undefined,
  });
  const ownerB = createRelaySession({
    viewer: VIEWER,
    relayAuthor: "relay-pubkey",
    query: async () => [],
    media: () => undefined,
  });
  owners.push(ownerA, ownerB);
  setThreadTitlePresentation(SCOPE, "chan-a", "gutter");
  setThreadTitlePresentation(SCOPE, "chan-b", "gutter");
  const seedA = [
    makeMessage("a-seed", {
      channelId: "chan-a",
      createdAt: 1792152000,
      content: "Channel A seed",
      threadTitle: true,
    }),
  ];
  const seedB = [
    makeMessage("b-seed", {
      channelId: "chan-b",
      createdAt: 1792152000,
      content: "Channel B seed",
      threadTitle: true,
    }),
  ];
  const renderPair = (
    rowsA: readonly ChannelMessage[],
    rowsB: readonly ChannelMessage[],
  ) => (
    <>
      <div data-pane="a">
        <ChannelTimeline
          transient
          channelId="chan-a"
          scope={SCOPE}
          viewer={VIEWER}
          queries={ownerA.session}
          window={{ ...makeWindow(rowsA), channelId: "chan-a" }}
          onOpenLink={() => false}
          onOpenThread={() => {}}
        />
      </div>
      <div data-pane="b">
        <ChannelTimeline
          transient
          channelId="chan-b"
          scope={SCOPE}
          viewer={VIEWER}
          queries={ownerB.session}
          window={{ ...makeWindow(rowsB), channelId: "chan-b" }}
          onOpenLink={() => false}
          onOpenThread={() => {}}
        />
      </div>
    </>
  );
  const pair = render(renderPair(seedA, seedB));
  const liveA = makeMessage("a-live", {
    channelId: "chan-a",
    createdAt: 1792152020,
    content: "Pane A live arrival",
    threadTitle: true,
  });
  const liveB = makeMessage("b-live", {
    channelId: "chan-b",
    createdAt: 1792152020,
    content: "Pane B live arrival",
    threadTitle: true,
  });
  pair.rerender(renderPair([...seedA, liveA], [...seedB, liveB]));
  expect(
    document.querySelectorAll('[data-gutter-arrival="active"]'),
  ).toHaveLength(2);
  const markB = requireElement<HTMLButtonElement>(
    '[data-pane="b"] [data-gutter-side="left"]',
  );
  markB.focus();
  const tabEvent = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  markB.dispatchEvent(tabEvent);
  expect(tabEvent.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(
    screen.getByRole("button", {
      name: /^Open thread: Pane B live arrival by /,
    }),
  );
});

it("coalesces a mixed viewer-title and verified-relay arrival onto the unified Bubbles mark and reveals the relay inline on click", () => {
  setThreadTitlePresentation(SCOPE, CHANNEL, "gutter");
  const owner = createRelaySession(null);
  owners.push(owner);
  const seed = [
    makeMessage("mixed-seed", {
      createdAt: 1792152000,
      content: "Deployment status thread",
    }),
  ];
  const view = render(<HarnessView session={owner.session} rows={seed} />);
  // 1. Viewer-authored title arrives first.
  const viewerTitle = makeMessage("mixed-viewer-title", {
    authorId: VIEWER,
    createdAt: 1792152010,
    content: "Release checklist",
    threadTitle: true,
  });
  view.rerender(
    <HarnessView session={owner.session} rows={[...seed, viewerTitle]} />,
  );
  const singleCallout = screen.getByRole("group", {
    name: /^New message from /,
  });
  expect(
    within(singleCallout).getByRole("button", {
      name: /^Open thread: Release checklist by /,
    }),
  ).toBeVisible();
  // 2. A verified agent relay signed by the viewer joins the same run, shifting
  //    the run onto the unified left mark and coalescing both arrivals together.
  const relayRow = makeMessage("mixed-relay", {
    authorId: VIEWER,
    createdAt: 1792152012,
    content: "Relayed for Nova\n\nStaging checks green\nAll 42 suites passed.",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...seed, viewerTitle, relayRow]}
    />,
  );
  const burstCallout = screen.getByRole("group", { name: "2 new messages" });
  expect(
    within(burstCallout).getByRole("button", {
      name: /^Open thread: Release checklist by /,
    }),
  ).toBeVisible();
  const relayButton = within(burstCallout).getByRole("button", {
    name: /^Show message: .*: Staging checks green$/,
  });
  expect(relayButton).toBeVisible();
  expect(within(burstCallout).queryByText("Relayed for Nova")).toBeNull();
  // 3. Clicking the relay arrival item dismisses the callout and reveals the
  //    relay body inline inside the expanded gutter tray.
  fireEvent.click(relayButton);
  expect(screen.queryByRole("group", { name: "2 new messages" })).toBeNull();
  const tray = screen.getByRole("region", { name: "2 updates" });
  expect(within(tray).getByText(/All 42 suites passed\./)).toBeVisible();
  // 4. Close the tray, then deliver a new viewer-authored title into the now
  //    mixed run: it still surfaces a live arrival callout on the unified mark.
  fireEvent.click(screen.getByRole("button", { name: "2 updates" }));
  const followUpTitle = makeMessage("mixed-viewer-followup", {
    authorId: VIEWER,
    createdAt: 1792152020,
    content: "Production sign-off",
    threadTitle: true,
  });
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...seed, viewerTitle, relayRow, followUpTitle]}
    />,
  );
  const followUpCallout = screen.getByRole("group", {
    name: /^New message from /,
  });
  expect(
    within(followUpCallout).getByRole("button", {
      name: /^Open thread: Production sign-off by /,
    }),
  ).toBeVisible();
});

it("keeps keyboard focus across side changes when a verified relay joins an active viewer title, coalesces same-batch mixed arrivals, and keeps unverified relay notices intact", () => {
  const unverifiedPreview = describeArrivalPreview(
    makeMessage("unverified-notice", {
      authorId: PEER,
      createdAt: 1792152005,
      content: "Relayed for Nova\n\nUnverified title headline",
      threadTitle: true,
      relayedFrom: {
        agent: "agent-nova",
        verified: false,
        notice: "Relayed for Nova",
      },
    }),
  );
  expect(unverifiedPreview.title).toBe("Relayed for Nova");

  setThreadTitlePresentation(SCOPE, CHANNEL, "gutter");
  const owner = createRelaySession(null);
  owners.push(owner);
  const seed = [
    makeMessage("focus-seed", {
      createdAt: 1792152000,
      content: "Launch coordination",
    }),
  ];
  const view = render(<HarnessView session={owner.session} rows={seed} />);
  // 1. Viewer's title arrives, user focuses its mark and Tabs into the callout.
  const viewerTitle = makeMessage("focus-viewer-title", {
    authorId: VIEWER,
    createdAt: 1792152010,
    content: "Cut release branch",
    threadTitle: true,
  });
  view.rerender(
    <HarnessView session={owner.session} rows={[...seed, viewerTitle]} />,
  );
  const initialMark = screen.getByRole("button", {
    name: /thread: Cut release branch$/,
  });
  initialMark.focus();
  expect(initialMark).toHaveFocus();
  fireEvent.keyDown(initialMark, { key: "Tab" });
  const titleCalloutButton = within(
    screen.getByRole("group", { name: /^New message from / }),
  ).getByRole("button", {
    name: /^Open thread: Cut release branch by /,
  });
  expect(titleCalloutButton).toHaveFocus();
  // 2. A verified relay joins the run, shifting the run to the unified left
  //    mark: keyboard focus remains on the callout item and Escape returns
  //    focus to the surviving unified mark button.
  const relayRow = makeMessage("focus-relay", {
    authorId: VIEWER,
    createdAt: 1792152012,
    content: "Relayed for Nova\n\nArtifact build uploaded",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...seed, viewerTitle, relayRow]}
    />,
  );
  const burstCallout = screen.getByRole("group", { name: "2 new messages" });
  expect(
    within(burstCallout).getByRole("button", {
      name: /^Open thread: Cut release branch by /,
    }),
  ).toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "2 new messages" })).toBeNull();
  const unifiedMark = screen.getByRole("button", { name: "2 updates" });
  expect(unifiedMark).toHaveFocus();

  // 3. Focusing the viewer mark directly, then having a verified relay join
  //    transfers focus cleanly to the surviving unified mark button.
  const divider = makeMessage("focus-divider", {
    createdAt: 1792152020,
    content: "Break run",
  });
  const secondViewerTitle = makeMessage("focus-viewer-2", {
    authorId: VIEWER,
    createdAt: 1792152030,
    content: "Tag v1.2",
    threadTitle: true,
  });
  const baseWithDivider = [...seed, viewerTitle, relayRow, divider];
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...baseWithDivider, secondViewerTitle]}
    />,
  );
  const viewerMark = screen.getByRole("button", { name: /thread: Tag v1\.2$/ });
  viewerMark.focus();
  expect(viewerMark).toHaveFocus();
  const secondRelay = makeMessage("focus-relay-2", {
    authorId: VIEWER,
    createdAt: 1792152032,
    content: "Relayed for Nova\n\nChecksums published",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...baseWithDivider, secondViewerTitle, secondRelay]}
    />,
  );
  const survivingMarks = screen.getAllByRole("button", { name: "2 updates" });
  expect(survivingMarks.at(-1)).toHaveFocus();

  // 4. Same-batch mixed arrival [relay, viewerTitle] ending in the viewer's
  //    title shows both items together in the unified live callout.
  const divider2 = makeMessage("batch-divider", {
    createdAt: 1792152040,
    content: "Next stage",
  });
  const beforeBatch = [
    ...baseWithDivider,
    secondViewerTitle,
    secondRelay,
    divider2,
  ];
  view.rerender(<HarnessView session={owner.session} rows={beforeBatch} />);
  const batchRelay = makeMessage("batch-relay", {
    authorId: VIEWER,
    createdAt: 1792152050,
    content: "Relayed for Nova\n\nCanary verified",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  const batchViewerTitle = makeMessage("batch-viewer-title", {
    authorId: VIEWER,
    createdAt: 1792152051,
    content: "Promote canary",
    threadTitle: true,
  });
  view.rerender(
    <HarnessView
      session={owner.session}
      rows={[...beforeBatch, batchRelay, batchViewerTitle]}
    />,
  );
  const batchCallout = screen.getByRole("group", { name: "2 new messages" });
  expect(
    within(batchCallout).getByRole("button", {
      name: /^Show message: .*: Canary verified$/,
    }),
  ).toBeVisible();
  expect(
    within(batchCallout).getByRole("button", {
      name: /^Open thread: Promote canary by /,
    }),
  ).toBeVisible();

  // 5. Reverse split: an older peer title shares a unified left mark with a
  //    live [viewerTitle, relay] arrival; when the relay receives a reply and
  //    moves inline, the remaining run splits into left + right marks while
  //    keeping the live callout open, focused on the viewer's title, and
  //    returning Escape focus to the viewer's right mark.
  const splitOwner = createRelaySession(null);
  owners.push(splitOwner);
  const splitSeed = [
    makeMessage("split-peer-title", {
      authorId: PEER,
      createdAt: 1792152000,
      content: "Earlier peer thread",
      threadTitle: true,
    }),
  ];
  view.unmount();
  const splitView = render(
    <HarnessView session={splitOwner.session} rows={splitSeed} />,
  );
  const splitViewerTitle = makeMessage("split-viewer-title", {
    authorId: VIEWER,
    createdAt: 1792152010,
    content: "Hotfix checklist",
    threadTitle: true,
  });
  const splitRelay = makeMessage("a".repeat(64), {
    authorId: VIEWER,
    createdAt: 1792152012,
    content: "Relayed for Nova\n\nHotfix verified",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  splitView.rerender(
    <HarnessView
      session={splitOwner.session}
      rows={[...splitSeed, splitViewerTitle, splitRelay]}
    />,
  );
  const splitUnifiedMark = screen.getByRole("button", { name: "3 updates" });
  splitUnifiedMark.focus();
  fireEvent.keyDown(splitUnifiedMark, { key: "Tab" });
  const splitViewerItem = within(
    screen.getByRole("group", { name: "2 new messages" }),
  ).getByRole("button", {
    name: /^Open thread: Hotfix checklist by /,
  });
  expect(splitViewerItem).toHaveFocus();
  // Relay gets its first reply and moves inline, splitting the run into two marks.
  splitView.rerender(
    <HarnessView
      session={splitOwner.session}
      rows={[...splitSeed, splitViewerTitle, { ...splitRelay, replyCount: 1 }]}
    />,
  );
  const splitCallout = screen.getByRole("group", {
    name: /^New message from /,
  });
  expect(splitCallout).toBeVisible();
  expect(
    within(splitCallout).getByRole("button", {
      name: /^Open thread: Hotfix checklist by /,
    }),
  ).toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(
    screen.queryByRole("group", { name: /^New message from / }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: /thread: Hotfix checklist$/ }),
  ).toHaveFocus();

  // 6. Lone live relay leaving a settled mark restores focus to the surviving
  //    mark when the relay gets its first reply and moves inline.
  const loneOwner = createRelaySession(null);
  owners.push(loneOwner);
  const loneSeed = [
    makeMessage("lone-settled-title", {
      authorId: PEER,
      createdAt: 1792152000,
      content: "Settled release notes",
      threadTitle: true,
    }),
  ];
  splitView.unmount();
  const loneView = render(
    <HarnessView session={loneOwner.session} rows={loneSeed} />,
  );
  const loneRelay = makeMessage("b".repeat(64), {
    authorId: VIEWER,
    createdAt: 1792152010,
    content: "Relayed for Nova\n\nLone relay status",
    relayedFrom: {
      agent: "agent-nova",
      verified: true,
      notice: "Relayed for Nova",
    },
  });
  loneView.rerender(
    <HarnessView session={loneOwner.session} rows={[...loneSeed, loneRelay]} />,
  );
  const loneMark = screen.getByRole("button", { name: "2 updates" });
  loneMark.focus();
  fireEvent.keyDown(loneMark, { key: "Tab" });
  expect(
    within(screen.getByRole("group", { name: /^New message from / })).getByRole(
      "button",
      { name: /^Show message: .*: Lone relay status$/ },
    ),
  ).toHaveFocus();
  loneView.rerender(
    <HarnessView
      session={loneOwner.session}
      rows={[...loneSeed, { ...loneRelay, replyCount: 1 }]}
    />,
  );
  expect(
    screen.queryByRole("group", { name: /^New message from / }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: /thread: Settled release notes$/ }),
  ).toHaveFocus();
});
