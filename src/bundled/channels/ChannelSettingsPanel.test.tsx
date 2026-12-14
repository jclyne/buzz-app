// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createPortal } from "react-dom";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { ChannelSettingsPanel } from "./ChannelSettingsPanel";
import type { ChannelSummary } from "../../features/relay/contracts";
import {
  ChannelLifecycleUnconfirmed,
  type ChannelLifecycleCapability,
} from "../../features/relay/channel-lifecycle";
import { PublishNotSent, PublishRejected } from "../../features/relay/outbox";
import type { Role } from "../../features/communities/roster";
import type { CommunityMembership } from "../moderation/membership";
import type { ChannelDetailsCapability } from "../../features/relay/channel-details";
import type { RelaySession } from "../../features/relay/session";
import { keypair } from "../../features/relay/testing";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows known channel details with diagnostics collapsed until requested", async () => {
  const user = userEvent.setup();
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        members: ["one", "two"],
      }}
      close={() => {}}
    >
      <button type="button">Refresh messages</button>
    </ChannelSettingsPanel>,
  );
  expect(
    screen.getByRole("complementary", { name: "Channel settings" }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Alpha" })).toBeVisible();
  expect(screen.getByText("alpha")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Canvas" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(screen.getByText("2")).toBeVisible();
  expect(screen.queryByText("Who can contribute")).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Channel settings" })).toHaveFocus();
  expect(screen.getByText("Refresh messages")).not.toBeVisible();
  await user.click(screen.getByText("Diagnostics"));
  expect(
    screen.getByRole("button", { name: "Refresh messages" }),
  ).toBeVisible();
});

it("closes with Escape or its close button without swallowing other keys", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const windowKeyDown = vi.fn();
  window.addEventListener("keydown", windowKeyDown);
  onTestFinished(() => window.removeEventListener("keydown", windowKeyDown));
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={undefined}
      close={close}
    >
      Diagnostics content
    </ChannelSettingsPanel>,
  );
  await user.keyboard("{ArrowDown}");
  expect(close).not.toHaveBeenCalled();
  // Shift+Escape is Mark all as read; only plain Escape dismisses.
  await user.keyboard("{Shift>}{Escape}{/Shift}");
  expect(close).not.toHaveBeenCalled();
  expect(windowKeyDown).toHaveBeenCalledWith(
    expect.objectContaining({ key: "Escape", shiftKey: true }),
  );
  windowKeyDown.mockClear();
  await user.keyboard("{Escape}");
  expect(close).toHaveBeenCalledTimes(1);
  expect(windowKeyDown).not.toHaveBeenCalledWith(
    expect.objectContaining({ key: "Escape" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Close Channel settings tab" }),
  );
  expect(close).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole("tab", { name: "Channel settings" }));
  await user.keyboard("{Delete}");
  expect(close).toHaveBeenCalledTimes(3);
});

it("leaves Escape to descendants that handle it and to portalled layers", () => {
  const close = vi.fn();
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={undefined}
      close={close}
    >
      <button type="button" onKeyDown={(event) => event.preventDefault()}>
        Handled
      </button>
      {createPortal(<button type="button">Portalled</button>, document.body)}
    </ChannelSettingsPanel>,
  );
  fireEvent.keyDown(screen.getByText("Handled"), { key: "Escape" });
  fireEvent.keyDown(screen.getByText("Portalled"), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByText("Diagnostics"), { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
});

it("does not invent unknown metadata and still exposes diagnostics without a channel", async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{ id: "dm", name: "Someone", channelType: "dm" }}
      close={() => {}}
    >
      Diagnostics content
    </ChannelSettingsPanel>,
  );
  expect(screen.queryByText("Channel type")).not.toBeInTheDocument();
  expect(screen.queryByText("Members")).not.toBeInTheDocument();
  // The identity icon follows the sidebar: a chat bubble, not a hash.
  expect(document.querySelector(".tabler-icon-message-circle")).toBeVisible();
  expect(document.querySelector(".tabler-icon-hash")).toBeNull();
  rerender(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={undefined}
      close={() => {}}
    >
      Diagnostics content
    </ChannelSettingsPanel>,
  );
  expect(screen.queryByText("Channel ID")).not.toBeInTheDocument();
  await user.click(screen.getByText("Diagnostics"));
  expect(screen.getByText("Diagnostics content")).toBeVisible();
});

function detailsCapability(): ChannelDetailsCapability {
  return {
    available: true,
    load: vi.fn(() => new Promise<never>(() => {})),
    save: vi.fn(async () => {}),
    check: vi.fn(async () => undefined),
    snapshot: () => undefined,
    subscribe: () => () => {},
  };
}

it.each([
  ["public", "member", "Public"],
  ["public", "guest", "View only"],
  ["private", "member", "Private"],
] as const)(
  "shows %s/%s access under Description without a way to change it",
  (visibility, joinRole, label) => {
    render(
      <ChannelSettingsPanel
        scope="community:viewer"
        channel={{
          id: "alpha",
          name: "Alpha",
          channelType: "stream",
          visibility,
          joinRole,
        }}
        details={detailsCapability()}
        openMembers={() => {}}
        close={() => {}}
      >
        Diagnostics
      </ChannelSettingsPanel>,
    );
    expect(screen.getByText("Access", { exact: true })).toBeVisible();
    expect(screen.getAllByText(label, { exact: true })).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Change access" }),
    ).not.toBeInTheDocument();
  },
);

it("opens Members to change access for someone who can edit the channel", async () => {
  const openMembers = vi.fn();
  const user = userEvent.setup();
  const details = detailsCapability();
  details.load = vi.fn(async () => ({
    channelId: "alpha",
    version: "v1",
    name: "Alpha",
    description: "",
    visibility: "public" as const,
    canEdit: true,
  }));
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "public",
      }}
      details={details}
      openMembers={openMembers}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  const access = await screen.findByRole("button", { name: "Change access" });
  expect(access).toHaveAccessibleDescription("Public");
  await user.click(access);
  expect(openMembers).toHaveBeenCalledWith(access);
});

it("leaves access out of an archived channel", () => {
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "public",
        archived: true,
      }}
      details={detailsCapability()}
      openMembers={() => {}}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  expect(screen.queryByText("Access", { exact: true })).not.toBeInTheDocument();
});

it("opens even an empty members list without an Edit ingress", async () => {
  const openMembers = vi.fn();
  const user = userEvent.setup();
  render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{ id: "alpha", name: "Alpha", members: [] }}
      openMembers={openMembers}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  const members = screen.getByRole("button", { name: "View members" });
  expect(members).toHaveAccessibleDescription("0");
  expect(members).not.toHaveTextContent("Edit");
  expect(members.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  members.focus();
  await user.keyboard("{Enter}");
  expect(openMembers).toHaveBeenCalledWith(members);
});

function idPanel(id = "11111111-1111-4111-8111-111111111111") {
  return (
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{ id, name: "Alpha" }}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>
  );
}

it("copies the exact channel ID with keyboard access and reports success", async () => {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(idPanel());
  const copy = screen.getByRole("button", { name: "Copy channel id" });
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();
  expect(copy).toHaveAttribute("aria-haspopup", "false");
  expect(copy).toHaveTextContent(
    "Channel ID11111111-1111-4111-8111-111111111111",
  );
  const idleIcon = copy.querySelector("svg")?.innerHTML;
  expect(copy.querySelector("svg")?.parentElement).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(copy.querySelector("svg")).toHaveAttribute("width", "0.875rem");
  await user.hover(copy);
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  copy.focus();
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  await user.keyboard("{Enter}");
  expect(write).toHaveBeenCalledExactlyOnceWith(
    "11111111-1111-4111-8111-111111111111",
  );
  await waitFor(() => expect(status).toHaveTextContent("Copied"));
  expect(screen.getByRole("status")).toBe(status);
  expect(copy.querySelector("svg")?.innerHTML).not.toBe(idleIcon);
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(copy).toHaveFocus();
});

it("reveals the full selectable ID after clipboard denial and supports retry", async () => {
  const user = userEvent.setup();
  const write = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValue();
  const id = "11111111-1111-4111-8111-111111111111";
  render(idPanel(id));
  const copy = screen.getByRole("button", { name: "Copy channel id" });
  const status = screen.getByRole("status");
  expect(document.querySelector("code")).toBeNull();
  await user.click(copy);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t copy channel ID. Copy it below or try again.",
  );
  const fallback = document.querySelector("code");
  expect(fallback).toBeVisible();
  expect(fallback).toHaveTextContent(id);
  expect(copy.contains(fallback)).toBe(false);
  expect(status).toBeEmptyDOMElement();
  expect(
    screen.queryByRole("button", { name: "Canvas" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(copy).toBeEnabled();
  await user.click(copy);
  await waitFor(() => expect(status).toHaveTextContent("Copied"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(document.querySelector("code")).toBeNull();
  expect(write).toHaveBeenCalledTimes(2);
});

it("reports an unavailable clipboard without throwing", async () => {
  const user = userEvent.setup();
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  if (!descriptor) throw new Error("Missing clipboard test stub");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: undefined,
  });
  try {
    render(idPanel());
    await user.click(screen.getByRole("button", { name: "Copy channel id" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t copy channel ID.",
    );
    expect(document.querySelector("code")).toHaveTextContent(
      "11111111-1111-4111-8111-111111111111",
    );
  } finally {
    Object.defineProperty(navigator, "clipboard", descriptor);
  }
});

it.each(["resolve", "reject"])(
  "does not show stale copy feedback after changing channels (%s)",
  async (outcome) => {
    const user = userEvent.setup();
    let resolve!: () => void;
    let reject!: (reason: Error) => void;
    const pending = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockReturnValueOnce(pending)
      .mockResolvedValue();
    const { rerender } = render(idPanel("alpha"));
    await user.click(screen.getByRole("button", { name: "Copy channel id" }));
    try {
      const pendingButton = screen.getByRole("button", {
        name: "Copy channel id",
      });
      expect(pendingButton).toHaveAttribute("aria-disabled", "true");
      expect(pendingButton).toHaveFocus();
      rerender(idPanel("beta"));
      expect(
        screen.getByRole("button", { name: "Copy channel id" }),
      ).toBeEnabled();
    } finally {
      await act(async () =>
        outcome === "resolve" ? resolve() : reject(new Error("denied")),
      );
    }
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector("code")).toBeNull();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy channel id" }));
    expect(write).toHaveBeenLastCalledWith("beta");
    await waitFor(() => expect(status).toHaveTextContent("Copied"));
  },
);

function lifecycle(available = true) {
  return {
    available,
    load: vi.fn(),
    run: vi.fn<ChannelLifecycleCapability["run"]>(async () => {}),
    snapshot: () => ({ status: "ready", hidden: [] }),
    subscribe: () => () => {},
    observeRemoval: () => () => {},
    refreshVisibility: async () => {},
  } satisfies ChannelLifecycleCapability;
}
function membership(role: Role | undefined) {
  const release = vi.fn();
  return {
    snapshot: () => ({
      status: "ready",
      members: [],
      ...(role ? { role } : {}),
      refreshing: false,
    }),
    subscribe: () => () => true,
    ensure: vi.fn(() => release),
    refresh: async () => {},
    dispose: () => {},
    release,
  } satisfies CommunityMembership & { release: unknown };
}
const publicStream: ChannelSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Alpha",
  channelType: "stream",
  visibility: "public",
  members: ["one"],
};
function autoJoinPanel(
  channel: ChannelSummary,
  role: Role | undefined,
  capability = lifecycle(),
  roster: CommunityMembership | null = membership(role),
) {
  return (
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={channel}
      lifecycle={capability}
      membership={roster ?? undefined}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>
  );
}
const autoJoinSwitch = () =>
  screen.getByRole("switch", { name: "Starter channel for new members" });
const noAutoJoinSwitch = () =>
  expect(
    screen.queryByRole("switch", { name: "Starter channel for new members" }),
  ).not.toBeInTheDocument();

// [case, channel, community role, switch shown, roster read held]
it.each<[string, ChannelSummary, Role | undefined, boolean, boolean]>([
  [
    "a community owner on a public stream channel",
    publicStream,
    "owner",
    true,
    true,
  ],
  [
    "a community admin on a public stream channel",
    publicStream,
    "admin",
    true,
    true,
  ],
  ["an ordinary community member", publicStream, "member", false, true],
  ["an unknown community role", publicStream, undefined, false, true],
  [
    "a private channel",
    { ...publicStream, visibility: "private" },
    "owner",
    false,
    false,
  ],
  [
    "unknown visibility",
    { ...publicStream, visibility: undefined },
    "owner",
    false,
    false,
  ],
  [
    "a forum channel",
    { ...publicStream, channelType: "forum" },
    "owner",
    false,
    false,
  ],
  [
    "an archived channel",
    { ...publicStream, archived: true },
    "owner",
    false,
    false,
  ],
  [
    "a read-only preview",
    { ...publicStream, readOnly: true },
    "owner",
    false,
    false,
  ],
  [
    "a cached channel",
    { ...publicStream, cached: true },
    "owner",
    false,
    false,
  ],
  [
    "a channel with a membership authority",
    { ...publicStream, membershipAuthority: "a".repeat(64) },
    "owner",
    false,
    false,
  ],
])(
  "shows the auto-join switch for %s: %s",
  (_, channel, role, shown, ensured) => {
    const roster = membership(role);
    const error = vi.spyOn(console, "error");
    const { unmount } = render(
      autoJoinPanel(channel, role, lifecycle(), roster),
    );
    if (shown) {
      const control = autoJoinSwitch();
      expect(control).toBeVisible();
      expect(control).toHaveAccessibleDescription(
        "New community members are added to this channel automatically.",
      );
      expect(control).not.toBeChecked();
      expect(screen.getByText("Starter channel")).toBeVisible();
      expect(screen.getByText("Members").compareDocumentPosition(control)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(
        screen.getByText("Duration").compareDocumentPosition(control),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    } else noAutoJoinSwitch();
    // The row and the channel ID detail are siblings; their keys must differ.
    expect(error).not.toHaveBeenCalledWith(
      expect.stringContaining("same key"),
      expect.anything(),
    );
    // The role read is held only while a channel-eligible row is mounted.
    expect(roster.ensure).toHaveBeenCalledTimes(ensured ? 1 : 0);
    unmount();
    expect(roster.release).toHaveBeenCalledTimes(ensured ? 1 : 0);
  },
);

it("names who manages membership in a channel with a membership authority", async () => {
  const authority = keypair().pubkey;
  // The directory's snapshot is stable until a profile lands.
  let directory = new Map<string, { name: string }>();
  const profiles = {
    snapshot: () => directory,
    subscribe: vi.fn(() => () => {}),
    ensure: vi.fn(async () => {}),
  };
  const view = (channel: ChannelSummary) => (
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={channel}
      session={{ profiles } as unknown as RelaySession}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>
  );
  const { rerender } = render(view(publicStream));
  expect(screen.queryByText("Membership")).not.toBeInTheDocument();
  rerender(view({ ...publicStream, membershipAuthority: authority }));
  expect(screen.getByText("Membership")).toBeVisible();
  expect(screen.getByText(/^Managed by npub1/)).toBeVisible();
  await waitFor(() =>
    expect(profiles.ensure).toHaveBeenCalledWith([authority], "background"),
  );
  directory = new Map([[authority, { name: "Roster Desk" }]]);
  rerender(
    view({ ...publicStream, membershipAuthority: authority, name: "Beta" }),
  );
  expect(screen.getByText("Managed by Roster Desk")).toBeVisible();
  expect(screen.getByText(abbreviatedPublicKey(authority) ?? "")).toBeVisible();
});

it("hides the switch without a membership owner and reflects the signed flag", () => {
  const { rerender } = render(
    autoJoinPanel(publicStream, "owner", lifecycle(), null),
  );
  noAutoJoinSwitch();
  rerender(autoJoinPanel({ ...publicStream, autoJoin: true }, "owner"));
  expect(autoJoinSwitch()).toBeChecked();
});

it("runs the matching command, stays pending until it settles, then follows the metadata", async () => {
  const user = userEvent.setup();
  const capability = lifecycle();
  let settle!: () => void;
  capability.run.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      settle = resolve;
    }),
  );
  const { rerender } = render(autoJoinPanel(publicStream, "owner", capability));
  // The visible term labels the switch.
  await user.click(screen.getByText("Starter channel"));
  try {
    expect(capability.run).toHaveBeenCalledExactlyOnceWith(
      "auto-join-on",
      publicStream.id,
      expect.any(AbortSignal),
    );
    expect(autoJoinSwitch()).toHaveAttribute("aria-disabled", "true");
    expect(autoJoinSwitch()).toHaveAttribute("aria-busy", "true");
    // No optimistic state: the switch follows the signed metadata.
    expect(autoJoinSwitch()).not.toBeChecked();
  } finally {
    await act(async () => settle());
  }
  expect(autoJoinSwitch()).not.toHaveAttribute("aria-disabled");
  expect(autoJoinSwitch()).not.toHaveAttribute("aria-busy");
  rerender(
    autoJoinPanel({ ...publicStream, autoJoin: true }, "owner", capability),
  );
  expect(autoJoinSwitch()).toBeChecked();
  await user.click(autoJoinSwitch());
  expect(capability.run).toHaveBeenLastCalledWith(
    "auto-join-off",
    publicStream.id,
    expect.any(AbortSignal),
  );
});

it.each([
  // As the transport shows a refusal: the relay's words without their prefix.
  [
    "the relay's own reason",
    new PublishRejected(
      "Actor not authorized",
      "invalid: actor not authorized",
    ),
    "Actor not authorized",
  ],
  [
    "the relay's forbidden reason",
    new PublishRejected(
      "Only owners and admins can change auto-join",
      "forbidden: only owners and admins can change auto-join",
    ),
    "Only owners and admins can change auto-join",
  ],
  [
    "a long relay reason, clipped,",
    new PublishRejected(
      `Actor not authorized ${"x".repeat(1000)}`,
      `invalid: actor not authorized ${"x".repeat(1000)}`,
    ),
    `Actor not authorized ${"x".repeat(1000)}`.slice(0, 256),
  ],
  [
    "the default reason",
    new PublishRejected("rejected"),
    "Only community owners and admins can change this.",
  ],
  [
    "the default reason for text that is not the relay's",
    new PublishRejected(
      "Relay rejected the message (403)",
      "Forbidden by proxy",
    ),
    "Only community owners and admins can change this.",
  ],
  // `auth-required:` stays prefixed for writers to match on; it refuses the
  // sign-in, so an owner is not told they lack the role.
  [
    "the relay's sign-in refusal",
    new PublishRejected(
      "auth-required: authentication required",
      "auth-required: authentication required",
    ),
    "Authentication required",
  ],
  [
    "a retry for an unconfirmed outcome",
    // As the lifecycle owner throws it when readback never shows the flag.
    new ChannelLifecycleUnconfirmed(
      new Error(
        "The relay accepted the request, but the change is not confirmed.",
      ),
    ),
    "Saved, but not confirmed yet. Try again to check.",
  ],
  [
    "a retry for a rate limit, not a refusal",
    // As the transport maps a NIP-01 `rate-limited:` OK reply.
    new PublishNotSent("rate-limited: slow down"),
    "Not sent. Try again.",
  ],
])(
  "reports %s and lets the switch be tried again",
  async (_, failure, copy) => {
    const user = userEvent.setup();
    const capability = lifecycle();
    capability.run.mockRejectedValueOnce(failure);
    render(autoJoinPanel(publicStream, "owner", capability));
    await user.click(autoJoinSwitch());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(copy);
    expect(autoJoinSwitch()).toHaveAccessibleDescription(
      `New community members are added to this channel automatically. ${copy}`,
    );
    expect(autoJoinSwitch()).not.toHaveAttribute("aria-disabled");
    expect(autoJoinSwitch()).not.toBeChecked();
    await user.click(autoJoinSwitch());
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(autoJoinSwitch()).toHaveAccessibleDescription(
      "New community members are added to this channel automatically.",
    );
    expect(capability.run).toHaveBeenCalledTimes(2);
  },
);

it("drops an unconfirmed prompt once the signed flag shows the change landed", async () => {
  const user = userEvent.setup();
  const capability = lifecycle();
  capability.run.mockRejectedValueOnce(
    new ChannelLifecycleUnconfirmed(new Error("not confirmed")),
  );
  const { rerender } = render(autoJoinPanel(publicStream, "owner", capability));
  await user.click(autoJoinSwitch());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(
    "Saved, but not confirmed yet. Try again to check.",
  );
  expect(autoJoinSwitch().getAttribute("aria-describedby")).toContain(alert.id);
  // A refresh that still lacks the flag keeps the prompt.
  rerender(autoJoinPanel({ ...publicStream }, "owner", capability));
  expect(screen.getByRole("alert")).toBe(alert);
  // A later 39000 shows the flag on; "Try again" would now turn it off.
  rerender(
    autoJoinPanel({ ...publicStream, autoJoin: true }, "owner", capability),
  );
  expect(autoJoinSwitch()).toBeChecked();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(autoJoinSwitch().getAttribute("aria-describedby")).not.toContain(
    alert.id,
  );
  expect(autoJoinSwitch()).toHaveAccessibleDescription(
    "New community members are added to this channel automatically.",
  );
  // Another admin turning it off later does not bring the stale prompt back.
  rerender(autoJoinPanel(publicStream, "owner", capability));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(capability.run).toHaveBeenCalledOnce();
});

it("disables the switch when channel actions are unavailable on this connection", () => {
  render(autoJoinPanel(publicStream, "owner", lifecycle(false)));
  expect(autoJoinSwitch()).toHaveAttribute("aria-disabled", "true");
});

it("shows duration for active group channels and omits it when archived, cached, or non-group", () => {
  const { rerender } = render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "public",
        ttlSeconds: 604800,
      }}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  expect(screen.getByText("Duration", { exact: true })).toBeVisible();
  expect(screen.getByText("7 days", { exact: true })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Edit duration" }),
  ).not.toBeInTheDocument();

  rerender(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "public",
      }}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  expect(screen.getByText("Duration", { exact: true })).toBeVisible();
  expect(screen.getByText("Ongoing", { exact: true })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Edit duration" }),
  ).not.toBeInTheDocument();

  for (const hidden of [
    { ...publicStream, archived: true as const },
    { ...publicStream, cached: true as const },
    { ...publicStream, metadataPending: true as const },
    { id: "dm", name: "Someone", channelType: "dm" as const },
    { id: "solo", name: "Solo", channelType: "solo" as const },
  ]) {
    rerender(
      <ChannelSettingsPanel
        scope="community:viewer"
        channel={hidden}
        close={() => {}}
      >
        Diagnostics
      </ChannelSettingsPanel>,
    );
    expect(screen.queryByText("Duration", { exact: true })).toBeNull();
  }
});

it("shows known access and creation date in the header subtitle without inventing missing metadata", () => {
  const createdAt = Math.floor(Date.UTC(2025, 9, 12, 12, 0, 0) / 1000);
  const { rerender } = render(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "public",
        createdAt,
      }}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  expect(screen.getByText(/^Public · Created /)).toBeVisible();

  rerender(
    <ChannelSettingsPanel
      scope="community:viewer"
      channel={{
        id: "alpha",
        name: "Alpha",
        channelType: "stream",
        visibility: "private",
        archived: true,
      }}
      close={() => {}}
    >
      Diagnostics
    </ChannelSettingsPanel>,
  );
  expect(screen.getByText("Private · Archived")).toBeVisible();

  for (const outOfRange of [8_640_000_000_001, 1_796_058_105_000_000, -1, 0]) {
    rerender(
      <ChannelSettingsPanel
        scope="community:viewer"
        channel={{
          id: "alpha",
          name: "Alpha",
          channelType: "stream",
          visibility: "public",
          createdAt: outOfRange,
        }}
        close={() => {}}
      >
        Diagnostics
      </ChannelSettingsPanel>,
    );
    expect(screen.getByRole("heading", { name: "Alpha" })).toBeVisible();
    expect(screen.queryByText(/Created /)).not.toBeInTheDocument();
  }
});
